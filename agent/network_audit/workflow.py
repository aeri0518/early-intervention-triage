"""The network audit as an ADK 2 graph workflow.

    START -> audit_planner
    audit_planner -> chain_tracer | flat_baseline | context_agent      (parallel fan-out)
    [all three] -> gather (JoinNode) -> bottleneck_analyst
    bottleneck_analyst --FIX-->     fix_proposer -> fix_simulator --RETRY--> fix_proposer   (max 3 tries)
                                                                  --DONE--> equity_auditor -> approval_gate
                                                                            approval_gate (pauses for the quality lead)
                                                                            -> handoff_to_track1 -> pathway_builder
    bottleneck_analyst --REPLAY-->  replay_builder -> pathway_builder
    bottleneck_analyst --WORKING--> working_well_finder -> pathway_builder
    pathway_builder -> caregiver_note_writer [-> caregiver_note_check] -> brief_prep -> brief_writer -> brief_assembler

pathway_builder traces the breached and the <=45-day path hop by hop and runs the zero-vehicle
travel guardrail; caregiver_note_writer turns the route into an English and Spanish action note.

In "gemini" mode audit_planner, context_agent, fix_proposer, caregiver_note_writer and brief_writer are LlmAgents
(context_agent reads BigQuery through Google's managed MCP server). In "offline" mode the
same node names are deterministic functions, so the graph, events and API are identical.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging
import re
import uuid
from typing import Any, Literal, Optional

from google.adk import Context, Event, Workflow
from google.adk.events.request_input import RequestInput
from google.adk.workflow import JoinNode, node
from pydantic import BaseModel, Field

from . import analysis as A
from . import pathway as P
from . import screening as S
from . import tools as T
from .config import get_settings
from .data import get_backend

log = logging.getLogger(__name__)

INTENTS = ("why", "precheck", "replay", "working_well", "screening")
FIX_TYPES = ("e_referral", "eval_slots", "vendor_credential", "clinic_e_referral")

# Latest approved patch per state, for GET /api/audit/network-patch (Track 1 can also poll it).
PATCH_STORE: dict[str, dict] = {}


# ---------- schemas shared by LLM nodes and offline nodes ----------

class AuditPlan(BaseModel):
    intent: Literal["why", "precheck", "replay", "working_well", "screening"] = Field(
        description="why = find causes and the best fix; precheck = test a fix the user proposed; "
                    "replay = compare a late and an on-time child; working_well = what is going right; "
                    "screening = where to hold mobile developmental screening days.")
    question: str = Field(description="The user's question restated in one sentence.")
    agency_id: Optional[str] = Field(default=None, description="SYN-PARTC-* agency to focus on, if named.")
    proposal_fix_type: Optional[Literal["e_referral", "eval_slots", "vendor_credential", "clinic_e_referral"]] = None
    proposal_node: Optional[str] = Field(default=None, description="Provider id or its 3-digit suffix, e.g. '016'.")


class CaregiverNote(BaseModel):
    english: str = Field(description="Plain-English note with every step date and the 45-day deadline exactly as given.")
    spanish: str = Field(description="Plain-Spanish note with every step date and the 45-day deadline exactly as given.")


class FixProposal(BaseModel):
    fix_type: Literal["e_referral", "eval_slots", "vendor_credential", "clinic_e_referral"]
    node_id: str = Field(description="Provider id such as SYN-PROV-NY-012.")
    rationale: str = Field(description="One sentence on why this fix is worth testing.")


# ---------- helpers ----------

def _b():
    return get_backend()


def _as_dict(x: Any) -> dict:
    if isinstance(x, BaseModel):
        return x.model_dump()
    if isinstance(x, dict):
        return x
    if isinstance(x, str):
        try:
            v = json.loads(x)
            return v if isinstance(v, dict) else {"text": x}
        except json.JSONDecodeError:
            return {"text": x}
    return {}


def _question_text(node_input: Any) -> str:
    if isinstance(node_input, str):
        return node_input
    parts = getattr(node_input, "parts", None)
    if parts:
        return " ".join(p.text for p in parts if getattr(p, "text", None))
    return str(node_input or "")


def _normalise_plan(raw: dict, question: str) -> dict:
    b = _b()
    plan = {"intent": raw.get("intent") if raw.get("intent") in INTENTS else "why",
            "question": raw.get("question") or question,
            "agency_id": raw.get("agency_id"), "proposal": None}
    node, fix = raw.get("proposal_node"), raw.get("proposal_fix_type")
    if node:
        try:
            parsed = A.parse_proposal(b, A.resolve_node_id(b, node))
            plan["proposal"] = {"fix_type": fix if fix in FIX_TYPES else parsed["fix_type"],
                                "node_id": parsed["node_id"]}
        except (ValueError, TypeError):
            pass
    if plan["intent"] == "precheck" and not plan["proposal"]:
        plan["intent"] = "why"
    return plan


def _plan(ctx: Context) -> dict:
    return ctx.state.get("plan") or {"intent": "why", "question": "", "agency_id": None, "proposal": None}


# ---------- 1. planner ----------

def offline_plan(text: str) -> dict:
    b = _b()
    t = text.lower()
    raw: dict[str, Any] = {"question": text.strip()}
    if re.search(r"screening (day|season|event|van)|mobile screening|where\b.*\bscreen\b", t):
        raw["intent"] = "screening"
    elif re.search(r"replay|compare|side by side|same clinic|split", t):
        raw["intent"] = "replay"
        p = A.parse_proposal(b, t)
        if p:
            raw["proposal_node"], raw["proposal_fix_type"] = p["node_id"], p["fix_type"]
    elif re.search(r"working|going well|good news|what works|bright", t):
        raw["intent"] = "working_well"
    elif re.search(r"\b(fund|hire|add|buy|slot|credential|switch|budget|pre-?check|would)\b", t) and A.parse_proposal(b, t):
        raw["intent"] = "precheck"
        p = A.parse_proposal(b, t)
        raw["proposal_node"], raw["proposal_fix_type"] = p["node_id"], p["fix_type"]
        if "e-referral" in t or "e referral" in t or "electronic" in t:
            raw["proposal_fix_type"] = "clinic_e_referral" if p["fix_type"] == "clinic_e_referral" else "e_referral"
    else:
        raw["intent"] = "why"
    m = re.search(r"syn-partc-[a-z]{2}-\d+", t)
    if m:
        raw["agency_id"] = m.group(0).upper()
    else:
        raw["agency_id"] = match_agency(t)
    return raw


def match_agency(text: str) -> str | None:
    """Finds an agency by a distinctive word pair from its name, e.g. 'metro north'."""
    t = text.lower()
    for a in A.agency_rates(_b()):
        words = [w for w in re.findall(r"[a-z]+", a["name"].lower())
                 if w not in {"synthetic", "part", "c", "ei", "hub", "center", "bureau", "intake", "coordination", "ny"}]
        pairs = [" ".join(words[i:i + 2]) for i in range(len(words) - 1)]
        if any(p in t for p in pairs):
            return a["agency_id"]
    return None


def audit_planner(ctx: Context, node_input: Any):
    """Offline planner. Reads the question and picks the route."""
    q = _question_text(node_input)
    raw = offline_plan(q)
    if ctx.state.get("intent_hint") in INTENTS:
        raw["intent"] = ctx.state["intent_hint"]
    plan = _normalise_plan(raw, q)
    ctx.state["question"] = q
    ctx.state["plan"] = plan
    return {"summary": _plan_summary(plan), **plan}


def _plan_summary(plan: dict) -> str:
    s = {"why": "Find what is driving late cases and test fixes.",
         "precheck": "Test the proposed fix before money moves.",
         "replay": "Replay a late child next to an on-time child.",
         "working_well": "Find what is working and worth protecting.",
         "screening": "Choose screening days where a positive screen has a working pathway."}[plan["intent"]]
    if plan.get("proposal"):
        s += f" Proposal: {A.FIX_LABEL[plan['proposal']['fix_type']].lower()} at {A.short_id(plan['proposal']['node_id'])}."
    return s


def plan_router(ctx: Context, node_input: Any):
    """Gemini mode only: normalises the planner's structured output into state."""
    q = ctx.state.get("question") or ""
    raw = _as_dict(node_input)
    if ctx.state.get("intent_hint") in INTENTS:  # a card click fixes the route; the LLM still fills the details
        raw["intent"] = ctx.state["intent_hint"]
    plan = _normalise_plan(raw, q)
    ctx.state["plan"] = plan
    return {"summary": _plan_summary(plan), **plan}


