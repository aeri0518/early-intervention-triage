"""Specialist Agent: BigQuery ML + SciPy MILP Priority Optimizer & Alert Enforcer (`gemini-2.5-flash`)."""

from __future__ import annotations

from google.adk.agents import LlmAgent

from ..config import FAST_MODEL
from ..prompts import build_ml_optimizer_instruction
from ..tools import (
    get_ml_model_validation_summary,
    get_optimized_child_detail_tool,
    run_ml_milp_triage_tool,
)


def build_ml_priority_optimizer_agent(mode: str = "unified") -> LlmAgent:
    return LlmAgent(
        name="ml_priority_optimizer_agent",
        model=FAST_MODEL,
        description=(
            "Internal specialist: runs BigQuery ML wait/drop-off predictions + SciPy MILP slot "
            "optimization for 1 or 100 children, retrieves cached per-child drill-down results "
            "with per-child caregiver notes, and enforces Alert #1 and Alert #2 guardrails."
        ),
        instruction=build_ml_optimizer_instruction(mode),
        tools=[
            run_ml_milp_triage_tool,
            get_optimized_child_detail_tool,
            get_ml_model_validation_summary,
        ],
    )
