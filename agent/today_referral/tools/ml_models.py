"""Stage 1 Predictive ML Engine: Handoff Wait-Time & Family Drop-off Risk Predictor.

Adheres strictly to ML Best Practices:
- Schema & missing-value validation before modeling.
- Strict exclusion of `audit_*` demographic shares and the all-zero `limited_english_rate` column.
- Pipeline-encapsulated preprocessing (`StandardScaler` + `OneHotEncoder` inside `ColumnTransformer`)
  so cross-validation fits encoders/scalers strictly on training folds (zero data leakage).
- Model comparison across Naive Mean Baseline, Ridge Linear Baseline, and GradientBoostingRegressor
  reported with 5-fold CV `MAE`, `RMSE`, and `R2`, plus a P90 Quantile regressor for clock safety.
"""

from __future__ import annotations

from dataclasses import dataclass
import functools
import logging
import os
from typing import Any

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyRegressor
from sklearn.ensemble import GradientBoostingRegressor, VotingRegressor
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import KFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from ..config import BQ_LOCATION, DATASET, PROJECT_ID
from .data_loader import load_state_table
from .maps_and_distance import haversine_km

logger = logging.getLogger(__name__)
BQML_WAIT_MODEL = os.getenv("A4I_BQML_WAIT_MODEL", "handoff_wait_bqml_model")
BQML_DROPOFF_MODEL = os.getenv("A4I_BQML_DROPOFF_MODEL", "dropoff_risk_bqml_model")


@functools.lru_cache(maxsize=1)
def fetch_bqml_evaluation_if_present() -> dict[str, Any] | None:
    """Read-only check: fetches live `ML.EVALUATE` metrics for both BigQuery ML models."""
    if os.getenv("A4I_OFFLINE_PARQUET", "0") == "1":
        return None
    try:
        from google.api_core import retry as api_retry
        from google.cloud import bigquery

        client = bigquery.Client(project=PROJECT_ID, location=BQ_LOCATION)
        fast_retry = api_retry.Retry(deadline=10.0)
        wait_sql = (
            f"SELECT * FROM ML.EVALUATE("
            f"MODEL `{PROJECT_ID}.{DATASET}.{BQML_WAIT_MODEL}`)"
        )
        drop_sql = (
            f"SELECT * FROM ML.EVALUATE("
            f"MODEL `{PROJECT_ID}.{DATASET}.{BQML_DROPOFF_MODEL}`)"
        )
        df_wait = (
            client.query(wait_sql, retry=fast_retry, timeout=10.0)
            .result(timeout=10.0, retry=fast_retry)
            .to_dataframe()
        )
        df_drop = (
            client.query(drop_sql, retry=fast_retry, timeout=10.0)
            .result(timeout=10.0, retry=fast_retry)
            .to_dataframe()
        )
        if not df_wait.empty:
            return {
                "status": "LIVE_IN_BIGQUERY",
                "handoff_wait_bqml_model": {
                    "fqn": f"{PROJECT_ID}.{DATASET}.{BQML_WAIT_MODEL}",
                    "model_type": "BOOSTED_TREE_REGRESSOR",
                    "ml_evaluate_metrics": {
                        k: round(float(v), 4) if pd.notna(v) else None
                        for k, v in df_wait.iloc[0].to_dict().items()
                    },
                },
                "dropoff_risk_bqml_model": {
                    "fqn": f"{PROJECT_ID}.{DATASET}.{BQML_DROPOFF_MODEL}",
                    "model_type": "LINEAR_REG",
                    "ml_evaluate_metrics": (
                        {
                            k: round(float(v), 4) if pd.notna(v) else None
                            for k, v in df_drop.iloc[0].to_dict().items()
                        }
                        if not df_drop.empty
                        else {}
                    ),
                },
            }
    except Exception as exc:  # noqa: BLE001
        logger.debug("BQML evaluation lookup skipped (%s)", exc)
    return None