# ---------- 2. parallel evidence ----------

def chain_tracer(ctx: Context, node_input: Any):
    plan = _plan(ctx)
    out = A.trace_breached_chains(_b(), agency_id=plan.get("agency_id"), limit=50)
    if plan.get("agency_id"):
        out["summary"] = f"{plan['agency_id']}: " + out["summary"]
    out["agency_id"] = plan.get("agency_id")
    ctx.state["trace_summary"] = out["summary"]
    return out


def flat_baseline(ctx: Context, node_input: Any):
    out = A.flat_baseline(_b())
    ctx.state["flat_baseline"] = out["top_by_waitlist"]
    return out


def context_agent(ctx: Context, node_input: Any):
    """Offline stand-in for the MCP-backed context agent."""
    out = A.network_context(_b())
    ctx.state["context_summary"] = out["summary"]
    return out


gather = JoinNode(name="gather")


def bottleneck_analyst(ctx: Context, node_input: Any):
    b = _b()
    out = A.classify_bottlenecks(b)
    plan = _plan(ctx)
    ctx.state["bottlenecks"] = {"causes": out["causes"], "symptoms": out["symptoms"]}
    ctx.state["attempts"] = []
    ctx.state["findings_brief"] = (out["summary"] + " Flat waitlist sort: "
                                   + _as_dict(node_input).get("flat_baseline", {}).get("summary", ""))
    route = {"why": "FIX", "precheck": "FIX", "replay": "REPLAY", "working_well": "WORKING",
             "screening": "SCREEN"}[plan["intent"]]
    slim = {k: v for k, v in out.items() if k != "nodes"}
    slim["nodes"] = [n for n in out["nodes"] if n["label_kind"] != "healthy"]
    return Event(output=slim, route=route)


