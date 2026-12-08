"""ISO/IEC 39075 GQL multi-hop traversal tools on `a4i_early_intervention.ReferralGraph`.

Strictly read-only:
- Executes genuine BigQuery ISO GQL (`GRAPH <dataset>.<graph> MATCH ... -{2,4}-> ...`)
  whenever the data colleague's `ReferralGraph` is live in BigQuery.
- Never runs `CREATE` / `DROP` DDL. If `ReferralGraph` has not been created yet in BigQuery
  during parallel team development, falls back transparently to a read-only multi-hop
  relational traversal over the exact same vertex/edge tables and surfaces
  `execution_mode = 'readonly_emulation_awaiting_referral_graph_ddl'`.
"""

from __future__ import annotations

import logging
import os
import time
from typing import Any

import pandas as pd
from google.adk.tools.tool_context import ToolContext

from ..config import BQ_LOCATION, DATASET, GRAPH_NAME, PROJECT_ID, STATE_CODE
from .data_loader import load_state_table

logger = logging.getLogger(__name__)

_GRAPH_EXISTS_CACHE: tuple[float, bool] | None = None


def check_referral_graph_exists(ttl_seconds: float = 45.0) -> bool:
    """Checks INFORMATION_SCHEMA.PROPERTY_GRAPHS (read-only) with short TTL cache."""
    global _GRAPH_EXISTS_CACHE  # noqa: PLW0603
    if os.getenv("A4I_OFFLINE_PARQUET", "0") == "1":
        return False
    now = time.monotonic()
    if _GRAPH_EXISTS_CACHE is not None and (now - _GRAPH_EXISTS_CACHE[0]) < ttl_seconds:
        return _GRAPH_EXISTS_CACHE[1]
    try:
        from google.api_core import retry as api_retry
        from google.cloud import bigquery

        client = bigquery.Client(project=PROJECT_ID, location=BQ_LOCATION)
        sql = (
            f"SELECT COUNT(*) AS cnt "
            f"FROM `{PROJECT_ID}.{DATASET}.INFORMATION_SCHEMA.PROPERTY_GRAPHS` "
            f"WHERE LOWER(property_graph_name) = LOWER(@graph_name)"
        )
        cfg = bigquery.QueryJobConfig(
            query_parameters=[
                bigquery.ScalarQueryParameter("graph_name", "STRING", GRAPH_NAME)
            ]
        )
        fast_retry = api_retry.Retry(deadline=6.0)
        rows = list(
            client.query(sql, job_config=cfg, retry=fast_retry, timeout=6.0).result(
                timeout=6.0, retry=fast_retry
            )
        )
        exists = bool(rows and int(rows[0].cnt) > 0)
        _GRAPH_EXISTS_CACHE = (now, exists)
        return exists
    except Exception as exc:  # noqa: BLE001
        logger.debug("Property graph existence check skipped (%s)", exc)
        _GRAPH_EXISTS_CACHE = (now, False)
        return False


