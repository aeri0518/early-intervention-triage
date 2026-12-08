-- Chunk 8: Counterfactual Hub-Fix View (GRAPH_TABLE) & Full Data-Lane Healthcheck
-- Project: qwiklabs-gcp-00-9fde050126b1
-- Dataset: a4i_early_intervention

-- 1. Counterfactual Hub Fix View (exposes ReferralGraphML multi-hop savings in 1 SELECT)
CREATE OR REPLACE VIEW a4i_early_intervention.v_counterfactual_hub_fix AS
SELECT
  gt.*,
  n.synthetic_organization_name AS intake_coord_name,
  n.county_name,
  n.median_internal_wait_days,
  n.active_waitlist_count,
  n.monthly_slot_capacity
FROM GRAPH_TABLE(
  a4i_early_intervention.ReferralGraphML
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
) AS gt
INNER JOIN a4i_early_intervention.care_nodes_ml_enriched AS n
  ON gt.intake_coord_id = n.provider_id
ORDER BY breached_cases DESC, total_fax_wait_days DESC;

-- 2. Full Data-Lane Asset Verification Query (Property Graphs, Tables & Views)
SELECT 'PROPERTY_GRAPH' AS asset_type, property_graph_name AS asset_name
FROM a4i_early_intervention.INFORMATION_SCHEMA.PROPERTY_GRAPHS
UNION ALL
SELECT table_type, table_name
FROM a4i_early_intervention.INFORMATION_SCHEMA.TABLES
ORDER BY asset_type, asset_name;
-- Note: Verify BQML models via CLI with: bq ls --models qwiklabs-gcp-00-9fde050126b1:a4i_early_intervention
