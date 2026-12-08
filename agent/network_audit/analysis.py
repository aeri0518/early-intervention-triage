"""Audit analytics over the traversed referral episodes. Pure pandas, JSON-safe outputs.

Every function takes a Backend and returns plain dicts and lists, so the same
results feed the ADK tools, the workflow nodes and the REST API.
"""
from __future__ import annotations

import math
import re
from typing import Any

import numpy as np
import pandas as pd

from .config import get_settings
from .data import Backend

ROLE_LABEL = {
    "Screening_Pediatric_Clinic": "Clinic",
    "Part_C_Intake_Coordinator": "Coordinator",
    "Multidisciplinary_Eval_Hub": "Eval hub",
    "EI_Therapy_Vendor": "Vendor",
}
FIX_LABEL = {
    "e_referral": "Switch to e-referral",
    "eval_slots": "Add evaluator slots",
    "vendor_credential": "Credential the vendor",
    "clinic_e_referral": "Clinic e-referral",
}
EREF = "ehr_electronic_portal"
FAX = "paper_fax"
PROVENANCE = (
    "Provider, agency and referral rows are 100% synthetic (SYN-PROV-*, SYN-PARTC-*). "
    "Census tract data is real ACS; NSCH screening rates are modeled at state level only."
)


# ---------- helpers ----------

def _r(x: float, nd: int = 1) -> float:
    return float(round(float(x), nd))


def short_id(pid: str) -> str:
    return pid.rsplit("-", 1)[-1]


def _is_bounce(reason: pd.Series | str) -> Any:
    if isinstance(reason, str):
        return reason.startswith("Re-Referral")
    return reason.str.startswith("Re-Referral")


def _km(lat1, lon1, lat2, lon2) -> float:
    p = math.pi / 180
    a = (math.sin((lat2 - lat1) * p / 2) ** 2
         + math.cos(lat1 * p) * math.cos(lat2 * p) * math.sin((lon2 - lon1) * p / 2) ** 2)
    return 12742 * math.asin(math.sqrt(a))


def node_label(b: Backend, pid: str) -> str:
    p = b.providers().set_index("provider_id")
    role = p.loc[pid, "node_role"] if pid in p.index else ""
    return f"{ROLE_LABEL.get(role, 'Node')} {short_id(pid)}"


def chains(b: Backend) -> pd.DataFrame:
    """One row per referral episode with totals, channels and outcome."""
    h = b.hops()
    clock = get_settings().clock_days
    rows = []
    for cid, g in h.groupby("case_chain_id", sort=False):
        g = g.sort_values("hop_sequence")
        nodes = [g.iloc[0]["source_provider_id"]] + list(g["target_provider_id"])
        total = float(g["handoff_wait_days"].sum())
        rows.append({
            "chain_id": cid,
            "tract": g.iloc[0]["child_home_tract_geoid"],
            "age_months": int(g.iloc[0]["child_age_months"]),
            "concern": g.iloc[0]["concern_domain"],
            "agency_id": g.iloc[0]["receiving_agency_id"],
            "start_date": g.iloc[0]["referral_date"],
            "n_hops": int(len(g)),
            "total_days": total,
            "late": total > clock,
            "fax_hops": int((g["transmission_channel"] == FAX).sum()),
            "bounce_hops": int(_is_bounce(g["handoff_reason"]).sum()),
            "first_channel": g.iloc[0]["transmission_channel"],
            "clinic": nodes[0],
            "coordinator": nodes[1],
            "first_eval": nodes[2] if len(nodes) > 2 else None,
            "nodes": nodes,
            "retention": float(np.prod(1 - g["dropoff_rate_pct"].astype(float))),
        })
    return pd.DataFrame(rows)


def hop_list(b: Backend, chain_id: str) -> list[dict]:
    g = b.hops()
    g = g[g["case_chain_id"] == chain_id].sort_values("hop_sequence")
    out, cum = [], 0.0
    for _, r in g.iterrows():
        cum += float(r["handoff_wait_days"])
        out.append({
            "hop": int(r["hop_sequence"]),
            "from_id": r["source_provider_id"], "from_label": node_label(b, r["source_provider_id"]),
            "to_id": r["target_provider_id"], "to_label": node_label(b, r["target_provider_id"]),
            "channel": r["transmission_channel"], "reason": r["handoff_reason"],
            "is_bounce": bool(_is_bounce(r["handoff_reason"])),
            "days": _r(r["handoff_wait_days"], 0), "cumulative_days": _r(cum, 0),
        })
    return out


def _over(total: float) -> float:
    return max(total - get_settings().clock_days, 0.0)


# ---------- 1. trace ----------

