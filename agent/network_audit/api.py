"""REST + Server-Sent Events API for the network audit UI.

All routes live under /api/audit. Read endpoints call the analytics directly (fast, no LLM).
POST /runs starts the ADK workflow; the UI follows it on GET /runs/{id}/events and resumes it
with POST /runs/{id}/approve when the approval_gate pauses.

Run state is kept in process memory: deploy with one instance (or session affinity).
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging
import uuid
from typing import Any, AsyncIterator, Literal, Optional

import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, StreamingResponse
from google.adk import Runner
from google.adk.sessions import InMemorySessionService
from google.genai import types
from pydantic import BaseModel, Field

from . import analysis as A
from . import pathway as P
from . import screening as S
from . import workflow as W
from .config import get_settings
from .data import get_backend

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/audit", tags=["network-audit"])

APP_NAME = "network_audit"
HIDDEN_NODES = {"capture_question"}            # gemini-mode plumbing, not shown in the UI
# gemini-mode: the router finishes the planner step; the check finishes the caregiver note step
NODE_ALIASES = {"plan_router": "audit_planner", "caregiver_note_check": "caregiver_note_writer",
                "context_llm": "context_agent"}  # the context LLM runs inside the context_agent node
LLM_CHILD_NODES = {"context_llm"}                # its text output is an agent_message, not a completion
LLM_DRAFT_NODES = {"audit_planner", "caregiver_note_writer"}  # gemini-mode: raw LLM output shown as agent_message
TERMINAL = {"completed", "declined", "failed"}


# ---------- JSON helpers ----------

def jsonable(x: Any) -> Any:
    if isinstance(x, dict):
        return {str(k): jsonable(v) for k, v in x.items()}
    if isinstance(x, (list, tuple, set)):
        return [jsonable(v) for v in x]
    if isinstance(x, BaseModel):
        return jsonable(x.model_dump())
    if isinstance(x, np.generic):
        return x.item()
    if isinstance(x, (pd.Timestamp, dt.datetime, dt.date)):
        return x.isoformat()
    if isinstance(x, float) and (np.isnan(x) or np.isinf(x)):
        return None
    return x


def ok(data: Any) -> JSONResponse:
    return JSONResponse(jsonable(data))


def _now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds")


# ---------- request bodies ----------

class SimulateRequest(BaseModel):
    fix_type: Literal["e_referral", "eval_slots", "vendor_credential", "clinic_e_referral"]
    node_id: str = Field(description="SYN-PROV-NY-012 or just 012")


class RunRequest(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    insight_id: Optional[str] = Field(default=None, description="Card id when the run was started from an insight card")
    user_id: str = "quality_lead"
    referral_date: Optional[dt.date] = Field(default=None, description="Start of the 45-day clock for the caregiver "
                                                                       "note; default today")


class ApproveRequest(BaseModel):
    approved: bool
    rungs: int = Field(default=1, ge=1, le=10, description="How many ladder rungs to approve, in ladder order")
    note: str = ""
    approved_by: str = "quality_lead"


# ---------- run manager ----------

class Run:
    def __init__(self, run_id: str, question: str, insight_id: str | None, user_id: str, session_id: str):
        self.run_id, self.question, self.insight_id = run_id, question, insight_id
        self.user_id, self.session_id = user_id, session_id
        self.status = "running"
        self.created_at = _now()
        self.events: list[dict] = []
        self.node_status: dict[str, str] = {n["id"]: "idle" for n in W.NODE_INFO}
        self.node_iterations: dict[str, int] = {}
        self.pending: dict | None = None
        self.result: dict | None = None
        self.error: str | None = None
        self.cond = asyncio.Condition()
        self.task: asyncio.Task | None = None

    def snapshot(self, include_events: bool = True) -> dict:
        out = {"run_id": self.run_id, "status": self.status, "question": self.question,
               "insight_id": self.insight_id, "created_at": self.created_at,
               "node_status": self.node_status, "pending_approval": self.pending,
               "result": self.result, "error": self.error, "event_count": len(self.events)}
        if include_events:
            out["events"] = self.events
        return out


class RunManager:
    def __init__(self, llm_mode: str | None = None, model: Any = None) -> None:
        self.mode = llm_mode or get_settings().llm_mode
        self.workflow = W.build_workflow(self.mode, model=model)
        self.sessions = InMemorySessionService()
        self.runner = Runner(app_name=APP_NAME, agent=self.workflow, session_service=self.sessions)
        self.runs: dict[str, Run] = {}

    async def emit(self, run: Run, type_: str, **data: Any) -> None:
        async with run.cond:
            ev = {"seq": len(run.events) + 1, "type": type_, "run_id": run.run_id, "ts": _now(), **jsonable(data)}
            run.events.append(ev)
            run.cond.notify_all()

    async def start(self, req: RunRequest) -> Run:
        hint = None
        if req.insight_id:
            card = next((c for c in A.insights(get_backend())["cards"] if c["id"] == req.insight_id), None)
            if card is None:
                raise HTTPException(404, f"Unknown insight {req.insight_id}")
            hint = card["intent"]
        state = {"intent_hint": hint} if hint else {}
        if req.referral_date:
            state["referral_date"] = req.referral_date.isoformat()
        session = await self.sessions.create_session(app_name=APP_NAME, user_id=req.user_id, state=state or None)
        run = Run("run_" + uuid.uuid4().hex[:10], req.question, req.insight_id, req.user_id, session.id)
        self.runs[run.run_id] = run
        await self.emit(run, "run_started", question=req.question, insight_id=req.insight_id, llm_mode=self.mode,
                        backend=get_settings().backend)
        msg = types.Content(role="user", parts=[types.Part(text=req.question)])
        run.task = asyncio.create_task(self._drive(run, msg, first=True))
        return run

    async def approve(self, run: Run, req: ApproveRequest) -> None:
        if run.status != "awaiting_approval" or not run.pending:
            raise HTTPException(409, f"Run is {run.status}, not awaiting approval")
        iid = run.pending["interrupt_id"]
        run.pending = None
        run.status = "running"
        run.node_status["approval_gate"] = "done"
        await self.emit(run, "approval_received", approved=req.approved, rungs=req.rungs, note=req.note,
                        approved_by=req.approved_by)
        await self._start_successors(run, "approval_gate", None)
        msg = types.Content(role="user", parts=[types.Part(function_response=types.FunctionResponse(
            id=iid, name="adk_request_input", response=req.model_dump()))])
        run.task = asyncio.create_task(self._drive(run, msg, first=False))

    async def _set_node(self, run: Run, node: str, status: str, **extra: Any) -> None:
        if node not in run.node_status or run.node_status[node] == status:
            return
        run.node_status[node] = status
        if status == "running":
            await self.emit(run, "node_started", node=node, **extra)

    async def _start_successors(self, run: Run, node: str, route: str | None) -> None:
        for src, dst, r in W.NODE_EDGES:
            if src == node and (r is None or r == route):
                await self._set_node(run, dst, "running")

    async def _drive(self, run: Run, msg: types.Content, first: bool) -> None:
        try:
            if first:
                await self._set_node(run, "audit_planner", "running")
            async for ev in self.runner.run_async(user_id=run.user_id, session_id=run.session_id, new_message=msg):
                await self._on_event(run, ev)
            if run.status == "running":
                await self._finish(run)
        except Exception as e:  # surface every failure to the UI
            log.exception("run %s failed", run.run_id)
            run.status, run.error = "failed", str(e)[:500]
            await self.emit(run, "run_failed", error=run.error)

    async def _on_event(self, run: Run, ev: Any) -> None:
        path = ev.node_info.path if ev.node_info and ev.node_info.path else ""
        seg = path.split("/")[-1] if path else ""
        raw = seg.split("@")[0]
        iteration = int(seg.split("@")[1]) if "@" in seg else 1
        if raw in HIDDEN_NODES:
            return
        node = NODE_ALIASES.get(raw, raw)

        # LLM tool traffic (context_agent calling BigQuery MCP, for example)
        for fc in ev.get_function_calls() or []:
            if fc.name == "adk_request_input":
                args = dict(fc.args or {})
                run.pending = {"interrupt_id": fc.id, "message": args.get("message"), "payload": args.get("payload")}
                run.status = "awaiting_approval"
                await self._set_node(run, "approval_gate", "waiting")
                await self.emit(run, "awaiting_approval", node="approval_gate", **run.pending)
            else:
                await self.emit(run, "tool_call", node=node, tool=fc.name, args=dict(fc.args or {}))
        for fr in ev.get_function_responses() or []:
            if fr.name != "adk_request_input":
                resp = fr.response if isinstance(fr.response, dict) else {"result": fr.response}
                preview = json.dumps(jsonable(resp))[:600]
                await self.emit(run, "tool_result", node=node, tool=fr.name, preview=preview)

        output = ev.output
        text = ""
        if ev.content and ev.content.parts and ev.author != APP_NAME:
            text = "".join(p.text for p in ev.content.parts if p.text and not getattr(p, "thought", False))
        if output is None and not (text and not ev.get_function_calls() and not ev.partial and ev.author != APP_NAME):
            return
        if output is None:
            output = text
        if raw in LLM_CHILD_NODES or (self.mode == "gemini" and raw in LLM_DRAFT_NODES):
            await self.emit(run, "agent_message", node=node, text=json.dumps(jsonable(_dump(output)))[:600])
            return
        data = _dump(output)
        summary = _summarise(node, data)
        route = ev.actions.route if ev.actions and getattr(ev.actions, "route", None) else None
        run.node_iterations[node] = iteration
        await self._set_node(run, node, "done")
        run.node_status[node] = "done"
        await self.emit(run, "node_completed", node=node, iteration=iteration, route=route, summary=summary,
                        data=data)
        if node == "brief_writer":
            await self.emit(run, "brief", text=summary)
        if node == "brief_assembler" and isinstance(data, dict):
            await self.emit(run, "brief_document", markdown=data.get("brief_document", ""))
        await self._start_successors(run, node, route)

    async def _finish(self, run: Run) -> None:
        s = await self.sessions.get_session(app_name=APP_NAME, user_id=run.user_id, session_id=run.session_id)
        st = dict(s.state) if s else {}
        brief = st.get("brief")
        if isinstance(brief, dict):
            brief = brief.get("brief") or brief.get("summary")
        patch = st.get("network_patch")
        run.result = jsonable({
            "intent": (st.get("plan") or {}).get("intent"),
            "brief": brief, "attempts": st.get("attempts", []), "best_fix": st.get("best_fix"),
            "ladder": st.get("ladder"), "equity": st.get("equity"), "network_patch": patch,
            "replay": st.get("replay"), "working_well": st.get("working_well_summary"),
            "screening": st.get("screening"),
            "traced_paths": st.get("traced_paths"), "travel": st.get("travel_brief"),
            "caregiver_note": st.get("caregiver_note"), "brief_document": st.get("brief_document"),
        })
        run.status = "declined" if ("network_patch" in st and patch is None) else "completed"
        await self.emit(run, "run_completed", status=run.status, result=run.result)


def _dump(x: Any) -> Any:
    if isinstance(x, BaseModel):
        return x.model_dump()
    return x


def _summarise(node: str, data: Any) -> str:
    if isinstance(data, dict):
        if data.get("summary"):
            return str(data["summary"])
        if node == "fix_proposer" and data.get("fix_type"):
            return f"Propose: {A.FIX_LABEL.get(data['fix_type'], data['fix_type']).lower()} at {data.get('node_id')}. {data.get('rationale', '')}".strip()
        if node == "gather":
            return "All three parallel agents finished."
        return ""
    return str(data)[:2000]


_manager: RunManager | None = None


def set_manager(m: RunManager | None) -> None:
    """Tests use this to swap in a manager with a fake model."""
    global _manager
    _manager = m


def manager() -> RunManager:
    global _manager
    if _manager is None:
        _manager = RunManager()
    return _manager


def _run_or_404(run_id: str) -> Run:
    run = manager().runs.get(run_id)
    if not run:
        raise HTTPException(404, f"Unknown run {run_id}")
    return run


def _node(node_id: str) -> str:
    try:
        return A.resolve_node_id(get_backend(), node_id)
    except ValueError as e:
        raise HTTPException(404, str(e))


# ---------- read endpoints (no LLM) ----------

@router.get("/healthz")
def healthz():
    s = get_settings()
    return ok({"status": "ok", "backend": s.backend, "llm_mode": s.llm_mode, "model": s.model, "state": s.state,
               "dataset": s.dataset, "graph": s.graph, "track1_connected": bool(s.track1_cohort_url)})


@router.get("/overview")
def overview():
    b = get_backend()
    t = A.trace_breached_chains(b, limit=0)
    return ok({"state": get_settings().state, "clock_days": get_settings().clock_days,
               "total_chains": t["total_chains"], "late_chains": t["late_chains"], "on_time_share": t["on_time_share"],
               "median_late_days": t["median_late_days"], "by_hop_count": t["by_hop_count"],
               "agencies": A.agency_rates(b), "provenance": A.PROVENANCE, "summary": t["summary"]})


@router.get("/insights")
def insights():
    return ok(A.insights(get_backend()))


@router.get("/bottlenecks")
def bottlenecks(include_healthy: bool = False):
    out = A.classify_bottlenecks(get_backend())
    if not include_healthy:
        out["nodes"] = [n for n in out["nodes"] if n["label_kind"] != "healthy"]
    return ok(out)


@router.get("/flat-baseline")
def flat_baseline(top: int = Query(5, ge=1, le=40)):
    return ok(A.flat_baseline(get_backend(), top=top))


@router.get("/chains")
def chains(agency_id: Optional[str] = None, late_only: bool = True, limit: int = Query(50, ge=1, le=500)):
    b = get_backend()
    if late_only:
        return ok(A.trace_breached_chains(b, agency_id=agency_id, limit=limit))
    c = A.chains(b)
    if agency_id:
        c = c[c["agency_id"] == agency_id]
    rows = [{"chain_id": r.chain_id, "n_hops": r.n_hops, "total_days": float(r.total_days), "late": bool(r.late),
             "fax_hops": r.fax_hops, "bounce_hops": r.bounce_hops, "age_months": r.age_months, "concern": r.concern,
             "agency_id": r.agency_id, "coordinator_id": r.coordinator,
             "route_labels": [A.node_label(b, n) for n in r.nodes]}
            for r in c.sort_values("total_days", ascending=False).head(limit).itertuples()]
    return ok({"summary": f"{len(c)} chains.", "chains": rows})


@router.get("/chains/{chain_id}")
def chain_detail(chain_id: str):
    b = get_backend()
    c = A.chains(b)
    row = c[c["chain_id"] == chain_id]
    if not len(row):
        raise HTTPException(404, f"Unknown chain {chain_id}")
    r = row.iloc[0]
    return ok({"chain_id": chain_id, "total_days": float(r["total_days"]), "late": bool(r["late"]),
               "age_months": int(r["age_months"]), "concern": r["concern"], "agency_id": r["agency_id"],
               "clock_days": get_settings().clock_days, "hops": A.hop_list(b, chain_id)})


@router.post("/simulate")
def simulate(req: SimulateRequest):
    try:
        return ok(A.simulate_fix(get_backend(), req.fix_type, _node(req.node_id)))
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/fix-ladder")
def fix_ladder():
    return ok(A.fix_ladder(get_backend()))


@router.get("/replay")
def replay(coordinator_id: Optional[str] = None):
    return ok(A.replay_pair(get_backend(), _node(coordinator_id) if coordinator_id else None))


@router.get("/working-well")
def working_well():
    return ok(A.working_well(get_backend()))


@router.get("/screening")
def screening(days: int = Query(5, ge=1, le=100), referrals_per_day: int = Query(5, ge=1, le=100)):
    """Track 3: screening-day plan today and after the hub fixes."""
    return ok(S.compare_screening(get_backend(), days, referrals_per_day))


@router.get("/equity")
def equity(fix_type: Optional[str] = None, node_id: Optional[str] = None):
    return ok(A.equity_audit(get_backend(), fix_type, _node(node_id) if node_id else None))


@router.get("/pathway")
def pathway(coordinator_id: Optional[str] = None, chain_id: Optional[str] = None):
    """Traced multi-hop paths: the worst breach through a coordinator and its <=45-day route to copy.
    With chain_id, traces that one episode instead."""
    b = get_backend()
    try:
        if chain_id:
            return ok(P.trace_path(b, chain_id))
        return ok(P.traced_paths(b, _node(coordinator_id) if coordinator_id else None))
    except ValueError as e:
        raise HTTPException(404, str(e))


@router.get("/compliant-routes")
def compliant_routes():
    routes = P.compliant_routes(get_backend())
    return ok({"summary": f"{len(routes)} distinct <=45-day routes in the logs.", "routes": routes})


@router.get("/travel")
def travel(coordinator_id: Optional[str] = None, hub_id: Optional[str] = None, tract: Optional[str] = None):
    """Zero-vehicle travel guardrail: trip from each child's tract to the recommended eval hub."""
    try:
        return ok(P.travel_guardrail(get_backend(), _node(coordinator_id) if coordinator_id else None,
                                     _node(hub_id) if hub_id else None, tract))
    except ValueError as e:
        raise HTTPException(404, str(e))


