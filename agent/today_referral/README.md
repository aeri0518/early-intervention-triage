# NY IDEA Part C Early Intervention Case Manager (`agent/`)

A **6-Agent Hierarchical Multi-Agent System** built with **Google ADK (`v2.16.0`)**, **Vertex AI Gemini (`gemini-2.5-flash` + `gemini-2.5-pro`)**, **BigQuery Property Graphs (`ISO/IEC 39075 GQL`)**, **Google-managed MCP Servers** (BigQuery MCP + Google Maps MCP), and a **Two-Stage ML + Mixed-Integer Linear Programming (`scipy.optimize.milp`)** optimization engine for **New York (`NY`, FIPS `36`)**.

---

## 1. Multi-Agent Architecture & Hybrid Model Split

| Agent | ADK Class | Model Tier | Tools & MCP Servers | Responsibility |
|---|---|---|---|---|
| `case_manager_coordinator` (`root_agent`) | `LlmAgent` | `gemini-2.5-flash` | `sub_agents` delegation (`transfer_to_agent`) | Routes coordinator requests across Single-Child Triage, 100-Child Cohort Optimization, and Regional Policy Q&A |
| `*_intake_geo_agent` | `LlmAgent` | `gemini-2.5-flash` | **BigQuery MCP** (`bigquery.googleapis.com/mcp`), **Google Maps MCP** (`mapstools.googleapis.com/mcp`), `profile_single_child_intake` / `load_ny_intake_cohort_tool`, `evaluate_child_travel_to_providers` | Validates child eligibility, checks ACS `limited_english_rate=0.0` & NSCH 6x grain traps, computes `45 - days_elapsed` & `36 - age_months`, and evaluates Alert #2 travel cutoffs |
| `*_graph_pathway_agent` | `LlmAgent` | `gemini-2.5-flash` | `discover_and_compare_graph_pathways`, ADK `bigquery-graph` `SkillToolset` | Executes variable-length `-{2,4}->` ISO GQL on `a4i_early_intervention.ReferralGraph` (exempting primary-care origin clinics from `part_c_vendor_enrolled` and correlating `case_chain_id` on historical `68-75d` bounce traces) |
| `*_ml_optimizer_agent` | `LlmAgent` | `gemini-2.5-pro` | `run_ml_milp_triage_tool`, `get_ml_model_validation_summary` | Runs 5-fold CV validated ML wait/drop-off predictions + `scipy.optimize.milp` global slot allocation across 1–100 children; enforces **Alert #1** and **Alert #2** statutory refusal guardrails |
| `*_equity_brief_agent` | `LlmAgent` | `gemini-2.5-pro` | `run_post_routing_equity_audit` | Joins `audit_*` strictly post-output, discloses `100% [Synthetic]` provenance, and writes the **45-Day Pathway Brief** + **Bilingual EN/ES Caregiver Action Note** |
| `network_what_if_advisor` | `LlmAgent` | `gemini-2.5-pro` | **BigQuery MCP**, `simulate_hub_fax_to_ehr_fix_gql`, `discover_and_compare_graph_pathways` | Answers interactive coordinator counterfactual & bottleneck questions |

---

## 2. Running Locally (`adk web` + Frontend CORS API)

```bash
# Option A: Full server (serves `adk web` UI at `/` + Frontend OpenAPI at `/docs`)
.venv/bin/uvicorn server:app --host 0.0.0.0 --port 8080

# Option B: Standard ADK CLI web runner
.venv/bin/adk web agent --port 8080
```

## 3. Deploying to Cloud Run (`--min-instances=1`)

```bash
bash scripts/deploy_cloud_run.sh
```

## 4. Data Honesty & Governance Guardrails

- **100% `[Synthetic]` Provider & Referral Network:** Every `SYN-PROV-*` / `SYN-PARTC-*` vertex and `ReferralHandoff` edge is synthetic so simulated waitlists or 45-day breaches never touch real clinicians. US Census ACS under-5 counts are real public data; HRSA NSCH strata are `Statewide`-only.
- **Zero-Bias Routing:** `audit_*` demographic columns and the all-zero `limited_english_rate` column are strictly excluded from intake scoring, ML features, priority weights, and MILP routing, and joined exclusively post-output in `run_post_routing_equity_audit`.
- **Zero BigQuery DDL Collisions:** All BigQuery access from this agent package is strictly read-only (`SELECT` / `GRAPH` queries). See `scripts/data_lane_graph_ddl_reference.sql` for the `ReferralGraph` DDL reference owned by the Data Lane.
