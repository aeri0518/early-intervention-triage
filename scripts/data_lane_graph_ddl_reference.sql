-- =============================================================================
-- Reference DDL for Data Lane Colleague (Do NOT run automatically from Agent!)
-- Project : qwiklabs-gcp-00-9fde050126b1
-- Dataset : a4i_early_intervention (State = NY)
-- =============================================================================
-- Notes:
-- 1. Keep NODE TABLES / EDGE TABLES dataset-qualified and UNBACKTICKED so
--    `REFERENCES CareNode (provider_id)` resolves cleanly.
-- 2. Exclude `provider_geom` (GEOGRAPHY) so all CareNode properties remain
--    scalar GQL types (`latitude` and `longitude` stay available on CareNode).

CREATE OR REPLACE PROPERTY GRAPH a4i_early_intervention.ReferralGraph
  NODE TABLES (
    a4i_early_intervention.pediatric_and_ei_provider_directory AS CareNode
      KEY (provider_id)
      LABEL CareNode
      PROPERTIES ALL COLUMNS EXCEPT (provider_geom)
  )
  EDGE TABLES (
    a4i_early_intervention.deidentified_part_c_referral_logs AS ReferralHandoff
      KEY (referral_event_id)
      SOURCE KEY (source_provider_id) REFERENCES CareNode (provider_id)
      DESTINATION KEY (target_provider_id) REFERENCES CareNode (provider_id)
      LABEL ReferralHandoff
      PROPERTIES ALL COLUMNS
  );
