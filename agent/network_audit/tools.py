"""Tools the LLM agents can call.

context_tools() gives the context agent Google's managed BigQuery MCP server (read-only tools)
when the BigQuery backend is active, and plain function tools over the same analytics otherwise.
"""
from __future__ import annotations

import asyncio
import logging

from . import analysis as A
from . import screening as S
from .config import get_settings
from .data import get_backend

log = logging.getLogger(__name__)

READ_ONLY_MCP_TOOLS = ["list_dataset_ids", "list_table_ids", "get_dataset_info", "get_table_info",
                       "execute_sql_readonly"]


def get_agency_rates() -> dict:
    """Returns each Part C agency's share of initial IFSPs completed within 45 days."""
    return {"agencies": A.agency_rates(get_backend())}


def get_data_guardrails() -> dict:
    """Returns the data-quality checks the audit enforces (all-zero language column, NSCH grain, provenance)."""
    return A.guardrails(get_backend())


def simulate_fix(fix_type: str, node_id: str) -> dict:
    """Simulates one fix on the logged late chains.

    Args:
      fix_type: one of e_referral, eval_slots, vendor_credential, clinic_e_referral.
      node_id: provider id such as SYN-PROV-NY-012, or its 3-digit suffix.
    """
    out = A.simulate_fix(get_backend(), fix_type, node_id)
    out.pop("chains", None)
    return out


def plan_screening_days(n_days: int = 5, referrals_per_day: int = 5, apply_fix: bool = False) -> dict:
    """Chooses neighborhoods for mobile screening days that have a working 45-day pathway.

    Args:
      n_days: screening days available this season.
      referrals_per_day: assumed referrals each screening day produces.
      apply_fix: True to plan as if the routing hubs had switched to e-referral.
    """
    out = S.plan_screening(get_backend(), n_days, referrals_per_day, apply_fix)
    out.pop("tracts")
    return out


def _bq_auth_headers(_ctx=None) -> dict[str, str]:
    import google.auth
    import google.auth.transport.requests

    creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/bigquery"])
    if not creds.valid:
        creds.refresh(google.auth.transport.requests.Request())
    headers = {"Authorization": f"Bearer {creds.token}"}
    if get_settings().project:
        headers["x-goog-user-project"] = get_settings().project
    return headers


def bigquery_mcp_toolset():
    from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams

    class BoundedMcpToolset(McpToolset):
        """Lists the MCP tools with a time limit; on failure the agent keeps its plain tools."""

        async def get_tools(self, readonly_context=None):
            try:
                return await asyncio.wait_for(super().get_tools(readonly_context), get_settings().mcp_list_timeout_s)
            except Exception as e:  # timeout, auth or network: degrade, never hang
                log.warning("BigQuery MCP tools unavailable (%s: %s); continuing without them", type(e).__name__, e)
                return []

    return BoundedMcpToolset(
        connection_params=StreamableHTTPConnectionParams(url=get_settings().bigquery_mcp_url, timeout=15,
                                                         sse_read_timeout=30),
        tool_filter=READ_ONLY_MCP_TOOLS,
        header_provider=_bq_auth_headers,
    )


def context_tools() -> list:
    tools: list = [get_agency_rates, get_data_guardrails, plan_screening_days]
    if get_settings().backend == "bigquery":
        tools.append(bigquery_mcp_toolset())
    return tools