def trace_breached_chains(b: Backend, agency_id: str | None = None, limit: int = 50) -> dict:
    c = chains(b)
    if agency_id:
        c = c[c["agency_id"] == agency_id]
    late = c[c["late"]].sort_values("total_days", ascending=False)
    by_hops = (c.groupby("n_hops").agg(chains=("chain_id", "size"), late=("late", "sum"),
                                       min_days=("total_days", "min"), max_days=("total_days", "max"),
                                       median_days=("total_days", "median")).reset_index())
    return {
        "summary": f"{len(late)} of {len(c)} chains passed day {get_settings().clock_days}; "
                   f"late chains ran {int(late['total_days'].min()) if len(late) else 0} to "
                   f"{int(late['total_days'].max()) if len(late) else 0} days.",
        "total_chains": int(len(c)), "late_chains": int(len(late)),
        "on_time_share": _r(100 * (1 - len(late) / max(len(c), 1)), 0),
        "median_late_days": _r(late["total_days"].median(), 0) if len(late) else None,
        "by_hop_count": [{k: (int(v) if k in ("n_hops", "chains", "late") else _r(v, 0)) for k, v in r.items()}
                         for r in by_hops.to_dict("records")],
        "chains": [{
            "chain_id": r.chain_id, "n_hops": r.n_hops, "total_days": _r(r.total_days, 0),
            "fax_hops": r.fax_hops, "bounce_hops": r.bounce_hops, "age_months": r.age_months,
            "concern": r.concern, "tract": r.tract, "coordinator_id": r.coordinator,
            "route_labels": [node_label(b, n) for n in r.nodes],
        } for r in late.head(limit).itertuples()],
    }


# ---------- 2. flat baseline (the wrong answer, shown for contrast) ----------

def flat_baseline(b: Backend, top: int = 5) -> dict:
    p = b.providers().sort_values("active_waitlist_count", ascending=False).head(top)
    rows = [{"node_id": r.provider_id, "label": node_label(b, r.provider_id), "role": r.node_role,
             "waitlist": int(r.active_waitlist_count), "own_wait_days": int(r.median_internal_wait_days)}
            for r in p.itertuples()]
    return {"summary": "A flat waitlist sort ranks " + ", ".join(f"{x['label']} ({x['waitlist']})" for x in rows[:3]) + " first.",
            "top_by_waitlist": rows}


# ---------- 3. cause vs symptom ----------

def _attribution(b: Backend) -> pd.DataFrame:
    """Per node: chains it sent onward, and how many hit a re-referral within 1 to 2 more hops."""
    gql = b.bounce_attribution()
    if gql is not None:
        return gql.groupby("node_id")[["chains_out", "chains_bounced_downstream"]].sum().reset_index()
    h = b.hops()
    rows = []
    for cid, g in h.groupby("case_chain_id"):
        g = g.sort_values("hop_sequence").reset_index(drop=True)
        bounce = list(_is_bounce(g["handoff_reason"]))
        for i in range(len(g) - 1):  # the out-edge needs at least one later hop, as in Q2
            rows.append({"node_id": g.loc[i, "source_provider_id"], "chain": cid,
                         "bounced": any(bounce[i + 1:i + 3])})
    a = pd.DataFrame(rows)
    return (a.groupby("node_id").agg(chains_out=("chain", "nunique"),
                                     chains_bounced_downstream=("bounced", "sum")).reset_index())