@functools.lru_cache(maxsize=1)
def fetch_bqml_edge_predictions_lookup() -> dict[tuple[str, str, str, str], dict[str, float]]:
    """Queries in-warehouse `ML.PREDICT` across NY ReferralGraph edges & concern domains (cached)."""
    if os.getenv("A4I_OFFLINE_PARQUET", "0") == "1":
        return {}
    try:
        from google.api_core import retry as api_retry
        from google.cloud import bigquery

        client = bigquery.Client(project=PROJECT_ID, location=BQ_LOCATION)
        fast_retry = api_retry.Retry(deadline=12.0)
        sql = f"""
        WITH distinct_edges AS (
          SELECT DISTINCT
            l.source_provider_id,
            l.target_provider_id,
            l.transmission_channel,
            l.concern_domain,
            l.hop_sequence,
            22 AS child_age_months,
            CAST(sp.median_internal_wait_days AS FLOAT64) AS src_median_internal_wait_days,
            CAST(tp.median_internal_wait_days AS FLOAT64) AS dst_median_internal_wait_days,
            CAST(tp.active_waitlist_count AS FLOAT64) AS dst_active_waitlist_count,
            CAST(tp.monthly_slot_capacity AS FLOAT64) AS dst_monthly_slot_capacity,
            SAFE_DIVIDE(tp.active_waitlist_count, GREATEST(tp.monthly_slot_capacity, 1)) AS dst_utilization_ratio,
            ST_DISTANCE(sp.provider_geom, tp.provider_geom) / 1000.0 AS inter_provider_km,
            sp.node_role AS src_node_role,
            tp.node_role AS dst_node_role,
            CAST(tp.bilingual_services_listed AS STRING) AS dst_bilingual_str,
            CAST(tp.accepts_medicaid AS STRING) AS dst_medicaid_str
          FROM `{PROJECT_ID}.{DATASET}.deidentified_part_c_referral_logs` AS l
          INNER JOIN `{PROJECT_ID}.{DATASET}.pediatric_and_ei_provider_directory` AS sp
            ON l.source_provider_id = sp.provider_id
          INNER JOIN `{PROJECT_ID}.{DATASET}.pediatric_and_ei_provider_directory` AS tp
            ON l.target_provider_id = tp.provider_id
          WHERE l.state_code = 'NY'
        ),
        wait_preds AS (
          SELECT
            source_provider_id,
            target_provider_id,
            transmission_channel,
            concern_domain,
            predicted_handoff_wait_days
          FROM ML.PREDICT(MODEL `{PROJECT_ID}.{DATASET}.{BQML_WAIT_MODEL}`, TABLE distinct_edges)
        ),
        drop_preds AS (
          SELECT
            source_provider_id,
            target_provider_id,
            transmission_channel,
            concern_domain,
            predicted_dropoff_rate_pct
          FROM ML.PREDICT(MODEL `{PROJECT_ID}.{DATASET}.{BQML_DROPOFF_MODEL}`, TABLE distinct_edges)
        )
        SELECT
          w.source_provider_id,
          w.target_provider_id,
          w.transmission_channel,
          w.concern_domain,
          w.predicted_handoff_wait_days AS bqml_wait_days,
          d.predicted_dropoff_rate_pct AS bqml_dropoff_prob
        FROM wait_preds AS w
        INNER JOIN drop_preds AS d
          USING (source_provider_id, target_provider_id, transmission_channel, concern_domain)
        """
        df = (
            client.query(sql, retry=fast_retry, timeout=12.0)
            .result(timeout=12.0, retry=fast_retry)
            .to_dataframe()
        )
        out: dict[tuple[str, str, str, str], dict[str, float]] = {}
        for _, r in df.iterrows():
            key = (
                str(r["source_provider_id"]),
                str(r["target_provider_id"]),
                str(r["transmission_channel"]),
                str(r["concern_domain"]),
            )
            out[key] = {
                "bqml_wait_days": round(float(r["bqml_wait_days"]), 2),
                "bqml_dropoff_prob": round(float(r["bqml_dropoff_prob"]), 4),
            }
        return out
    except Exception as exc:  # noqa: BLE001
        logger.debug("BQML edge ML.PREDICT lookup skipped (%s)", exc)
        return {}

BANNED_COLUMNS = {
    "audit_black_share",
    "audit_hispanic_share",
    "audit_asian_share",
    "audit_indigenous_share",
    "audit_white_share",
    "limited_english_rate",
    "limited_english_speaking_pop_count",
}

NUMERIC_FEATURES = [
    "hop_sequence",
    "child_age_months",
    "src_median_internal_wait_days",
    "dst_median_internal_wait_days",
    "dst_active_waitlist_count",
    "dst_monthly_slot_capacity",
    "dst_utilization_ratio",
    "inter_provider_km",
]

CATEGORICAL_FEATURES = [
    "transmission_channel",
    "concern_domain",
    "src_node_role",
    "dst_node_role",
    "dst_bilingual_str",
    "dst_medicaid_str",
]


