"""Google-managed MCP server toolsets for the NY IDEA Part C ADK Agents.

Connects to:
1. Google-managed BigQuery Remote MCP Server (`https://bigquery.googleapis.com/mcp`)
   using Google Application Default Credentials (strictly read-only tool filter).
2. Google-managed Google Maps MCP Server (`https://mapstools.googleapis.com/mcp`)
   using `GOOGLE_MAPS_API_KEY` from `.env` / Cloud Run environment.
3. Official ADK BigQuery Graph SkillToolset (`bigquery-graph`).
"""

from __future__ import annotations

import logging
import os
from typing import Any

from google.adk.agents.readonly_context import ReadonlyContext
from google.adk.integrations.bigquery import get_bigquery_skill
from google.adk.tools.mcp_tool.mcp_session_manager import StreamableHTTPConnectionParams
from google.adk.tools.mcp_tool.mcp_toolset import McpToolset
from google.adk.tools.skill_toolset import SkillToolset
import google.auth
import google.auth.transport.requests

from .config import GOOGLE_MAPS_API_KEY, PROJECT_ID

logger = logging.getLogger(__name__)


def _remote_mcp_disabled() -> bool:
    return os.getenv("A4I_DISABLE_REMOTE_MCP", "0") == "1"


def build_bigquery_mcp_toolset() -> McpToolset | None:
    """Returns a read-only McpToolset connected to https://bigquery.googleapis.com/mcp."""
    if _remote_mcp_disabled():
        return None

    def _bq_auth_headers(_readonly_ctx: ReadonlyContext | None = None) -> dict[str, str]:
        creds, _ = google.auth.default(
            scopes=["https://www.googleapis.com/auth/cloud-platform"]
        )
        creds.refresh(google.auth.transport.requests.Request())
        return {
            "Authorization": f"Bearer {creds.token}",
            "x-goog-user-project": PROJECT_ID,
        }

    return McpToolset(
        connection_params=StreamableHTTPConnectionParams(
            url="https://bigquery.googleapis.com/mcp",
            timeout=15.0,
        ),
        header_provider=_bq_auth_headers,
        # Strictly read-only tools: never expose execute_sql DDL/DML to prevent collisions
        tool_filter=[
            "list_dataset_ids",
            "list_table_ids",
            "get_table_info",
            "execute_sql_readonly",
        ],
        tool_name_prefix="bq_mcp_",
    )


def build_google_maps_mcp_toolset() -> McpToolset | None:
    """Returns an McpToolset connected to https://mapstools.googleapis.com/mcp when key is set."""
    if _remote_mcp_disabled() or not GOOGLE_MAPS_API_KEY:
        return None

    return McpToolset(
        connection_params=StreamableHTTPConnectionParams(
            url="https://mapstools.googleapis.com/mcp",
            headers={"X-Goog-Api-Key": GOOGLE_MAPS_API_KEY},
            timeout=15.0,
        ),
        tool_name_prefix="maps_mcp_",
    )


def build_bigquery_graph_skill_toolset() -> SkillToolset:
    """Equips Graph agents with curated BigQuery Property Graph (ISO GQL) guidance."""
    return SkillToolset(skills=[get_bigquery_skill("bigquery-graph")])


def get_mcp_status() -> dict[str, Any]:
    return {
        "bigquery_mcp_url": "https://bigquery.googleapis.com/mcp",
        "bigquery_mcp_enabled": not _remote_mcp_disabled(),
        "bigquery_mcp_mode": "READ_ONLY (execute_sql_readonly, get_table_info, list_table_ids)",
        "google_maps_mcp_url": "https://mapstools.googleapis.com/mcp",
        "google_maps_mcp_enabled": bool(GOOGLE_MAPS_API_KEY) and not _remote_mcp_disabled(),
    }