def discover_candidate_pathways_for_network(
    requires_bilingual_spanish: bool = False,
    medicaid_enrolled: bool = True,
    allow_2hop_fast_track: bool = False,
    origin_clinic_id: str | None = None,
) -> dict[str, Any]:
    """Discovers valid non-fax multi-hop pathways Clinic -> Coordinator -> [Eval_Hub] -> Therapy_Vendor.

    CRITICAL SCHEMA RULE:
    - `part_c_vendor_enrolled = TRUE` is enforced ONLY on downstream Part C nodes
      (`Part_C_Intake_Coordinator`, `Multidisciplinary_Eval_Hub`, `EI_Therapy_Vendor`),
      NEVER on Hop-0 `Screening_Pediatric_Clinic` (primary care clinics have `part_c_vendor_enrolled = FALSE`).
    """
    graph_fqn = f"`{PROJECT_ID}.{DATASET}.{GRAPH_NAME}`"
    gql_query = f"""
GRAPH {graph_fqn}
MATCH (clinic:CareNode {{node_role: 'Screening_Pediatric_Clinic'}})
      -[hops:ReferralHandoff]->{{2,3}}
      (vendor:CareNode {{node_role: 'EI_Therapy_Vendor'}})
WHERE clinic.state_code = @state_code
  AND vendor.part_c_vendor_enrolled = TRUE
  AND (@medicaid_req = FALSE OR vendor.accepts_medicaid = TRUE)
  AND (@bilingual_req = FALSE OR vendor.bilingual_services_listed = TRUE)
  AND (@origin_clinic = '' OR clinic.provider_id = @origin_clinic)
  AND (SELECT COUNTIF(h.transmission_channel = 'paper_fax') FROM UNNEST(hops) AS h) = 0
  AND (SELECT COUNTIF(STARTS_WITH(h.handoff_reason, 'Re-Referral Bounce')) FROM UNNEST(hops) AS h) = 0
LET n_hops = ARRAY_LENGTH(hops),
    coord_id = hops[OFFSET(0)].target_provider_id,
    eval_or_vendor_id = hops[OFFSET(1)].target_provider_id,
    historical_sum_wait = (SELECT SUM(h.handoff_wait_days) FROM UNNEST(hops) AS h)
FILTER (@allow_2hop = TRUE AND n_hops IN (2, 3)) OR (@allow_2hop = FALSE AND n_hops = 3)
RETURN DISTINCT
  n_hops,
  clinic.provider_id AS origin_clinic_id,
  coord_id AS intake_coordinator_id,
  IF(n_hops = 3, eval_or_vendor_id, NULL) AS eval_hub_id,
  vendor.provider_id AS therapy_vendor_id,
  hops[OFFSET(0)].transmission_channel AS hop1_channel,
  hops[OFFSET(1)].transmission_channel AS hop2_channel,
  IF(n_hops = 3, hops[OFFSET(2)].transmission_channel, NULL) AS hop3_channel
"""

    execution_mode = "readonly_emulation_awaiting_referral_graph_ddl"
    gql_rows: list[dict[str, Any]] = []

    if check_referral_graph_exists():
        try:
            from google.cloud import bigquery

            client = bigquery.Client(project=PROJECT_ID, location=BQ_LOCATION)
            cfg = bigquery.QueryJobConfig(
                query_parameters=[
                    bigquery.ScalarQueryParameter("state_code", "STRING", STATE_CODE),
                    bigquery.ScalarQueryParameter("medicaid_req", "BOOL", bool(medicaid_enrolled)),
                    bigquery.ScalarQueryParameter(
                        "bilingual_req", "BOOL", bool(requires_bilingual_spanish)
                    ),
                    bigquery.ScalarQueryParameter(
                        "origin_clinic", "STRING", origin_clinic_id or ""
                    ),
                    bigquery.ScalarQueryParameter("allow_2hop", "BOOL", bool(allow_2hop_fast_track)),
                ]
            )
            df_gql = client.query(gql_query, job_config=cfg).to_dataframe()
            gql_rows = df_gql.to_dict(orient="records")
            execution_mode = "bigquery_iso_gql"
        except Exception as exc:  # noqa: BLE001
            logger.warning("ISO GQL execution fell back to read-only graph emulation: %s", exc)

    prov = load_state_table("pediatric_and_ei_provider_directory")
    logs = load_state_table("deidentified_part_c_referral_logs")
    prov_map = {str(r["provider_id"]): r.to_dict() for _, r in prov.iterrows()}

    # Build aggregated directed edge statistics from historical logs
    edge_stats: dict[tuple[str, str, str], dict[str, Any]] = {}
    for (src, dst, ch), grp in logs.groupby(
        ["source_provider_id", "target_provider_id", "transmission_channel"]
    ):
        has_bounce = bool(
            grp["handoff_reason"].astype(str).str.startswith("Re-Referral Bounce").any()
        )
        edge_stats[(str(src), str(dst), str(ch))] = {
            "source_provider_id": str(src),
            "target_provider_id": str(dst),
            "transmission_channel": str(ch),
            "historical_mean_wait_days": round(float(grp["handoff_wait_days"].mean()), 2),
            "historical_min_wait_days": int(grp["handoff_wait_days"].min()),
            "historical_max_wait_days": int(grp["handoff_wait_days"].max()),
            "historical_mean_dropoff_pct": round(float(grp["dropoff_rate_pct"].mean()), 4),
            "sample_handoff_reason": str(grp["handoff_reason"].iloc[0]),
            "is_bounce_edge": has_bounce,
            "observed_events": int(len(grp)),
        }

    def _node_passes_downstream_rules(pid: str | None) -> tuple[bool, list[str]]:
        if not pid or pid not in prov_map:
            return False, ["missing_provider"]
        p = prov_map[pid]
        reasons = []
        if not bool(p["part_c_vendor_enrolled"]):
            reasons.append(f"{pid} ({p['node_role']}) has part_c_vendor_enrolled=FALSE")
        if medicaid_enrolled and not bool(p["accepts_medicaid"]):
            reasons.append(f"{pid} ({p['node_role']}) has accepts_medicaid=FALSE")
        if requires_bilingual_spanish and not bool(p["bilingual_services_listed"]):
            reasons.append(f"{pid} ({p['node_role']}) lacks Spanish bilingual_services_listed")
        return len(reasons) == 0, reasons

    # Enumerate structural paths (either confirming GQL rows or via read-only graph adjacency)
    pathways: list[dict[str, Any]] = []
    rejected_barriers: list[dict[str, Any]] = []

    if execution_mode == "bigquery_iso_gql" and gql_rows:
        candidate_tuples = []
        for r in gql_rows:
            candidate_tuples.append(
                (
                    str(r["origin_clinic_id"]),
                    str(r["intake_coordinator_id"]),
                    str(r["eval_hub_id"]) if pd.notna(r.get("eval_hub_id")) and r.get("eval_hub_id") else None,
                    str(r["therapy_vendor_id"]),
                    str(r["hop1_channel"]),
                    str(r["hop2_channel"]),
                    str(r["hop3_channel"]) if pd.notna(r.get("hop3_channel")) and r.get("hop3_channel") else None,
                )
            )
    else:
        candidate_tuples = _enumerate_structural_tuples(
            prov_map=prov_map,
            edge_stats=edge_stats,
            origin_clinic_id=origin_clinic_id,
            allow_2hop_fast_track=allow_2hop_fast_track,
        )

    seen_keys: set[tuple] = set()
    for clinic_id, coord_id, eval_id, vendor_id, ch1, ch2, ch3 in candidate_tuples:
        key = (clinic_id, coord_id, eval_id or "", vendor_id, ch1, ch2, ch3 or "")
        if key in seen_keys:
            continue
        seen_keys.add(key)

        # Enforce downstream capability rules on Coordinator, Eval_Hub (if 3-hop), and Therapy_Vendor
        ok_coord, r_coord = _node_passes_downstream_rules(coord_id)
        ok_eval, r_eval = (True, []) if eval_id is None else _node_passes_downstream_rules(eval_id)
        ok_vend, r_vend = _node_passes_downstream_rules(vendor_id)

        if not (ok_coord and ok_eval and ok_vend):
            rejected_barriers.append(
                {
                    "attempted_nodes": [n for n in [clinic_id, coord_id, eval_id, vendor_id] if n],
                    "barriers": r_coord + r_eval + r_vend,
                }
            )
            continue

        e1 = edge_stats.get((clinic_id, coord_id, ch1))
        if eval_id is None:
            e2 = edge_stats.get((coord_id, vendor_id, ch2))
            edges = [e1, e2]
            node_ids = [clinic_id, coord_id, vendor_id]
        else:
            e2 = edge_stats.get((coord_id, eval_id, ch2))
            e3 = edge_stats.get((eval_id, vendor_id, ch3 or ""))
            edges = [e1, e2, e3]
            node_ids = [clinic_id, coord_id, eval_id, vendor_id]

        if any(e is None for e in edges):
            continue

        hist_wait = round(sum(float(e["historical_mean_wait_days"]) for e in edges), 1)
        pathways.append(
            {
                "pathway_id": "->".join(node_ids) + f"[{ch1},{ch2}" + (f",{ch3}]" if ch3 else "]"),
                "n_hops": len(edges),
                "node_ids": node_ids,
                "nodes": [
                    {
                        "provider_id": nid,
                        "organization_name": str(prov_map[nid]["synthetic_organization_name"]),
                        "node_role": str(prov_map[nid]["node_role"]),
                        "county_name": str(prov_map[nid]["county_name"]),
                        "accepts_medicaid": bool(prov_map[nid]["accepts_medicaid"]),
                        "bilingual_services_listed": bool(prov_map[nid]["bilingual_services_listed"]),
                        "part_c_vendor_enrolled": bool(prov_map[nid]["part_c_vendor_enrolled"]),
                        "monthly_slot_capacity": int(prov_map[nid]["monthly_slot_capacity"]),
                        "active_waitlist_count": int(prov_map[nid]["active_waitlist_count"]),
                        "median_internal_wait_days": int(prov_map[nid]["median_internal_wait_days"]),
                        "latitude": float(prov_map[nid]["latitude"]),
                        "longitude": float(prov_map[nid]["longitude"]),
                    }
                    for nid in node_ids
                ],
                "hops": [
                    {
                        "hop_sequence": i + 1,
                        **e,
                    }
                    for i, e in enumerate(edges)
                ],
                "historical_mean_total_wait_days": hist_wait,
            }
        )

    # Also capture explicit local capability barriers on saturated/non-bilingual hubs (013..016, 021..025)
    local_hub_barriers = _summarize_network_barriers(
        prov_map=prov_map,
        edge_stats=edge_stats,
        requires_bilingual_spanish=requires_bilingual_spanish,
        medicaid_enrolled=medicaid_enrolled,
    )

    pathways.sort(key=lambda p: p["historical_mean_total_wait_days"])
    return {
        "execution_mode": execution_mode,
        "iso_gql_query": gql_query.strip(),
        "candidate_count": len(pathways),
        "candidate_pathways": pathways,
        "capability_rejected_paths_sample": rejected_barriers[:8],
        "network_barrier_diagnostics": local_hub_barriers,
    }