def classify_bottlenecks(b: Backend) -> dict:
    p = b.providers().copy()
    c = chains(b)
    h = b.hops()
    att = _attribution(b).set_index("node_id")
    late_ids = set(c.loc[c["late"], "chain_id"])
    bounced_here = h[_is_bounce(h["handoff_reason"])].groupby("source_provider_id")["case_chain_id"].nunique()
    waitlist_rank = p["active_waitlist_count"].rank(ascending=False, method="min")
    nodes = []
    for i, r in p.iterrows():
        pid = r["provider_id"]
        through = c[c["nodes"].apply(lambda ns: pid in ns)]
        last_only = c[c["nodes"].apply(lambda ns: ns[-1] == pid)]
        out = att.loc[pid] if pid in att.index else None
        chains_out = int(out["chains_out"]) if out is not None else 0
        down = int(out["chains_bounced_downstream"]) if out is not None else 0
        here = int(bounced_here.get(pid, 0))
        role = r["node_role"]
        wl, wait = int(r["active_waitlist_count"]), int(r["median_internal_wait_days"])
        late_through = int(through["chain_id"].isin(late_ids).sum())
        late_days_over = float(through.loc[through["late"], "total_days"].sub(get_settings().clock_days).sum())
        if role == "EI_Therapy_Vendor" and here > 0:
            label, why = "secondary_bounce_point", f"Received {here} children and re-referred all {here} onward."
        elif here > 0 and (wl >= 50 or wait >= 20):
            label, why = "downstream_symptom", (f"Queue of {wl} and {wait}-day wait; it re-referred {here} children "
                                                 "that upstream fax handoffs sent here.")
        elif role == "Part_C_Intake_Coordinator" and chains_out and down / chains_out >= 0.5 and wait <= 10:
            label, why = "upstream_routing_hub", (f"Own wait only {wait} days, yet {down} of {chains_out} children "
                                                   "it routed hit a re-referral within two hops.")
        elif late_through and len(last_only) == len(through):
            label, why = "endpoint", "Appears in late chains only as the final destination."
        else:
            label, why = "healthy", "No bounce pattern attached to this node."
        nodes.append({
            "node_id": pid, "label": node_label(b, pid), "role": role, "label_kind": label, "why": why,
            "waitlist": wl, "own_wait_days": wait, "flat_rank": int(waitlist_rank[i]),
            "chains_through": int(len(through)), "late_chains_through": late_through,
            "late_days_over_clock": _r(late_days_over),
            "chains_out": chains_out, "bounced_downstream": down, "bounced_here": here,
            "bilingual": bool(r["bilingual_services_listed"]), "medicaid": bool(r["accepts_medicaid"]),
            "part_c_enrolled": bool(r["part_c_vendor_enrolled"]),
        })
    order = {"upstream_routing_hub": 0, "downstream_symptom": 1, "secondary_bounce_point": 2, "endpoint": 3, "healthy": 4}
    nodes.sort(key=lambda n: (order[n["label_kind"]], -n["late_chains_through"], -n["late_days_over_clock"], n["node_id"]))
    causes = [n for n in nodes if n["label_kind"] == "upstream_routing_hub"]
    symptoms = [n for n in nodes if n["label_kind"] == "downstream_symptom"]
    return {
        "summary": ("Causes: " + ", ".join(n["label"] for n in causes) + ". Symptoms: "
                    + ", ".join(n["label"] for n in symptoms) + "."),
        "causes": [n["node_id"] for n in causes], "symptoms": [n["node_id"] for n in symptoms],
        "nodes": nodes,
    }


# ---------- 4. fix simulator ----------

def _avg(series: pd.Series, default: float) -> float:
    return float(series.mean()) if len(series) else default


