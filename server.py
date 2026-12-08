"""Cloud Run & Local Server hosting BOTH `adk web` AND Frontend Colleague CORS APIs.

Every triage request executes through the 6-agent Google ADK `InMemoryRunner`
(`case_manager_coordinator` -> `intake` -> `graph` -> `ml_optimizer` -> `equity_brief`),
returning both the multi-agent trace/Markdown brief and structured `session.state` JSON.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

from fastapi import HTTPException
from google.adk.cli.fast_api import get_fast_api_app
from google.adk.runners import InMemoryRunner
from google.genai import types
from pydantic import BaseModel, Field

from agent.today_referral.agent import build_root_agent
from agent.today_referral.config import (
    COHORT_JSON_PATH,
    DATASET,
    FAST_MODEL,
    GRAPH_NAME,
    PROJECT_ID,
    REASONING_MODEL,
    REPO_ROOT,
    STATE_CODE,
)
from agent.today_referral.mcp_toolsets import get_mcp_status
from agent.today_referral.tools import (
    check_referral_graph_exists,
    fetch_latest_referral_queue,
    get_last_routing_decisions,
    get_ml_model_validation_summary,
    get_optimized_child_detail_tool,
)

app = get_fast_api_app(
    agents_dir=str(REPO_ROOT / "agent"),
    web=True,
    allow_origins=["*"],
    session_service_uri="memory://",
    auto_create_session=True,
)


class SingleChildTriageRequest(BaseModel):
    child_age_months: int = Field(default=22, ge=0, le=35)
    child_home_tract_geoid: str = Field(default="36005005100")
    primary_home_language: str = Field(default="Spanish")
    medicaid_enrolled: bool = Field(default=True)
    has_household_vehicle: bool = Field(default=False)
    concern_domain: str = Field(default="Expressive Speech/Language")
    days_elapsed_since_referral: int = Field(default=6, ge=0, le=44)
    origin_clinic_id: str = Field(default="")
    prior_eval_completed: bool = Field(default=False)


class CohortTriageRequest(BaseModel):
    limit: int = Field(default=100, ge=1, le=100)
    filter_county: str = Field(default="")
    only_spanish: bool = Field(default=False)


async def _execute_adk_prompt(prompt: str) -> dict[str, Any]:
    """Runs a prompt through a fresh multi-agent ADK InMemoryRunner and captures events + state."""
    runner = InMemoryRunner(agent=build_root_agent(), app_name="ny_ei_case_manager")
    user_id = "coordinator"
    session_id = f"sess-{uuid.uuid4().hex[:10]}"
    await runner.session_service.create_session(
        app_name="ny_ei_case_manager", user_id=user_id, session_id=session_id
    )

    msg = types.Content(role="user", parts=[types.Part.from_text(text=prompt)])
    agent_events: list[dict[str, Any]] = []
    final_text = ""

    async for event in runner.run_async(
        user_id=user_id, session_id=session_id, new_message=msg
    ):
        text_parts = []
        tool_calls = []
        if event.content and event.content.parts:
            for pt in event.content.parts:
                if pt.text:
                    text_parts.append(pt.text)
                if pt.function_call:
                    tool_calls.append(pt.function_call.name)
        joined_text = "\n".join(text_parts).strip()
        if joined_text or tool_calls:
            agent_events.append(
                {
                    "author_agent": event.author,
                    "tool_calls": tool_calls,
                    "text_preview": joined_text[:600] if joined_text else "",
                }
            )
        if joined_text:
            final_text = joined_text

    final_session = await runner.session_service.get_session(
        app_name="ny_ei_case_manager", user_id=user_id, session_id=session_id
    )
    state_dict = dict(final_session.state) if final_session else {}

    routing_data = state_dict.get("routing_decisions_data") or get_last_routing_decisions()

    return {
        "session_id": session_id,
        "agents_invoked": list(dict.fromkeys(e["author_agent"] for e in agent_events)),
        "agent_trace": agent_events,
        "final_markdown_brief": state_dict.get("final_brief", final_text),
        "structured_state": {
            "intake_context_data": state_dict.get("intake_context_data"),
            "graph_analysis_data": state_dict.get("graph_analysis_data"),
            "routing_decisions_data": routing_data,
            "equity_audit_data": state_dict.get("equity_audit_data"),
        },
    }


@app.get("/healthz", tags=["Frontend & Ops Integration"])
def healthcheck() -> dict[str, Any]:
    return {
        "status": "ok",
        "project_id": PROJECT_ID,
        "dataset": DATASET,
        "state": STATE_CODE,
        "property_graph_name": GRAPH_NAME,
        "referral_graph_live_in_bigquery": check_referral_graph_exists(),
        "models": {
            "fast_routing_and_mcp_tier": FAST_MODEL,
            "reasoning_equity_and_brief_tier": REASONING_MODEL,
        },
        "mcp_servers": get_mcp_status(),
        "stage1_ml_validation": get_ml_model_validation_summary()["wait_days_5fold_cv_comparison"],
    }


@app.get("/api/queue/latest", tags=["Frontend & Ops Integration"])
@app.get("/api/cohort/ny-100", tags=["Frontend & Ops Integration"])
def get_latest_daily_referral_queue(
    limit: int = 100, filter_county: str = "", only_spanish: bool = False
) -> dict[str, Any]:
    """Automatically pulls the latest `run_date` partition from BigQuery `active_child_referrals_queue`."""
    rows, latest_run_date, source = fetch_latest_referral_queue(
        limit=limit, filter_county=filter_county, only_spanish=only_spanish
    )
    return {
        "latest_run_date": latest_run_date,
        "data_source": source,
        "state_code": STATE_CODE,
        "count": len(rows),
        "children": rows,
    }


@app.get("/api/cohort/result/{child_id}", tags=["Frontend & Ops Integration"])
def get_optimized_child_detail_api(child_id: str) -> dict[str, Any]:
    """Instant drill-down when user clicks a specific child after cohort optimization (or directly).

    Returns that child's `child_profile` (on top), `recommended_pathway` (below),
    Alert #1/#2 guardrails, naive route comparison, and personalized per-child `caregiver_action_note`.
    """
    detail = get_optimized_child_detail_tool(child_id=child_id)
    if detail.get("error"):
        raise HTTPException(status_code=404, detail=detail["error"])
    return detail


@app.post("/api/agent/triage-child/{child_id}", tags=["Multi-Agent Triage Runner"])
async def triage_selected_child_by_id(child_id: str) -> dict[str, Any]:
    """Frontend click handler: runs the ADK agent for one selected `child_id` from today's latest BigQuery partition."""
    prompt = (
        f"Show the child profile overview on top, followed by the optimized <=45-day referral "
        f"pathway, Alert #1/#2 guardrails, naive bounce comparison, and personalized bilingual "
        f"English/Spanish caregiver action note for child_id '{child_id}'."
    )
    return await _execute_adk_prompt(prompt)