@router.get("/caregiver-note")
async def caregiver_note(chain_id: Optional[str] = None, coordinator_id: Optional[str] = None,
                         referral_date: Optional[dt.date] = None, use_llm: Optional[bool] = None):
    """English and Spanish action note for one child. Gemini when AUDIT_LLM_MODE=gemini (dates are checked),
    else, or on any failure, a deterministic template. use_llm=false forces the template."""
    try:
        out = await asyncio.to_thread(P.caregiver_note, get_backend(), chain_id,
                                      _node(coordinator_id) if coordinator_id else None, referral_date, use_llm)
    except ValueError as e:
        raise HTTPException(404, str(e))
    return ok(out)


@router.get("/guardrails")
def guardrails():
    return ok(A.guardrails(get_backend()))


@router.get("/risk-edges")
def risk_edges(min_chains: int = Query(2, ge=1)):
    return ok(A.bounce_risk_edges(get_backend(), min_chains=min_chains))


@router.get("/graph")
def network_graph():
    """Nodes with coordinates and audit labels, plus every observed edge, for a network map."""
    b = get_backend()
    p = b.providers().set_index("provider_id")
    cb = {n["node_id"]: n for n in A.classify_bottlenecks(b)["nodes"]}
    nodes = [{**cb[pid], "lat": float(p.loc[pid, "latitude"]), "lon": float(p.loc[pid, "longitude"])} for pid in p.index]
    return ok({"nodes": nodes, "edges": A.bounce_risk_edges(b, min_chains=1)["edges"]})