def simulate_fix(b: Backend, fix_type: str, node_id: str) -> dict:
    """Estimate the effect of one fix on the logged chains.

    fix_type: e_referral (coordinator), eval_slots (eval hub), vendor_credential (vendor),
    clinic_e_referral (clinic). Swaps the hops a fix changes for that node's observed
    e-referral averages and keeps the other hops as logged.
    """
    node_id = resolve_node_id(b, node_id)
    h = b.hops()
    c = chains(b).set_index("chain_id")
    late = c[c["late"]]
    ok_hops = h[(h["transmission_channel"] == EREF) & ~_is_bounce(h["handoff_reason"])]
    roles = b.providers().set_index("provider_id")["node_role"]
    eval_to_vendor = ok_hops[ok_hops["source_provider_id"].map(roles).eq("Multidisciplinary_Eval_Hub")
                             & ok_hops["target_provider_id"].map(roles).eq("EI_Therapy_Vendor")]
    w_eval_vendor = _avg(eval_to_vendor[eval_to_vendor["hop_sequence"] == 3]["handoff_wait_days"],
                         _avg(eval_to_vendor["handoff_wait_days"], 16.0))
    confounded, assumptions, new_totals = False, [], {}
    hop = lambda cid, k: h[(h["case_chain_id"] == cid) & (h["hop_sequence"] == k)].iloc[0]

    if fix_type == "e_referral":
        to_eval = ok_hops[(ok_hops["source_provider_id"] == node_id)
                          & ok_hops["target_provider_id"].map(roles).eq("Multidisciplinary_Eval_Hub")]
        w_coord = _avg(to_eval["handoff_wait_days"], 14.5)
        affected = late[late["coordinator"] == node_id].index
        for cid in affected:
            new_totals[cid] = float(hop(cid, 1)["handoff_wait_days"]) + w_coord + w_eval_vendor
        assumptions.append(f"Coordinator routes by e-referral to an eval hub ({_r(w_coord)} days, its own average), "
                           f"then hub to vendor ({_r(w_eval_vendor)} days); the clinic hop stays as logged.")
    elif fix_type == "eval_slots":
        affected = late[late["first_eval"] == node_id].index
        for cid in affected:
            new_totals[cid] = (float(hop(cid, 1)["handoff_wait_days"]) + float(hop(cid, 2)["handoff_wait_days"])
                               + w_eval_vendor)
        assumptions.append("Hub evaluates instead of re-referring (no bounce hop); the fax handoffs into it stay.")
    elif fix_type == "vendor_credential":
        affected = []
        for cid in late.index:
            g = h[h["case_chain_id"] == cid]
            bounce = g[(g["source_provider_id"] == node_id) & _is_bounce(g["handoff_reason"])]
            if len(bounce):
                affected.append(cid)
                new_totals[cid] = float(g["handoff_wait_days"].sum() - bounce["handoff_wait_days"].sum())
        assumptions.append("Vendor keeps the child instead of re-referring; all earlier hops stay.")
    elif fix_type == "clinic_e_referral":
        first = h[(h["hop_sequence"] == 1) & (h["source_provider_id"] == node_id) & (h["transmission_channel"] == EREF)]
        w1 = _avg(first["handoff_wait_days"], 8.0)
        affected = late[late["clinic"] == node_id].index
        for cid in affected:
            new_totals[cid] = float(c.loc[cid, "total_days"]) - float(hop(cid, 1)["handoff_wait_days"]) + w1
        confounded = True
        assumptions.append("Only the clinic hop changes. In these logs clinic fax and coordinator fax always occur "
                           "together, so the data cannot show whether the coordinator would switch too.")
    else:
        raise ValueError(f"Unknown fix_type {fix_type!r}")

    clock = get_settings().clock_days
    before_over = sum(_over(c.loc[cid, "total_days"]) for cid in affected)
    after_over = sum(_over(new_totals[cid]) for cid in affected)
    cleared = sum(1 for cid in affected if new_totals[cid] <= clock)
    n_total, n_late = len(c), int(c["late"].sum())
    label = node_label(b, node_id)
    verdict = ("fund_first" if cleared and cleared == len(affected) else
               "partial" if cleared else "does_not_fix_clock")
    return {
        "summary": f"{FIX_LABEL[fix_type]} at {label}: {cleared} of {len(affected)} late chains cleared, "
                   f"{_r(before_over - after_over, 0):g} child-days past day {clock} removed.",
        "fix_type": fix_type, "fix_label": FIX_LABEL[fix_type], "node_id": node_id, "node_label": label,
        "affected_late_chains": len(affected), "cleared": cleared,
        "child_days_over_before": _r(before_over, 0), "child_days_over_after": _r(after_over, 0),
        "child_days_removed": _r(before_over - after_over, 0),
        "on_time_share_before": _r(100 * (n_total - n_late) / n_total, 0),
        "on_time_share_after": _r(100 * (n_total - n_late + cleared) / n_total, 0),
        "estimated_days_after": {"min": _r(min(new_totals.values()), 0) if new_totals else None,
                                 "max": _r(max(new_totals.values()), 0) if new_totals else None},
        "verdict": verdict, "confounded": confounded, "assumptions": assumptions,
        "chains": [{"chain_id": cid, "days_before": _r(c.loc[cid, "total_days"], 0),
                    "days_after": _r(new_totals[cid], 0)} for cid in affected],
    }


def fix_ladder(b: Backend) -> dict:
    """Coordinator e-referral switches, added one at a time in order of child-days removed."""
    causes = classify_bottlenecks(b)["causes"]
    sims = sorted((simulate_fix(b, "e_referral", n) for n in causes), key=lambda s: -s["child_days_removed"])
    c = chains(b)
    n, on_time = len(c), int((~c["late"]).sum())
    rungs = [{"step": 0, "label": "Today", "on_time_share": _r(100 * on_time / n, 0), "on_time": on_time,
              "cumulative_child_days_removed": 0.0}]
    cum = 0.0
    for i, s in enumerate(sims, 1):
        on_time += s["cleared"]
        cum += s["child_days_removed"]
        rungs.append({"step": i, "label": f"+ {s['node_label']} to e-referral", "node_id": s["node_id"],
                      "fix_type": "e_referral", "cleared": s["cleared"], "child_days_removed": s["child_days_removed"],
                      "on_time": on_time, "on_time_share": _r(100 * on_time / n, 0),
                      "cumulative_child_days_removed": _r(cum, 0)})
    return {"summary": f"On-time share goes from {rungs[0]['on_time_share']:g}% to {rungs[-1]['on_time_share']:g}% "
                       f"across {len(sims)} coordinator switches.",
            "total_chains": n, "rungs": rungs}


# ---------- 5. replay and what works ----------