def _enumerate_structural_tuples(
    prov_map: dict[str, dict[str, Any]],
    edge_stats: dict[tuple[str, str, str], dict[str, Any]],
    origin_clinic_id: str | None,
    allow_2hop_fast_track: bool,
) -> list[tuple[str, str, str | None, str, str, str, str | None]]:
    """Enumerates non-fax, non-bounce 2..3 hop paths from the directed ReferralHandoff edge set."""
    out: list[tuple[str, str, str | None, str, str, str, str | None]] = []
    valid_edges = [
        e
        for e in edge_stats.values()
        if e["transmission_channel"] != "paper_fax" and not e["is_bounce_edge"]
    ]
    by_src: dict[str, list[dict[str, Any]]] = {}
    for e in valid_edges:
        by_src.setdefault(e["source_provider_id"], []).append(e)

    clinics = [
        pid
        for pid, p in prov_map.items()
        if p["node_role"] == "Screening_Pediatric_Clinic"
        and (not origin_clinic_id or pid == origin_clinic_id)
    ]

    for c_id in sorted(clinics):
        for e1 in by_src.get(c_id, []):
            coord_id = e1["target_provider_id"]
            if prov_map.get(coord_id, {}).get("node_role") != "Part_C_Intake_Coordinator":
                continue
            for e2 in by_src.get(coord_id, []):
                mid_id = e2["target_provider_id"]
                mid_role = prov_map.get(mid_id, {}).get("node_role")
                if allow_2hop_fast_track and mid_role == "EI_Therapy_Vendor":
                    out.append(
                        (
                            c_id,
                            coord_id,
                            None,
                            mid_id,
                            e1["transmission_channel"],
                            e2["transmission_channel"],
                            None,
                        )
                    )
                elif mid_role == "Multidisciplinary_Eval_Hub":
                    for e3 in by_src.get(mid_id, []):
                        vend_id = e3["target_provider_id"]
                        if prov_map.get(vend_id, {}).get("node_role") == "EI_Therapy_Vendor":
                            out.append(
                                (
                                    c_id,
                                    coord_id,
                                    mid_id,
                                    vend_id,
                                    e1["transmission_channel"],
                                    e2["transmission_channel"],
                                    e3["transmission_channel"],
                                )
                            )
    return out


