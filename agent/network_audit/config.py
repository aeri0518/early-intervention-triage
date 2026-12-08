"""Runtime settings for the network audit agent, read from environment variables."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Settings:
    # "bigquery" runs the ISO GQL traversals on ReferralGraph (the judged path).
    # "local" reads the starter parquet files with pandas (offline dev and tests only).
    backend: str = field(default_factory=lambda: os.getenv("AUDIT_BACKEND", "bigquery"))
    project: str = field(default_factory=lambda: os.getenv("GOOGLE_CLOUD_PROJECT", ""))
    dataset: str = field(default_factory=lambda: os.getenv("AUDIT_DATASET", "a4i_early_intervention"))
    graph: str = field(default_factory=lambda: os.getenv("AUDIT_GRAPH", "ReferralGraph"))
    state: str = field(default_factory=lambda: os.getenv("AUDIT_STATE", "NY"))
    data_dir: Path = field(default_factory=lambda: Path(os.getenv("AUDIT_DATA_DIR", str(_REPO_ROOT / "data"))))
    # "gemini" uses LLM agents for planning, fix proposals and the brief.
    # "offline" swaps those nodes for deterministic functions with the same names (no API key needed).
    llm_mode: str = field(default_factory=lambda: os.getenv(
        "AUDIT_LLM_MODE",
        "gemini" if (os.getenv("GOOGLE_API_KEY") or os.getenv("GOOGLE_GENAI_USE_VERTEXAI")) else "offline",
    ))
    model: str = field(default_factory=lambda: os.getenv("AUDIT_MODEL", "gemini-3.5-flash"))
    # Google-managed BigQuery MCP server (consumed by context_agent in gemini mode).
    bigquery_mcp_url: str = field(default_factory=lambda: os.getenv("BIGQUERY_MCP_URL", "https://bigquery.googleapis.com/mcp"))
    # Optional Track 1 endpoint that re-runs the 100-child cohort on a patched network.
    track1_cohort_url: str = field(default_factory=lambda: os.getenv("TRACK1_COHORT_URL", ""))
    # Upper bounds so a slow MCP server or model can never hang a run.
    context_timeout_s: float = field(default_factory=lambda: float(os.getenv("AUDIT_CONTEXT_TIMEOUT", "45")))
    mcp_list_timeout_s: float = field(default_factory=lambda: float(os.getenv("AUDIT_MCP_LIST_TIMEOUT", "20")))
    clock_days: int = 45
    max_fix_attempts: int = 3
    far_trip_km: float = 60.0


def get_settings() -> Settings:
    return Settings()