def replay_pair(b: Backend, coordinator_id: str | None = None) -> dict:
    """A late and an on-time chain sharing clinic and coordinator; shows where they split."""
    c = chains(b)
    causes = classify_bottlenecks(b)["causes"]
    coord = resolve_node_id(b, coordinator_id) if coordinator_id else (causes[0] if causes else c.iloc[0]["coordinator"])
    late = c[(c["coordinator"] == coord) & c["late"]]
    good = c[(c["coordinator"] == coord) & ~c["late"] & (c["n_hops"] >= 3)]
    pair = None
    for lr in late.sort_values("total_days", ascending=False).itertuples():
        match = good[good["clinic"] == lr.clinic]
        if len(match):
            pair = (lr, match.sort_values("total_days").iloc[0])
            break
    if pair is None:
        return {"summary": "No matching pair found.", "late": None, "on_time": None}
    lr, gr = pair
    lh, gh = hop_list(b, lr.chain_id), hop_list(b, gr["chain_id"])
    split = next((i + 1 for i, (x, y) in enumerate(zip(lh, gh)) if x["to_id"] != y["to_id"]), 1)
    sh = lh[split - 1]
    p = b.providers().set_index("provider_id").loc[sh["to_id"]]
    return {
        "summary": f"Same clinic and coordinator: {lr.chain_id} took {int(lr.total_days)} days, "
                   f"{gr['chain_id']} took {int(gr['total_days'])}. They split at hop {split}.",
        "clinic_id": lr.clinic, "coordinator_id": coord, "clock_days": get_settings().clock_days,
        "late": {"chain_id": lr.chain_id, "total_days": _r(lr.total_days, 0), "age_months": int(lr.age_months),
                 "concern": lr.concern, "hops": lh},
        "on_time": {"chain_id": gr["chain_id"], "total_days": _r(gr["total_days"], 0),
                    "age_months": int(gr["age_months"]), "concern": gr["concern"], "hops": gh},
        "split_hop": split,
        "split_explanation": (f"Hop {split}: {sh['from_label']} sent the child by {sh['channel'].replace('_', ' ')} to "
                              f"{sh['to_label']}, which has {int(p['active_waitlist_count'])} waiting"
                              + ("" if p["bilingual_services_listed"] else " and no bilingual evaluator") + "."),
    }


def working_well(b: Backend) -> dict:
    c = chains(b)
    p = b.providers()
    clock = get_settings().clock_days
    eref = c[c["first_channel"] == EREF]
    fast_track = c[(c["n_hops"] == 2) & ~c["late"]]
    fast_hubs = p[(p["node_role"] == "Multidisciplinary_Eval_Hub") & (p["median_internal_wait_days"] <= 12)
                  & p["bilingual_services_listed"] & p["accepts_medicaid"]]
    open_slots = int((fast_hubs["monthly_slot_capacity"] - fast_hubs["active_waitlist_count"]).clip(lower=0).sum())
    causes = classify_bottlenecks(b)["causes"]
    route = None
    for coord in causes:
        good = c[(c["coordinator"] == coord) & ~c["late"] & (c["n_hops"] == 3)]
        if len(good):
            key = good["nodes"].apply(tuple).value_counts()
            nodes = list(key.index[0])
            uses = good[good["nodes"].apply(tuple) == key.index[0]]
            late_by_fax = int(c[(c["coordinator"] == coord) & c["late"]].shape[0])
            route = {"nodes": nodes, "labels": [node_label(b, n) for n in nodes],
                     "chain_ids": list(uses["chain_id"]), "days": [int(d) for d in uses["total_days"]],
                     "coordinator_late_by_fax": late_by_fax}
            break
    late, ok = c[c["late"]], c[~c["late"]]
    return {
        "summary": f"{int((~eref['late']).sum())} of {len(eref)} e-referral chains finished within {clock} days; "
                   f"fast hubs have about {open_slots} open slots a month.",
        "e_referral_on_time": int((~eref["late"]).sum()), "e_referral_chains": int(len(eref)),
        "e_referral_days": {"min": _r(eref["total_days"].min(), 0), "max": _r(eref["total_days"].max(), 0)},
        "fast_track": {"chains": int(len(fast_track)),
                       "vendors": sorted({n[-1] for n in fast_track["nodes"]}),
                       "days": {"min": _r(fast_track["total_days"].min(), 0) if len(fast_track) else None,
                                "max": _r(fast_track["total_days"].max(), 0) if len(fast_track) else None}},
        "fast_hubs": [{"node_id": r.provider_id, "label": node_label(b, r.provider_id),
                       "own_wait_days": int(r.median_internal_wait_days),
                       "open_slots_per_month": int(max(r.monthly_slot_capacity - r.active_waitlist_count, 0))}
                      for r in fast_hubs.itertuples()],
        "open_slots_per_month": open_slots, "late_children_to_reroute": int(len(late)),
        "retention_on_time": _r(100 * ok["retention"].mean(), 0),
        "retention_late": _r(100 * late["retention"].mean(), 0),
        "route_to_copy": route,
    }


# ---------- 6. equity (post-output only) ----------