# ---------- 3. fix loop ----------

def _next_candidate(ctx: Context) -> dict:
    """Deterministic proposer: user proposal first, else the fix a flat waitlist sort would fund,
    then e-referral at each upstream routing hub in order."""
    b = _b()
    plan, tried = _plan(ctx), {(a["fix_type"], a["node_id"]) for a in ctx.state.get("attempts", [])}
    cb = ctx.state.get("bottlenecks") or {}
    cands: list[tuple[str, str, str]] = []
    if plan.get("proposal"):
        p = plan["proposal"]
        cands.append((p["fix_type"], p["node_id"], "Testing the fix you proposed."))
    else:
        top = A.flat_baseline(b)["top_by_waitlist"][0]
        role_fix = A.parse_proposal(b, top["node_id"])
        cands.append((role_fix["fix_type"], top["node_id"],
                      f"A flat waitlist sort would fund {top['label']} first ({top['waitlist']} waiting), so test that."))
    for n in cb.get("causes", []):
        cands.append(("e_referral", n, f"{A.node_label(b, n)} is an upstream routing hub: short own wait, "
                                       "but the children it faxes onward bounce."))
    for fix, node, why in cands:
        if (fix, node) not in tried:
            return {"fix_type": fix, "node_id": node, "rationale": why}
    return {"fix_type": "e_referral", "node_id": cb.get("causes", ["SYN-PROV-NY-012"])[0], "rationale": "Fallback."}


def fix_proposer(ctx: Context, node_input: Any):
    out = _next_candidate(ctx)
    return {"summary": f"Propose: {A.FIX_LABEL[out['fix_type']].lower()} at {A.node_label(_b(), out['node_id'])}. "
                       + out["rationale"], **out}


def fix_simulator(ctx: Context, node_input: Any):
    b = _b()
    s = get_settings()
    prop = _as_dict(node_input)
    try:
        if prop.get("fix_type") not in FIX_TYPES:
            raise ValueError("bad fix type")
        prop["node_id"] = A.resolve_node_id(b, prop.get("node_id", ""))
    except (ValueError, TypeError):
        prop = _next_candidate(ctx)  # LLM returned something unusable; keep the loop honest
    sim = A.simulate_fix(b, prop["fix_type"], prop["node_id"])
    sim["rationale"] = prop.get("rationale", "")
    attempts = list(ctx.state.get("attempts", []))
    sim["attempt"] = len(attempts) + 1
    attempts.append({k: sim[k] for k in ("attempt", "fix_type", "fix_label", "node_id", "node_label", "cleared",
                                         "affected_late_chains", "child_days_removed", "verdict", "confounded")})
    ctx.state["attempts"] = attempts
    ctx.state["attempts_brief"] = "; ".join(
        f"try {a['attempt']}: {a['fix_type']} at {a['node_label']} cleared {a['cleared']} of "
        f"{a['affected_late_chains']} ({a['verdict']})" for a in attempts)
    done = sim["verdict"] == "fund_first" or len(attempts) >= s.max_fix_attempts
    if done:
        best = max(attempts, key=lambda a: (a["cleared"], a["child_days_removed"]))
        ctx.state["best_fix"] = best
        ctx.state["ladder"] = A.fix_ladder(b)
        sim["best_fix"] = best
        sim["summary"] += " Stop: " + ("fix found." if sim["verdict"] == "fund_first" else "attempt limit reached.")
    else:
        sim["summary"] += " Retry with another fix."
    return Event(output=sim, route="DONE" if done else "RETRY")


def equity_auditor(ctx: Context, node_input: Any):
    best = ctx.state.get("best_fix") or {}
    out = A.equity_audit(_b(), best.get("fix_type"), best.get("node_id"))
    ctx.state["equity"] = out
    return out


def approval_gate(ctx: Context, node_input: Any):
    best = ctx.state.get("best_fix") or {}
    ladder = ctx.state.get("ladder") or {}
    payload = {
        "recommended_fix": best,
        "attempts": ctx.state.get("attempts", []),
        "ladder": ladder.get("rungs", []),
        "equity": (ctx.state.get("equity") or {}).get("after_fix"),
        "options": {"approved": "bool", "rungs": "int, how many ladder rungs to approve (default 1)",
                    "note": "str, optional"},
    }
    return RequestInput(
        message=(f"Approve: {A.FIX_LABEL.get(best.get('fix_type'), 'fix').lower()} at {best.get('node_label', '')} "
                 f"({best.get('cleared', 0)} of {best.get('affected_late_chains', 0)} late children cleared, "
                 f"{best.get('child_days_removed', 0):g} child-days) and send the network patch to Track 1?"),
        payload=payload,
    )


