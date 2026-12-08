# New York Data & Graph Summary (Pitch Reference)

**State:** New York (`NY`, FIPS `36`) | **Dataset:** `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention`  
**Provenance:** Real US Census ACS tracts + Statewide HRSA NSCH survey + **100% `[Synthetic]`** providers, agencies, referral logs, and 100-child active queue.

---

## The 30-Second Story

Federal law (IDEA Part C) gives states **45 calendar days** from referral to evaluate a toddler and deliver an initial service plan (IFSP). In New York, flat provider spreadsheets hide the real problem: an intake desk looks fast on paper (`5–6` days), yet because it sends **`paper_fax`** packets to hubs missing Medicaid or Spanish bilingual staff, families bounce 3–4 times and wait **70+ days**.

We built an **ML-enriched BigQuery Property Graph (`ReferralGraphML`)** and cohort optimization data layer so the AI agent can:
1. **Expose hidden multi-hop bounce hubs** that flat SQL sorts miss,
2. **Predict wait days and drop-off risk** with BigQuery ML (`BOOSTED_TREE_REGRESSOR`),
3. **Route 1 child or 100 children globally** under the 45-day ceiling without overloading Bronx hubs, and
4. **Audit equity fairly** strictly after routing.

---

## Visual 1: Why Flat Spreadsheets Lie (4-Hop Bounce vs. Electronic Route)

```mermaid
flowchart LR
    subgraph Breached["Breached Naive Path (CHAIN-NY-040: 77 Days Total - 31 Days Over Limit)"]
        C1["Clinic SYN-PROV-NY-008"] -->|paper_fax| H1["Intake Desk SYN-PROV-NY-012 (Looks Fast: 6d Internal Wait)"]
        H1 -->|paper_fax bounce| E1["Backlogged / Mismatched Hub"]
        E1 -->|re-referral| E2["Secondary Eval Hub"]
        E2 -->|delayed start| V1["Vendor SYN-PROV-NY-030 (77d Total)"]
    end

    subgraph Compliant["Compliant Graph Route (ReferralGraphML: ~20.0 Days Total)"]
        C2["Clinic SYN-PROV-NY-004"] -->|electronic e-referral| H2["Intake Desk SYN-PROV-NY-012 (Upgraded)"]
        H2 -->|Medicaid + Bilingual Verified| V2["Vendor SYN-PROV-NY-026 (20.0d Predicted)"]
    end
```

---

## Visual 2: `paper_fax` Is the #1 Divider Between Passing and Failing the 45-Day Law

Across all **44 NY referral chains**, **100% of timely episodes (`18` cases, avg `29.1` days) had `0.0` `paper_fax` hops**, while all **`26` breached episodes (avg `71.5` days)** averaged **`2.69` `paper_fax` hops**.

```mermaid
xychart-beta
    title "NY Referral Episodes: Average Wait Days vs. 45-Day Federal Limit"
    x-axis ["Timely Episodes (18 cases, 0.0 fax hops)", "Federal IDEA Part C Limit", "Breached Episodes (26 cases, 2.69 fax hops)"]
    y-axis "Days" 0 --> 85
    bar [29.1, 45, 71.5]
```

| IFSP Status | Episodes | Avg Wait Days | Avg `paper_fax` Hops | Avg Tract Poverty | Avg Zero-Vehicle |
|---|---:|---:|---:|---:|---:|
| **Timely (`<=45` days)** | 18 | **29.1** | **0.00** | 23.9% | 38.7% |
| **Breached (`>45` days)** | 26 | **71.5** | **2.69** | 21.8% | 32.3% |

*(Source: `a4i_early_intervention.v_equity_audit_baseline`)*

---

## Visual 3: Counterfactual Impact — Which Bounce Hub to Fix First

Upgrading just **one** `paper_fax` intake coordinator hub (`SYN-PROV-NY-012`) to electronic intake saves **346 child-days** across 9 breached episodes.

```mermaid
xychart-beta
    title "Estimated Child-Days Saved by Upgrading One Fax Hub to Electronic Intake"
    x-axis ["SYN-PROV-NY-012 (6d internal)", "SYN-PROV-NY-011 (5d internal)", "SYN-PROV-NY-010 (9d internal)", "SYN-PROV-NY-009 (8d internal)"]
    y-axis "Child-Days Saved" 0 --> 380
    bar [346, 340, 294, 280]
```

