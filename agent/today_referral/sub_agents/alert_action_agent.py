"""Specialist Agent: Alert Action & Escalation Playbook Advisor (`gemini-2.5-pro`)."""

from __future__ import annotations

from google.adk.agents import LlmAgent

from ..config import REASONING_MODEL
from ..prompts import build_alert_action_instruction
from ..tools import build_alert_action_plan_tool, simulate_hub_fax_to_ehr_fix_gql


def build_alert_action_advisor_agent() -> LlmAgent:
    return LlmAgent(
        name="alert_action_advisor_agent",
        model=REASONING_MODEL,
        description=(
            "Internal specialist: whenever Alert #1 (imminent 45-day breach) or Alert #2 "
            "(no local compliant path within travel cutoff) triggers, generates concrete, "
            "time-bound coordinator actions (NYS Arena Eval, Interim IFSP, Part B CPSE transition, "
            "Tele-Assessment/Mobile Eval, NY Medicaid MAS NEMT voucher, and regional hub fix)."
        ),
        instruction=build_alert_action_instruction(),
        tools=[build_alert_action_plan_tool, simulate_hub_fax_to_ehr_fix_gql],
    )