def build_network_patch(ctx: Context, approved_by: str, rungs: int, note: str) -> dict:
    b = _b()
    s = get_settings()
    ladder = (ctx.state.get("ladder") or {}).get("rungs", [])
    chosen = [r for r in ladder[1:1 + max(rungs, 1)]]
    if not chosen and ctx.state.get("best_fix"):
        bf = ctx.state["best_fix"]
        chosen = [{"node_id": bf["node_id"], "fix_type": bf["fix_type"], "cleared": bf["cleared"],
                   "child_days_removed": bf["child_days_removed"], "on_time_share": None}]
    fixed = {r["node_id"] for r in chosen}
    edges = [e for e in A.bounce_risk_edges(b)["edges"] if e["risk"] in ("high", "medium")]
    for e in edges:  # an approved e-referral switch retires that coordinator's fax edge
        e["retired_by_patch"] = e["from_id"] in fixed and e["channel"] == A.FAX
    return {
        "patch_id": "patch-" + uuid.uuid4().hex[:8],
        "state": s.state, "created_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "approved_by": approved_by, "note": note,
        "fixes": [{"fix_type": r.get("fix_type", "e_referral"), "node_id": r["node_id"],
                   "node_label": A.node_label(b, r["node_id"]), "expected_cleared": r.get("cleared"),
                   "expected_child_days_removed": r.get("child_days_removed"),
                   "expected_on_time_share": r.get("on_time_share")} for r in chosen],
        "bounce_risk_edges": edges,
        "rules_for_track1": [
            "Do not route a new child along an edge with risk 'high' unless retired_by_patch is true.",
            "Treat each fixed coordinator as sending by ehr_electronic_portal.",
            "audit_* columns stay post-output only.",
        ],
        "provenance": A.PROVENANCE,
    }


async def handoff_to_track1(ctx: Context, node_input: Any):
    resp = _as_dict(node_input)
    if not resp.get("approved"):
        ctx.state["network_patch"] = None
        return {"summary": "Not approved. Nothing was sent to Track 1.", "approved": False, "note": resp.get("note", "")}
    patch = build_network_patch(ctx, resp.get("approved_by", "quality_lead"), int(resp.get("rungs", 1) or 1),
                                resp.get("note", ""))
    PATCH_STORE[patch["state"]] = patch
    ctx.state["network_patch"] = patch
    delivered, track1 = "stored for Track 1 to fetch", None
    url = get_settings().track1_cohort_url
    if url:
        try:
            import httpx
            async with httpx.AsyncClient(timeout=30) as client:
                r = await client.post(url, json=patch)
            track1 = {"status_code": r.status_code, "body": r.json() if "json" in r.headers.get("content-type", "") else r.text[:500]}
            delivered = f"posted to Track 1 ({r.status_code})"
        except Exception as e:  # Track 1 down must not lose the approval
            track1 = {"error": str(e)[:300]}
            delivered = "stored; Track 1 call failed"
    return {"summary": f"Approved {len(patch['fixes'])} fix(es); network patch {patch['patch_id']} {delivered}.",
            "approved": True, "patch": patch, "track1_response": track1}


# ---------- 4. other routes ----------

def replay_builder(ctx: Context, node_input: Any):
    plan = _plan(ctx)
    coord = plan["proposal"]["node_id"] if plan.get("proposal") else None
    try:
        out = A.replay_pair(_b(), coord)
    except ValueError:
        out = A.replay_pair(_b())
    ctx.state["replay"] = {k: out.get(k) for k in ("summary", "split_explanation")}
    return out


def working_well_finder(ctx: Context, node_input: Any):
    out = A.working_well(_b())
    ctx.state["working_well_summary"] = out["summary"]
    return out


def screening_planner(ctx: Context, node_input: Any):
    asked = re.search(r"(\d+)\s+(?:mobile\s+)?(?:screening\s+)?days?\b", str(ctx.state.get("question", "")).lower())
    out = S.compare_screening(_b(), n_days=min(max(int(asked.group(1)), 1), 100) if asked else 5)
    ctx.state["screening"] = out
    # Written by code, not the LLM brief writer, which invented figures for this route.
    ctx.state["brief"] = (f"{out['summary']} {_screening_line(out)} The fix figures are simulated; "
                          "provider and referral data are synthetic.")
    return out


# ---------- 5. pathway, travel guardrail and caregiver note ----------

def _note_coordinator(ctx: Context) -> str | None:
    """The coordinator whose route the note follows: the approved/best fix, else the user's node, else the top cause."""
    b = _b()
    roles = b.providers().set_index("provider_id")["node_role"]
    plan = _plan(ctx)
    for cand in ((ctx.state.get("best_fix") or {}).get("node_id"), (plan.get("proposal") or {}).get("node_id")):
        if cand and roles.get(cand) == P.COORD:
            return cand
    return None