| Intake Hub ID | Internal Wait | Breached Cases | Avg Breached Wait | Total Fax Wait Days | Est. Days Saved (Electronic) |
|---|---:|---:|---:|---:|---:|
| **`SYN-PROV-NY-012`** (Bronx) | 6 days | 9 | 68.8 days | 461 | **346 days** |
| **`SYN-PROV-NY-011`** (Bronx) | 5 days | 9 | 68.4 days | 455 | **340 days** |
| **`SYN-PROV-NY-010`** (Bronx) | 9 days | 8 | 67.1 days | 394 | **294 days** |
| **`SYN-PROV-NY-009`** (Bronx) | 8 days | 8 | 64.6 days | 380 | **280 days** |

*(Source: `a4i_early_intervention.v_counterfactual_hub_fix` via `GRAPH_TABLE` over `ReferralGraphML`)*

---

## Visual 4: How Our Data & ML Architecture Works

```mermaid
flowchart TD
    Raw["5 NY BigQuery Tables (ACS Tracts, NSCH, Agencies, 30 CareNodes, 149 ReferralHandoffs)"] --> BQML["Stage 1 BQML: handoff_wait_model (R2 0.968) + dropoff_risk_model (R2 0.993)"]
    Raw --> Dist["ST_DISTANCE Matrix: v_tract_to_provider_distance (2,670 NY pairs)"]
    BQML --> GraphML["Upgraded Property Graph: ReferralGraphML (Live Slots + ML Edge Weights)"]
    Raw --> Cohort["100-Child NY Queue: synthetic_active_intake_cohort (incl. 31-35m Aging-Out & Alerts)"]
    GraphML --> Agent["ADK Triage Agent + MILP Optimizer (<=45d Compliant Routes & Counterfactuals)"]
    Dist --> Agent
    Cohort --> Agent
    Agent --> Audit["Post-Output Equity Audit: v_equity_audit_baseline (audit_* joined ONLY after routing)"]
```

---

## Key NY Data Tidbits for the Pitch

- **Why Bronx families hit a transport + capacity crunch:**
  - The two low-wait bilingual Bronx evaluation hubs (`SYN-PROV-NY-017` and `SYN-PROV-NY-018`) sit in neighborhoods where **61.7% to 83.5% of households have no vehicle** (`36005038100` at **61.7%**, `36005019500` at **83.5%**).
  - That is why greedy routing overloads them and why our distance view flags zero-vehicle families for telehealth or mobile evaluation.
- **BigQuery ML outperforms linear baselines (with zero demographic bias):**

| Model | Type | MAE | RMSE | $R^2$ |
|---|---|---:|---:|---:|
| **`handoff_wait_model`** | **`BOOSTED_TREE_REGRESSOR`** | **0.725 days** | **0.893 days** | **0.968** |
| `handoff_wait_baseline_lr` | `LINEAR_REG` | 1.237 days | 1.463 days | 0.913 |
| **`dropoff_risk_model`** | **`BOOSTED_TREE_REGRESSOR`** | **0.005** | **0.006** | **0.993** |
| `dropoff_risk_baseline_lr` | `LINEAR_REG` | 0.012 | 0.015 | 0.961 |

- **Statewide developmental screening gap (NSCH):**
  - Low-income (`<100% FPL`) Non-English households in NY have a **17.3%** screening rate vs. **38.0%** for higher-income (`>=400% FPL`) English households (`v_nsch_statewide_ny`).

---

## 3 Judge-Winning Rigor Points (25% of Score)

1. **100% Synthetic Provider & Referral Provenance:** Every `SYN-PROV-NY-*`, `SYN-PARTC-NY-*`, referral chain, and the 100-child cohort is **100% `[Synthetic]`**—anchored to real US Census tracts—so fabricated waitlists or statutory breaches never touch real clinicians.
2. **Both Planted Data Traps Caught:**
   - `acs_under5_tract_demographics.limited_english_rate` is **`0.0` across all 89 NY tracts**—never used in routing or ML.
   - `nsch_developmental_screening_survey` is **statewide-only (6 strata)**—collapsed safely into 1 row (`v_nsch_statewide_ny`) to prevent a 6x tract fan-out.
3. **Strict Bias Guardrail:** Race/ethnicity columns (`audit_*`) are **banned** from ML features, distance views, and the 100-child cohort, and joined **only post-output** in `v_equity_audit_baseline`.