@app.post("/api/agent/triage-single", tags=["Multi-Agent Triage Runner"])
async def triage_single_via_adk(req: SingleChildTriageRequest) -> dict[str, Any]:
    veh_txt = "has household vehicle" if req.has_household_vehicle else "no household vehicle"
    med_txt = "Medicaid enrolled" if req.medicaid_enrolled else "commercial insurance"
    eval_txt = (
        ", prior multidisciplinary evaluation already completed"
        if req.prior_eval_completed
        else ""
    )
    clinic_txt = f", origin clinic {req.origin_clinic_id}" if req.origin_clinic_id else ""
    prompt = (
        f"Triage single child referral: {req.child_age_months}-month-old in NY Census tract "
        f"{req.child_home_tract_geoid}, {req.primary_home_language}-speaking home, {med_txt}, "
        f"{veh_txt}, concern domain '{req.concern_domain}', {req.days_elapsed_since_referral} "
        f"days elapsed since referral{clinic_txt}{eval_txt}."
    )
    return await _execute_adk_prompt(prompt)


@app.post("/api/agent/triage-cohort", tags=["Multi-Agent Triage Runner"])
async def triage_cohort_via_adk(req: CohortTriageRequest) -> dict[str, Any]:
    filters = []
    if req.filter_county:
        filters.append(f"filtered to county '{req.filter_county}'")
    if req.only_spanish:
        filters.append("only Spanish-speaking households")
    f_str = (" (" + ", ".join(filters) + ")") if filters else ""
    prompt = (
        f"Run batch cohort triage optimization on the NY active intake queue "
        f"for limit={req.limit} children{f_str}. Prioritize urgent 45-day clock and "
        f"36-month aging-out cases, surface all Alert #1 and Alert #2 cases with exact "
        f"barriers and workarounds, and run the Post-Output Equity Audit."
    )
    return await _execute_adk_prompt(prompt)