def _summarize_network_barriers(
    prov_map: dict[str, dict[str, Any]],
    edge_stats: dict[tuple[str, str, str], dict[str, Any]],
    requires_bilingual_spanish: bool,
    medicaid_enrolled: bool,
) -> list[dict[str, Any]]:
    """Lists exact node/edge barriers explaining why local naive options fail <=45d or eligibility."""
    diagnostics: list[dict[str, Any]] = []
    for pid, p in sorted(prov_map.items()):
        role = str(p["node_role"])
        if role not in {"Multidisciplinary_Eval_Hub", "EI_Therapy_Vendor"}:
            continue
        issues: list[str] = []
        if not bool(p["part_c_vendor_enrolled"]):
            issues.append("Not enrolled as an IDEA Part C vendor (part_c_vendor_enrolled=FALSE)")
        if medicaid_enrolled and not bool(p["accepts_medicaid"]):
            issues.append("Does not accept Medicaid (accepts_medicaid=FALSE)")
        if requires_bilingual_spanish and not bool(p["bilingual_services_listed"]):
            issues.append("Missing Spanish bilingual evaluator/therapist (bilingual_services_listed=FALSE)")
        if int(p["active_waitlist_count"]) >= 48:
            issues.append(
                f"Severe waitlist saturation ({p['active_waitlist_count']} children waiting vs "
                f"{p['monthly_slot_capacity']} monthly capacity; {p['median_internal_wait_days']}d internal wait)"
            )
        # Check if fed primarily by paper_fax in ReferralGraph
        fax_inbound = [
            e
            for e in edge_stats.values()
            if e["target_provider_id"] == pid and e["transmission_channel"] == "paper_fax"
        ]
        if fax_inbound:
            avg_fax = round(
                sum(e["historical_mean_wait_days"] for e in fax_inbound) / len(fax_inbound), 1
            )
            issues.append(
                f"Receives paper_fax handoffs averaging {avg_fax} wait days and triggering re-referral bounces"
            )
        if issues:
            diagnostics.append(
                {
                    "provider_id": pid,
                    "organization_name": str(p["synthetic_organization_name"]),
                    "node_role": role,
                    "county_name": str(p["county_name"]),
                    "barriers": issues,
                }
            )
    return diagnostics


