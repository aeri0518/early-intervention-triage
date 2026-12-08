-- Chunk 3: Precomputed NY Tract-to-Provider Spatial Distance Matrix View
-- Project: qwiklabs-gcp-00-9fde050126b1
-- Dataset: a4i_early_intervention
-- Note: Strictly excludes audit_* demographic columns and all-zero limited_english_rate.

CREATE OR REPLACE VIEW `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention.v_tract_to_provider_distance` AS
SELECT
  t.census_tract_geoid,
  t.county_fips,
  t.county_name AS tract_county_name,
  t.children_under_5_count,
  t.poverty_rate,
  t.no_vehicle_rate,
  t.latitude AS tract_latitude,
  t.longitude AS tract_longitude,
  p.provider_id,
  p.synthetic_organization_name,
  p.node_role,
  p.county_name AS provider_county_name,
  p.city AS provider_city,
  p.accepts_medicaid,
  p.bilingual_services_listed,
  p.part_c_vendor_enrolled,
  p.monthly_slot_capacity,
  p.active_waitlist_count,
  p.median_internal_wait_days,
  p.latitude AS provider_latitude,
  p.longitude AS provider_longitude,
  ROUND(ST_DISTANCE(ST_CENTROID(t.tract_geom), p.provider_geom) / 1000.0, 2) AS distance_km,
  -- Flag high zero-vehicle tracts when provider is >15 km away (suggests tele-eval or mobile support)
  (t.no_vehicle_rate >= 0.25 AND ST_DISTANCE(ST_CENTROID(t.tract_geom), p.provider_geom) / 1000.0 > 15.0) AS zero_vehicle_travel_flag
FROM `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention.acs_under5_tract_demographics` AS t
CROSS JOIN `qwiklabs-gcp-00-9fde050126b1.a4i_early_intervention.pediatric_and_ei_provider_directory` AS p
WHERE t.state_code = 'NY'
  AND p.state_code = 'NY';
