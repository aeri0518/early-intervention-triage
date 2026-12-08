# Network audit agent (Track 2)

ADK 2 graph workflow that finds why 45-day IFSP compliance is low, separates upstream routing
hubs from downstream queue symptoms, tests fixes in a retry loop, pauses for the quality lead's
approval, and hands an approved network patch to Track 1's cohort optimizer. It ends with the
45-Day Pathway & Bottleneck Brief: the traced breach path and the <=45-day route hop by hop, the hub
fix, the equity audit with a zero-vehicle travel guardrail, and a caregiver action note in English
and Spanish.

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
| AUDIT_LLM_MODE | gemini if GOOGLE_API_KEY or GOOGLE_GENAI_USE_VERTEXAI is set, else offline | `offline` swaps the 5 LLM nodes for functions |
| AUDIT_MODEL | gemini-3.5-flash | Model for the LLM nodes |
| GOOGLE_CLOUD_PROJECT | | Project holding a4i_early_intervention |
| AUDIT_DATASET / AUDIT_GRAPH | a4i_early_intervention / ReferralGraph | |
| AUDIT_STATE | NY | State loaded in the dataset |
| BIGQUERY_MCP_URL | https://bigquery.googleapis.com/mcp | Managed MCP server (read-only tools only) |
| TRACK1_COHORT_URL | | If set, the approved patch is POSTed here |
| AUDIT_LOW_CAR_RATE | 0.15 | Tract no_vehicle_rate at or above which a long trip is flagged high |
| AUDIT_FAST_HUB_WAIT_DAYS | 12 | Max own wait for a "qualified" nearer eval hub (also Medicaid + bilingual) |
| CORS_ORIGINS | http://localhost:3000,http://localhost:5173 | Comma-separated UI origins |
| ADK_API / ADK_WEB | 1 / 0 | Mount ADK's standard API / dev UI too |

## Files

- `config.py` settings; `queries.py` GQL (graph DDL, Q1 chain episodes, Q2 bounce attribution)
- `data.py` BigQuery and local backends; `analysis.py` all audit maths (JSON-safe dicts)
- `pathway.py` traced paths, travel guardrail (ST_DISTANCE on BigQuery, haversine locally), caregiver note
- `workflow.py` the ADK graph; `tools.py` LLM tools incl. BigQuery MCP toolset; `agent.py` root_agent
- `api.py` REST + SSE for the UI; `server.py` FastAPI app

## Notes

- Run state lives in memory: deploy Cloud Run with max instances 1 (or session affinity) for the demo.
- The BigQuery path needs the a4i-graph reservation and roles MCP Tool User, BigQuery Job User, Data Viewer.
- Provider and referral data are synthetic; audit_* columns are only joined in equity_auditor.

## Pathway, travel and caregiver note endpoints

| Endpoint | Returns |
|---|---|
| `GET /api/audit/pathway?coordinator_id=&chain_id=` | Breached path and <=45-day route, each hop with channel, wait, cumulative day and days left of 45 |
| `GET /api/audit/compliant-routes` | Every distinct <=45-day route in the logs |
| `GET /api/audit/travel?coordinator_id=&hub_id=&tract=` | Zero-vehicle travel guardrail: km to the eval hub, no_vehicle_rate, flag (high/watch/ok), action, nearer qualified hubs |
| `GET /api/audit/caregiver-note?chain_id=&coordinator_id=&referral_date=&use_llm=` | English and Spanish note with dated steps; `source` is gemini, template or template_fallback |

`GET /api/audit/equity?fix_type=e_referral&node_id=012` now carries `travel_guardrail`. Run results
(`GET /api/audit/runs/{id}`) add `traced_paths`, `travel`, `caregiver_note` and `brief_document`
(Markdown), and the SSE stream adds a `brief_document` event. `POST /api/audit/runs` takes an optional
`referral_date` (YYYY-MM-DD) that starts the caregiver note's 45-day clock.

The Gemini note is kept only if every step date and the deadline appear unchanged in both languages;
otherwise the template is used and `checks_failed` says why. Samples: `docs/network_audit_samples/`
(`pathway*.json`, `travel*.json`, `caregiver_note*.json`, `compliant_routes.json`, `brief_document.md`).

## Screening-day planner (Track 3)

`screening.py` picks tracts for mobile screening days. Ask the agent "We have 5 screening days. Where
should we go?" or call `GET /api/audit/screening?days=5&referrals_per_day=5`. A tract is `go`,
`go_with_support` (far from the hub and few cars) or `fix_first`, shown today and with the routing hubs
on e-referral. A tract is ready when at least `AUDIT_SCREEN_MIN_ON_TIME` (default 0.5) of its nearest
clinic's logged referrals finished within 45 days. The after-fix figures are simulated.