def pathway_builder(ctx: Context, node_input: Any):
    b = _b()
    facts = P.caregiver_facts(b, coordinator_id=_note_coordinator(ctx), referral_date=ctx.state.get("referral_date"))
    breach = P.trace_path(b, facts["chain_id"])
    late_child = breach if not breach["within_clock"] else None
    route = {"coordinator_id": facts["coordinator_id"], "eval_hub_id": facts["eval_hub_id"], "trace": facts["route_trace"],
             "route_choice": facts["route_choice"],
             "fix_route_trace": facts["fix_route"]["trace"] if facts.get("fix_route") else None}
    paths = {"summary": ((f"Traced breach {breach['chain_id']}: {breach['text']} " if late_child else "")
                         + f"Compliant route for this child: {facts['route_trace']['text']}"),
             "coordinator_id": facts["coordinator_id"], "breached": late_child, "compliant": route}
    trc = facts["travel"]
    travel_line = (f"Travel check for {facts['chain_id']} ({trc['county']}, {trc['no_vehicle_rate']:g}% of households "
                   f"without a car): {facts['route_choice']}")
    ctx.state["traced_paths"] = paths
    ctx.state["pathway_brief"] = paths["summary"]
    ctx.state["travel_brief"] = travel_line
    ctx.state["caregiver_facts_obj"] = facts
    ctx.state["caregiver_facts"] = P.facts_for_prompt(facts)
    return {"summary": paths["summary"] + " " + travel_line, "breached": paths["breached"],
            "compliant": paths["compliant"], "child": {k: facts[k] for k in ("chain_id", "tract", "county", "route",
                                                                           "route_choice")},
            "travel": trc}


def _store_note(ctx: Context, out: dict) -> dict:
    ctx.state["caregiver_note"] = {k: out[k] for k in ("source", "checks_failed", "note")} | {
        "chain_id": out["facts"]["chain_id"], "referral_date": out["facts"]["referral_date"],
        "deadline": out["facts"]["deadline"], "route": out["facts"]["route"],
        "steps": [{k: s[k] for k in ("step", "provider_label", "title_en", "target_date", "day")}
                  for s in out["facts"]["steps"]]}
    ctx.state["caregiver_brief"] = (f"Caregiver note in English and Spanish ({out['source']}): "
                                    + "; ".join(f"step {s['step']} {s['title_en'].lower()} by {s['target_date']}"
                                                for s in out["facts"]["steps"])
                                    + f"; 45-day deadline {out['facts']['deadline']}.")
    return {"summary": out["summary"], **ctx.state["caregiver_note"]}


def caregiver_note_writer(ctx: Context, node_input: Any):
    """Offline note writer: the deterministic English and Spanish template."""
    return _store_note(ctx, P.finalise_note(ctx.state["caregiver_facts_obj"], None, tried_llm=False))


def caregiver_note_check(ctx: Context, node_input: Any):
    """Gemini mode: keeps the LLM note only if every step date and the deadline survived; else the template."""
    raw = _as_dict(node_input)
    if not raw.get("english"):
        raw = _as_dict(ctx.state.get("caregiver_note_raw"))
    return _store_note(ctx, P.finalise_note(ctx.state["caregiver_facts_obj"], raw, tried_llm=True))


# ---------- 6. brief ----------

def _screening_line(s: dict) -> str:
    picks = "; ".join(f"{x['county']} tract {x['tract']} ({x['status'].replace('_', ' ')})"
                      for x in s["today"]["selected"])
    return f"Screen now: {picks or 'no tract qualifies'}."


def _brief_inputs(ctx: Context) -> str:
    st = ctx.state
    parts = [f"Question: {st.get('question', '')}", f"Findings: {st.get('findings_brief', '')}"]
    if st.get("attempts_brief"):
        parts.append(f"Fix tests: {st['attempts_brief']}")
    if st.get("ladder"):
        parts.append(f"Ladder: {st['ladder']['summary']}")
    if st.get("equity"):
        parts.append(f"Equity: {st['equity']['summary']}")
    if "network_patch" in st:
        p = st.get("network_patch")
        parts.append(f"Approval: {'approved, patch ' + p['patch_id'] if p else 'not approved'}")
    if st.get("replay"):
        parts.append(f"Replay: {st['replay']['summary']} {st['replay']['split_explanation']}")
    if st.get("working_well_summary"):
        parts.append(f"Working well: {st['working_well_summary']}")
    if st.get("pathway_brief"):
        parts.append(f"Traced paths: {st['pathway_brief']}")
    if st.get("travel_brief"):
        parts.append(f"Travel guardrail: {st['travel_brief']}")
    if st.get("caregiver_brief"):
        parts.append(st["caregiver_brief"])
    return "\n".join(parts)


def brief_prep(ctx: Context, node_input: Any):
    ctx.state["brief_inputs"] = _brief_inputs(ctx)
    return ctx.state["brief_inputs"]


