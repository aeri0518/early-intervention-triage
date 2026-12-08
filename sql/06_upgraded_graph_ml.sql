-- Chunk 6: Upgraded ML-Enriched Property Graph (ReferralGraphML) & Hardened ISO GQL Queries
-- Project: qwiklabs-gcp-00-9fde050126b1
-- Dataset: a4i_early_intervention
-- Note: Keeps starter ReferralGraph intact while adding ML-predicted edge weights & live slot availability.

-- 1. Materialize Enriched CareNode Vertices (adds available_slots & waitlist_utilization_pct)
CREATE OR REPLACE TABLE a4i_early_intervention.care_nodes_ml_enriched AS
SELECT
  provider_id,
  state_code,
  county_fips,
  county_name,
  city,
  synthetic_address,
  census_tract_geoid,
  synthetic_organization_name,
  node_role,
  specialty_description,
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

-- 2. Materialize Enriched ReferralHandoff Edges (adds BQML predicted_wait_days, predicted_dropoff_rate_pct, inter_node_km, is_bounce_edge)
CREATE OR REPLACE TABLE a4i_early_intervention.referral_handoffs_ml_enriched AS
SELECT
  r.referral_event_id,
  r.case_chain_id,
  r.hop_sequence,
  r.state_code,
  r.child_home_tract_geoid,
  r.child_age_months,
  r.concern_domain,
  r.source_provider_id,
  r.target_provider_id,
  r.receiving_agency_id,
  r.handoff_reason,
  STARTS_WITH(r.handoff_reason, 'Re-Referral Bounce') AS is_bounce_edge,
  r.transmission_channel,
  r.handoff_wait_days,
  p.predicted_wait_days,
  r.dropoff_rate_pct,
  p.predicted_dropoff_rate_pct,
  p.inter_node_km,
  r.quarterly_referral_volume,
  r.referral_date,
  r.data_provenance
FROM a4i_early_intervention.deidentified_part_c_referral_logs AS r
INNER JOIN a4i_early_intervention.v_edge_predictions AS p
  ON r.referral_event_id = p.referral_event_id
WHERE r.state_code = 'NY';

-- 3. Declare ML-Enriched Property Graph (ReferralGraphML)
CREATE OR REPLACE PROPERTY GRAPH a4i_early_intervention.ReferralGraphML
  NODE TABLES (
    a4i_early_intervention.care_nodes_ml_enriched AS CareNode
      KEY (provider_id)
      LABEL CareNode
      PROPERTIES ALL COLUMNS
  )
  EDGE TABLES (
    a4i_early_intervention.referral_handoffs_ml_enriched AS ReferralHandoff
      KEY (referral_event_id)
      SOURCE KEY (source_provider_id) REFERENCES CareNode (provider_id)
      DESTINATION KEY (target_provider_id) REFERENCES CareNode (provider_id)
      LABEL ReferralHandoff
      PROPERTIES ALL COLUMNS
  );

-- ============================================================================
-- HARDENED QUERY A: Prospective ML-Weighted Routing on ReferralGraphML
-- Enforces Medicaid + Bilingual + part_c_vendor_enrolled + available_slots > 0
-- on ALL downstream nodes (intentionally skipping part_c_vendor_enrolled on
-- origin Screening_Pediatric_Clinic), excludes paper_fax & bounce edges, and
-- sums BQML predicted_wait_days & predicted_dropoff_rate_pct.
-- ============================================================================
GRAPH a4i_early_intervention.ReferralGraphML
MATCH p = (clinic:CareNode {node_role: 'Screening_Pediatric_Clinic'})
          -[hops:ReferralHandoff]->{2,4}
          (vendor:CareNode {node_role: 'EI_Therapy_Vendor'})
WHERE (SELECT COUNTIF(
          n.node_role != 'Screening_Pediatric_Clinic'
          AND (NOT n.part_c_vendor_enrolled
               OR NOT n.accepts_medicaid
               OR NOT n.bilingual_services_listed
               OR n.available_slots <= 0)
       ) FROM UNNEST(NODES(p)) AS n) = 0
  AND (SELECT COUNTIF(h.transmission_channel = 'paper_fax' OR h.is_bounce_edge)
       FROM UNNEST(hops) AS h) = 0
LET total_hops = ARRAY_LENGTH(hops),
    pred_wait_days = ROUND((SELECT SUM(h.predicted_wait_days) FROM UNNEST(hops) AS h), 1),
    pred_dropoff_sum = ROUND((SELECT SUM(h.predicted_dropoff_rate_pct) FROM UNNEST(hops) AS h), 2),
    total_inter_node_km = ROUND((SELECT SUM(h.inter_node_km) FROM UNNEST(hops) AS h), 1),
    node_sequence = ARRAY_TO_STRING(ARRAY(SELECT n.provider_id FROM UNNEST(NODES(p)) AS n), ' -> ')
FILTER pred_wait_days <= 35
RETURN
  node_sequence,
  MIN(total_hops) AS hops,
  MIN(pred_wait_days) AS min_pred_wait_days,
  MIN(pred_dropoff_sum) AS min_pred_dropoff,
  MIN(total_inter_node_km) AS inter_node_km
ORDER BY min_pred_wait_days ASC
LIMIT 10;

-- ============================================================================
-- HARDENED QUERY B: Visual Graph Rendering (ANY SHORTEST + TO_JSON(p))
-- Uses inline edge filter so ANY SHORTEST excludes paper_fax & bounce edges
-- before choosing shortest paths (~7.8 KB JSON payload per path).
-- ============================================================================
GRAPH a4i_early_intervention.ReferralGraphML
MATCH p = ANY SHORTEST (clinic:CareNode {provider_id: 'SYN-PROV-NY-003'})
          -[hops:ReferralHandoff WHERE hops.transmission_channel != 'paper_fax' AND NOT hops.is_bounce_edge]->{2,4}
          (vendor:CareNode {
            node_role: 'EI_Therapy_Vendor',
            accepts_medicaid: TRUE,
            bilingual_services_listed: TRUE,
            part_c_vendor_enrolled: TRUE
          })
RETURN TO_JSON(p) AS path_json
LIMIT 3;