@dataclass
class TrainedTriageMLBundle:
    wait_mean_pipeline: Pipeline
    wait_p90_pipeline: Pipeline
    dropoff_pipeline: Pipeline
    validation_report: dict[str, Any]
    prov_lookup: dict[str, dict[str, Any]]


def _build_preprocessor() -> ColumnTransformer:
    return ColumnTransformer(
        transformers=[
            ("num", StandardScaler(), NUMERIC_FEATURES),
            (
                "cat",
                OneHotEncoder(handle_unknown="ignore", sparse_output=False),
                CATEGORICAL_FEATURES,
            ),
        ],
        remainder="drop",
    )


def _assemble_training_frame() -> tuple[pd.DataFrame, dict[str, dict[str, Any]], dict[str, Any]]:
    logs = load_state_table("deidentified_part_c_referral_logs")
    prov = load_state_table("pediatric_and_ei_provider_directory")

    # Safety assertion: ensure zero banned columns ever enter features
    used_cols = set(NUMERIC_FEATURES + CATEGORICAL_FEATURES)
    overlap = used_cols.intersection(BANNED_COLUMNS)
    if overlap:
        raise RuntimeError(f"Banned columns detected in ML feature list: {overlap}")

    prov_lookup = {str(r["provider_id"]): r.to_dict() for _, r in prov.iterrows()}

    records: list[dict[str, Any]] = []
    dropped_invalid = 0
    for _, row in logs.iterrows():
        s_id = str(row["source_provider_id"])
        t_id = str(row["target_provider_id"])
        if s_id not in prov_lookup or t_id not in prov_lookup:
            dropped_invalid += 1
            continue
        wait_val = row["handoff_wait_days"]
        drop_val = row["dropoff_rate_pct"]
        if pd.isna(wait_val) or pd.isna(drop_val) or float(wait_val) <= 0:
            dropped_invalid += 1
            continue

        sp = prov_lookup[s_id]
        tp = prov_lookup[t_id]
        cap = max(1.0, float(tp["monthly_slot_capacity"]))
        wlist = float(tp["active_waitlist_count"])
        dist_km = haversine_km(
            float(sp["latitude"]),
            float(sp["longitude"]),
            float(tp["latitude"]),
            float(tp["longitude"]),
        )

        records.append(
            {
                "hop_sequence": int(row["hop_sequence"]),
                "child_age_months": int(row["child_age_months"]),
                "src_median_internal_wait_days": float(sp["median_internal_wait_days"]),
                "dst_median_internal_wait_days": float(tp["median_internal_wait_days"]),
                "dst_active_waitlist_count": wlist,
                "dst_monthly_slot_capacity": cap,
                "dst_utilization_ratio": round(wlist / cap, 4),
                "inter_provider_km": round(dist_km, 2),
                "transmission_channel": str(row["transmission_channel"]),
                "concern_domain": str(row["concern_domain"]),
                "src_node_role": str(sp["node_role"]),
                "dst_node_role": str(tp["node_role"]),
                "dst_bilingual_str": str(bool(tp["bilingual_services_listed"])),
                "dst_medicaid_str": str(bool(tp["accepts_medicaid"])),
                "target_wait_days": float(wait_val),
                "target_dropoff_rate": float(drop_val),
            }
        )

    df = pd.DataFrame(records)
    null_counts = df[NUMERIC_FEATURES + CATEGORICAL_FEATURES].isna().sum().to_dict()
    data_quality = {
        "raw_referral_edges": int(len(logs)),
        "clean_training_rows": int(len(df)),
        "dropped_invalid_or_missing_rows": dropped_invalid,
        "feature_null_counts": {k: int(v) for k, v in null_counts.items() if v > 0},
        "excluded_banned_columns": sorted(BANNED_COLUMNS),
    }
    return df, prov_lookup, data_quality