def equity_audit(b: Backend, fix_type: str | None = None, node_id: str | None = None) -> dict:
    """Joins audit_* shares and tract context AFTER results exist. Never used for ranking or routing."""
    c = chains(b)
    t = b.tracts().set_index("census_tract_geoid")
    c = c[c["tract"].isin(t.index)]
    cols = ["poverty_rate", "no_vehicle_rate", "audit_black_share", "audit_hispanic_share",
            "audit_asian_share", "audit_indigenous_share", "audit_white_share"]
    groups = {}
    for name, g in (("late", c[c["late"]]), ("on_time", c[~c["late"]])):
        groups[name] = {"chains": int(len(g)), **{k: _r(100 * t.loc[g["tract"], k].mean(), 1) for k in cols}}
    out = {"summary": (f"Late versus on-time tracts: poverty {groups['late']['poverty_rate']:g}% vs "
                       f"{groups['on_time']['poverty_rate']:g}%, no car {groups['late']['no_vehicle_rate']:g}% vs "
                       f"{groups['on_time']['no_vehicle_rate']:g}%."),
           "baseline": groups, "rule": "audit_* columns are joined after recommendations and never used to rank or route."}
    if fix_type == "e_referral" and node_id:
        node_id = resolve_node_id(b, node_id)
        p = b.providers().set_index("provider_id")
        h = b.hops()
        late = c[c["late"]]
        far, far_low_car, dists = 0, 0, []
        targets = h[(h["source_provider_id"] == node_id) & (h["transmission_channel"] == EREF)
                    & h["target_provider_id"].map(p["node_role"]).eq("Multidisciplinary_Eval_Hub")]["target_provider_id"]
        hub = targets.mode().iloc[0] if len(targets) else None
        for r in late[late["coordinator"] == node_id].itertuples():
            if hub is None:
                break
            d = _km(t.loc[r.tract, "latitude"], t.loc[r.tract, "longitude"], p.loc[hub, "latitude"], p.loc[hub, "longitude"])
            dists.append(d)
            if d > get_settings().far_trip_km:
                far += 1
                if t.loc[r.tract, "no_vehicle_rate"] >= 0.15:
                    far_low_car += 1
        out["after_fix"] = {"fix_type": fix_type, "node_id": node_id, "new_eval_hub": hub,
                            "children": len(dists), "avg_km_to_eval": _r(np.mean(dists), 0) if dists else None,
                            "over_60_km": far, "over_60_km_low_car_tract": far_low_car,
                            "recommendation": "Offer tele-assessment or a mobile evaluation visit, plus transport support, "
                                              "for children with long trips."}
        out["summary"] += f" After the fix, {far} of {len(dists)} children face trips over 60 km."
    return out


# ---------- 7. guardrails and context ----------

def guardrails(b: Backend) -> dict:
    t = b.tracts()
    n = b.nsch()
    lep_zero = int((t["limited_english_rate"] == 0).sum())
    by_lang = (n.assign(w=n["sampled_children_9_35m"] * n["standardized_screening_rate_pct"])
                .groupby("primary_home_language")[["w", "sampled_children_9_35m"]].sum())
    lang = {k: _r(100 * r["w"] / r["sampled_children_9_35m"], 1) for k, r in by_lang.iterrows()}
    return {
        "summary": f"limited_english_rate is 0.0 in {lep_zero} of {len(t)} tracts and is not used; "
                   f"NSCH has {len(n)} statewide strata, aggregated before use.",
        "checks": [
            {"id": "lep_all_zero", "status": "excluded", "detail": f"limited_english_rate = 0.0 in {lep_zero} of {len(t)} tracts."},
            {"id": "nsch_grain", "status": "aggregated", "detail": f"{len(n)} statewide strata; never joined to tracts on state alone."},
            {"id": "chain_correlation", "status": "enforced", "detail": "case_chain_id is matched on every hop of every traversal."},
            {"id": "audit_columns", "status": "post_output_only", "detail": "audit_* shares are joined only in the equity audit."},
            {"id": "provenance", "status": "stated", "detail": PROVENANCE},
        ],
        "nsch_screening_rate_by_language": lang,
    }


def agency_rates(b: Backend) -> list[dict]:
    a = b.agencies()
    return [{"agency_id": r.agency_id, "name": r.synthetic_agency_name, "served": r.served_counties,
             "timely_ifsp_share": _r(100 * r.initial_ifsp_within_45_days_count / max(r.evaluations_completed_count, 1), 1)}
            for r in a.sort_values("agency_id").itertuples()]


def network_context(b: Backend) -> dict:
    rates = agency_rates(b)
    g = guardrails(b)
    return {"summary": "Agencies at " + ", ".join(f"{x['timely_ifsp_share']:g}%" for x in rates) + " on time. " + g["summary"],
            "agencies": rates, "guardrails": g["checks"], "nsch_screening_rate_by_language": g["nsch_screening_rate_by_language"]}


# ---------- 8. overnight sweep: insight cards ----------