@router.get("/workflow")
def workflow_graph():
    return ok({"name": "network_audit", "llm_mode": get_settings().llm_mode, "nodes": W.NODE_INFO,
               "edges": [{"from": a, "to": b, "route": r} for a, b, r in W.NODE_EDGES],
               "max_fix_attempts": get_settings().max_fix_attempts})


@router.get("/network-patch")
def network_patch():
    p = W.PATCH_STORE.get(get_settings().state)
    if not p:
        raise HTTPException(404, "No approved patch yet")
    return ok(p)


# ---------- agent runs ----------

@router.post("/runs", status_code=202)
async def start_run(req: RunRequest):
    run = await manager().start(req)
    return ok({"run_id": run.run_id, "status": run.status,
               "events_url": f"/api/audit/runs/{run.run_id}/events", "snapshot_url": f"/api/audit/runs/{run.run_id}"})


@router.get("/runs")
def list_runs():
    return ok({"runs": [r.snapshot(include_events=False) for r in reversed(list(manager().runs.values()))]})


@router.get("/runs/{run_id}")
def get_run(run_id: str, include_events: bool = True):
    return ok(_run_or_404(run_id).snapshot(include_events))


@router.post("/runs/{run_id}/approve")
async def approve_run(run_id: str, req: ApproveRequest):
    run = _run_or_404(run_id)
    await manager().approve(run, req)
    return ok({"run_id": run_id, "status": run.status})


async def _sse(run: Run, after: int, request: Request) -> AsyncIterator[bytes]:
    sent = after
    while True:
        async with run.cond:
            if len(run.events) <= sent and run.status not in TERMINAL:
                try:
                    await asyncio.wait_for(run.cond.wait(), timeout=15)
                except asyncio.TimeoutError:
                    pass
            batch = run.events[sent:]
        for ev in batch:
            sent = ev["seq"]
            yield f"id: {ev['seq']}\nevent: {ev['type']}\ndata: {json.dumps(ev)}\n\n".encode()
        if not batch:
            yield b": keepalive\n\n"
        if run.status in TERMINAL and sent >= len(run.events):
            return
        if await request.is_disconnected():
            return


@router.get("/runs/{run_id}/events")
async def run_events(run_id: str, request: Request, after: int = 0):
    run = _run_or_404(run_id)
    last = request.headers.get("last-event-id")
    start = int(last) if last and last.isdigit() else after
    return StreamingResponse(_sse(run, start, request), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
