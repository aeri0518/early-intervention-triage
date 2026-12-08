-- Chunk 5: Synthetic 100-Child NY Active Intake Cohort & Provider Slot Capacities (Component 1C)
-- Project: qwiklabs-gcp-00-9fde050126b1
-- Dataset: a4i_early_intervention
-- Strictly excludes audit_* demographic columns and all-zero limited_english_rate.

-- 1. Provider Available Slots View (30 NY CareNode vertices)
CREATE OR REPLACE VIEW a4i_early_intervention.v_provider_available_slots AS
SELECT
  provider_id,
  synthetic_organization_name,
  node_role,
  county_fips,
  county_name,
  city,
  part_c_vendor_enrolled,
  accepts_medicaid,
  bilingual_services_listed,
  monthly_slot_capacity,
  active_waitlist_count,
  GREATEST(0, monthly_slot_capacity - active_waitlist_count) AS available_slots,
  ROUND(SAFE_DIVIDE(active_waitlist_count, monthly_slot_capacity) * 100, 1) AS waitlist_utilization_pct,
  median_internal_wait_days,
  latitude,
  longitude,
  data_provenance
FROM a4i_early_intervention.pediatric_and_ei_provider_directory
WHERE state_code = 'NY';

-- 2. Deterministic 100-Child NY Active Intake Cohort (100% [Synthetic])
CREATE OR REPLACE TABLE a4i_early_intervention.synthetic_active_intake_cohort AS
WITH ny_tracts AS (
  SELECT
    census_tract_geoid,
    county_fips,
    county_name,
    children_under_5_count,
    poverty_rate,
    no_vehicle_rate,
    SUM(children_under_5_count) OVER (ORDER BY census_tract_geoid) - children_under_5_count AS cum_start,
    SUM(children_under_5_count) OVER (ORDER BY census_tract_geoid) AS cum_end,
    SUM(children_under_5_count) OVER () AS total_u5
  FROM a4i_early_intervention.acs_under5_tract_demographics
  WHERE state_code = 'NY'
),
barrier_tracts AS (
  SELECT
    census_tract_geoid,
    county_fips,
    county_name,
    poverty_rate,
    no_vehicle_rate,
    ROW_NUMBER() OVER (ORDER BY no_vehicle_rate DESC, census_tract_geoid) AS rn,
    COUNT(*) OVER () AS cnt
  FROM a4i_early_intervention.acs_under5_tract_demographics
  WHERE state_code = 'NY'
    AND county_name IN ('Bronx County', 'Chautauqua County', 'Niagara County')
),
seq AS (
  SELECT idx
  FROM UNNEST(GENERATE_ARRAY(1, 100)) AS idx
),
assigned_tracts AS (
  SELECT
    s.idx,
    CASE
      WHEN s.idx <= 55 THEN 'standard_routable'
      WHEN s.idx <= 75 THEN 'tight_clock_or_aging_out'
      WHEN s.idx <= 85 THEN 'alert1_clock_critical'
      ELSE 'alert2_local_barrier'
    END AS scenario_bucket,
    COALESCE(bt.census_tract_geoid, nt.census_tract_geoid) AS child_home_tract_geoid,
    COALESCE(bt.county_fips, nt.county_fips) AS county_fips,
    COALESCE(bt.county_name, nt.county_name) AS county_name,
    COALESCE(bt.poverty_rate, nt.poverty_rate) AS tract_poverty_rate,
    COALESCE(bt.no_vehicle_rate, nt.no_vehicle_rate) AS tract_no_vehicle_rate
  FROM seq AS s
  LEFT JOIN ny_tracts AS nt
    ON s.idx <= 85
    AND MOD(s.idx * 2654435761, nt.total_u5) >= nt.cum_start
    AND MOD(s.idx * 2654435761, nt.total_u5) < nt.cum_end
  LEFT JOIN barrier_tracts AS bt
    ON s.idx > 85
    AND bt.rn = MOD(s.idx - 86, bt.cnt) + 1
)
SELECT
  FORMAT('SYN-CHILD-NY-%03d', idx) AS child_id,
  'NY' AS state_code,
  scenario_bucket,
  child_home_tract_geoid,
  county_fips,
  county_name,
  -- Child age in months (includes 31-35m aging-out cliff cases in tight_clock_or_aging_out)
  CASE
    WHEN scenario_bucket = 'tight_clock_or_aging_out' AND MOD(idx, 2) = 0 THEN 31 + MOD(idx, 5)
    WHEN scenario_bucket = 'alert1_clock_critical' THEN 24 + MOD(idx, 10)
    ELSE 8 + MOD(idx * 7, 22)
  END AS child_age_months,
  -- Days elapsed on the 45-day IDEA Part C statutory clock
  CASE
    WHEN scenario_bucket = 'standard_routable' THEN MOD(idx * 3, 13)
    WHEN scenario_bucket = 'tight_clock_or_aging_out' THEN 13 + MOD(idx * 5, 8)
    WHEN scenario_bucket = 'alert1_clock_critical' THEN 26 + MOD(idx * 3, 13)
    ELSE 4 + MOD(idx * 2, 10)
  END AS days_elapsed,
  -- Clinical concern domain (matches exact values in referral logs / BQML models)
  CASE MOD(idx, 4)
    WHEN 0 THEN 'Social-Communication / Autism Screen'
    WHEN 1 THEN 'Expressive Speech/Language'
    WHEN 2 THEN 'Motor Milestone Delay'
    ELSE 'Feeding & Sensory'
  END AS concern_domain,
  -- Language & Medicaid eligibility
  CASE
    WHEN scenario_bucket = 'alert2_local_barrier' THEN 'Spanish'
    WHEN MOD(idx, 3) = 0 THEN 'Spanish'
    ELSE 'English'
  END AS primary_home_language,
  CASE
    WHEN scenario_bucket = 'alert2_local_barrier' THEN TRUE
    WHEN MOD(idx, 5) != 0 THEN TRUE
    ELSE FALSE
  END AS needs_medicaid,
  CASE
    WHEN scenario_bucket = 'alert2_local_barrier' THEN TRUE
    WHEN MOD(idx, 3) = 0 THEN TRUE
    ELSE FALSE
  END AS needs_bilingual_spanish,
  CASE
    WHEN scenario_bucket = 'alert2_local_barrier' THEN TRUE
    WHEN tract_no_vehicle_rate >= 0.50 THEN TRUE
    WHEN MOD(idx, 4) = 0 THEN TRUE
    ELSE FALSE
  END AS no_vehicle_household,
  tract_poverty_rate,
  tract_no_vehicle_rate,
  DATE_SUB(CURRENT_DATE(), INTERVAL (
    CASE
      WHEN scenario_bucket = 'standard_routable' THEN MOD(idx * 3, 13)
      WHEN scenario_bucket = 'tight_clock_or_aging_out' THEN 13 + MOD(idx * 5, 8)
      WHEN scenario_bucket = 'alert1_clock_critical' THEN 26 + MOD(idx * 3, 13)
      ELSE 4 + MOD(idx * 2, 10)
    END
  ) DAY) AS referral_date,
  '100% [Synthetic] active intake cohort anchored to real US Census ACS NY tracts' AS data_provenance
FROM assigned_tracts
ORDER BY idx;
