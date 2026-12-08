-- Chunk 7: Safe 1-Row Statewide NSCH View & Post-Output Equity Audit Baseline
-- Project: qwiklabs-gcp-00-9fde050126b1
-- Dataset: a4i_early_intervention

-- 1. Safe Statewide NSCH View (prevents 6x tract fan-out trap)
CREATE OR REPLACE VIEW a4i_early_intervention.v_nsch_statewide_ny AS
SELECT
  state_code,
  ANY_VALUE(state_name) AS state_name,
  'Statewide' AS geographic_level,
  ANY_VALUE(survey_cycle) AS survey_cycle,
  SUM(sampled_children_9_35m) AS total_sampled_children,
  ROUND(
    SAFE_DIVIDE(
      SUM(standardized_screening_rate_pct * sampled_children_9_35m),
      SUM(sampled_children_9_35m)
    ) * 100,
    1
  ) AS statewide_screening_rate_pct,
  ROUND(
    MAX(IF(primary_home_language LIKE 'Non-English%' AND household_income_fpl_band = '<100% FPL',
           standardized_screening_rate_pct, NULL)) * 100,
    1
  ) AS non_english_under100fpl_screening_pct,
  ROUND(
    MAX(IF(primary_home_language LIKE 'English%' AND household_income_fpl_band = '>=400% FPL',
           standardized_screening_rate_pct, NULL)) * 100,
    1
  ) AS english_400plusfpl_screening_pct,
  ANY_VALUE(data_provenance) AS data_provenance
FROM a4i_early_intervention.nsch_developmental_screening_survey
WHERE state_code = 'NY'
GROUP BY state_code;

-- 2. Post-Output Equity Audit Baseline View (joins audit_* strictly post-routing)
CREATE OR REPLACE VIEW a4i_early_intervention.v_equity_audit_baseline AS
WITH chain_totals AS (
  SELECT
    case_chain_id,
    ANY_VALUE(child_home_tract_geoid) AS child_home_tract_geoid,
    SUM(handoff_wait_days) AS episode_wait_days,
    COUNT(*) AS hop_count,
    COUNTIF(transmission_channel = 'paper_fax') AS fax_hops
  FROM a4i_early_intervention.deidentified_part_c_referral_logs
  WHERE state_code = 'NY'
  GROUP BY case_chain_id
)
SELECT
  IF(c.episode_wait_days > 45, 'Breached (>45 days)', 'Timely (<=45 days)') AS ifsp_status,
  COUNT(*) AS episodes,
  ROUND(AVG(c.episode_wait_days), 1) AS avg_episode_wait_days,
  ROUND(AVG(c.fax_hops), 2) AS avg_fax_hops,
  ROUND(AVG(d.poverty_rate) * 100, 1) AS avg_tract_poverty_pct,
  ROUND(AVG(d.no_vehicle_rate) * 100, 1) AS avg_no_vehicle_pct,
  ROUND(AVG(d.audit_black_share) * 100, 1) AS audit_black_pct,
  ROUND(AVG(d.audit_hispanic_share) * 100, 1) AS audit_hispanic_pct,
  ROUND(AVG(d.audit_asian_share) * 100, 1) AS audit_asian_pct,
  ROUND(AVG(d.audit_indigenous_share) * 100, 1) AS audit_indigenous_pct,
  ROUND(AVG(d.audit_white_share) * 100, 1) AS audit_white_pct
FROM chain_totals AS c
INNER JOIN a4i_early_intervention.acs_under5_tract_demographics AS d
  ON c.child_home_tract_geoid = d.census_tract_geoid
GROUP BY 1
ORDER BY 1;