@functools.lru_cache(maxsize=1)
def get_trained_ml_bundle() -> TrainedTriageMLBundle:
    """Trains and cross-validates the Stage 1 ML models with zero data leakage."""
    df, prov_lookup, dq = _assemble_training_frame()
    X = df[NUMERIC_FEATURES + CATEGORICAL_FEATURES]
    y_wait = df["target_wait_days"].to_numpy(dtype=float)
    y_drop = df["target_dropoff_rate"].to_numpy(dtype=float)

    kf = KFold(n_splits=5, shuffle=True, random_state=42)

    candidate_specs = {
        "naive_mean_baseline": lambda: Pipeline(
            [("prep", _build_preprocessor()), ("reg", DummyRegressor(strategy="mean"))]
        ),
        "ridge_linear_baseline": lambda: Pipeline(
            [("prep", _build_preprocessor()), ("reg", Ridge(alpha=1.0))]
        ),
        "gradient_boosting_regressor": lambda: Pipeline(
            [
                ("prep", _build_preprocessor()),
                (
                    "reg",
                    GradientBoostingRegressor(
                        n_estimators=75,
                        max_depth=2,
                        learning_rate=0.05,
                        subsample=0.85,
                        min_samples_leaf=5,
                        random_state=42,
                    ),
                ),
            ]
        ),
        "hybrid_ridge_gbdt_ensemble": lambda: Pipeline(
            [
                ("prep", _build_preprocessor()),
                (
                    "reg",
                    VotingRegressor(
                        estimators=[
                            ("ridge", Ridge(alpha=1.0)),
                            (
                                "gbdt",
                                GradientBoostingRegressor(
                                    n_estimators=75,
                                    max_depth=2,
                                    learning_rate=0.05,
                                    subsample=0.85,
                                    min_samples_leaf=5,
                                    random_state=42,
                                ),
                            ),
                        ]
                    ),
                ),
            ]
        ),
    }

    cv_comparison: dict[str, dict[str, float]] = {}
    for model_name, factory in candidate_specs.items():
        fold_maes, fold_rmses, fold_r2s = [], [], []
        for train_idx, val_idx in kf.split(X):
            pipe = factory()
            # Fit preprocessing + model strictly on train fold
            pipe.fit(X.iloc[train_idx], y_wait[train_idx])
            preds = pipe.predict(X.iloc[val_idx])
            fold_maes.append(mean_absolute_error(y_wait[val_idx], preds))
            fold_rmses.append(float(np.sqrt(mean_squared_error(y_wait[val_idx], preds))))
            fold_r2s.append(r2_score(y_wait[val_idx], preds))
        cv_comparison[model_name] = {
            "cv_mae_days": round(float(np.mean(fold_maes)), 3),
            "cv_rmse_days": round(float(np.mean(fold_rmses)), 3),
            "cv_r2": round(float(np.mean(fold_r2s)), 3),
        }

    # Select best model by lowest 5-fold CV MAE
    best_model_key = min(cv_comparison, key=lambda k: cv_comparison[k]["cv_mae_days"])

    # Cross-validate dropoff risk predictor
    drop_maes = []
    for train_idx, val_idx in kf.split(X):
        d_pipe = Pipeline(
            [
                ("prep", _build_preprocessor()),
                (
                    "reg",
                    GradientBoostingRegressor(
                        n_estimators=75,
                        max_depth=2,
                        learning_rate=0.05,
                        random_state=42,
                    ),
                ),
            ]
        )
        d_pipe.fit(X.iloc[train_idx], y_drop[train_idx])
        d_preds = d_pipe.predict(X.iloc[val_idx])
        drop_maes.append(mean_absolute_error(y_drop[val_idx], d_preds))

    # Fit final production pipelines on full clean NY edge history
    wait_mean_pipe = candidate_specs[best_model_key]()
    wait_mean_pipe.fit(X, y_wait)

    # Also fit standalone GBDT to extract non-linear feature importances cleanly
    gbdt_ref_pipe = candidate_specs["gradient_boosting_regressor"]()
    gbdt_ref_pipe.fit(X, y_wait)

    wait_p90_pipe = Pipeline(
        [
            ("prep", _build_preprocessor()),
            (
                "reg",
                GradientBoostingRegressor(
                    loss="quantile",
                    alpha=0.90,
                    n_estimators=90,
                    max_depth=2,
                    learning_rate=0.05,
                    min_samples_leaf=5,
                    random_state=42,
                ),
            ),
        ]
    )
    wait_p90_pipe.fit(X, y_wait)

    dropoff_pipe = Pipeline(
        [
            ("prep", _build_preprocessor()),
            (
                "reg",
                GradientBoostingRegressor(
                    n_estimators=75,
                    max_depth=2,
                    learning_rate=0.05,
                    random_state=42,
                ),
            ),
        ]
    )
    dropoff_pipe.fit(X, y_drop)

    # Extract top feature importances for interpretability
    feat_names = gbdt_ref_pipe.named_steps["prep"].get_feature_names_out()
    importances = gbdt_ref_pipe.named_steps["reg"].feature_importances_
    top_idx = np.argsort(importances)[::-1][:6]
    top_features = [
        {"feature": str(feat_names[i]), "importance": round(float(importances[i]), 4)}
        for i in top_idx
    ]

    report = {
        "selected_model": f"{best_model_key} + P90 Quantile GBDT + Drop-off GBDT",
        "selection_rationale": (
            f"Selected '{best_model_key}' via 5-fold cross-validation (lowest CV MAE = "
            f"{cv_comparison[best_model_key]['cv_mae_days']} days, R2 = {cv_comparison[best_model_key]['cv_r2']}), "
            "paired with P90 Quantile Gradient Boosting for statutory clock safety."
        ),
        "data_quality_check": dq,
        "wait_days_5fold_cv_comparison": cv_comparison,
        "dropoff_rate_5fold_cv_mae": round(float(np.mean(drop_maes)), 4),
        "top_wait_drivers": top_features,
    }
    return TrainedTriageMLBundle(
        wait_mean_pipeline=wait_mean_pipe,
        wait_p90_pipeline=wait_p90_pipe,
        dropoff_pipeline=dropoff_pipe,
        validation_report=report,
        prov_lookup=prov_lookup,
    )


