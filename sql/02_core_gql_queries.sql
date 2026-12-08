-- Chunk 2: Validated ISO/IEC 39075 GQL Queries for NY IDEA Part C ReferralGraph
-- Project: qwiklabs-gcp-00-9fde050126b1
-- Dataset: a4i_early_intervention

-- ============================================================================
-- QUERY 1: Historical Bounce Diagnosis (case_chain_id-correlated, 3-4 hops, >45d)
-- ============================================================================
GRAPH a4i_early_intervention.ReferralGraph
MATCH (clinic:CareNode {node_role: 'Screening_Pediatric_Clinic'})
      -[hops:ReferralHandoff]->{2,4}
      (vendor:CareNode {node_role: 'EI_Therapy_Vendor'})
WHERE ARRAY_LENGTH(hops) >= 3
  AND (SELECT COUNT(DISTINCT h.case_chain_id) FROM UNNEST(hops) AS h) = 1
LET total_hops = ARRAY_LENGTH(hops),
    chain_id = hops[OFFSET(0)].case_chain_id,
    child_age_months = hops[OFFSET(0)].child_age_months,
    intake_coord_id = hops[OFFSET(0)].target_provider_id,
    chain_wait_days = (SELECT SUM(h.handoff_wait_days) FROM UNNEST(hops) AS h),
    fax_hops = (SELECT COUNTIF(h.transmission_channel = 'paper_fax') FROM UNNEST(hops) AS h)
FILTER chain_wait_days > 45
RETURN
  chain_id,
  child_age_months,
  clinic.provider_id AS origin_clinic_id,
  intake_coord_id,
  vendor.provider_id AS final_vendor_id,
  total_hops,
  fax_hops,
  chain_wait_days
ORDER BY chain_wait_days DESC
LIMIT 10;


-- ============================================================================
-- QUERY 2: Prospective <=45-Day Compliant Electronic Pathway Discovery
-- Note: Deliberately drops case_chain_id lock to discover feasible new paths.
-- Parameterize remaining_budget_days = 45 - days_elapsed (example: 35 days).
-- ============================================================================
GRAPH a4i_early_intervention.ReferralGraph
MATCH (clinic:CareNode {node_role: 'Screening_Pediatric_Clinic'})
      -[hops:ReferralHandoff]->{2,4}
      (vendor:CareNode {node_role: 'EI_Therapy_Vendor'})
WHERE vendor.accepts_medicaid = TRUE
  AND vendor.bilingual_services_listed = TRUE
  AND vendor.part_c_vendor_enrolled = TRUE
  AND (SELECT COUNTIF(h.transmission_channel = 'paper_fax') FROM UNNEST(hops) AS h) = 0
LET total_hops = ARRAY_LENGTH(hops),
    chain_wait_days = (SELECT SUM(h.handoff_wait_days) FROM UNNEST(hops) AS h),
    first_hop_target = hops[OFFSET(0)].target_provider_id
FILTER chain_wait_days <= 35
RETURN
  clinic.provider_id AS origin_clinic_id,
  first_hop_target AS intake_hub_id,
  vendor.provider_id AS vendor_id,
  vendor.synthetic_organization_name AS vendor_name,
  MIN(total_hops) AS min_hops,
  MIN(chain_wait_days) AS best_wait_days
ORDER BY best_wait_days ASC
LIMIT 10;


-- ============================================================================
-- QUERY 3: Counterfactual Hub Fix Impact (Upgrade paper_fax -> Electronic)
-- ============================================================================
GRAPH a4i_early_intervention.ReferralGraph
MATCH (clinic:CareNode {node_role: 'Screening_Pediatric_Clinic'})
      -[hops:ReferralHandoff]->{2,4}
      (vendor:CareNode {node_role: 'EI_Therapy_Vendor'})
WHERE (SELECT COUNT(DISTINCT h.case_chain_id) FROM UNNEST(hops) AS h) = 1
LET intake_coord_id = hops[OFFSET(0)].target_provider_id,
    chain_wait_days = (SELECT SUM(h.handoff_wait_days) FROM UNNEST(hops) AS h),
    fax_wait_days = (SELECT SUM(IF(h.transmission_channel = 'paper_fax', h.handoff_wait_days, 0)) FROM UNNEST(hops) AS h),
    fax_hops = (SELECT COUNTIF(h.transmission_channel = 'paper_fax') FROM UNNEST(hops) AS h)
FILTER chain_wait_days > 45
RETURN
  intake_coord_id,
  COUNT(*) AS breached_cases,
  SUM(IF(fax_hops > 0, 1, 0)) AS fax_breached_cases,
  ROUND(AVG(chain_wait_days), 1) AS avg_wait_days,
  SUM(fax_wait_days) AS total_fax_wait_days,
  SUM(GREATEST(0, fax_wait_days - fax_hops * 5)) AS est_days_saved_if_electronic
ORDER BY breached_cases DESC, total_fax_wait_days DESC;
