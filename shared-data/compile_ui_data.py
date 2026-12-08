#!/usr/bin/env python3
"""Compile all 6 pre-staged states from official Challenge 04 GeoParquet files into a single
rich JSON bundle (`ui_data_bundle.json`) for both the Custom React UI and the Streamlit UI.

Strictly follows Challenge 04 data rules:
1. Preserves leading-zero 11-char `census_tract_geoid` / `child_home_tract_geoid` and 5-char `county_fips`.
2. Correlates `case_chain_id` across multi-hop chains (1..N).
3. Never uses `audit_*` demographic share columns in routing or outreach scoring; joins `audit_*`
   strictly post-output for the Equity Audit.
4. Flags the ACS `limited_english_rate == 0.0` column trap and NSCH 6x statewide grain trap.
5. Preserves `[Synthetic]` provenance tags on all `SYN-PROV-*` and `SYN-PARTC-*` records.
"""

from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
OUT_PATH = BASE_DIR / "web-ui" / "public" / "ui_data_bundle.json"

STATES = {
    "MS": {"name": "Mississippi", "fips": "28", "note": "Default state · Steepest rural Delta 45-day deficit (52.5%)"},
    "CA": {"name": "California", "fips": "06", "note": "Leading-zero FIPS '06' · Highest under-5 volume (41,144 across 101 tracts)"},
    "NY": {"name": "New York", "fips": "36", "note": "Urban Bronx catch-up strain (56.2%) vs. rural northern counties (55.2%)"},
    "TX": {"name": "Texas", "fips": "48", "note": "High bilingual demand & wide rural border/corridor travel distances"},
    "AL": {"name": "Alabama", "fips": "01", "note": "Leading-zero FIPS '01' · Black Belt rural evaluation hub bottlenecks"},
    "GA": {"name": "Georgia", "fips": "13", "note": "Rural south/central intake fax bottlenecks vs. metro hub queues"},
}


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(math.sqrt(a)), 1)


def read_rows(filename: str) -> list[dict[str, Any]]:
    table = pq.read_table(DATA_DIR / filename)
    cols = [f.name for f in table.schema if not f.name.endswith("_geom")]
    pydict = table.select(cols).to_pydict()
    n = table.num_rows
    rows: list[dict[str, Any]] = []
    for i in range(n):
        row = {}
        for c in cols:
            val = pydict[c][i]
            if hasattr(val, "isoformat"):
                val = val.isoformat()
            row[c] = val
        rows.append(row)
    return rows


def zfill_str(val: Any, width: int) -> str:
    return str(val).strip().zfill(width)


