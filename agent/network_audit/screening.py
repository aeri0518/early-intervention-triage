"""Track 3: where to hold mobile screening days so a positive screen has somewhere to go.

A tract is ready only if referrals from its nearest clinic usually finish inside 45 days and that
clinic has a logged on-time Medicaid + bilingual route. Routes come from the traversed chains (Q1
GQL on BigQuery). audit_* columns are read only after the days are chosen.
"""
from __future__ import annotations

import os

from . import analysis as A
from . import pathway as P
from .config import get_settings
from .data import Backend

AUDIT_COLS = ["audit_black_share", "audit_hispanic_share", "audit_asian_share", "audit_indigenous_share",
              "audit_white_share"]


def _clinic_routes(b: Backend) -> dict[str, dict]:
    """Fastest on-time route per clinic through a Medicaid + bilingual eval hub and an enrolled vendor."""
    p = b.providers().set_index("provider_id")
    out: dict[str, dict] = {}
    for r in P.compliant_routes(b):  # already fastest first
        nodes, hub = r["trace"]["nodes"], r["eval_hub_id"]
        vendor = p.loc[nodes[-1]]
        if (p.loc[hub, "accepts_medicaid"] and p.loc[hub, "bilingual_services_listed"]
                and (vendor["node_role"] != "EI_Therapy_Vendor"
                     or (vendor["accepts_medicaid"] and vendor["part_c_vendor_enrolled"]))):
            out.setdefault(nodes[0], r)
    return out


def _on_time_share(b: Backend, fixed: list[str]) -> dict[str, float]:
    """Per clinic, the share of its logged chains inside 45 days, with these coordinators on e-referral."""
    c = A.chains(b)
    cleared = {x["chain_id"] for n in fixed for x in A.simulate_fix(b, "e_referral", n)["chains"]
               if x["days_after"] <= get_settings().clock_days}
    return (~c["late"] | c["chain_id"].isin(cleared)).groupby(c["clinic"]).mean().to_dict()


def _classify(b: Backend, fixed: list[str]) -> list[dict]:
    """Every tract with need score, nearest clinic, route and status, highest need first."""
    p = b.providers().set_index("provider_id")
    clinics = p[p["node_role"] == "Screening_Pediatric_Clinic"]
    routes, share = _clinic_routes(b), _on_time_share(b, fixed)
    min_share = float(os.getenv("AUDIT_SCREEN_MIN_ON_TIME", "0.5"))
    t = b.tracts()
    need = t[["children_under_5_count", "poverty_rate", "no_vehicle_rate"]].rank(pct=True).mean(axis=1)
    rows = []
    for i, r in t.iterrows():
        # ponytail: centroid haversine, switch to ST_DISTANCE if road or transit distance matters
        km_to = lambda pid: A._km(r["latitude"], r["longitude"], p.loc[pid, "latitude"], p.loc[pid, "longitude"])
        clinic = min(clinics.index, key=km_to)
        route = routes.get(clinic)
        ok = route is not None and share.get(clinic, 0) >= min_share
        km = km_to(route["eval_hub_id"]) if route else None
        support = ok and km > get_settings().far_trip_km and r["no_vehicle_rate"] >= P.low_car_rate()
        nearer = None
        if support:  # the logged route is far: name a closer qualified hub to check capacity with
            near = P.travel_check(b, r["census_tract_geoid"], route["eval_hub_id"])["nearer_qualified_hubs"]
            nearer = near[0] if near else None
        rows.append({
            "nearer_qualified_hub": nearer,
            "tract": r["census_tract_geoid"], "county": r["county_name"], "need_score": A._r(100 * need[i], 0),
            "children_under_5": int(r["children_under_5_count"]), "poverty_rate": A._r(100 * r["poverty_rate"]),
            "no_vehicle_rate": A._r(100 * r["no_vehicle_rate"]), "clinic_id": clinic,
            "clinic_label": A.node_label(b, clinic), "clinic_on_time_share": A._r(100 * share.get(clinic, 0), 0),
            "eval_hub_id": route["eval_hub_id"] if ok else None,
            "route": " → ".join(route["trace"]["labels"]) if ok else None,
            "route_days": route["trace"]["total_days"] if ok else None,
            "km_to_eval": A._r(km, 0) if ok else None,
            "status": "fix_first" if not ok else "go_with_support" if support else "go",
        })
    return sorted(rows, key=lambda x: (-x["need_score"], x["tract"]))


def plan_screening(b: Backend, n_days: int = 5, referrals_per_day: int = 5, apply_fix: bool = False) -> dict:
    """Picks up to n_days tracts, never sending a hub more expected referrals than its spare slots.

    referrals_per_day is a planning assumption (not in the data). apply_fix=True shows the plan with
    every upstream routing hub switched to e-referral.
    """
    if n_days < 1 or referrals_per_day < 1:
        raise ValueError("n_days and referrals_per_day must be at least 1")
    fixed = A.classify_bottlenecks(b)["causes"] if apply_fix else []
    rows = _classify(b, fixed)
    p = b.providers()
    hubs = p[p["node_role"] == P.EVAL_HUB]
    # ponytail: spare = one month of slots minus today's waitlist; use a real booking calendar if one exists
    spare = {h.provider_id: max(int(h.monthly_slot_capacity - h.active_waitlist_count), 0) for h in hubs.itertuples()}
    picked = []
    for x in rows:
        if len(picked) == n_days:
            break
        if x["status"] != "fix_first" and spare[x["eval_hub_id"]] >= referrals_per_day:
            spare[x["eval_hub_id"]] -= referrals_per_day
            picked.append(x)
    counts = {s: sum(x["status"] == s for x in rows) for s in ("go", "go_with_support", "fix_first")}
    t = b.tracts().set_index("census_tract_geoid")
    audit = {name: {k: A._r(100 * t.loc[ids, k].mean()) for k in AUDIT_COLS + ["poverty_rate", "no_vehicle_rate"]}
             for name, ids in (("selected", [x["tract"] for x in picked]), ("all_tracts", list(t.index))) if ids}
    ready = counts["go"] + counts["go_with_support"]
    return {
        "summary": (f"{'With the hub fixes' if fixed else 'Today'}, {ready} of {len(rows)} tracts have a working "
                    f"45-day pathway; {len(picked)} of {n_days} screening days placed."),
        "apply_fix": apply_fix, "fixed_coordinators": fixed, "counts": counts, "selected": picked,
        "fix_first": [x for x in rows if x["status"] == "fix_first"][:5], "tracts": rows, "equity": audit,
        "assumptions": [f"{referrals_per_day} referrals per screening day (assumption, not in the data).",
                        "A hub takes no more than one month of slots minus its current waitlist.",
                        "Distances are straight-line between centroids.",
                        "Only routes seen in past referrals are considered."],
        "rule": "audit_* columns are joined after days are chosen and never used to rank or route.",
        "provenance": A.PROVENANCE,
    }


def compare_screening(b: Backend, n_days: int = 5, referrals_per_day: int = 5) -> dict:
    """Plan today and after the hub fixes."""
    before = plan_screening(b, n_days, referrals_per_day)
    after = plan_screening(b, n_days, referrals_per_day, apply_fix=True)
    ready = lambda x: x["counts"]["go"] + x["counts"]["go_with_support"]
    return {"summary": (f"Today {ready(before)} of {len(before['tracts'])} tracts are safe to screen; with "
                        f"{len(after['fixed_coordinators'])} coordinators on e-referral, {ready(after)} are."),
            "today": before, "after_fix": after}