def trace_naive_bounce_chains(origin_clinic_id: str | None = None) -> dict[str, Any]:
    """Traces correlated `case_chain_id` 2-to-4-hop bounce loops & intermediary bottleneck hubs via live ISO GQL."""
    graph_fqn = f"`{PROJECT_ID}.{DATASET}.{GRAPH_NAME}`"
    gql_chains_sql = f"""
WITH full_gql_chains AS (
  SELECT *
  FROM GRAPH_TABLE(
    {graph_fqn}
    MATCH (clinic:CareNode {{node_role: 'Screening_Pediatric_Clinic'}})
          -[hops:ReferralHandoff]->{{2,4}}
          (vendor:CareNode {{node_role: 'EI_Therapy_Vendor'}})
    WHERE clinic.state_code = @state_code
      AND (SELECT COUNT(DISTINCT h.case_chain_id) FROM UNNEST(hops) AS h) = 1
      AND hops[OFFSET(0)].hop_sequence = 1
    LET chain_id = hops[OFFSET(0)].case_chain_id,
        n_hops = ARRAY_LENGTH(hops),
        child_age_months = hops[OFFSET(0)].child_age_months,
        concern_domain = hops[OFFSET(0)].concern_domain,
        coord_id = hops[OFFSET(0)].target_provider_id,
        mid_hub_id = IF(ARRAY_LENGTH(hops) >= 3, hops[OFFSET(1)].target_provider_id, NULL),
        bounce_from_id = (
          SELECT ANY_VALUE(h.source_provider_id)
          FROM UNNEST(hops) AS h
          WHERE STARTS_WITH(h.handoff_reason, 'Re-Referral Bounce')
        ),
        bounce_to_id = (
          SELECT ANY_VALUE(h.target_provider_id)
          FROM UNNEST(hops) AS h
          WHERE STARTS_WITH(h.handoff_reason, 'Re-Referral Bounce')
        ),
        bounce_reason = (
          SELECT ANY_VALUE(h.handoff_reason)
          FROM UNNEST(hops) AS h
          WHERE STARTS_WITH(h.handoff_reason, 'Re-Referral Bounce')
        ),
        total_wait_days = (SELECT SUM(h.handoff_wait_days) FROM UNNEST(hops) AS h),
        fax_hops = (SELECT COUNTIF(h.transmission_channel = 'paper_fax') FROM UNNEST(hops) AS h),
        path_trace = ARRAY_TO_STRING(
          ARRAY(
            SELECT CONCAT(
              h.source_provider_id, ' -[', h.transmission_channel, ':', CAST(h.handoff_wait_days AS STRING), 'd | ', h.handoff_reason, ']-> ', h.target_provider_id
            )
            FROM UNNEST(hops) AS h
            ORDER BY h.hop_sequence
          ),
          ' ==> '
        )
    RETURN
      chain_id,
      n_hops,
      child_age_months,
      concern_domain,
      clinic.provider_id AS origin_clinic_id,
      coord_id,
      mid_hub_id,
      bounce_from_id,
      bounce_to_id,
      bounce_reason,
      vendor.provider_id AS final_vendor_id,
      total_wait_days,
      fax_hops,
      path_trace
  )
  QUALIFY ROW_NUMBER() OVER (PARTITION BY chain_id ORDER BY n_hops DESC) = 1
)
SELECT * FROM full_gql_chains ORDER BY total_wait_days DESC
"""

    gql_intermediary_hubs_sql = f"""
WITH full_gql_chains AS (
  SELECT *
  FROM GRAPH_TABLE(
    {graph_fqn}
    MATCH (clinic:CareNode {{node_role: 'Screening_Pediatric_Clinic'}})
          -[hops:ReferralHandoff]->{{2,4}}
          (vendor:CareNode {{node_role: 'EI_Therapy_Vendor'}})
    WHERE clinic.state_code = @state_code
      AND (SELECT COUNT(DISTINCT h.case_chain_id) FROM UNNEST(hops) AS h) = 1
      AND hops[OFFSET(0)].hop_sequence = 1
    LET chain_id = hops[OFFSET(0)].case_chain_id,
        n_hops = ARRAY_LENGTH(hops),
        coord_id = hops[OFFSET(0)].target_provider_id,
        mid_hub_id = IF(ARRAY_LENGTH(hops) >= 3, hops[OFFSET(1)].target_provider_id, NULL),
        bounce_from_id = (
          SELECT ANY_VALUE(h.source_provider_id)
          FROM UNNEST(hops) AS h
          WHERE STARTS_WITH(h.handoff_reason, 'Re-Referral Bounce')
        ),
        total_wait_days = (SELECT SUM(h.handoff_wait_days) FROM UNNEST(hops) AS h)
    RETURN chain_id, n_hops, coord_id, mid_hub_id, bounce_from_id, total_wait_days
  )
  QUALIFY ROW_NUMBER() OVER (PARTITION BY chain_id ORDER BY n_hops DESC) = 1
)
SELECT
  p.provider_id AS middle_hub_id,
  p.node_role,
  p.synthetic_organization_name AS organization_name,
  p.median_internal_wait_days AS flat_median_internal_wait_days,
  p.active_waitlist_count AS flat_active_waitlist_count,
  COUNT(*) AS routed_episodes,
  COUNTIF(g.n_hops >= 3) AS chains_3plus_hops,
  COUNTIF(g.n_hops = 4) AS four_hop_bounce_loops,
  COUNTIF(g.bounce_from_id IS NOT NULL) AS re_referral_bounce_chains,
  COUNTIF(g.total_wait_days > 45) AS breached_over_45d_episodes,
  ROUND(AVG(g.total_wait_days), 1) AS mean_episode_wait_days,
  SUM(GREATEST(g.total_wait_days - 45, 0)) AS total_excess_days_over_45
FROM full_gql_chains AS g
INNER JOIN `{PROJECT_ID}.{DATASET}.pediatric_and_ei_provider_directory` AS p
  ON p.provider_id IN (g.coord_id, g.mid_hub_id, g.bounce_from_id)
GROUP BY 1, 2, 3, 4, 5
ORDER BY breached_over_45d_episodes DESC, total_excess_days_over_45 DESC
"""

    if check_referral_graph_exists():
        try:
            from google.api_core import retry as api_retry
            from google.cloud import bigquery

            client = bigquery.Client(project=PROJECT_ID, location=BQ_LOCATION)
            cfg = bigquery.QueryJobConfig(
                query_parameters=[
                    bigquery.ScalarQueryParameter("state_code", "STRING", STATE_CODE)
                ]
            )
            fast_retry = api_retry.Retry(deadline=15.0)
            df_chains = (
                client.query(gql_chains_sql, job_config=cfg, retry=fast_retry, timeout=15.0)
                .result(timeout=15.0, retry=fast_retry)
                .to_dataframe()
            )
            df_hubs = (
                client.query(
                    gql_intermediary_hubs_sql, job_config=cfg, retry=fast_retry, timeout=15.0
                )
                .result(timeout=15.0, retry=fast_retry)
                .to_dataframe()
            )

            episodes_gql = []
            for _, r in df_chains.iterrows():
                hops_parsed = []
                for idx_seg, seg in enumerate(str(r["path_trace"]).split(" ==> ")):
                    hops_parsed.append({"hop_sequence": idx_seg + 1, "segment": seg})
                episodes_gql.append(
                    {
                        "case_chain_id": str(r["chain_id"]),
                        "origin_clinic_id": str(r["origin_clinic_id"]),
                        "intake_coordinator_id": str(r["coord_id"]),
                        "middle_eval_hub_id": (
                            str(r["mid_hub_id"]) if pd.notna(r["mid_hub_id"]) else None
                        ),
                        "bounce_from_hub_id": (
                            str(r["bounce_from_id"]) if pd.notna(r["bounce_from_id"]) else None
                        ),
                        "bounce_to_hub_id": (
                            str(r["bounce_to_id"]) if pd.notna(r["bounce_to_id"]) else None
                        ),
                        "bounce_reason": (
                            str(r["bounce_reason"]) if pd.notna(r["bounce_reason"]) else None
                        ),
                        "total_hops": int(r["n_hops"]),
                        "fax_hops": int(r["fax_hops"]),
                        "total_wait_days": int(r["total_wait_days"]),
                        "breached_45d": int(r["total_wait_days"]) > 45,
                        "child_age_months": int(r["child_age_months"]),
                        "concern_domain": str(r["concern_domain"]),
                        "path_trace": str(r["path_trace"]),
                        "hops": hops_parsed,
                    }
                )

            all_middle_hubs = df_hubs.to_dict(orient="records")
            coord_rows_gql = [
                {
                    "coordinator_id": str(h["middle_hub_id"]),
                    **h,
                }
                for h in all_middle_hubs
                if h["node_role"] == "Part_C_Intake_Coordinator"
            ]

            breached_eps = [e for e in episodes_gql if e["breached_45d"]]
            if origin_clinic_id:
                matching = [e for e in breached_eps if e["origin_clinic_id"] == origin_clinic_id]
                if matching:
                    breached_eps = matching

            return {
                "execution_mode": "bigquery_iso_gql_graph_table",
                "iso_gql_query": gql_intermediary_hubs_sql.strip(),
                "total_historical_chains": len(episodes_gql),
                "total_breached_over_45d": sum(1 for e in episodes_gql if e["breached_45d"]),
                "naive_default_bounce_example": breached_eps[0] if breached_eps else None,
                "top_breached_chains": breached_eps[:5],
                "coordinator_bounce_hub_ranking": coord_rows_gql,
                "all_intermediary_bottleneck_hubs_gql": all_middle_hubs,
            }
        except Exception as exc:  # noqa: BLE001
            logger.warning("GQL breach trace fell back to offline emulation: %s", exc)

    prov = load_state_table("pediatric_and_ei_provider_directory")
    logs = load_state_table("deidentified_part_c_referral_logs")
    prov_map = {str(r["provider_id"]): r.to_dict() for _, r in prov.iterrows()}

    # Offline fallback when running without BigQuery network access
    episodes: list[dict[str, Any]] = []
    for chain_id, grp in logs.sort_values("hop_sequence").groupby("case_chain_id"):
        hops_list = []
        for _, h in grp.iterrows():
            hops_list.append(
                {
                    "hop_sequence": int(h["hop_sequence"]),
                    "source_provider_id": str(h["source_provider_id"]),
                    "target_provider_id": str(h["target_provider_id"]),
                    "transmission_channel": str(h["transmission_channel"]),
                    "handoff_wait_days": int(h["handoff_wait_days"]),
                    "handoff_reason": str(h["handoff_reason"]),
                    "dropoff_rate_pct": round(float(h["dropoff_rate_pct"]), 3),
                }
            )
        total_wait = sum(x["handoff_wait_days"] for x in hops_list)
        first_src = hops_list[0]["source_provider_id"]
        coord_id = hops_list[0]["target_provider_id"]
        episodes.append(
            {
                "case_chain_id": str(chain_id),
                "origin_clinic_id": first_src,
                "intake_coordinator_id": coord_id,
                "total_hops": len(hops_list),
                "fax_hops": sum(1 for x in hops_list if x["transmission_channel"] == "paper_fax"),
                "total_wait_days": total_wait,
                "breached_45d": total_wait > 45,
                "child_age_months": int(grp["child_age_months"].iloc[0]),
                "concern_domain": str(grp["concern_domain"].iloc[0]),
                "hops": hops_list,
            }
        )

    coord_rows = []
    for cid, c_eps in pd.DataFrame(episodes).groupby("intake_coordinator_id"):
        p = prov_map.get(str(cid), {})
        coord_rows.append(
            {
                "coordinator_id": str(cid),
                "organization_name": str(p.get("synthetic_organization_name", cid)),
                "flat_active_waitlist_count": int(p.get("active_waitlist_count", 0)),
                "flat_median_internal_wait_days": int(p.get("median_internal_wait_days", 0)),
                "routed_episodes": int(len(c_eps)),
                "chains_3plus_hops": int((c_eps["total_hops"] >= 3).sum()),
                "breached_over_45d_episodes": int(c_eps["breached_45d"].sum()),
                "mean_episode_wait_days": round(float(c_eps["total_wait_days"].mean()), 1),
            }
        )
    coord_rows.sort(
        key=lambda x: (x["breached_over_45d_episodes"], x["mean_episode_wait_days"]),
        reverse=True,
    )

    breached_eps = [e for e in episodes if e["breached_45d"]]
    if origin_clinic_id:
        matching = [e for e in breached_eps if e["origin_clinic_id"] == origin_clinic_id]
        if matching:
            breached_eps = matching
    breached_eps.sort(key=lambda e: e["total_wait_days"], reverse=True)

    return {
        "execution_mode": "readonly_emulation_awaiting_referral_graph_ddl",
        "iso_gql_query": gql_intermediary_hubs_sql.strip(),
        "total_historical_chains": len(episodes),
        "total_breached_over_45d": sum(1 for e in episodes if e["breached_45d"]),
        "naive_default_bounce_example": breached_eps[0] if breached_eps else None,
        "top_breached_chains": breached_eps[:5],
        "coordinator_bounce_hub_ranking": coord_rows,
    }


