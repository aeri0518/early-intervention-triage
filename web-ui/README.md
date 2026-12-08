# First Milestones — IDEA Part C Coordinator Workbench (`web-ui`)

Custom React + TypeScript + Tailwind + Leaflet workbench built for **New York (NY, FIPS `36`)** covering **Track 1 (Caseload Triage & Provider Matching)** and **Track 2 (Network Audit & Counterfactual Bottleneck Fixes)**, with live ADK Agent + Maps Grounding Lite MCP integration hooks.

## Quickstart

```bash
cd web-ui
npm install
npm run dev
```

Open `http://127.0.0.1:5173`.

## Connecting the Live ADK Agent

Start the ADK API server with CORS enabled:

```bash
adk api_server agent/ --port 8080 --allow_origins="*"
```

Then either:
- Set `VITE_ADK_API_URL=http://localhost:8080` (or your Cloud Run URL) before running `npm run dev` / `npm run build`, **or**
- Click **ADK + Maps MCP → Setup & MCP** inside the UI and paste the live URL.

See [../UI_PREP_AND_AGENT_CONTRACT.md](../UI_PREP_AND_AGENT_CONTRACT.md) for the exact ADK REST, `actions.stateDelta.brief`, and Google Maps Grounding Lite (`DRIVE`/`WALK` only) contract.

## Data Provenance & Guardrails

- All `SYN-PROV-*`, `SYN-PARTC-*`, and referral log rows are **100% `[Synthetic]`**; US Census ACS under-5 tract attributes are public data; HRSA NSCH strata are **Statewide-only**.
- `audit_*` demographic columns are **never** used in routing or priority scoring (joined strictly post-output).
- `acs_under5_tract_demographics.limited_english_rate` (`0.0` across all tracts) is explicitly excluded from matching.
- Precompiled UI data bundle is stored once at `web-ui/public/ui_data_bundle.json` (generated from official `data/*.parquet` via `shared-data/compile_ui_data.py`).