def score_candidate_pathways_for_child(
    child: dict[str, Any],
    candidate_pathways: list[dict[str, Any]],
    extra_node_load: dict[str, int] | None = None,
) -> list[dict[str, Any]]:
    """Predicts expected wait days, P90 wait days, and cumulative survival/drop-off per pathway."""
    if not candidate_pathways:
        return []

    bundle = get_trained_ml_bundle()
    extra_node_load = extra_node_load or {}
    edge_rows: list[dict[str, Any]] = []
    edge_index_map: list[tuple[int, int]] = []

    for p_idx, path in enumerate(candidate_pathways):
        for h_idx, hop in enumerate(path["hops"]):
            sp = bundle.prov_lookup[hop["source_provider_id"]]
            tp = bundle.prov_lookup[hop["target_provider_id"]]
            cap = max(1.0, float(tp["monthly_slot_capacity"]))
            added = float(extra_node_load.get(hop["target_provider_id"], 0))
            wlist = float(tp["active_waitlist_count"]) + added
            dist_km = haversine_km(
                float(sp["latitude"]),
                float(sp["longitude"]),
                float(tp["latitude"]),
                float(tp["longitude"]),
            )
            edge_rows.append(
                {
                    "hop_sequence": int(hop["hop_sequence"]),
                    "child_age_months": int(child["child_age_months"]),
                    "src_median_internal_wait_days": float(sp["median_internal_wait_days"]),
                    "dst_median_internal_wait_days": float(tp["median_internal_wait_days"]),
                    "dst_active_waitlist_count": wlist,
                    "dst_monthly_slot_capacity": cap,
                    "dst_utilization_ratio": round(wlist / cap, 4),
                    "inter_provider_km": round(dist_km, 2),
                    "transmission_channel": str(hop["transmission_channel"]),
                    "concern_domain": str(child["concern_domain"]),
                    "src_node_role": str(sp["node_role"]),
                    "dst_node_role": str(tp["node_role"]),
                    "dst_bilingual_str": str(bool(tp["bilingual_services_listed"])),
                    "dst_medicaid_str": str(bool(tp["accepts_medicaid"])),
                }
            )
            edge_index_map.append((p_idx, h_idx))

    X_edges = pd.DataFrame(edge_rows)
    pred_mean = np.clip(bundle.wait_mean_pipeline.predict(X_edges), 2.0, 45.0)
    pred_p90 = np.maximum(pred_mean, np.clip(bundle.wait_p90_pipeline.predict(X_edges), 2.0, 50.0))
    pred_drop = np.clip(bundle.dropoff_pipeline.predict(X_edges), 0.01, 0.60)

    # Blend live in-warehouse BigQuery ML (`ML.PREDICT`) predictions when available!
    bqml_lookup = fetch_bqml_edge_predictions_lookup()

    per_path_hops: dict[int, list[dict[str, Any]]] = {i: [] for i in range(len(candidate_pathways))}
    for row_i, (p_idx, h_idx) in enumerate(edge_index_map):
        orig_hop = candidate_pathways[p_idx]["hops"][h_idx]
        bq_key = (
            str(orig_hop["source_provider_id"]),
            str(orig_hop["target_provider_id"]),
            str(orig_hop["transmission_channel"]),
            str(child["concern_domain"]),
        )
        bq_pred = bqml_lookup.get(bq_key)
        if bq_pred is not None:
            blended_wait = 0.5 * float(bq_pred["bqml_wait_days"]) + 0.5 * float(pred_mean[row_i])
            blended_drop = 0.5 * float(bq_pred["bqml_dropoff_prob"]) + 0.5 * float(pred_drop[row_i])
            ml_source = "bqml_plus_sklearn_ensemble"
        else:
            blended_wait = float(pred_mean[row_i])
            blended_drop = float(pred_drop[row_i])
            ml_source = "sklearn_cv_ensemble"

        per_path_hops[p_idx].append(
            {
                **orig_hop,
                "ml_prediction_source": ml_source,
                "bqml_predicted_wait_days": bq_pred["bqml_wait_days"] if bq_pred else None,
                "ml_predicted_wait_days": round(float(np.clip(blended_wait, 2.0, 45.0)), 1),
                "ml_p90_wait_days": round(float(max(blended_wait, pred_p90[row_i])), 1),
                "ml_predicted_dropoff_prob": round(float(np.clip(blended_drop, 0.01, 0.60)), 3),
            }
        )

    scored: list[dict[str, Any]] = []
    days_elapsed = float(child["days_elapsed_since_referral"])
    for p_idx, path in enumerate(candidate_pathways):
        hops_scored = []
        # Account for Hop-1 Clinic->Coordinator intake time already served when case sits at Coordinator desk
        hop1_credit_remaining = min(days_elapsed, float(per_path_hops[p_idx][0]["ml_predicted_wait_days"]) - 1.0)
        for idx_h, h in enumerate(per_path_hops[p_idx]):
            if idx_h == 0 and days_elapsed >= 4.0:
                eff_mean = round(max(1.0, float(h["ml_predicted_wait_days"]) - hop1_credit_remaining), 1)
                eff_p90 = round(max(eff_mean, float(h["ml_p90_wait_days"]) - hop1_credit_remaining), 1)
                hops_scored.append(
                    {
                        **h,
                        "full_stage_ml_wait_days": h["ml_predicted_wait_days"],
                        "ml_predicted_wait_days": eff_mean,
                        "ml_p90_wait_days": eff_p90,
                    }
                )
            else:
                hops_scored.append(h)

        path_wait_mean = round(sum(h["ml_predicted_wait_days"] for h in hops_scored), 1)
        path_wait_p90 = round(sum(h["ml_p90_wait_days"] for h in hops_scored), 1)
        # Cumulative probability of family drop-off across sequential hops: 1 - prod(1 - p_k)
        survival = 1.0
        for h in hops_scored:
            survival *= 1.0 - float(h["ml_predicted_dropoff_prob"])
        cum_dropoff = round(1.0 - survival, 3)

        projected_ifsp_day = round(days_elapsed + path_wait_mean, 1)
        projected_p90_day = round(days_elapsed + path_wait_p90, 1)

        scored.append(
            {
                **path,
                "hops": hops_scored,
                "ml_predicted_remaining_wait_days": path_wait_mean,
                "ml_p90_remaining_wait_days": path_wait_p90,
                "projected_ifsp_completion_day": projected_ifsp_day,
                "projected_p90_completion_day": projected_p90_day,
                "clears_45d_statutory_limit": projected_ifsp_day <= 45.0,
                "ml_cumulative_dropoff_risk": cum_dropoff,
            }
        )

    scored.sort(key=lambda x: (x["projected_ifsp_completion_day"], x["ml_cumulative_dropoff_risk"]))
    return scored


def get_ml_model_validation_summary() -> dict[str, Any]:
    """ADK FunctionTool: Returns 5-fold cross-validation metrics and optional BQML ML.EVALUATE stats."""
    base = dict(get_trained_ml_bundle().validation_report)
    bqml_eval = fetch_bqml_evaluation_if_present()
    base["bigquery_ml_warehouse_model"] = bqml_eval or {
        "bqml_model_fqn": f"{PROJECT_ID}.{DATASET}.{BQML_WAIT_MODEL}",
        "status": "DDL_READY_IN_SCRIPTS_BQML_HANDOFF_MODELS_SQL",
        "note": (
            "Skipped autonomous CREATE MODEL DDL per Data Lane separation; "
            "run scripts/bqml_handoff_models.sql to materialize in BigQuery."
        ),
    }
    return base
