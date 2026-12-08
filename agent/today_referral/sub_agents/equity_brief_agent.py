"""Specialist Agent: Post-Output Equity Auditor (`gemini-2.5-flash`)."""

from __future__ import annotations

from google.adk.agents import LlmAgent

from ..config import FAST_MODEL
from ..prompts import build_equity_brief_instruction
from ..tools import run_post_routing_equity_audit


def build_equity_and_caregiver_brief_agent(mode: str = "unified") -> LlmAgent:
    return LlmAgent(
        name="equity_audit_agent",
        model=FAST_MODEL,
        description=(
            "Internal specialist: runs the Post-Output Equity Audit joining audit_* demographic "
            "shares strictly after routing decisions are finalized."
        ),
        instruction=build_equity_brief_instruction(mode),
        tools=[run_post_routing_equity_audit],
    )