def brief_writer(ctx: Context, node_input: Any):
    """Offline brief: a fixed template over the same inputs the Gemini brief writer gets."""
    st = ctx.state
    lines = ["Network audit brief (synthetic provider and referral data)."]
    if st.get("findings_brief"):
        lines.append(st["findings_brief"])
    if st.get("attempts_brief"):
        lines.append("Fixes tested: " + st["attempts_brief"] + ".")
    if st.get("ladder"):
        lines.append(st["ladder"]["summary"])
    if st.get("equity"):
        lines.append(st["equity"]["summary"] + " Offer tele-assessment and transport support for long trips.")
    if "network_patch" in st:
        p = st.get("network_patch")
        lines.append(f"Approved and sent to Track 1 as {p['patch_id']}." if p else "Not approved; nothing sent.")
    if st.get("replay"):
        lines.append(st["replay"]["summary"] + " " + st["replay"]["split_explanation"])
    if st.get("working_well_summary"):
        lines.append(st["working_well_summary"])
    if st.get("pathway_brief"):
        lines.append(st["pathway_brief"])
    if st.get("travel_brief"):
        lines.append(st["travel_brief"])
    if st.get("caregiver_brief"):
        lines.append(st["caregiver_brief"])
    text = " ".join(lines)
    st["brief"] = text
    return {"summary": text, "brief": text}


def _hop_table(trace: dict) -> list[str]:
    rows = ["| Hop | From | To | Channel | Wait (days) | Day on clock | Days left of 45 |",
            "|---|---|---|---|---|---|---|"]
    for h in trace["hops"]:
        rows.append(f"| {h['hop']} | {h['from_label']} | {h['to_label']} | {h['channel_label']} | {h['days']:g} | "
                    f"{h['cumulative_days']:g} | {h['days_left_on_clock']:g} |")
    return rows


def assemble_brief(st: Any) -> str:
    """The 45-Day Pathway & Bottleneck Brief as Markdown: summary, traced paths, intervention, equity, caregiver note."""
    brief = st.get("brief")
    if isinstance(brief, dict):
        brief = brief.get("brief") or brief.get("summary")
    out = ["# 45-Day Pathway & Bottleneck Brief", "", str(brief or ""), ""]
    paths = st.get("traced_paths") or {}
    if paths.get("breached"):
        t = paths["breached"]
        out += [f"## Traced breach: {t['chain_id']} ({t['total_days']:g} days, {t['days_over']:g} past day "
                f"{t['clock_days']}, breached at hop {t['breached_at_hop']})", ""] + _hop_table(t) + [""]
    if paths.get("compliant"):
        t = paths["compliant"]["trace"]
        out += [f"## Compliant pathway: {t['total_days']:g} days ({t['days_under']:g} inside day {t['clock_days']})",
                ""] + _hop_table(t) + ["", paths["compliant"].get("route_choice", ""), ""]
        if paths["compliant"].get("fix_route_trace"):
            out += ["Route through the fixed coordinator, for children who live near its hub: "
                    + paths["compliant"]["fix_route_trace"]["text"], ""]
    if st.get("best_fix"):
        bf = st["best_fix"]
        out += ["## Hub intervention", f"{A.FIX_LABEL.get(bf['fix_type'], bf['fix_type'])} at {bf['node_label']}: "
                f"{bf['cleared']} of {bf['affected_late_chains']} late children cleared, "
                f"{bf['child_days_removed']:g} child-days past day 45 removed.", ""]
    eq = st.get("equity")
    if eq or st.get("travel_brief"):
        out += ["## Equity audit and travel guardrail"]
        if eq:
            out.append(eq["summary"])
        if st.get("travel_brief"):
            out.append(st["travel_brief"])
        out.append("")
    sc = st.get("screening")
    if sc:
        out += ["## Screening-day plan", sc["summary"], "",
                "| Tract | County | Status | Need | Route | Days |", "|---|---|---|---|---|---|"]
        out += [f"| {x['tract']} | {x['county']} | {x['status'].replace('_', ' ')} | {x['need_score']:g} | "
                f"{x['route']} | {x['route_days']:g} |" for x in sc["today"]["selected"]]
        out += [""] + [f"- {a}" for a in sc["today"]["assumptions"]] + [""]
    note = st.get("caregiver_note")
    if note:
        out += [f"## Caregiver action note ({note['source']})", "", "### English", "", note["note"]["english"], "",
                "### Español", "", note["note"]["spanish"], ""]
    out.append("_" + A.PROVENANCE + "_")
    return "\n".join(out)


def brief_assembler(ctx: Context, node_input: Any):
    doc = assemble_brief(ctx.state)
    ctx.state["brief_document"] = doc
    what = "the screening-day plan" if ctx.state.get("screening") else "traced paths, equity and the caregiver note"
    return {"summary": f"Assembled the 45-Day Pathway & Bottleneck Brief with {what}.",
            "brief_document": doc}


# ---------- 7. Gemini nodes ----------