def discover_and_compare_graph_pathways(
    requires_bilingual_spanish: bool = True,
    medicaid_enrolled: bool = True,
    allow_2hop_fast_track: bool = False,
    origin_clinic_id: str = "",
    tool_context: ToolContext | None = None,
) -> dict[str, Any]:
    """ADK FunctionTool: Runs ISO GQL candidate pathway discovery + naive bounce path comparison."""
    # If intake_context_data is already in session state, infer defaults in cohort or single mode
    intake = (tool_context.state.get("intake_context_data") if tool_context else None) or {}
    mode = intake.get("mode", "single")

    if mode == "cohort":
        # Enumerate full network pathways across all clinics so the MILP optimizer can route all 100 children
        all_paths = discover_candidate_pathways_for_network(
            requires_bilingual_spanish=False,
            medicaid_enrolled=False,
            allow_2hop_fast_track=True,
            origin_clinic_id=None,
        )
        bilingual_medicaid_paths = discover_candidate_pathways_for_network(
            requires_bilingual_spanish=True,
            medicaid_enrolled=True,
            allow_2hop_fast_track=False,
            origin_clinic_id=None,
        )
        naive_trace = trace_naive_bounce_chains(origin_clinic_id=None)
        result = {
            "mode": "cohort",
            "execution_mode": all_paths["execution_mode"],
            "iso_gql_query": all_paths["iso_gql_query"],
            "total_unconstrained_electronic_paths": all_paths["candidate_count"],
            "bilingual_medicaid_3hop_paths_count": bilingual_medicaid_paths["candidate_count"],
            "bilingual_medicaid_sample_paths": bilingual_medicaid_paths["candidate_pathways"][:6],
            "network_barrier_diagnostics": bilingual_medicaid_paths["network_barrier_diagnostics"],
            "naive_bounce_diagnosis": naive_trace,
        }
        if tool_context is not None:
            tool_context.state["graph_analysis_data"] = {
                **result,
                "all_candidate_pathways": all_paths["candidate_pathways"],
            }
        return result

    # Single-child mode
    cases = intake.get("cases") or []
    if cases:
        c0 = cases[0]
        requires_bilingual_spanish = bool(c0["requires_bilingual_spanish"])
        medicaid_enrolled = bool(c0["medicaid_enrolled"])
        allow_2hop_fast_track = bool(c0.get("prior_eval_completed", False))
        origin_clinic_id = origin_clinic_id or str(c0["origin_clinic_id"])

    # Search both from the assigned origin clinic AND across alternate NY clinics if needed
    clinic_paths = discover_candidate_pathways_for_network(
        requires_bilingual_spanish=requires_bilingual_spanish,
        medicaid_enrolled=medicaid_enrolled,
        allow_2hop_fast_track=allow_2hop_fast_track,
        origin_clinic_id=origin_clinic_id or None,
    )
    statewide_paths = discover_candidate_pathways_for_network(
        requires_bilingual_spanish=requires_bilingual_spanish,
        medicaid_enrolled=medicaid_enrolled,
        allow_2hop_fast_track=allow_2hop_fast_track,
        origin_clinic_id=None,
    )
    naive_trace = trace_naive_bounce_chains(origin_clinic_id=origin_clinic_id or None)

    combined_paths = clinic_paths["candidate_pathways"] or statewide_paths["candidate_pathways"]
    result = {
        "mode": "single",
        "execution_mode": clinic_paths["execution_mode"],
        "iso_gql_query": clinic_paths["iso_gql_query"],
        "origin_clinic_id": origin_clinic_id,
        "origin_clinic_candidate_count": clinic_paths["candidate_count"],
        "statewide_candidate_count": statewide_paths["candidate_count"],
        "candidate_pathways": combined_paths[:12],
        "network_barrier_diagnostics": statewide_paths["network_barrier_diagnostics"],
        "naive_bounce_diagnosis": naive_trace,
    }
    if tool_context is not None:
        tool_context.state["graph_analysis_data"] = {
            **result,
            "all_candidate_pathways": statewide_paths["candidate_pathways"],
        }
    return result