def compile_bundle() -> dict[str, Any]:
    tracts_all = read_rows("acs_under5_tract_demographics.parquet")
    nsch_all = read_rows("nsch_developmental_screening_survey.parquet")
    agencies_all = read_rows("idea_part_c_agency_performance.parquet")
    providers_all = read_rows("pediatric_and_ei_provider_directory.parquet")
    logs_all = read_rows("deidentified_part_c_referral_logs.parquet")

    bundle: dict[str, Any] = {
        "generated_from": "Official A4I2026-challenge-early-intervention/data/*.parquet (6 states)",
        "statutory_limit_days": 45,
        "part_c_age_out_months": 36,
        "states_meta": STATES,
        "states": {},
    }

    for st_code, st_meta in STATES.items():
        tracts = [
            {
                **r,
                "census_tract_geoid": zfill_str(r["census_tract_geoid"], 11),
                "county_fips": zfill_str(r["county_fips"], 5),
            }
            for r in tracts_all
            if r["state_code"] == st_code
        ]
        tract_by_id = {t["census_tract_geoid"]: t for t in tracts}

        nsch = [r for r in nsch_all if r["state_code"] == st_code]
        agencies = []
        for a in agencies_all:
            if a["state_code"] == st_code:
                evals = max(1, int(a["evaluations_completed_count"]))
                timely_pct = round(int(a["initial_ifsp_within_45_days_count"]) / evals * 100, 1)
                agencies.append({**a, "timely_45d_pct": timely_pct})

        providers = [
            {
                **p,
                "census_tract_geoid": zfill_str(p["census_tract_geoid"], 11),
                "county_fips": zfill_str(p["county_fips"], 5),
            }
            for p in providers_all
            if p["state_code"] == st_code
        ]
        prov_by_id = {p["provider_id"]: p for p in providers}

        logs = [
            {
                **l,
                "child_home_tract_geoid": zfill_str(l["child_home_tract_geoid"], 11),
            }
            for l in logs_all
            if l["state_code"] == st_code
        ]

        # Group referral chains correlated on case_chain_id
        chains_raw: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for edge in logs:
            chains_raw[edge["case_chain_id"]].append(edge)

        chains: list[dict[str, Any]] = []
        for chain_id, edges in sorted(chains_raw.items()):
            edges_sorted = sorted(edges, key=lambda x: int(x["hop_sequence"]))
            total_wait = sum(int(e["handoff_wait_days"]) for e in edges_sorted)
            fax_hops = sum(1 for e in edges_sorted if e["transmission_channel"] == "paper_fax")
            had_bounce = any(str(e["handoff_reason"]).startswith("Re-Referral Bounce") for e in edges_sorted)
            first = edges_sorted[0]
            home_tract = tract_by_id.get(first["child_home_tract_geoid"], {})

            enriched_hops = []
            running_days = 0
            for e in edges_sorted:
                running_days += int(e["handoff_wait_days"])
                src = prov_by_id[e["source_provider_id"]]
                dst = prov_by_id[e["target_provider_id"]]
                enriched_hops.append(
                    {
                        "referral_event_id": e["referral_event_id"],
                        "hop_sequence": int(e["hop_sequence"]),
                        "source_id": src["provider_id"],
                        "source_name": src["synthetic_organization_name"],
                        "source_role": src["node_role"],
                        "source_lat": src["latitude"],
                        "source_lon": src["longitude"],
                        "target_id": dst["provider_id"],
                        "target_name": dst["synthetic_organization_name"],
                        "target_role": dst["node_role"],
                        "target_bilingual": bool(dst["bilingual_services_listed"]),
                        "target_medicaid": bool(dst["accepts_medicaid"]),
                        "target_waitlist": int(dst["active_waitlist_count"]),
                        "target_internal_wait_d": int(dst["median_internal_wait_days"]),
                        "target_lat": dst["latitude"],
                        "target_lon": dst["longitude"],
                        "transmission_channel": e["transmission_channel"],
                        "handoff_reason": e["handoff_reason"],
                        "handoff_wait_days": int(e["handoff_wait_days"]),
                        "cumulative_wait_days": running_days,
                        "dropoff_rate_pct": round(float(e["dropoff_rate_pct"]) * 100, 1),
                    }
                )

            age_m = int(first["child_age_months"])
            chains.append(
                {
                    "case_chain_id": chain_id,
                    "child_home_tract_geoid": first["child_home_tract_geoid"],
                    "county_name": home_tract.get("county_name", ""),
                    "tract_poverty_pct": round(float(home_tract.get("poverty_rate", 0.0)) * 100, 1),
                    "tract_no_vehicle_pct": round(float(home_tract.get("no_vehicle_rate", 0.0)) * 100, 1),
                    "tract_lat": home_tract.get("latitude"),
                    "tract_lon": home_tract.get("longitude"),
                    "child_age_months": age_m,
                    "age_out_risk": age_m >= 30,
                    "months_until_36m_cliff": 36 - age_m,
                    "concern_domain": first["concern_domain"],
                    "receiving_agency_id": first["receiving_agency_id"],
                    "referral_date": first["referral_date"],
                    "total_hops": len(enriched_hops),
                    "total_wait_days": total_wait,
                    "breached_45d": total_wait > 45,
                    "days_over_45": max(0, total_wait - 45),
                    "fax_hops": fax_hops,
                    "had_bounce": had_bounce,
                    "intake_coordinator_id": enriched_hops[0]["target_id"] if enriched_hops else None,
                    "origin_clinic_id": enriched_hops[0]["source_id"] if enriched_hops else None,
                    "final_vendor_id": enriched_hops[-1]["target_id"] if enriched_hops else None,
                    "hops": enriched_hops,
                }
            )

        chains.sort(key=lambda c: (-c["total_wait_days"], -c["total_hops"], c["case_chain_id"]))

        # Flat waitlist sort (the wrong SQL answer from Notebook Section 2)
        flat_top_waitlist = [
            {
                "provider_id": p["provider_id"],
                "name": p["synthetic_organization_name"],
                "node_role": p["node_role"],
                "city": p["city"],
                "active_waitlist_count": int(p["active_waitlist_count"]),
                "median_internal_wait_days": int(p["median_internal_wait_days"]),
                "accepts_medicaid": bool(p["accepts_medicaid"]),
                "bilingual_services_listed": bool(p["bilingual_services_listed"]),
            }
            for p in sorted(providers, key=lambda x: -int(x["active_waitlist_count"]))[:6]
        ]

        # Coordinator Bounce Hub impact (the graph reality from Notebook Section 2 & 13)
        coord_chains: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for c in chains:
            if c["intake_coordinator_id"]:
                coord_chains[c["intake_coordinator_id"]].append(c)

        coordinator_audit = []
        for p in providers:
            if p["node_role"] != "Part_C_Intake_Coordinator":
                continue
            cid = p["provider_id"]
            routed = coord_chains.get(cid, [])
            over_45 = [c for c in routed if c["breached_45d"]]
            hops_3plus = [c for c in routed if c["total_hops"] >= 3]
            fax_ep = [c for c in routed if c["fax_hops"] > 0]
            mean_wait = round(sum(c["total_wait_days"] for c in routed) / max(1, len(routed)), 1)

            # Counterfactual fix simulation on this coordinator:
            # 1) Upgrading paper_fax edges to ehr_electronic_portal cuts each fax edge by ~38% (min 7d),
            #    matching dataset means (19.5d -> 12.1d).
            # 2) Pre-checking bilingual/Medicaid slot availability eliminates Hop-3 re-referral bounce!
            rescued_count = 0
            child_days_saved = 0
            simulated_chains_detail = []
            for c in routed:
                sim_days = 0
                for h in c["hops"]:
                    if str(h["handoff_reason"]).startswith("Re-Referral Bounce"):
                        # Eliminated bounce hop via pre-checked electronic intake + +1 bilingual slot
                        continue
                    w = h["handoff_wait_days"]
                    if h["transmission_channel"] == "paper_fax":
                        w = max(6, round(w * 0.62))
                    sim_days += w
                saved = max(0, c["total_wait_days"] - sim_days)
                child_days_saved += saved
                was_breach = c["total_wait_days"] > 45
                now_compliant = sim_days <= 45
                if was_breach and now_compliant:
                    rescued_count += 1
                simulated_chains_detail.append(
                    {
                        "case_chain_id": c["case_chain_id"],
                        "before_days": c["total_wait_days"],
                        "after_days": sim_days,
                        "days_saved": saved,
                        "rescued": was_breach and now_compliant,
                    }
                )

            coordinator_audit.append(
                {
                    "provider_id": cid,
                    "name": p["synthetic_organization_name"],
                    "city": p["city"],
                    "county_name": p["county_name"],
                    "active_waitlist_count": int(p["active_waitlist_count"]),
                    "median_internal_wait_days": int(p["median_internal_wait_days"]),
                    "bilingual_services_listed": bool(p["bilingual_services_listed"]),
                    "accepts_medicaid": bool(p["accepts_medicaid"]),
                    "routed_episodes": len(routed),
                    "chains_3plus_hops": len(hops_3plus),
                    "chains_over_45d": len(over_45),
                    "breach_rate_pct": round(len(over_45) / max(1, len(routed)) * 100, 1),
                    "fax_episodes": len(fax_ep),
                    "mean_episode_wait_d": mean_wait,
                    "counterfactual_rescued_episodes": rescued_count,
                    "counterfactual_child_days_saved": child_days_saved,
                    "counterfactual_new_mean_wait_d": round(
                        sum(x["after_days"] for x in simulated_chains_detail) / max(1, len(simulated_chains_detail)), 1
                    ),
                }
            )

        coordinator_audit.sort(key=lambda x: (-x["chains_over_45d"], -x["mean_episode_wait_d"]))

        # Post-Output Equity Audit (Notebook Section 11 — strictly post-output!)
        equity_groups: dict[str, list[dict[str, Any]]] = {"Breached (>45 days)": [], "Timely (<=45 days)": []}
        for c in chains:
            t = tract_by_id.get(c["child_home_tract_geoid"])
            if not t:
                continue
            label = "Breached (>45 days)" if c["breached_45d"] else "Timely (<=45 days)"
            equity_groups[label].append(t)

        equity_audit = []
        for label in ["Breached (>45 days)", "Timely (<=45 days)"]:
            grp = equity_groups[label]
            n_g = max(1, len(grp))
            equity_audit.append(
                {
                    "ifsp_status": label,
                    "episodes": len(grp),
                    "avg_tract_poverty_pct": round(sum(float(t["poverty_rate"]) for t in grp) / n_g * 100, 1),
                    "avg_no_vehicle_pct": round(sum(float(t["no_vehicle_rate"]) for t in grp) / n_g * 100, 1),
                    "audit_black_pct": round(sum(float(t["audit_black_share"]) for t in grp) / n_g * 100, 1),
                    "audit_hispanic_pct": round(sum(float(t["audit_hispanic_share"]) for t in grp) / n_g * 100, 1),
                    "audit_asian_pct": round(sum(float(t["audit_asian_share"]) for t in grp) / n_g * 100, 1),
                    "audit_indigenous_pct": round(sum(float(t["audit_indigenous_share"]) for t in grp) / n_g * 100, 1),
                    "audit_white_pct": round(sum(float(t["audit_white_share"]) for t in grp) / n_g * 100, 1),
                }
            )

        # Precompute Candidate Compliant <=45d Pathways (Clinic -> Coord -> Eval Hub -> Therapy Vendor)
        # using real provider capacities, internal wait days, Medicaid, bilingual flags, and edge history
        edge_stats: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
        for l in logs:
            edge_stats[(l["source_provider_id"], l["target_provider_id"])].append(l)

        clinics = [p for p in providers if p["node_role"] == "Screening_Pediatric_Clinic"]
        coords = [p for p in providers if p["node_role"] == "Part_C_Intake_Coordinator"]
        eval_hubs = [p for p in providers if p["node_role"] == "Multidisciplinary_Eval_Hub"]
        vendors = [p for p in providers if p["node_role"] == "EI_Therapy_Vendor"]

        # Track 3: Community Screening Outreach priority tracts
        # (under-5 count, poverty_rate, no_vehicle_rate, distance to nearest bilingual Medicaid eval hub — NO audit_*!)
        bilingual_medicaid_evals = [
            e for e in eval_hubs if e["accepts_medicaid"] and e["bilingual_services_listed"] and e["part_c_vendor_enrolled"]
        ]
        outreach_tracts = []
        for t in tracts:
            dists = [
                haversine_km(t["latitude"], t["longitude"], e["latitude"], e["longitude"])
                for e in bilingual_medicaid_evals
            ]
            min_eval_km = min(dists) if dists else 999.0
            nearest_eval = (
                min(
                    bilingual_medicaid_evals,
                    key=lambda e: haversine_km(t["latitude"], t["longitude"], e["latitude"], e["longitude"]),
                )
                if bilingual_medicaid_evals
                else None
            )
            # Operational need score (0-100): poverty (45%), zero-vehicle (30%), under-5 population weight (25%)
            # Explicitly excludes limited_english_rate (0.0 trap!) and all audit_* columns!
            u5_norm = min(1.0, float(t["children_under_5_count"]) / 600.0)
            priority_score = round(
                (0.45 * float(t["poverty_rate"]) + 0.30 * min(1.0, float(t["no_vehicle_rate"]) * 3.0) + 0.25 * u5_norm)
                * 100,
                1,
            )
            has_45d_downstream = bool(nearest_eval and int(nearest_eval["median_internal_wait_days"]) <= 22)
            outreach_tracts.append(
                {
                    "census_tract_geoid": t["census_tract_geoid"],
                    "county_name": t["county_name"],
                    "children_under_5_count": int(t["children_under_5_count"]),
                    "poverty_pct": round(float(t["poverty_rate"]) * 100, 1),
                    "no_vehicle_pct": round(float(t["no_vehicle_rate"]) * 100, 1),
                    "limited_english_rate_raw": float(t["limited_english_rate"]),
                    "km_to_bilingual_medicaid_eval": min_eval_km,
                    "nearest_bilingual_eval_id": nearest_eval["provider_id"] if nearest_eval else None,
                    "nearest_bilingual_eval_name": nearest_eval["synthetic_organization_name"] if nearest_eval else None,
                    "downstream_45d_ready": has_45d_downstream,
                    "priority_score": priority_score,
                    "latitude": t["latitude"],
                    "longitude": t["longitude"],
                    # Stored separately for post-output audit display only:
                    "post_audit_black_pct": round(float(t["audit_black_share"]) * 100, 1),
                    "post_audit_hispanic_pct": round(float(t["audit_hispanic_share"]) * 100, 1),
                    "post_audit_white_pct": round(float(t["audit_white_share"]) * 100, 1),
                }
            )
        outreach_tracts.sort(key=lambda x: (-x["priority_score"], -x["children_under_5_count"]))

        # Build spotlight showcase cases for Track 1 (a breached 4-hop case from high-poverty tract + its <=45d reroute)
        breached_4hop = [c for c in chains if c["total_hops"] == 4 and c["breached_45d"]]
        spotlight_breach = breached_4hop[0] if breached_4hop else chains[0]

        # Helper to compute best compliant <=45d 3-hop path for any tract + bilingual/medicaid requirement
        def best_compliant_routes_for_tract(
            tract_id: str, require_bilingual: bool = True, require_medicaid: bool = True
        ) -> list[dict[str, Any]]:
            t = tract_by_id.get(tract_id, tracts[0])
            t_lat, t_lon = t["latitude"], t["longitude"]

            # Nearest clinic
            cand_clinics = sorted(
                clinics, key=lambda c: haversine_km(t_lat, t_lon, c["latitude"], c["longitude"])
            )[:3]
            routes = []
            for cl in cand_clinics:
                for co in coords:
                    if require_medicaid and not co["accepts_medicaid"]:
                        continue
                    for ev in eval_hubs:
                        if not ev["part_c_vendor_enrolled"]:
                            continue
                        if require_medicaid and not ev["accepts_medicaid"]:
                            continue
                        if require_bilingual and not ev["bilingual_services_listed"]:
                            continue
                        for vn in vendors:
                            if not vn["part_c_vendor_enrolled"]:
                                continue
                            if require_medicaid and not vn["accepts_medicaid"]:
                                continue
                            if require_bilingual and not vn["bilingual_services_listed"]:
                                continue

                            # Estimate electronic portal handoff days from internal wait + realistic e-portal transfer
                            hop1_d = max(4, int(co["median_internal_wait_days"]))
                            hop2_d = max(8, int(ev["median_internal_wait_days"]))
                            hop3_d = max(5, int(vn["median_internal_wait_days"]))
                            total_d = hop1_d + hop2_d + hop3_d

                            eval_km = haversine_km(t_lat, t_lon, ev["latitude"], ev["longitude"])
                            vendor_km = haversine_km(t_lat, t_lon, vn["latitude"], vn["longitude"])
                            max_family_km = round(max(eval_km, vendor_km), 1)

                            # Check historical bounce risk on (co -> ev)
                            hist_edges = edge_stats.get((co["provider_id"], ev["provider_id"]), [])
                            had_hist_fax = any(e["transmission_channel"] == "paper_fax" for e in hist_edges)

                            if total_d <= 45:
                                routes.append(
                                    {
                                        "total_expected_days": total_d,
                                        "headroom_under_45d": 45 - total_d,
                                        "max_family_travel_km": max_family_km,
                                        "eval_hub_km": eval_km,
                                        "vendor_km": vendor_km,
                                        "zero_vehicle_alert": (float(t["no_vehicle_rate"]) >= 0.08 and max_family_km > 25.0)
                                        or max_family_km > 45.0,
                                        "avoids_historical_fax_edge": not had_hist_fax,
                                        "bilingual_verified": bool(
                                            ev["bilingual_services_listed"] and vn["bilingual_services_listed"]
                                        ),
                                        "medicaid_verified": bool(
                                            co["accepts_medicaid"] and ev["accepts_medicaid"] and vn["accepts_medicaid"]
                                        ),
                                        "steps": [
                                            {
                                                "hop": 1,
                                                "from_id": cl["provider_id"],
                                                "from_name": cl["synthetic_organization_name"],
                                                "from_role": cl["node_role"],
                                                "from_lat": cl["latitude"],
                                                "from_lon": cl["longitude"],
                                                "to_id": co["provider_id"],
                                                "to_name": co["synthetic_organization_name"],
                                                "to_role": co["node_role"],
                                                "to_lat": co["latitude"],
                                                "to_lon": co["longitude"],
                                                "channel": "ehr_electronic_portal",
                                                "wait_days": hop1_d,
                                                "cumulative_days": hop1_d,
                                                "action": "Electronic Part C intake packet + Medicaid/language pre-verification",
                                            },
                                            {
                                                "hop": 2,
                                                "from_id": co["provider_id"],
                                                "from_name": co["synthetic_organization_name"],
                                                "from_role": co["node_role"],
                                                "from_lat": co["latitude"],
                                                "from_lon": co["longitude"],
                                                "to_id": ev["provider_id"],
                                                "to_name": ev["synthetic_organization_name"],
                                                "to_role": ev["node_role"],
                                                "to_lat": ev["latitude"],
                                                "to_lon": ev["longitude"],
                                                "channel": "ehr_electronic_portal",
                                                "wait_days": hop2_d,
                                                "cumulative_days": hop1_d + hop2_d,
                                                "action": f"Bilingual multidisciplinary evaluation ({eval_km} km from home tract)",
                                            },
                                            {
                                                "hop": 3,
                                                "from_id": ev["provider_id"],
                                                "from_name": ev["synthetic_organization_name"],
                                                "from_role": ev["node_role"],
                                                "from_lat": ev["latitude"],
                                                "from_lon": ev["longitude"],
                                                "to_id": vn["provider_id"],
                                                "to_name": vn["synthetic_organization_name"],
                                                "to_role": vn["node_role"],
                                                "to_lat": vn["latitude"],
                                                "to_lon": vn["longitude"],
                                                "channel": "ehr_electronic_portal",
                                                "wait_days": hop3_d,
                                                "cumulative_days": total_d,
                                                "action": f"Initial IFSP sign-off & therapy start ({vendor_km} km from home tract)",
                                            },
                                        ],
                                    }
                                )

            routes.sort(
                key=lambda r: (
                    0 if r["avoids_historical_fax_edge"] else 1,
                    r["total_expected_days"] + r["max_family_travel_km"] * 0.25,
                )
            )
            # Deduplicate by (eval_hub, vendor)
            seen = set()
            unique_routes = []
            for r in routes:
                sig = (r["steps"][0]["to_id"], r["steps"][1]["to_id"], r["steps"][2]["to_id"])
                if sig not in seen:
                    seen.add(sig)
                    unique_routes.append(r)
                if len(unique_routes) >= 4:
                    break
            return unique_routes

        default_routes_by_tract: dict[str, list[dict[str, Any]]] = {}
        # Precompute routes for top 12 high-need / breached tracts in each state for instant interactive switching
        important_tract_ids = list(
            dict.fromkeys(
                [spotlight_breach["child_home_tract_geoid"]]
                + [c["child_home_tract_geoid"] for c in chains[:8]]
                + [o["census_tract_geoid"] for o in outreach_tracts[:6]]
            )
        )
        for tid in important_tract_ids:
            default_routes_by_tract[tid] = best_compliant_routes_for_tract(tid, True, True)

        # Summary KPIs for the state
        total_u5 = sum(int(t["children_under_5_count"]) for t in tracts)
        breached_chains = [c for c in chains if c["breached_45d"]]
        chains_3plus = [c for c in chains if c["total_hops"] >= 3]
        top_bounce_hub = coordinator_audit[0] if coordinator_audit else None

        bundle["states"][st_code] = {
            "state_code": st_code,
            "state_name": st_meta["name"],
            "state_fips": st_meta["fips"],
            "state_note": st_meta["note"],
            "kpis": {
                "tracts_count": len(tracts),
                "children_under_5": total_u5,
                "care_nodes_count": len(providers),
                "bilingual_nodes_count": sum(1 for p in providers if p["bilingual_services_listed"]),
                "medicaid_nodes_count": sum(1 for p in providers if p["accepts_medicaid"]),
                "referral_edges_count": len(logs),
                "total_chains": len(chains),
                "chains_3plus_hops": len(chains_3plus),
                "breached_45d_chains": len(breached_chains),
                "episode_compliance_pct": round((len(chains) - len(breached_chains)) / max(1, len(chains)) * 100, 1),
                "regional_ifsp_min_pct": min(a["timely_45d_pct"] for a in agencies),
                "regional_ifsp_max_pct": max(a["timely_45d_pct"] for a in agencies),
                "zero_lep_tracts_count": sum(1 for t in tracts if float(t["limited_english_rate"]) == 0.0),
            },
            "agencies": agencies,
            "nsch_strata": nsch,
            "flat_top_waitlist": flat_top_waitlist,
            "coordinator_audit": coordinator_audit,
            "top_bounce_hub": top_bounce_hub,
            "equity_audit": equity_audit,
            "spotlight_breach_chain_id": spotlight_breach["case_chain_id"],
            "chains": chains,
            "providers": [
                {
                    "provider_id": p["provider_id"],
                    "name": p["synthetic_organization_name"],
                    "address": p["synthetic_address"],
                    "city": p["city"],
                    "county_name": p["county_name"],
                    "census_tract_geoid": p["census_tract_geoid"],
                    "node_role": p["node_role"],
                    "specialty": p["specialty_description"],
                    "part_c_vendor_enrolled": bool(p["part_c_vendor_enrolled"]),
                    "accepts_medicaid": bool(p["accepts_medicaid"]),
                    "bilingual_services_listed": bool(p["bilingual_services_listed"]),
                    "monthly_slot_capacity": int(p["monthly_slot_capacity"]),
                    "active_waitlist_count": int(p["active_waitlist_count"]),
                    "median_internal_wait_days": int(p["median_internal_wait_days"]),
                    "latitude": p["latitude"],
                    "longitude": p["longitude"],
                }
                for p in providers
            ],
            "outreach_tracts": outreach_tracts,
            "precomputed_routes": default_routes_by_tract,
        }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(bundle, indent=2), encoding="utf-8")
    print(f"Wrote {OUT_PATH} ({OUT_PATH.stat().st_size / 1024:.1f} KB)")
    for st_code, st_data in bundle["states"].items():
        k = st_data["kpis"]
        hub = st_data["top_bounce_hub"]
        print(
            f"  {st_code}: {k['tracts_count']} tracts, {k['children_under_5']:,} <5yo, "
            f"{k['breached_45d_chains']}/{k['total_chains']} >45d breaches | "
            f"Top Bounce Hub: {hub['provider_id']} (internal {hub['median_internal_wait_days']}d, "
            f"{hub['chains_over_45d']}/{hub['routed_episodes']} breached, "
            f"fix rescues {hub['counterfactual_rescued_episodes']} cases & saves {hub['counterfactual_child_days_saved']} child-days)"
        )
    return bundle


if __name__ == "__main__":
    compile_bundle()
