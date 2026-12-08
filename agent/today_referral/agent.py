"""Root ADK Multi-Agent System for NY IDEA Part C Early Intervention Triage (Track 1).

Uses ADK `AgentTool` orchestration so all 4 specialist sub-agents execute behind the scenes
(fast `gemini-2.5-flash` tool-calling tier) while ONLY `case_manager_coordinator` (`root_agent`,
`gemini-2.5-pro` reasoning & bilingual communications tier) produces ONE clean, focused Track 1
output for the user:
  1. Recommended <=45-day pathway(s) (vs. naive 68-75d paper-fax bounce route + Alert #1/#2)
  2. Plain-language caregiver action note (English & Español with step-by-step calendar dates)
  3. Concise Post-Output Equity Audit & 100% [Synthetic] provenance footnote
"""

from __future__ import annotations

from google.adk.agents import LlmAgent
from google.adk.tools import AgentTool

from .config import REASONING_MODEL
from .prompts import coordinator_instruction
from .sub_agents import (
    build_alert_action_advisor_agent,
    build_equity_and_caregiver_brief_agent,
    build_graph_pathway_agent,
    build_intake_and_geo_agent,
    build_ml_priority_optimizer_agent,
)


def build_root_agent() -> LlmAgent:
    """Constructs the single-output `AgentTool` multi-agent ADK system."""
    intake_agent = build_intake_and_geo_agent()
    graph_agent = build_graph_pathway_agent()
    optimizer_agent = build_ml_priority_optimizer_agent()
    alert_action_agent = build_alert_action_advisor_agent()
    equity_agent = build_equity_and_caregiver_brief_agent()

    return LlmAgent(
        name="case_manager_coordinator",
        model=REASONING_MODEL,
        description=(
            "NY IDEA Part C Early Intervention Case Manager (Track 1) delivering <=45-day "
            "multi-hop pathways, Alert #1/#2 recommended coordinator action plans, and bilingual caregiver notes."
        ),
        instruction=coordinator_instruction,
        tools=[
            AgentTool(agent=intake_agent),
            AgentTool(agent=graph_agent),
            AgentTool(agent=optimizer_agent),
            AgentTool(agent=alert_action_agent),
            AgentTool(agent=equity_agent),
        ],
    )


root_agent = build_root_agent()