def simulate_hub_fax_to_ehr_fix_gql(
    coordinator_id: str = "SYN-PROV-NY-012",
    tool_context: ToolContext | None = None,
) -> dict[str, Any]:
    """ADK FunctionTool: Counterfactual ISO GQL simulation upgrading one paper_fax coordinator to e-referral."""
    graph_fqn = f"`{PROJECT_ID}.{DATASET}.{GRAPH_NAME}`"
    gql_counterfactual_sql = f"""
WITH ehr_hop_baselines AS (
  SELECT
    hop_sequence,
    AVG(handoff_wait_days) AS avg_ehr_wait
  FROM `{PROJECT_ID}.{DATASET}.deidentified_part_c_referral_logs`
  WHERE state_code = @state_code AND transmission_channel = 'ehr_electronic_portal'
  GROUP BY hop_sequence
),
gql_trajectories AS (
  SELECT *
  FROM GRAPH_TABLE(
    {graph_fqn}
    MATCH (clinic:CareNode {{node_role: 'Screening_Pediatric_Clinic'}})
          -[hops:ReferralHandoff]->{{2,4}}
          (vendor:CareNode {{node_role: 'EI_Therapy_Vendor'}})
    WHERE clinic.state_code = @state_code
      AND (SELECT COUNT(DISTINCT h.case_chain_id) FROM UNNEST(hops) AS h) = 1
      AND hops[OFFSET(0)].hop_sequence = 1
    LET chain_id = hops[OFFSET(0)].case_chain_id,
        n_hops = ARRAY_LENGTH(hops),
        coord_id = hops[OFFSET(0)].target_provider_id,
        orig_wait = (SELECT SUM(h.handoff_wait_days) FROM UNNEST(hops) AS h),
        counterfactual_wait = (
          SELECT SUM(
            CASE
              WHEN STARTS_WITH(h.handoff_reason, 'Re-Referral Bounce') THEN 0.0
              WHEN h.transmission_channel = 'paper_fax' THEN
                CASE h.hop_sequence WHEN 1 THEN 7.9 WHEN 2 THEN 14.0 ELSE 15.5 END
              ELSE CAST(h.handoff_wait_days AS FLOAT64)
            END
          )
          FROM UNNEST(hops) AS h
        )
    RETURN chain_id, n_hops, coord_id, orig_wait, counterfactual_wait
  )
  QUALIFY ROW_NUMBER() OVER (PARTITION BY chain_id ORDER BY n_hops DESC) = 1
)
SELECT
  c.provider_id AS coordinator_id,
  c.synthetic_organization_name AS organization_name,
  c.median_internal_wait_days AS flat_internal_wait_days,
  COUNT(*) AS routed_chains,
  COUNTIF(t.orig_wait > 45) AS breaches_before_fix,
  COUNTIF(t.counterfactual_wait > 45) AS breaches_after_fix,
  COUNTIF(t.orig_wait > 45) - COUNTIF(t.counterfactual_wait > 45) AS breaches_prevented,
  ROUND(SUM(GREATEST(CAST(t.orig_wait AS FLOAT64) - t.counterfactual_wait, 0.0)), 1) AS total_child_wait_days_saved
FROM gql_trajectories AS t
INNER JOIN `{PROJECT_ID}.{DATASET}.pediatric_and_ei_provider_directory` AS c
  ON t.coord_id = c.provider_id
GROUP BY 1, 2, 3
ORDER BY breaches_prevented DESC, total_child_wait_days_saved DESC
"""

    if check_referral_graph_exists():
        try:
            from google.api_core import retry as api_retry
            from google.cloud import bigquery

            client = bigquery.Client(project=PROJECT_ID, location=BQ_LOCATION)
            cfg = bigquery.QueryJobConfig(
                query_parameters=[
                    bigquery.ScalarQueryParameter("state_code", "STRING", STATE_CODE)
                ]
            )
            fast_retry = api_retry.Retry(deadline=15.0)
            df_cf = (
                client.query(gql_counterfactual_sql, job_config=cfg, retry=fast_retry, timeout=15.0)
                .result(timeout=15.0, retry=fast_retry)
                .to_dataframe()
            )
            if not df_cf.empty:
                rankings = df_cf.to_dict(orient="records")
                sel = next(
                    (r for r in rankings if r["coordinator_id"] == coordinator_id),
                    rankings[0],
                )
                return {
                    "execution_mode": "bigquery_iso_gql_graph_table",
                    "iso_gql_query": gql_counterfactual_sql.strip(),
                    "requested_coordinator": sel,
                    "all_coordinators_counterfactual_ranking": rankings,
                    "top_recommended_network_fix": rankings[0],
                }
        except Exception as exc:  # noqa: BLE001
            logger.warning("GQL counterfactual fell back to offline emulation: %s", exc)

    logs = load_state_table("deidentified_part_c_referral_logs")
    prov = load_state_table("pediatric_and_ei_provider_directory")
    prov_map = {str(r["provider_id"]): r.to_dict() for _, r in prov.iterrows()}

    # Compute baseline electronic handoff averages by hop_sequence
    ehr_means = (
        logs[logs["transmission_channel"] == "ehr_electronic_portal"]
        .groupby("hop_sequence")["handoff_wait_days"]
        .mean()
        .to_dict()
    )

    coordinator_rankings = []
    for cid in sorted(
        p["provider_id"]
        for p in prov_map.values()
        if p["node_role"] == "Part_C_Intake_Coordinator"
    ):
        before_breaches = 0
        after_breaches = 0
        total_child_days_saved = 0.0
        affected_chains = 0

        for _, grp in logs.sort_values("hop_sequence").groupby("case_chain_id"):
            hops = grp.to_dict(orient="records")
            if hops[0]["target_provider_id"] != cid:
                continue
            affected_chains += 1
            orig_wait = sum(int(h["handoff_wait_days"]) for h in hops)
            if orig_wait > 45:
                before_breaches += 1

            # Counterfactual: upgrading coordinator cid to e-referral + pre-checked bilingual routing
            # eliminates Hop-3 re-referral bounce and converts paper_fax legs to ehr_electronic_portal!
            new_wait = 0.0
            for h in hops:
                seq = int(h["hop_sequence"])
                reason = str(h["handoff_reason"])
                if reason.startswith("Re-Referral Bounce"):
                    # Pre-checking bilingual/Medicaid capacity eliminates the bounce hop
                    continue
                if h["transmission_channel"] == "paper_fax":
                    new_wait += float(ehr_means.get(seq, 14.0))
                else:
                    new_wait += float(h["handoff_wait_days"])

            if new_wait > 45.0:
                after_breaches += 1
            total_child_days_saved += max(0.0, orig_wait - new_wait)

        p_info = prov_map[cid]
        coordinator_rankings.append(
            {
                "coordinator_id": cid,
                "organization_name": str(p_info["synthetic_organization_name"]),
                "flat_internal_wait_days": int(p_info["median_internal_wait_days"]),
                "routed_chains": affected_chains,
                "breaches_before_fix": before_breaches,
                "breaches_after_fix": after_breaches,
                "breaches_prevented": before_breaches - after_breaches,
                "total_child_wait_days_saved": round(total_child_days_saved, 1),
            }
        )

    coordinator_rankings.sort(
        key=lambda x: (x["breaches_prevented"], x["total_child_wait_days_saved"]),
        reverse=True,
    )
    selected = next(
        (r for r in coordinator_rankings if r["coordinator_id"] == coordinator_id),
        coordinator_rankings[0],
    )
    return {
        "requested_coordinator": selected,
        "all_coordinators_counterfactual_ranking": coordinator_rankings,
        "top_recommended_network_fix": coordinator_rankings[0],
    }
