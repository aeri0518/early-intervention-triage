"""ISO GQL statements run on BigQuery Graph (a4i_early_intervention.ReferralGraph).

Q1 and Q2 are the variable-length traversals the challenge requires. Both
correlate case_chain_id across every hop so one child's inbound handoff is never
stitched to another child's outbound handoff.
"""

GRAPH_DDL = """
CREATE OR REPLACE PROPERTY GRAPH {dataset}.{graph}
  NODE TABLES (
    {dataset}.pediatric_and_ei_provider_directory AS CareNode
      KEY (provider_id)
      LABEL CareNode
      PROPERTIES ALL COLUMNS EXCEPT (provider_geom)
  )
  EDGE TABLES (
    {dataset}.deidentified_part_c_referral_logs AS ReferralHandoff
      KEY (referral_event_id)
      SOURCE KEY (source_provider_id) REFERENCES CareNode (provider_id)
      DESTINATION KEY (target_provider_id) REFERENCES CareNode (provider_id)
      LABEL ReferralHandoff
      PROPERTIES ALL COLUMNS
  );
"""

# Q1: every referral episode as one row, with its hops as an ordered array.
# A 4-hop chain also matches as 2- and 3-hop sub-paths, so keep the longest.
Q1_CHAIN_EPISODES = """
SELECT chain_id, n_hops, hop_list
FROM GRAPH_TABLE(
  {dataset}.{graph}
  MATCH (clinic:CareNode {{node_role: 'Screening_Pediatric_Clinic'}})
        -[hops:ReferralHandoff]->{{2,4}}(dest:CareNode)
  WHERE hops[OFFSET(0)].hop_sequence = 1
    AND (SELECT COUNT(DISTINCT h.case_chain_id) FROM UNNEST(hops) AS h) = 1
  LET chain_id = hops[OFFSET(0)].case_chain_id,
      n_hops = ARRAY_LENGTH(hops),
      hop_list = ARRAY(
        SELECT AS STRUCT h.referral_event_id, h.case_chain_id, h.hop_sequence, h.state_code,
               h.child_home_tract_geoid, h.child_age_months, h.concern_domain,
               h.source_provider_id, h.target_provider_id, h.receiving_agency_id,
               h.handoff_reason, h.transmission_channel, h.handoff_wait_days,
               h.dropoff_rate_pct, CAST(h.referral_date AS STRING) AS referral_date
        FROM UNNEST(hops) AS h ORDER BY h.hop_sequence)
  RETURN chain_id, n_hops, hop_list
)
QUALIFY ROW_NUMBER() OVER (PARTITION BY chain_id ORDER BY n_hops DESC) = 1
"""

# Q2: for each handoff out of a node, look 1 to 2 hops further along the same
# chain for a re-referral bounce. This attributes bounces to the node that sent
# the child into them, which a flat waitlist sort cannot do.
Q2_BOUNCE_ATTRIBUTION = """
GRAPH {dataset}.{graph}
MATCH (src:CareNode)-[out:ReferralHandoff]->(mid:CareNode)
      -[nxt:ReferralHandoff]->{{1,2}}(dst:CareNode)
WHERE (SELECT LOGICAL_AND(h.case_chain_id = out.case_chain_id) FROM UNNEST(nxt) AS h)
LET bounced_after = (SELECT COUNTIF(STARTS_WITH(h.handoff_reason, 'Re-Referral')) FROM UNNEST(nxt) AS h) > 0
RETURN src.provider_id AS node_id,
       out.transmission_channel AS channel_out,
       COUNT(DISTINCT out.case_chain_id) AS chains_out,
       COUNT(DISTINCT IF(bounced_after, out.case_chain_id, NULL)) AS chains_bounced_downstream
GROUP BY node_id, channel_out
"""

PROVIDERS = "SELECT * EXCEPT (provider_geom) FROM `{project}.{dataset}.pediatric_and_ei_provider_directory`"
TRACTS = "SELECT * EXCEPT (tract_geom) FROM `{project}.{dataset}.acs_under5_tract_demographics`"
AGENCIES = "SELECT * EXCEPT (intake_geom) FROM `{project}.{dataset}.idea_part_c_agency_performance`"
NSCH = "SELECT * FROM `{project}.{dataset}.nsch_developmental_screening_survey`"

# Travel guardrail: km from each child's home tract to every eval hub, on the GEOGRAPHY columns.
TRAVEL_KM = """
SELECT LPAD(CAST(t.census_tract_geoid AS STRING), 11, '0') AS census_tract_geoid,
       p.provider_id,
       ST_DISTANCE(t.tract_geom, p.provider_geom) / 1000 AS km
FROM `{project}.{dataset}.acs_under5_tract_demographics` AS t
JOIN `{project}.{dataset}.pediatric_and_ei_provider_directory` AS p
  ON p.node_role = 'Multidisciplinary_Eval_Hub' AND p.state_code = t.state_code
WHERE t.state_code = '{state}'
  AND LPAD(CAST(t.census_tract_geoid AS STRING), 11, '0') IN (
    SELECT DISTINCT LPAD(CAST(child_home_tract_geoid AS STRING), 11, '0')
    FROM `{project}.{dataset}.deidentified_part_c_referral_logs`
    WHERE state_code = '{state}')
"""
