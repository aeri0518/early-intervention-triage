"""Specialist Agent: BigQuery Property Graph ISO GQL Investigator (`gemini-2.5-flash`)."""

from __future__ import annotations

from google.adk.agents import LlmAgent

from ..config import FAST_MODEL
from ..mcp_toolsets import build_bigquery_graph_skill_toolset
from ..prompts import build_graph_instruction
from ..tools import discover_and_compare_graph_pathways, simulate_hub_fax_to_ehr_fix_gql


def build_graph_pathway_agent(mode: str = "unified") -> LlmAgent:
    return LlmAgent(
        name="graph_pathway_agent",
        model=FAST_MODEL,
        description=(
            "Internal specialist: runs variable-length ISO GQL on ReferralGraph to discover "
            "<=45d electronic pathways, naive 68-75d paper-fax bounce loops, middle bottleneck "
            "hubs, and counterfactual hub fixes."
        ),
        instruction=build_graph_instruction(mode),
        tools=[
            discover_and_compare_graph_pathways,
            simulate_hub_fax_to_ehr_fix_gql,
            build_bigquery_graph_skill_toolset(),
        ],
    )
