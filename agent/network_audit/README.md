# Network audit agent (Track 2)

ADK 2 graph workflow that finds why 45-day IFSP compliance is low, separates upstream routing
hubs from downstream queue symptoms, tests fixes in a retry loop, pauses for the quality lead's
approval, and hands an approved network patch to Track 1's cohort optimizer.

## Run it

```bash
pip install -r requirements-network-audit.txt   # Docker: docker build -f Dockerfile.network-audit .

# Offline dev mode: local parquet, no Google credentials, deterministic nodes
AUDIT_BACKEND=local AUDIT_LLM_MODE=offline uvicorn agent.network_audit.server:app --port 8080

# Real mode: BigQuery property graph + Gemini + BigQuery MCP server
export GOOGLE_CLOUD_PROJECT=<project> GOOGLE_GENAI_USE_VERTEXAI=1 GOOGLE_CLOUD_LOCATION=us-central1
uvicorn agent.network_audit.server:app --port 8080

# ADK dev UI (same agent)
ADK_WEB=1 uvicorn agent.network_audit.server:app --port 8080   # then open http://localhost:8080/dev-ui

pytest -q tests
```

## Environment

| Variable | Default | Meaning |
|---|---|---|
| AUDIT_BACKEND | bigquery | `bigquery` runs ISO GQL on ReferralGraph; `local` reads data/*.parquet |
| AUDIT_LLM_MODE | gemini if GOOGLE_API_KEY or GOOGLE_GENAI_USE_VERTEXAI is set, else offline | `offline` swaps the 4 LLM nodes for functions |
| AUDIT_MODEL | gemini-3.5-flash | Model for the LLM nodes |
| GOOGLE_CLOUD_PROJECT | | Project holding a4i_early_intervention |
| AUDIT_DATASET / AUDIT_GRAPH | a4i_early_intervention / ReferralGraph | |
| AUDIT_STATE | NY | State loaded in the dataset |
| BIGQUERY_MCP_URL | https://bigquery.googleapis.com/mcp | Managed MCP server (read-only tools only) |
| TRACK1_COHORT_URL | | If set, the approved patch is POSTed here |
| CORS_ORIGINS | http://localhost:3000,http://localhost:5173 | Comma-separated UI origins |
| ADK_API / ADK_WEB | 1 / 0 | Mount ADK's standard API / dev UI too |

## Files

- `config.py` settings; `queries.py` GQL (graph DDL, Q1 chain episodes, Q2 bounce attribution)
- `data.py` BigQuery and local backends; `analysis.py` all audit maths (JSON-safe dicts)
- `workflow.py` the ADK graph; `tools.py` LLM tools incl. BigQuery MCP toolset; `agent.py` root_agent
- `api.py` REST + SSE for the UI; `server.py` FastAPI app

## Notes

- Run state lives in memory: deploy Cloud Run with max instances 1 (or session affinity) for the demo.
- The BigQuery path needs the a4i-graph reservation and roles MCP Tool User, BigQuery Job User, Data Viewer.
- Provider and referral data are synthetic; audit_* columns are only joined in equity_auditor.
