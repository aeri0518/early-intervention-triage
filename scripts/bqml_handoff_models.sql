-- =============================================================================
-- BigQuery ML Models for Track 1: Handoff Wait Days & Family Drop-off Predictor
-- Project : qwiklabs-gcp-00-9fde050126b1
-- Dataset : a4i_early_intervention (State = NY)
-- =============================================================================
-- Governance & Data-Trap Rules Enforced:
-- 1. Strictly excludes all `audit_*` race/ethnicity columns and the all-zero
--    `limited_english_rate` column.
-- 2. Joins `deidentified_part_c_referral_logs` with source/target operational
--    features from `pediatric_and_ei_provider_directory`.

-- Model 1: Expected Handoff Wait Days (Boosted Tree Regressor)
CREATE OR REPLACE MODEL `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention.handoff_wait_bqml_model`
OPTIONS (
  model_type = 'BOOSTED_TREE_REGRESSOR',
  input_label_cols = ['handoff_wait_days'],
  max_iterations = 50,
  max_tree_depth = 3,
  learn_rate = 0.08,
  subsample = 0.85,
  data_split_method = 'RANDOM',
  data_split_eval_fraction = 0.20
) AS
SELECT
  l.hop_sequence,
  l.child_age_months,
  CAST(sp.median_internal_wait_days AS FLOAT64) AS src_median_internal_wait_days,
  CAST(tp.median_internal_wait_days AS FLOAT64) AS dst_median_internal_wait_days,
  CAST(tp.active_waitlist_count AS FLOAT64) AS dst_active_waitlist_count,
  CAST(tp.monthly_slot_capacity AS FLOAT64) AS dst_monthly_slot_capacity,
  SAFE_DIVIDE(tp.active_waitlist_count, GREATEST(tp.monthly_slot_capacity, 1)) AS dst_utilization_ratio,
  ST_DISTANCE(sp.provider_geom, tp.provider_geom) / 1000.0 AS inter_provider_km,
  l.transmission_channel,
  l.concern_domain,
  sp.node_role AS src_node_role,
  tp.node_role AS dst_node_role,
  CAST(tp.bilingual_services_listed AS STRING) AS dst_bilingual_str,
  CAST(tp.accepts_medicaid AS STRING) AS dst_medicaid_str,
  CAST(l.handoff_wait_days AS FLOAT64) AS handoff_wait_days
FROM `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention.deidentified_part_c_referral_logs` AS l
INNER JOIN `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention.pediatric_and_ei_provider_directory` AS sp
  ON l.source_provider_id = sp.provider_id
INNER JOIN `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention.pediatric_and_ei_provider_directory` AS tp
  ON l.target_provider_id = tp.provider_id
WHERE l.state_code = 'NY'
  AND l.handoff_wait_days > 0;

-- Model 2: Family Drop-off Probability Predictor (Linear / Ridge Regression)
CREATE OR REPLACE MODEL `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention.dropoff_risk_bqml_model`
OPTIONS (
  model_type = 'LINEAR_REG',
  input_label_cols = ['dropoff_rate_pct'],
  l2_reg = 1.0,
  data_split_method = 'RANDOM',
  data_split_eval_fraction = 0.20
) AS
SELECT
  l.hop_sequence,
  l.child_age_months,
  CAST(tp.active_waitlist_count AS FLOAT64) AS dst_active_waitlist_count,
  SAFE_DIVIDE(tp.active_waitlist_count, GREATEST(tp.monthly_slot_capacity, 1)) AS dst_utilization_ratio,
  l.transmission_channel,
  l.concern_domain,
  tp.node_role AS dst_node_role,
  CAST(tp.bilingual_services_listed AS STRING) AS dst_bilingual_str,
  CAST(l.dropoff_rate_pct AS FLOAT64) AS dropoff_rate_pct
FROM `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention.deidentified_part_c_referral_logs` AS l
INNER JOIN `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention.pediatric_and_ei_provider_directory` AS tp
  ON l.target_provider_id = tp.provider_id
WHERE l.state_code = 'NY';
