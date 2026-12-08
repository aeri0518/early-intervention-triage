# Challenge 04 — Frontend (`web-ui/`) & ADK Agent Integration Contract

> **Default State:** New York (`NY`, FIPS `36`) · **Primary Tracks:** Track 1 (Caseload Triage & Provider Matching) + Track 2 (Network Audit & Counterfactual Fixes) · **Precompiled Data:** [`web-ui/public/ui_data_bundle.json`](./web-ui/public/ui_data_bundle.json) (compiled from official `data/*.parquet` via [`shared-data/compile_ui_data.py`](./shared-data/compile_ui_data.py)).

---

## 1. ADK API Endpoint & CORS Contract (For Agent Lane)

Run or deploy the ADK API server with CORS enabled so `web-ui/` can connect directly:

```bash
adk api_server agent/ --port 8080 --allow_origins="*"
```

The React UI connects via standard ADK REST endpoints (configured via `VITE_ADK_API_URL` or pasted inside **ADK + Maps MCP → Setup & MCP**):
1. Create session: `POST {ADK_BASE_URL}/apps/{app_name}/users/{user_id}/sessions`
2. Send prompt: `POST {ADK_BASE_URL}/run`

```json
{
  "app_name": "agent",
  "user_id": "coordinator_01",
  "session_id": "sess_xxx",
  "new_message": {
    "role": "user",
    "parts": [{ "text": "State=NY, Case=CHAIN-NY-035, Tract=36089491500, ChildAgeMonths=20, Medicaid=true, Bilingual=true" }]
  }
}
```

---

## 2. Structured Output Contract (`actions.stateDelta.brief`)

To keep UI rendering structured and resilient, write the structured brief to ADK session state **`actions.stateDelta.brief`** (and include `row_count` + `elapsed_ms` in custom tool responses so the UI tool-trace drawer displays execution metrics cleanly):

```json
{
  "state_code": "NY",
  "diagnosed_breach_chain_id": "CHAIN-NY-035",
  "top_bounce_hub_id": "SYN-PROV-NY-012",
  "recommended_route": {
    "total_expected_days": 19,
    "bilingual_verified": true,
    "medicaid_verified": true,
    "zero_vehicle_alert": true,
    "maps_mcp_eval_distance_km": 12.4,
    "maps_mcp_eval_drive_min": 18,
    "maps_mcp_eval_walk_min": 155,
    "provider_sequence": [
      "SYN-PROV-NY-003",
      "SYN-PROV-NY-011",
      "SYN-PROV-NY-019",
      "SYN-PROV-NY-028"
    ]
  },
  "ml_risk_prediction": {
    "model_id": "a4i_early_intervention.breach_risk_model",
    "breach_prob_45d": 0.84,
    "risk_tier": "HIGH",
    "top_drivers": ["paper_fax_hops=2", "hub_waitlist=72"],
    "synthetic_training_caveat": true
  },
  "cohort_allocation": {
    "solver": "scipy.optimize.milp",
    "status": "OPTIMAL",
    "objective_days_saved": 142,
    "hub_loads": [
      { "provider_id": "SYN-PROV-NY-019", "slots_used": 42, "monthly_slot_capacity": 42, "shadow_price_days": 2.0 }
    ],
    "assignments": [
      { "case_chain_id": "CHAIN-NY-023", "assigned_hub_id": "SYN-PROV-NY-019", "breach_prob_45d": 0.91, "rationale": "32m age-out cliff prioritized" }
    ]
  },
  "counterfactual_fix": {
    "target_hub_id": "SYN-PROV-NY-012",
    "intervention": "Upgrade paper_fax to ehr_electronic_portal + pre-check bilingual/Medicaid slot",
    "rescued_episodes": 7,
    "child_days_saved": 254
  },
  "caregiver_note": {
    "en": "Plain-language English steps for the family...",
    "es": "Pasos claros en español para la familia (machine-translated, pending bilingual review)..."
  }
}
```

---

## 3. Maps Grounding Lite / Maps Experience Agent Tools (`DRIVE` & `WALK` Only)

Google's hosted Maps Grounding Lite MCP server (`https://mapstools.googleapis.com/mcp`) supports **`DRIVE` and `WALK` only** in `compute_routes` — it does **not** return public-transit (`TRANSIT`) times, and requires enabling the Maps Grounding Lite API with an API key or OAuth.

```python
import os
from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams

google_maps_mcp = McpToolset(
    connection_params=StreamableHTTPConnectionParams(
        url="https://mapstools.googleapis.com/mcp",
        headers={"X-Goog-Api-Key": os.environ["MAPS_API_KEY"]},
    )
)
```

- **Coordinate rule for NY:** Always pass `(latitude, longitude)` — **never `city`** — because synthetic provider city names do not match coordinates (e.g., `SYN-PROV-NY-030` lists `city="Bronx"` at St. Lawrence coordinates).
- **Public transit honesty:** Public transit duration in `web-ui/` is labelled **`Estimate (not from Maps MCP)`**, and high zero-vehicle / long-distance cases automatically trigger the **Tele-Assessment / Home-Based EI** guardrail.

---

## 4. Non-Negotiable Challenge 04 Guardrails Built Into `web-ui/`

1. **100% `[Synthetic]` Provenance:** Persistent top provenance banner + `[Synthetic]` labels on all `SYN-PROV-*` / `SYN-PARTC-*` cards.
2. **Data Traps Caught:** ACS `limited_english_rate = 0.0` excluded from matching; HRSA NSCH kept strictly at `Statewide` grain (6 strata, never joined raw to tracts).
3. **Bias Firewall:** `audit_*` demographic shares are never used in routing, priority scoring, BQML, or MILP — joined strictly post-output in Equity Audit.
4. **Public-Domain Basemap:** `CaseMap.tsx` uses US Government Public Domain **USGS The National Map** tiles (zero OSM/ODbL data).