def insights(b: Backend) -> dict:
    c = chains(b)
    clock = get_settings().clock_days
    cards: list[dict] = []
    q = c.assign(q=c["start_date"].dt.to_period("Q").astype(str)).groupby("q").agg(n=("chain_id", "size"), late=("late", "sum"))
    if len(q) >= 2:
        first, last = q.iloc[0], q.iloc[-1]
        f_share, l_share = 100 * (first.n - first.late) / first.n, 100 * (last.n - last.late) / last.n
        cards.append({"id": "trend", "tone": "attention", "kicker": "Trend",
                      "title": f"On-time chains went from {f_share:.0f}% ({q.index[0]}) to {l_share:.0f}% ({q.index[-1]})",
                      "detail": "; ".join(f"{k}: {int(r.n - r.late)} of {int(r.n)}" for k, r in q.iterrows())
                                + ". Small numbers, so read it as a signal.",
                      "prompt": "Why is our on-time share falling, and what should we fix first?", "intent": "why"})
    cb = classify_bottlenecks(b)
    if cb["causes"]:
        top = max((n for n in cb["nodes"] if n["label_kind"] == "upstream_routing_hub"), key=lambda n: n["late_chains_through"])
        cards.append({"id": "hidden_hub", "tone": "attention", "kicker": "Hidden bounce hub",
                      "title": f"{top['label']} waits {top['own_wait_days']} days, yet {top['late_chains_through']} of its "
                               f"{top['chains_through']} children finished past day {clock}",
                      "detail": top["why"], "node_id": top["node_id"],
                      "prompt": f"Replay a late child routed by {top['label']} next to an on-time one.", "intent": "replay"})
    late, ok = c[c["late"]], c[~c["late"]]
    lr = (late.groupby("clinic")["total_days"].agg(["min", "max"]))
    orr = ok.groupby("clinic")["total_days"].agg(["min", "max"])
    both = lr.index.intersection(orr.index)
    if len(both):
        cards.append({"id": "two_fates", "tone": "attention", "kicker": "Same clinic, two fates",
                      "title": f"In {len(both)} clinics, e-referrals finished in {int(orr['min'].min())} to {int(orr['max'].max())} days; "
                               f"fax or voicemail took {int(lr['min'].min())} to {int(lr['max'].max())}",
                      "detail": "The clinic is the same; the channel and the coordinator's next handoff differ.",
                      "prompt": "Replay a late child next to an on-time one from the same clinic.", "intent": "replay"})
    cards.append({"id": "families_lost", "tone": "attention", "kicker": "Families lost, not just late",
                  "title": f"Late chains keep {100 * late['retention'].mean():.0f}% of families through every handoff; "
                           f"on-time chains keep {100 * ok['retention'].mean():.0f}%",
                  "detail": f"From each handoff's drop-off rate: about {(1 - late['retention']).sum():.0f} of {len(late)} "
                            "late families are expected to drop out before services.",
                  "prompt": "Which fix would keep the most families in the system?", "intent": "why"})
    sym = [n for n in cb["nodes"] if n["label_kind"] == "downstream_symptom"]
    if sym:
        worst = max(sym, key=lambda n: n["waitlist"])
        s = simulate_fix(b, "eval_slots", worst["node_id"])
        cards.append({"id": "funding_trap", "tone": "attention", "kicker": "Funding trap",
                      "title": f"Extra or bilingual evaluator slots at {worst['label']} clear {s['cleared']} of "
                               f"{s['affected_late_chains']} late cases",
                      "detail": f"Chains would still take about {s['estimated_days_after']['min']:g} to "
                                f"{s['estimated_days_after']['max']:g} days, because the fax handoffs stay.",
                      "node_id": worst["node_id"],
                      "prompt": f"Should we fund a bilingual evaluator at {worst['label']}?", "intent": "precheck"})
    age = late.assign(end=late["age_months"] + late["total_days"] / 30.4).sort_values("end", ascending=False)
    if len(age) and age.iloc[0]["end"] >= 33:
        r = age.iloc[0]
        cards.append({"id": "age_out", "tone": "attention", "kicker": "Age-out risk",
                      "title": f"A {r['age_months']}-month-old reached an IFSP at about {r['end']:.0f} months, "
                               f"leaving {36 - r['end']:.0f} months of Part C",
                      "detail": f"{r['chain_id']}. Hands to Track 1: flag children over 30 months in today's queue.",
                      "prompt": "Which fix protects toddlers closest to the 36-month cliff?", "intent": "why"})
    ww = working_well(b)
    cards += [
        {"id": "eref_on_time", "tone": "working", "kicker": "Every e-referral on time",
         "title": f"{ww['e_referral_on_time']} of {ww['e_referral_chains']} e-referral chains finished in "
                  f"{ww['e_referral_days']['min']:g} to {ww['e_referral_days']['max']:g} days",
         "prompt": "What's working in our network, and how do we copy it?", "intent": "working_well"},
        {"id": "fast_track", "tone": "working", "kicker": "Fast track",
         "title": f"{ww['fast_track']['chains']} direct coordinator-to-vendor handoffs took "
                  f"{ww['fast_track']['days']['min']:g} to {ww['fast_track']['days']['max']:g} days",
         "prompt": "What's working in our network, and how do we copy it?", "intent": "working_well"},
        {"id": "capacity", "tone": "working", "kicker": "Room to reroute",
         "title": f"Fast hubs have about {ww['open_slots_per_month']} open slots a month; rerouting all "
                  f"{ww['late_children_to_reroute']} late children needs {ww['late_children_to_reroute']}",
         "prompt": "Do our fast hubs have room if we reroute the late children?", "intent": "working_well"},
        {"id": "families_stay", "tone": "working", "kicker": "Families stay",
         "title": f"On-time routes keep {ww['retention_on_time']:g}% of families",
         "prompt": "What's working in our network, and how do we copy it?", "intent": "working_well"},
    ]
    return {"summary": f"{sum(1 for x in cards if x['tone'] == 'attention')} findings need attention; "
                       f"{sum(1 for x in cards if x['tone'] == 'working')} are working well.",
            "generated_from": f"{len(c)} referral chains", "provenance": PROVENANCE, "cards": cards}