def _gemini_nodes(model: Any = None) -> dict:
    from google.adk.agents import LlmAgent

    s = get_settings()
    model = model or s.model
    planner = LlmAgent(
        name="audit_planner", model=model, output_schema=AuditPlan, output_key="plan_raw",
        instruction=(
            "You plan a Part C network audit for a regional quality lead. Classify the question into one intent. "
            "If the user proposes spending on a specific provider (for example 'fund an evaluator at hub 016'), "
            "use intent precheck and fill proposal_node and proposal_fix_type: eval_slots for an eval hub, "
            "e_referral for a coordinator, vendor_credential for a therapy vendor, clinic_e_referral for a clinic. "
            "Return JSON only."),
    )
    context = LlmAgent(
        name="context_llm", model=model, tools=T.context_tools(),
        instruction=(
            f"You gather network context for the audit in state {s.state}. Use the BigQuery tools read-only on project {s.project}, dataset "
            f"{s.dataset}: agency 45-day rates (idea_part_c_agency_performance), provider waitlists and bilingual flags "
            "(pediatric_and_ei_provider_directory). Note that limited_english_rate is 0 in every tract and must not be used, "
            "and that NSCH rows are statewide strata. Reply in at most 5 sentences with numbers. "
            f"Always pass projectId='{s.project}' to every BigQuery tool call; do not call list_dataset_ids or guess other projects."),
    )
    proposer = LlmAgent(
        name="fix_proposer", model=model, output_schema=FixProposal,
        instruction=(
            "You propose ONE fix to simulate next. Findings: {findings_brief}\nUser plan: {plan}\n"
            "Earlier tries: {attempts_brief?}\n"
            "Rules: if the user proposed a fix and it has not been tried, propose it. Otherwise, if nothing has been "
            "tried, test the fix a flat waitlist sort would fund (eval_slots at the hub with the longest waitlist) so "
            "the brief can show whether it works. After that, propose e_referral at an upstream routing hub "
            "(a coordinator) not yet tried. Never repeat a try. Return JSON only."),
    )
    brief = LlmAgent(
        name="brief_writer", model=model, output_key="brief",
        instruction=(
            "Write a 120-word brief for a regional Part C quality lead from these results:\n{brief_inputs}\n"
            "Lead with the recommendation and its effect in children cleared and child-days. Say why the obvious "
            "fix fails if it was tested. Name the traced breach path and the compliant route hop by hop with the "
            "day count against 45. Mention the equity and travel follow-up and that a caregiver note is ready. "
            "Plain sentences, no bullet points, no jargon. Say the provider and referral data are synthetic."),
    )
    note = LlmAgent(
        name="caregiver_note_writer", model=model, output_schema=CaregiverNote, output_key="caregiver_note_raw",
        instruction=P.CAREGIVER_INSTRUCTION + "{caregiver_facts}\nReturn JSON only.",
    )
    return {"planner": planner, "context": make_context_node(context), "proposer": proposer, "brief": brief,
            "note": note}


def make_context_node(llm_agent):
    """Runs the MCP-backed context LLM with a time limit, falling back to direct reads.

    The node keeps the name context_agent, so the UI and events are unchanged; the LLM's
    tool calls stream under it.
    """

    async def context_agent(ctx: Context, node_input: Any):
        limit = get_settings().context_timeout_s
        try:
            async with asyncio.timeout(limit):
                text = await ctx.run_node(llm_agent, node_input)
            text = text if isinstance(text, str) else json.dumps(_as_dict(text))[:1500]
            ctx.state["context_summary"] = text
            return {"summary": text, "source": "gemini"}
        except Exception as e:  # includes TimeoutError: a slow MCP server must not stall the audit
            log.warning("context_llm failed or timed out after %ss: %s: %s", limit, type(e).__name__, e)
            out = A.network_context(_b())
            out["summary"] = f"Context agent did not finish within {limit:g}s; used direct reads. " + out["summary"]
            out["source"] = "fallback"
            out["fallback_reason"] = type(e).__name__
            ctx.state["context_summary"] = out["summary"]
            return out

    return node(context_agent, rerun_on_resume=True)


# ---------- 7. build ----------

def build_workflow(llm_mode: str | None = None, model: Any = None) -> Workflow:
    """model: a Gemini model name, or any ADK BaseLlm (tests pass a fake)."""
    mode = llm_mode or get_settings().llm_mode
    if mode == "gemini":
        g = _gemini_nodes(model)

        def capture_question(ctx: Context, node_input: Any):
            q = _question_text(node_input)
            ctx.state["question"] = q
            return q

        head = [("START", capture_question), (capture_question, g["planner"]), (g["planner"], plan_router)]
        planner_out, ctx_node, proposer, brief_node = plan_router, g["context"], g["proposer"], g["brief"]
        note_edges = [(pathway_builder, g["note"]), (g["note"], caregiver_note_check), (caregiver_note_check, brief_prep)]
    else:
        head = [("START", audit_planner)]
        planner_out, ctx_node, proposer, brief_node = audit_planner, context_agent, fix_proposer, brief_writer
        note_edges = [(pathway_builder, caregiver_note_writer), (caregiver_note_writer, brief_prep)]
    brief_edges = [(brief_prep, brief_node), (brief_node, brief_assembler)]

    edges = head + [
        (planner_out, chain_tracer), (planner_out, flat_baseline), (planner_out, ctx_node),
        (chain_tracer, gather), (flat_baseline, gather), (ctx_node, gather),
        (gather, bottleneck_analyst),
        (bottleneck_analyst, {"FIX": proposer, "REPLAY": replay_builder, "WORKING": working_well_finder,
                              "SCREEN": screening_planner}),
        (screening_planner, brief_assembler),
        (proposer, fix_simulator),
        (fix_simulator, {"RETRY": proposer, "DONE": equity_auditor}),
        (equity_auditor, approval_gate),
        (approval_gate, handoff_to_track1),
        (handoff_to_track1, pathway_builder),
        (replay_builder, pathway_builder),
        (working_well_finder, pathway_builder),
    ] + note_edges + brief_edges
    return Workflow(name="network_audit", edges=edges)


