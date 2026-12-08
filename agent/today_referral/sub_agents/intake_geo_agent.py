"""Specialist Agent: Clinical Intake & Geospatial / MCP Profiler (`gemini-2.5-flash`)."""

from __future__ import annotations

from google.adk.agents import LlmAgent

from ..config import FAST_MODEL
from ..mcp_toolsets import build_bigquery_mcp_toolset, build_google_maps_mcp_toolset
from ..prompts import build_intake_instruction
from ..tools import (
    evaluate_child_travel_to_providers,
    get_child_from_latest_queue_tool,
    load_ny_intake_cohort_tool,
    profile_single_child_intake,
)


def build_intake_and_geo_agent(mode: str = "unified") -> LlmAgent:
    tools: list = [
        get_child_from_latest_queue_tool,
        load_ny_intake_cohort_tool,
        profile_single_child_intake,
        evaluate_child_travel_to_providers,
    ]
    bq_mcp = build_bigquery_mcp_toolset()
    if bq_mcp is not None:
        tools.append(bq_mcp)

    maps_mcp = build_google_maps_mcp_toolset()
    if maps_mcp is not None:
        tools.append(maps_mcp)

    return LlmAgent(
        name="intake_and_geo_agent",
        model=FAST_MODEL,
        description=(
            "Internal specialist: profiles single child or 100-child NY intake constraints, "
            "BigQuery MCP tract context, and Google Maps local travel cutoffs."
        ),
        instruction=build_intake_instruction(mode),
        tools=tools,
    )