# ---------- proposals in plain words ----------

def resolve_node_id(b: Backend, node: str) -> str:
    """Accepts 'SYN-PROV-NY-012', '012' or '12'."""
    ids = b.providers()["provider_id"]
    if node in set(ids):
        return node
    m = re.search(r"(\d{1,3})\s*$", str(node))
    if m:
        suffix = m.group(1).zfill(3)
        hit = ids[ids.str.endswith("-" + suffix)]
        if len(hit):
            return hit.iloc[0]
    raise ValueError(f"Unknown node {node!r}")


def parse_proposal(b: Backend, text: str) -> dict | None:
    """Offline parser for budget proposals. In gemini mode the audit_planner agent does this."""
    t = text.lower()
    m = re.search(r"\b(?:hub|coordinator|vendor|clinic|node)?\s*#?\s*0?(\d{2,3})\b", t)
    node = None
    if m:
        try:
            node = resolve_node_id(b, m.group(1))
        except ValueError:
            node = None
    if node is None:
        return None
    role = b.providers().set_index("provider_id").loc[node, "node_role"]
    if role == "Multidisciplinary_Eval_Hub":
        fix = "eval_slots"
    elif role == "EI_Therapy_Vendor":
        fix = "vendor_credential"
    elif role == "Screening_Pediatric_Clinic":
        fix = "clinic_e_referral"
    else:
        fix = "e_referral"
    return {"fix_type": fix, "node_id": node}


# ---------- 9. Track 1 handoff ----------

def bounce_risk_edges(b: Backend, min_chains: int = 2) -> dict:
    """Directed edges (source, target, channel) with how often chains using them finished late.

    Track 1's routing_and_cohort_agent uses these as penalties so it stops sending
    new children down edges the audit shows end in a re-referral.
    """
    h = b.hops()
    c = chains(b).set_index("chain_id")
    h = h.assign(late=h["case_chain_id"].map(c["late"]))
    bounce_after = {}
    for cid, g in h.groupby("case_chain_id"):
        g = g.sort_values("hop_sequence")
        flags = list(_is_bounce(g["handoff_reason"]))
        for i, idx in enumerate(g.index):
            bounce_after[idx] = any(flags[i:i + 3])
    h = h.assign(bounce_within_2=pd.Series(bounce_after))
    g = (h.groupby(["source_provider_id", "target_provider_id", "transmission_channel"])
          .agg(chains=("case_chain_id", "nunique"), late=("late", "sum"),
               bounced=("bounce_within_2", "sum"), avg_wait=("handoff_wait_days", "mean")).reset_index())
    g = g[g["chains"] >= min_chains]
    edges = []
    for r in g.itertuples():
        late_share = r.late / r.chains
        risk = "high" if late_share >= 0.8 and r.bounced else "medium" if late_share >= 0.5 else "low"
        edges.append({"from_id": r.source_provider_id, "from_label": node_label(b, r.source_provider_id),
                      "to_id": r.target_provider_id, "to_label": node_label(b, r.target_provider_id),
                      "channel": r.transmission_channel, "chains": int(r.chains), "late_chains": int(r.late),
                      "late_share": _r(late_share, 2), "bounced_here_or_within_2_hops": int(r.bounced),
                      "avg_wait_days": _r(r.avg_wait), "risk": risk})
    edges.sort(key=lambda e: (-e["late_share"], -e["chains"]))
    high = [e for e in edges if e["risk"] == "high"]
    return {"summary": f"{len(high)} edges send most children into a re-referral; Track 1 should avoid them.",
            "edges": edges}
