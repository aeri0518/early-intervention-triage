# NY Data Lane Assets & Upgraded Property Graph (`sql/`)

**Project:** `qwiklabs-gcp-00-9fde050126b1`  
**Dataset:** `a4i_early_intervention`  
**State:** New York (`NY`, FIPS `36`)  
**Track:** Track 1 — IDEA Part C Case Manager & Cohort Triage Optimizer

All scripts in this folder have been executed and verified against live BigQuery (`a4i-graph` zero-baseline Enterprise reservation, `US`). Every provider (`SYN-PROV-NY-*`), regional agency (`SYN-PARTC-NY-*`), referral chain, and the 100-child active intake cohort is **100% `[Synthetic]`** on purpose (anchored to real US Census ACS NY tracts).

---

## Why We Upgraded the Required Differentiator (`ReferralGraphML`)

The competition brief warns that a single-hop lookup, flat SQL `JOIN`, or merely running the starter graph DDL without real multi-hop routing logic won't stand out. To go well beyond the starter `ReferralGraph`, we kept `ReferralGraph` intact (for backward compatibility) and built **`a4i_early_intervention.ReferralGraphML`**—an **ML-enriched BigQuery Property Graph** that embeds operational capacity and BigQuery ML predictions directly into the graph topology:

| Layer | Starter `ReferralGraph` | Upgraded `ReferralGraphML` (Use This!) |
|---|---|---|
| **Vertices (`CareNode`)** | Raw `pediatric_and_ei_provider_directory` | `care_nodes_ml_enriched` — adds live **`available_slots`** (`monthly_slot_capacity - active_waitlist_count`) and **`waitlist_utilization_pct`** directly on every vertex |
| **Edges (`ReferralHandoff`)** | Raw `deidentified_part_c_referral_logs` | `referral_handoffs_ml_enriched` — adds BQML **`predicted_wait_days`**, **`predicted_dropoff_rate_pct`**, **`inter_node_km`**, and **`is_bounce_edge`** directly on every directed edge |
| **Multi-Hop Traversal (`-{2,4}->`)** | Static historical waits; easy to miss intermediate-node eligibility | Enforces Medicaid, Spanish bilingual, `part_c_vendor_enrolled`, and `available_slots > 0` across **every downstream node via `UNNEST(NODES(p))`** (while intentionally skipping `part_c_vendor_enrolled` on hop-0 `Screening_Pediatric_Clinic`), excludes `paper_fax` & bounce edges, and routes on **ML-predicted congestion wait days** |
| **Visual Path Collapse** | Not included | Verified `ANY SHORTEST` + `TO_JSON(p)` query with **inline edge filtering** (~7.8 KB JSON payload per path) for rendering a 4-hop fax bounce collapsing into a 2-hop electronic route |

---

## What Agents & Teammates Should Query

### 1. Agent Lane (`graph_queries.py`, `ml_cohort_optimizer.py`, `equity_audit.py`)

- **Prospective `<=45`-day routing:** Query **`a4i_early_intervention.ReferralGraphML`** using **Hardened Query A** in [`06_upgraded_graph_ml.sql`](06_upgraded_graph_ml.sql):
  - Always check downstream nodes with `UNNEST(NODES(p))` so `Screening_Pediatric_Clinic` (`part_c_vendor_enrolled = FALSE` by design) is not accidentally dropped.
  - Exclude `h.transmission_channel = 'paper_fax' OR h.is_bounce_edge`.
- **Historical bounce diagnosis & counterfactual hub fix:** Use **`02_core_gql_queries.sql`** (Query 1 & Query 3). Always keep `(SELECT COUNT(DISTINCT h.case_chain_id) FROM UNNEST(hops) AS h) = 1` so Child A's inbound referral is never stitched to Child B's outbound referral.
- **Visual graph rendering (`ANY SHORTEST` + `TO_JSON(p)`):** Use **Hardened Query B** in [`06_upgraded_graph_ml.sql`](06_upgraded_graph_ml.sql). **Critical syntax note:** Put the edge filter *inside* the edge pattern (`-[hops:ReferralHandoff WHERE hops.transmission_channel != 'paper_fax' AND NOT hops.is_bounce_edge]->{2,4}`)—not in an outer `WHERE`—or `ANY SHORTEST` will select a `paper_fax` shortest path first and filter it out to 0 rows.
- **Stage 1 ML & Stage 2 MILP inputs:**
  - Feature table for local `scikit-learn` P90 scoring: `a4i_early_intervention.v_ml_referral_edge_features`
  - Pre-scored BQML edge predictions: `a4i_early_intervention.v_edge_predictions`
  - 100-child deterministic NY cohort: `a4i_early_intervention.synthetic_active_intake_cohort`
  - Node slot capacities: `a4i_early_intervention.v_provider_available_slots`
  - Tract-to-provider distances (`ST_DISTANCE`): `a4i_early_intervention.v_tract_to_provider_distance`
