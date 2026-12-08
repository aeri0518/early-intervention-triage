"""Centralized configuration for the NY IDEA Part C Triage Multi-Agent System."""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "data"

# Load git-ignored .env from repo root if present (never overrides explicit env vars in Cloud Run)
load_dotenv(REPO_ROOT / ".env", override=False)

# Ensure Vertex AI defaults are set if not already provided
os.environ.setdefault("GOOGLE_CLOUD_PROJECT", "qwiklabs-gcp-00-9fde050126b1")
os.environ.setdefault("GOOGLE_CLOUD_LOCATION", "us-central1")
os.environ.setdefault("GOOGLE_GENAI_USE_VERTEXAI", "TRUE")

PROJECT_ID: str = os.environ["GOOGLE_CLOUD_PROJECT"]
CLOUD_LOCATION: str = os.environ["GOOGLE_CLOUD_LOCATION"]
DATASET: str = os.getenv("A4I_DATASET", "a4i_early_intervention")
BQ_LOCATION: str = os.getenv("A4I_LOCATION", "US")
GRAPH_NAME: str = os.getenv("A4I_GRAPH_NAME", "ReferralGraph")
STATE_CODE: str = os.getenv("A4I_STATE", "NY")

# Hybrid Model Tiering:
# - FAST_MODEL: Low-latency intent routing, BigQuery/Maps MCP lookups, and GQL tool execution
# - REASONING_MODEL: Optimization trade-off judgment, statutory refusal barriers, Equity Audit & EN/ES caregiver brief
FAST_MODEL: str = os.getenv("A4I_FAST_MODEL", "gemini-2.5-flash")
REASONING_MODEL: str = os.getenv("A4I_REASONING_MODEL", "gemini-2.5-pro")

# Google Maps MCP API Key (stored in git-ignored .env or Cloud Run env)
GOOGLE_MAPS_API_KEY: str | None = os.getenv("GOOGLE_MAPS_API_KEY") or None

# Statutory IDEA Part C rules & Alert #2 local travel cutoffs
STATUTORY_IFSP_LIMIT_DAYS: int = 45
PART_C_AGE_OUT_MONTHS: int = 36

MAX_LOCAL_KM_NO_VEHICLE: float = float(os.getenv("A4I_MAX_LOCAL_KM_NO_VEHICLE", "15.0"))
MAX_TRANSIT_MIN_NO_VEHICLE: float = float(os.getenv("A4I_MAX_TRANSIT_MIN_NO_VEHICLE", "45.0"))
MAX_LOCAL_KM_WITH_VEHICLE: float = float(os.getenv("A4I_MAX_LOCAL_KM_WITH_VEHICLE", "50.0"))

COHORT_JSON_PATH: Path = DATA_DIR / "ny_active_intake_100.json"
COHORT_CSV_PATH: Path = DATA_DIR / "ny_active_intake_100.csv"
