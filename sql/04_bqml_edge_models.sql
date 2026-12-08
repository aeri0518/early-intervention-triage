-- Chunk 4: Feature-Engineered ML Training View & BigQuery ML Models (Component 1B)
-- Project: qwiklabs-gcp-00-9fde050126b1
-- Dataset: a4i_early_intervention
-- Strictly excludes audit_* demographic columns and all-zero limited_english_rate.

-- 1. Feature-Engineered ML Training View
CREATE OR REPLACE VIEW a4i_early_intervention.v_ml_referral_edge_features AS
SELECT
  r.referral_event_id,
  r.case_chain_id,
  r.source_provider_id,
  r.target_provider_id,
  r.hop_sequence,
  r.transmission_channel,
  r.concern_domain,
  r.child_age_months,
  dst.node_role AS dst_node_role,
  SAFE_DIVIDE(dst.active_waitlist_count, dst.monthly_slot_capacity) AS dst_waitlist_utilization,
  dst.median_internal_wait_days AS dst_median_internal_wait_days,
  dst.bilingual_services_listed AS dst_bilingual,
  dst.accepts_medicaid AS dst_medicaid,
  ROUND(ST_DISTANCE(src.provider_geom, dst.provider_geom) / 1000.0, 2) AS inter_node_km,
  r.handoff_wait_days,
  r.dropoff_rate_pct
FROM a4i_early_intervention.deidentified_part_c_referral_logs AS r
INNER JOIN a4i_early_intervention.pediatric_and_ei_provider_directory AS src
  ON r.source_provider_id = src.provider_id
INNER JOIN a4i_early_intervention.pediatric_and_ei_provider_directory AS dst
  ON r.target_provider_id = dst.provider_id
WHERE r.state_code = 'NY';

-- 2A. Wait-Days Baseline Model (LINEAR_REG)
CREATE OR REPLACE MODEL a4i_early_intervention.handoff_wait_baseline_lr
OPTIONS (
  model_type = 'LINEAR_REG',
  input_label_cols = ['handoff_wait_days'],
  data_split_method = 'AUTO_SPLIT'
) AS
SELECT
  hop_sequence,
  transmission_channel,
  concern_domain,
  child_age_months,
  dst_node_role,
  dst_waitlist_utilization,
  dst_median_internal_wait_days,
  dst_bilingual,
  dst_medicaid,
  inter_node_km,
  handoff_wait_days
FROM a4i_early_intervention.v_ml_referral_edge_features;

-- 2B. Wait-Days Primary Model (BOOSTED_TREE_REGRESSOR)
CREATE OR REPLACE MODEL a4i_early_intervention.handoff_wait_model
OPTIONS (
  model_type = 'BOOSTED_TREE_REGRESSOR',
  input_label_cols = ['handoff_wait_days'],
  max_iterations = 25,
  max_tree_depth = 4,
  min_tree_child_weight = 3,
  data_split_method = 'AUTO_SPLIT'
) AS
SELECT
  hop_sequence,
  transmission_channel,
  concern_domain,
  child_age_months,
  dst_node_role,
  dst_waitlist_utilization,
  dst_median_internal_wait_days,
  dst_bilingual,
  dst_medicaid,
  inter_node_km,
  handoff_wait_days
FROM a4i_early_intervention.v_ml_referral_edge_features;

-- 3A. Drop-off Risk Baseline Model (LINEAR_REG)
CREATE OR REPLACE MODEL a4i_early_intervention.dropoff_risk_baseline_lr
OPTIONS (
  model_type = 'LINEAR_REG',
  input_label_cols = ['dropoff_rate_pct'],
  data_split_method = 'AUTO_SPLIT'
) AS
SELECT
  hop_sequence,
  transmission_channel,
  concern_domain,
  child_age_months,
  dst_node_role,
  dst_waitlist_utilization,
  dst_median_internal_wait_days,
  dst_bilingual,
  dst_medicaid,
  inter_node_km,
  dropoff_rate_pct
FROM a4i_early_intervention.v_ml_referral_edge_features;

-- 3B. Drop-off Risk Primary Model (BOOSTED_TREE_REGRESSOR)
CREATE OR REPLACE MODEL a4i_early_intervention.dropoff_risk_model
OPTIONS (
  model_type = 'BOOSTED_TREE_REGRESSOR',
  input_label_cols = ['dropoff_rate_pct'],
  max_iterations = 25,
  max_tree_depth = 4,
  min_tree_child_weight = 3,
  data_split_method = 'AUTO_SPLIT'
) AS
SELECT
  hop_sequence,
  transmission_channel,
  concern_domain,
  child_age_months,
  dst_node_role,
  dst_waitlist_utilization,
  dst_median_internal_wait_days,
  dst_bilingual,
  dst_medicaid,
  inter_node_km,
  dropoff_rate_pct
FROM a4i_early_intervention.v_ml_referral_edge_features;

-- 4. Unified Edge Predictions View (for MILP Optimizer & Agent Tooling)
CREATE OR REPLACE VIEW a4i_early_intervention.v_edge_predictions AS
WITH wait_preds AS (
  SELECT
    referral_event_id,
    source_provider_id,
    target_provider_id,
    hop_sequence,
    transmission_channel,
    concern_domain,
    dst_node_role,
    dst_waitlist_utilization,
    dst_bilingual,
    dst_medicaid,
    inter_node_km,
    handoff_wait_days AS actual_wait_days,
    ROUND(predicted_handoff_wait_days, 2) AS predicted_wait_days
  FROM ML.PREDICT(
    MODEL a4i_early_intervention.handoff_wait_model,
    TABLE a4i_early_intervention.v_ml_referral_edge_features
  )
),
dropoff_preds AS (
  SELECT
    referral_event_id,
    dropoff_rate_pct AS actual_dropoff_rate_pct,
    ROUND(predicted_dropoff_rate_pct, 2) AS predicted_dropoff_rate_pct
  FROM ML.PREDICT(
    MODEL a4i_early_intervention.dropoff_risk_model,
    TABLE a4i_early_intervention.v_ml_referral_edge_features
  )
)
SELECT
  w.*,
  d.actual_dropoff_rate_pct,
  d.predicted_dropoff_rate_pct
FROM wait_preds AS w
INNER JOIN dropoff_preds AS d
  ON w.referral_event_id = d.referral_event_id;