- **Safe context & Post-Output Equity Audit:**
  - Statewide NSCH context (1 row, avoids 6x fan-out): `a4i_early_intervention.v_nsch_statewide_ny`
  - Baseline Equity Audit (`audit_*` joined strictly post-output): `a4i_early_intervention.v_equity_audit_baseline`

---

## Inventory of SQL Scripts & BigQuery Objects

| Script | BigQuery Objects Created | Purpose |
|---|---|---|
| [`01_create_property_graph.sql`](01_create_property_graph.sql) | `ReferralGraph` | Starter BigQuery Property Graph DDL (`CareNode`, `ReferralHandoff`, excluding `provider_geom`) |
| [`02_core_gql_queries.sql`](02_core_gql_queries.sql) | *(Validated GQL templates)* | Historical bounce chains (`case_chain_id`-correlated), prospective `<=35d` paths, counterfactual hub-fix savings |
| [`03_distance_matrix_view.sql`](03_distance_matrix_view.sql) | `v_tract_to_provider_distance` | 89 NY tracts × 30 providers (2,670 rows) with `distance_km` and `zero_vehicle_travel_flag` |
| [`04_bqml_edge_models.sql`](04_bqml_edge_models.sql) | `v_ml_referral_edge_features`, `handoff_wait_model`, `dropoff_risk_model`, `handoff_wait_baseline_lr`, `dropoff_risk_baseline_lr`, `v_edge_predictions` | Feature view + BQML `BOOSTED_TREE_REGRESSOR` models vs `LINEAR_REG` baselines + unified prediction view |
| [`05_active_intake_cohort.sql`](05_active_intake_cohort.sql) | `synthetic_active_intake_cohort`, `v_provider_available_slots` | Deterministic 100-child NY queue (55 standard, 20 tight-clock/aging-out 31–35m, 15 Alert #2 local-barrier, 10 Alert #1 clock-critical) + open slots per hub |
| [`06_upgraded_graph_ml.sql`](06_upgraded_graph_ml.sql) | `care_nodes_ml_enriched`, `referral_handoffs_ml_enriched`, `ReferralGraphML` | Upgraded ML-enriched Property Graph + hardened `NODES(p)` routing query + `ANY SHORTEST` `TO_JSON(p)` visualization query |
| [`07_equity_audit_and_nsch.sql`](07_equity_audit_and_nsch.sql) | `v_nsch_statewide_ny`, `v_equity_audit_baseline` | 1-row statewide NSCH view (prevents 6x fan-out) + post-output Equity Audit baseline |
| [`08_counterfactual_and_verify.sql`](08_counterfactual_and_verify.sql) | `v_counterfactual_hub_fix` | `GRAPH_TABLE` view exposing bounce-hub counterfactual savings + full BigQuery asset healthcheck |

---

## Key Verified NY Numbers (Ready for the Pitch Deck & Video)

1. **Multi-Hop Bounce Diagnosis (`02_core_gql_queries.sql`):**
   - Top breached 4-hop chains take **72–77 days** (`CHAIN-NY-040`, `CHAIN-NY-035`) with 2–3 `paper_fax` hops.
   - Upgrading the #1 bounce hub **`SYN-PROV-NY-012`** (9 breached cases, avg 68.8 days, 100% involving `paper_fax`) to electronic intake saves an estimated **346 child-days** (`SYN-PROV-NY-011` saves **340 child-days**).
2. **BQML Model Performance (`ML.EVALUATE`, `04_bqml_edge_models.sql`):**
   - `handoff_wait_model` (`BOOSTED_TREE_REGRESSOR`): **MAE = 0.725 days**, **RMSE = 0.893 days**, **$R^2 = 0.968$** (vs `LINEAR_REG` baseline MAE 1.237 days / $R^2 = 0.913$).
   - `dropoff_risk_model` (`BOOSTED_TREE_REGRESSOR`): **MAE = 0.005**, **RMSE = 0.006**, **$R^2 = 0.993$** (vs `LINEAR_REG` baseline MAE 0.012 / $R^2 = 0.961$).
3. **Capacity Bottleneck & Structural Barrier (`03` & `05`):**
   - Top low-wait Bronx bilingual hubs `SYN-PROV-NY-017` and `SYN-PROV-NY-018` sit in tracts with **61.7%–83.5%** zero-vehicle households and have only **30** and **27** open monthly slots—proving why greedy routing fails on 100 children and why global MILP allocation is required.
4. **Post-Output Equity Audit & Trap Discipline (`07_equity_audit_and_nsch.sql`):**
   - **100% of timely NY episodes (`<=45d`, 18 cases, avg 29.1d) had `0.0` `paper_fax` hops**, whereas **breached episodes (`>45d`, 26 cases, avg 71.5d) averaged `2.69` `paper_fax` hops**.
   - Statewide NSCH screening rate is **17.3%** for `<100% FPL` Non-English households vs **38.0%** for `>=400% FPL` English households (a **20.7-point** screening gap).
   - **Strict Compliance:** `limited_english_rate` (`0.0` across all NY rows) is never used; `audit_*` demographic shares are strictly excluded from all routing views, ML features, and the 100-child cohort, and joined **only post-output**.