# Static description of the graph for the UI's "agents at work" panel.
NODE_INFO = [
    {"id": "audit_planner", "kind": "llm", "title": "Audit planner",
     "does": "Reads the question and picks a route: why, precheck, replay or working_well."},
    {"id": "chain_tracer", "kind": "tool", "title": "Chain tracer",
     "does": "ISO GQL traversal of ReferralGraph, 2 to 4 hops per case_chain_id; finds breached chains."},
    {"id": "flat_baseline", "kind": "tool", "title": "Flat baseline",
     "does": "Ranks nodes by waitlist, the way a dashboard would, to show what it gets wrong."},
    {"id": "context_agent", "kind": "llm+mcp", "title": "Context agent",
     "does": "Reads agency rates and provider facts through the BigQuery MCP server; checks data traps."},
    {"id": "gather", "kind": "join", "title": "Gather", "does": "Waits for the three parallel agents."},
    {"id": "bottleneck_analyst", "kind": "tool", "title": "Bottleneck analyst",
     "does": "Separates upstream routing hubs (causes) from downstream queues (symptoms)."},
    {"id": "fix_proposer", "kind": "llm", "title": "Fix proposer",
     "does": "Proposes one fix to test; on retry proposes a different one."},
    {"id": "fix_simulator", "kind": "tool", "title": "Fix simulator",
     "does": "Replays late chains with the fix; loops back if it does not clear the clock (max 3)."},
    {"id": "equity_auditor", "kind": "tool", "title": "Equity auditor",
     "does": "Joins audit_* shares and travel distance after the recommendation exists."},
    {"id": "approval_gate", "kind": "human", "title": "Your approval",
     "does": "Pauses the run until the quality lead approves or declines."},
    {"id": "handoff_to_track1", "kind": "tool", "title": "Handoff to Track 1",
     "does": "Builds the network patch and bounce-risk edges and sends them to the cohort optimizer."},
    {"id": "replay_builder", "kind": "tool", "title": "Replay builder",
     "does": "Finds a late and an on-time child from the same clinic and coordinator."},
    {"id": "working_well_finder", "kind": "tool", "title": "Working-well finder",
     "does": "Finds routes and capacity that work and should be protected."},
    {"id": "screening_planner", "kind": "tool", "title": "Screening planner",
     "does": "Picks screening days only where referrals can finish inside 45 days; compares with hub fixes."},
    {"id": "pathway_builder", "kind": "tool", "title": "Pathway builder",
     "does": "Traces the breached path and the <=45-day route hop by hop; runs the zero-vehicle travel guardrail."},
    {"id": "caregiver_note_writer", "kind": "llm", "title": "Caregiver note writer",
     "does": "Writes the family's next steps with target dates in English and Spanish; dates are checked, "
             "template fallback."},
    {"id": "brief_prep", "kind": "tool", "title": "Brief prep", "does": "Collects results for the brief."},
    {"id": "brief_writer", "kind": "llm", "title": "Brief writer", "does": "Writes the plain-language brief."},
    {"id": "brief_assembler", "kind": "tool", "title": "Brief assembler",
     "does": "Builds the 45-Day Pathway & Bottleneck Brief: traced paths, fix, equity, caregiver note."},
]
NODE_EDGES = [
    ["audit_planner", "chain_tracer", None], ["audit_planner", "flat_baseline", None],
    ["audit_planner", "context_agent", None],
    ["chain_tracer", "gather", None], ["flat_baseline", "gather", None], ["context_agent", "gather", None],
    ["gather", "bottleneck_analyst", None],
    ["bottleneck_analyst", "fix_proposer", "FIX"], ["bottleneck_analyst", "replay_builder", "REPLAY"],
    ["bottleneck_analyst", "working_well_finder", "WORKING"],
    ["bottleneck_analyst", "screening_planner", "SCREEN"], ["screening_planner", "brief_assembler", None],
    ["fix_proposer", "fix_simulator", None],
    ["fix_simulator", "fix_proposer", "RETRY"], ["fix_simulator", "equity_auditor", "DONE"],
    ["equity_auditor", "approval_gate", None], ["approval_gate", "handoff_to_track1", None],
    ["handoff_to_track1", "pathway_builder", None], ["replay_builder", "pathway_builder", None],
    ["working_well_finder", "pathway_builder", None], ["pathway_builder", "caregiver_note_writer", None],
    ["caregiver_note_writer", "brief_prep", None], ["brief_prep", "brief_writer", None],
    ["brief_writer", "brief_assembler", None],
]
