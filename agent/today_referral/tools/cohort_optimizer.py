"""Stage 2 Priority-Weighted Global Capacitated MILP Optimizer & Alert Guardrail Engine.

Combines:
1. 5-Factor Clinical & Statutory Urgency Score U_i (strictly bias-free; zero audit_* inputs).
2. Stage 1 Gradient Boosted ML predictions (wait days + drop-off risk).
3. Google Maps / geodesic local travel feasibility cutoffs.
4. Exact Mixed-Integer Linear Programming (`scipy.optimize.milp`) across 1 to 100+ children
   enforcing CareNode monthly slot capacities and the 45-day federal IDEA Part C limit.
5. Deterministic two-tier statutory refusal/alert guardrails:
   - ALERT_1_IMMINENT_45D_BREACH: Child is so close to 45d that no compliant path clears Day 45.
   - ALERT_2_NO_LOCAL_COMPLIANT_PATH: Child clears 45d network-wide, but NO local physical path
     clears 45d within travel cutoffs -> explicitly refuses local breaching path, surfaces exact
     barriers, and prescribes NY EI Tele-Assessment / Mobile Eval + Medicaid NEMT workaround.
"""

from __future__ import annotations

from datetime import date, timedelta
import math
from typing import Any

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import lil_matrix
from google.adk.tools.tool_context import ToolContext

from ..config import (
    MAX_LOCAL_KM_NO_VEHICLE,
    MAX_LOCAL_KM_WITH_VEHICLE,
    MAX_TRANSIT_MIN_NO_VEHICLE,
    STATUTORY_IFSP_LIMIT_DAYS,
)
from .data_loader import load_state_table, normalize_single_child_case
from .graph_queries import discover_candidate_pathways_for_network, trace_naive_bounce_chains
from .maps_and_distance import estimate_travel_metrics, query_live_google_maps_route
from .ml_models import get_ml_model_validation_summary, score_candidate_pathways_for_child

CONCERN_ACUITY_MAP = {
    "Social-Communication / Autism Screen": 1.00,
    "Feeding & Sensory": 0.90,
    "Expressive Speech/Language": 0.70,
    "Motor Milestone Delay": 0.65,
}


def compute_priority_urgency(
    child: dict[str, Any], feasible_45d_path_count: int
) -> dict[str, Any]:
    """Computes the 5-factor bias-free clinical & statutory priority score U_i in [1.0, 10.0]."""
    days_elapsed = float(child["days_elapsed_since_referral"])
    age_months = int(child["child_age_months"])
    no_veh = not bool(child["has_household_vehicle"])
    poverty = float(child.get("tract_poverty_rate", 0.20))
    concern = str(child["concern_domain"])

    # Factor 1: 45-day statutory clock slack urgency (quadratic ramp)
    f1_clock = 3.5 * (max(0.0, min(days_elapsed, 45.0) / 45.0) ** 2)

    # Factor 2: 36-month IDEA Part C aging-out cliff (toddlers 30..35m lose Part C at 36m!)
    f2_ageout = 2.5 * ((age_months - 29.0) / 6.0) if age_months >= 30 else 0.0

    # Factor 3: Minimum Remaining Values (scarcity of <=45d eligible pathways, e.g. Spanish + Medicaid)
    f3_scarcity = 1.5 * (1.0 / max(1, feasible_45d_path_count))

    # Factor 4: Clinical concern acuity
    f4_acuity = 1.0 * CONCERN_ACUITY_MAP.get(concern, 0.65)

    # Factor 5: Household transport & neighborhood poverty vulnerability (zero race/ethnicity!)
    f5_transport_pov = 0.5 * ((1.0 if no_veh else 0.0) + min(1.0, poverty))

    raw_score = 1.0 + f1_clock + f2_ageout + f3_scarcity + f4_acuity + f5_transport_pov
    score = round(min(10.0, raw_score), 3)

    reasons = []
    if days_elapsed >= 28:
        reasons.append(f"CRITICAL statutory clock ({int(45 - days_elapsed)}d left of 45d)")
    elif days_elapsed >= 14:
        reasons.append(f"Tight statutory clock ({int(45 - days_elapsed)}d remaining)")
    if age_months >= 30:
        reasons.append(f"Approaching 36m Part C age-out cliff ({age_months}m old; {36 - age_months}m left)")
    if child.get("requires_bilingual_spanish") and child.get("medicaid_enrolled"):
        reasons.append("Scarce Spanish-bilingual + Medicaid slot requirement (MRV priority)")
    if concern in {"Social-Communication / Autism Screen", "Feeding & Sensory"}:
        reasons.append(f"High clinical acuity ({concern})")
    if no_veh:
        reasons.append("Zero-vehicle household requiring transit-accessible or telehealth delivery")

    if score >= 6.0 or days_elapsed >= 24 or age_months >= 33:
        tier = "P1_IMMEDIATE"
    elif score >= 4.0 or days_elapsed >= 12 or age_months >= 30:
        tier = "P2_HIGH"
    else:
        tier = "P3_STANDARD"

    return {
        "priority_score": score,
        "priority_tier": tier,
        "factor_breakdown": {
            "f1_45d_clock_urgency": round(f1_clock, 3),
            "f2_36m_ageout_cliff": round(f2_ageout, 3),
            "f3_eligible_path_scarcity": round(f3_scarcity, 3),
            "f4_clinical_acuity": round(f4_acuity, 3),
            "f5_zero_vehicle_poverty": round(f5_transport_pov, 3),
        },
        "priority_rationale": reasons,
    }


def _attach_travel_to_pathway(
    child: dict[str, Any], path: dict[str, Any]
) -> dict[str, Any]:
    """Evaluates caregiver in-person travel burden to center-based Evaluation Hubs (and home-based vendor distance).

    Under NYS IDEA Part C, center-based `Multidisciplinary_Eval_Hub` requires caregiver travel
    (unless Tele-Assessment / Mobile Eval is authorized), whereas `EI_Therapy_Vendor` delivers
    IFSP services in the child's Natural Environment (home/daycare). For 2-hop fast-track cases
    without an Eval Hub, we check local vendor dispatch radius.
    """
    home_lat = float(child["home_lat"])
    home_lon = float(child["home_lon"])
    has_veh = bool(child["has_household_vehicle"])
    county = str(child["county_name"])

    leg_details = []
    max_road_km = 0.0
    max_transit_min = 0.0
    all_legs_locally_feasible = True
    travel_barriers = []

    has_eval_hub = any(n["node_role"] == "Multidisciplinary_Eval_Hub" for n in path["nodes"])

    for node in path["nodes"]:
        if node["node_role"] not in {"Multidisciplinary_Eval_Hub", "EI_Therapy_Vendor"}:
            continue
        t_metrics = estimate_travel_metrics(
            home_lat,
            home_lon,
            float(node["latitude"]),
            float(node["longitude"]),
            has_household_vehicle=has_veh,
            county_name=county,
        )
        # Enforce strict caregiver travel cutoff on Multidisciplinary_Eval_Hub (or Therapy_Vendor if 2-hop)
        check_cutoff = (node["node_role"] == "Multidisciplinary_Eval_Hub") or (not has_eval_hub)
        if check_cutoff:
            max_road_km = max(max_road_km, float(t_metrics["estimated_road_km"]))
            max_transit_min = max(max_transit_min, float(t_metrics["estimated_transit_minutes"]))
            if not t_metrics["locally_feasible"]:
                all_legs_locally_feasible = False
                travel_barriers.append(
                    f"{node['provider_id']} ({node['node_role']} in {node['county_name']}): "
                    f"{t_metrics['travel_barrier_reason']}"
                )
        leg_details.append(
            {
                "provider_id": node["provider_id"],
                "node_role": node["node_role"],
                "provider_county": node["county_name"],
                "delivery_setting": (
                    "Center-Based Multidisciplinary Clinic"
                    if node["node_role"] == "Multidisciplinary_Eval_Hub"
                    else "Natural Environment (Home / Daycare / Tele-Therapy)"
                ),
                **t_metrics,
            }
        )

    return {
        **path,
        "patient_travel_legs": leg_details,
        "max_patient_road_km": round(max_road_km, 2),
        "max_patient_transit_minutes": round(max_transit_min, 1),
        "locally_travel_feasible": all_legs_locally_feasible,
        "travel_barriers": travel_barriers,
    }


def _build_calendar_schedule(
    referral_date_str: str,
    days_elapsed: int,
    hops: list[dict[str, Any]],
) -> dict[str, Any]:
    ref_dt = date.fromisoformat(referral_date_str)
    today_dt = ref_dt + timedelta(days=days_elapsed)
    statutory_deadline = ref_dt + timedelta(days=STATUTORY_IFSP_LIMIT_DAYS)

    cursor_days = float(days_elapsed)
    milestones = []
    for hop in hops:
        hop_wait = float(hop["ml_predicted_wait_days"])
        cursor_days += hop_wait
        target_dt = ref_dt + timedelta(days=int(round(cursor_days)))
        milestones.append(
            {
                "hop_sequence": hop["hop_sequence"],
                "from_provider_id": hop["source_provider_id"],
                "to_provider_id": hop["target_provider_id"],
                "transmission_channel": hop["transmission_channel"],
                "step_label": hop["sample_handoff_reason"],
                "expected_step_wait_days": round(hop_wait, 1),
                "cumulative_day_on_45d_clock": round(cursor_days, 1),
                "target_completion_date": target_dt.isoformat(),
            }
        )

    return {
        "referral_start_date": ref_dt.isoformat(),
        "triage_action_date": today_dt.isoformat(),
        "federal_45d_deadline_date": statutory_deadline.isoformat(),
        "projected_ifsp_service_start_date": (
            milestones[-1]["target_completion_date"] if milestones else today_dt.isoformat()
        ),
        "days_headroom_before_45d_limit": round(STATUTORY_IFSP_LIMIT_DAYS - cursor_days, 1),
        "step_milestones": milestones,
    }


def _diagnose_local_refusal_barriers(
    child: dict[str, Any],
    prov_df,
    remote_path: dict[str, Any],
) -> dict[str, Any]:
    """Explains explicitly why every local hub failed <=45d or capability rules for Alert #2."""
    home_lat, home_lon = float(child["home_lat"]), float(child["home_lon"])
    has_veh = bool(child["has_household_vehicle"])
    county = str(child["county_name"])
    req_es = bool(child["requires_bilingual_spanish"])
    req_med = bool(child["medicaid_enrolled"])

    refused_local_nodes = []
    for _, p in prov_df.iterrows():
        role = str(p["node_role"])
        if role not in {"Multidisciplinary_Eval_Hub", "EI_Therapy_Vendor"}:
            continue
        tm = estimate_travel_metrics(
            home_lat, home_lon, float(p["latitude"]), float(p["longitude"]), has_veh, county
        )
        if not tm["locally_feasible"]:
            continue
        # This provider IS physically local—explain why the agent REFUSED to route through it!
        reasons = []
        if not bool(p["part_c_vendor_enrolled"]):
            reasons.append("not enrolled as an IDEA Part C vendor")
        if req_med and not bool(p["accepts_medicaid"]):
            reasons.append("does not accept Medicaid")
        if req_es and not bool(p["bilingual_services_listed"]):
            reasons.append("missing Spanish-bilingual evaluator/therapist")
        if int(p["active_waitlist_count"]) >= 48:
            reasons.append(
                f"saturated waitlist ({p['active_waitlist_count']} active cases vs "
                f"{p['monthly_slot_capacity']} monthly slots; paper-fax queue bounces to ~68-75 days)"
            )
        if reasons:
            refused_local_nodes.append(
                {
                    "provider_id": str(p["provider_id"]),
                    "organization_name": str(p["synthetic_organization_name"]),
                    "node_role": role,
                    "road_km": tm["estimated_road_km"],
                    "refusal_reasons": reasons,
                }
            )

    workarounds = []
    for leg in remote_path.get("patient_travel_legs", []):
        if leg["node_role"] == "Multidisciplinary_Eval_Hub" and not leg["locally_feasible"]:
            workarounds.append(
                f"Authorize NYS DOH Early Intervention Tele-Assessment or Mobile Home-Visiting "
                f"Multidisciplinary Team from {leg['provider_id']} ({leg['estimated_road_km']} km away) "
                + (
                    "plus Medicaid Non-Emergency Medical Transportation (NEMT) voucher if any in-person specialty test is required."
                    if req_med and not has_veh
                    else "so the family avoids cross-county travel."
                )
            )
        elif leg["node_role"] == "EI_Therapy_Vendor" and not leg["locally_feasible"]:
            workarounds.append(
                f"Deliver IFSP therapy via NYS-approved Natural-Environment Home/Tele-Therapy "
                f"contracted through {leg['provider_id']} ({leg['estimated_road_km']} km regional vendor)."
            )
    if not workarounds:
        workarounds.append(
            "Provide NYS Early Intervention Tele-Assessment / Medicaid NEMT transit support."
        )

    return {
        "explicit_refusal_statement": (
            "REFUSED to recommend any local paper-fax or capability-mismatched pathway that "
            "would breach the 45-day federal IDEA Part C deadline or lack required language/Medicaid coverage."
        ),
        "local_physically_within_cutoff_providers_refused": refused_local_nodes,
        "distance_barriers_on_45d_compliant_network_path": remote_path.get("travel_barriers", []),
        "prescribed_telehealth_and_transport_workarounds": workarounds,
    }


def _build_per_child_caregiver_note(
    child: dict[str, Any],
    outcome_status: str,
    recommended_pathway: dict[str, Any] | None,
    calendar_schedule: dict[str, Any] | None,
    alert_2_bundle: dict[str, Any] | None,
) -> dict[str, str]:
    """Generates a tailored plain-language caregiver action note (EN & ES) for one specific child."""
    age_m = int(child["child_age_months"])
    concern = str(child["concern_domain"])
    county = str(child["county_name"])
    child_id = str(child["child_id"])
    no_veh = not bool(child["has_household_vehicle"])
    medicaid = bool(child["medicaid_enrolled"])

    if outcome_status == "ALERT_1_IMMINENT_45D_BREACH" or not recommended_pathway or not calendar_schedule:
        rem = int(child["remaining_45d_budget_days"])
        en = (
            f"Dear Family (Case {child_id}): Your {age_m}-month-old child's Early Intervention "
            f"referral for {concern} is a top priority. Because only {rem} days remain before the "
            f"federal 45-day deadline, a regional supervisor is fast-tracking a single-session "
            f"expedited evaluation and assigning an interim service coordinator right away—at no "
            f"cost to your family. Please expect a call within 24-48 hours to confirm your earliest "
            f"home or virtual appointment."
        )
        es = (
            f"Estimada familia (Caso {child_id}): La referencia de Intervención Temprana para su "
            f"hijo/a de {age_m} meses ({concern}) es nuestra máxima prioridad. Como solo quedan "
            f"{rem} días antes del límite federal de 45 días, un supervisor regional está acelerando "
            f"una evaluación prioritaria en una sola sesión y asignando un coordinador de servicios "
            f"de inmediato, sin costo para su familia. Espere nuestra llamada en 24 a 48 horas para "
            f"confirmar su cita lo antes posible en casa o por videollamada."
        )
        return {"english": en, "spanish": es}

    deadline = calendar_schedule["federal_45d_deadline_date"]
    start_dt = calendar_schedule["projected_ifsp_service_start_date"]
    steps_en = []
    steps_es = []
    for m in calendar_schedule["step_milestones"]:
        steps_en.append(
            f"Step {m['hop_sequence']} (by {m['target_completion_date']}): {m['step_label']} via {m['to_provider_id']}"
        )
        steps_es.append(
            f"Paso {m['hop_sequence']} (para el {m['target_completion_date']}): {m['step_label']} con {m['to_provider_id']}"
        )

    transport_en = ""
    transport_es = ""
    if outcome_status == "ALERT_2_NO_LOCAL_COMPLIANT_PATH":
        transport_en = (
            " Because nearby clinics are full or far from your home, we arranged a no-cost "
            "virtual Tele-Assessment or Home-Visiting evaluation"
            + (" plus free Medicaid transportation (NEMT) if any clinic visit is ever needed." if medicaid and no_veh else ".")
        )
        transport_es = (
            " Debido a que las clínicas cercanas están llenas o lejos de su hogar, organizamos una "
            "evaluación virtual (telesalud) o visita a domicilio sin costo"
            + (" más transporte gratuito de Medicaid (NEMT) si alguna vez se requiere una visita en persona." if medicaid and no_veh else ".")
        )
    elif no_veh and medicaid:
        transport_en = " Your local clinic is reachable by public transit, and free Medicaid transportation (NEMT) is available if needed."
        transport_es = " Su clínica local es accesible en transporte público y también cuenta con transporte gratuito de Medicaid (NEMT) si lo necesita."

    en = (
        f"Dear Family (Case {child_id}, {county}): We have scheduled an expedited Early Intervention "
        f"plan for your {age_m}-month-old child ({concern}) so services start by {start_dt}, ahead of "
        f"the federal 45-day deadline ({deadline}). "
        + " | ".join(steps_en)
        + "."
        + transport_en
        + " All Early Intervention evaluations and IFSP services are provided at no out-of-pocket cost."
    )
    es = (
        f"Estimada familia (Caso {child_id}, {county}): Hemos organizado un plan rápido de "
        f"Intervención Temprana para su hijo/a de {age_m} meses ({concern}) para que los servicios "
        f"comiencen a más tardar el {start_dt}, antes del límite federal de 45 días ({deadline}). "
        + " | ".join(steps_es)
        + "."
        + transport_es
        + " Todas las evaluaciones y servicios del plan IFSP son gratuitos para su familia."
    )
    return {"english": en, "spanish": es}


def optimize_referrals_milp(children: list[dict[str, Any]]) -> dict[str, Any]:
    """Globally optimizes referral routing for 1..N children via Stage 1 ML + Stage 2 SciPy MILP."""
    prov_df = load_state_table("pediatric_and_ei_provider_directory")
    prov_map = {str(r["provider_id"]): r.to_dict() for _, r in prov_df.iterrows()}

    # Pre-fetch structural non-fax candidate pathways across the NY network once
    base_network = discover_candidate_pathways_for_network(
        requires_bilingual_spanish=False,
        medicaid_enrolled=False,
        allow_2hop_fast_track=True,
        origin_clinic_id=None,
    )["candidate_pathways"]

    naive_summary = trace_naive_bounce_chains(origin_clinic_id=None)

    # Filter & ML-score candidate pathways for each child
    child_candidates: list[list[dict[str, Any]]] = []
    child_fastest_any_days: list[float] = []
    child_priorities: list[dict[str, Any]] = []

    for child in children:
        req_es = bool(child["requires_bilingual_spanish"])
        req_med = bool(child["medicaid_enrolled"])
        allow_2hop = bool(child.get("prior_eval_completed", False))
        orig_clinic = str(child["origin_clinic_id"])

        def _filter_paths(restrict_origin: bool) -> list[dict[str, Any]]:
            matched = []
            for p in base_network:
                if not allow_2hop and p["n_hops"] != 3:
                    continue
                if restrict_origin and p["nodes"][0]["provider_id"] != orig_clinic:
                    continue
                # Check downstream nodes (Coordinator, Eval_Hub, Therapy_Vendor)
                downstream_ok = True
                for nd in p["nodes"][1:]:
                    if not nd["part_c_vendor_enrolled"]:
                        downstream_ok = False
                        break
                    if req_med and not nd["accepts_medicaid"]:
                        downstream_ok = False
                        break
                    if req_es and not nd["bilingual_services_listed"]:
                        downstream_ok = False
                        break
                if downstream_ok:
                    matched.append(p)
            return matched

        # Allow the Case Manager MILP to consider all valid regional coordinator/eval pathways
        # (including rerouting away from paper-fax/remote-bound coordinators 011/012 onto local
        # electronic coordinators 009/010 when slots permit!)
        eligible_struct = _filter_paths(restrict_origin=False)

        scored = score_candidate_pathways_for_child(child, eligible_struct)
        scored_with_travel = [_attach_travel_to_pathway(child, sp) for sp in scored]

        min_proj_day = (
            min(sp["projected_ifsp_completion_day"] for sp in scored_with_travel)
            if scored_with_travel
            else 999.0
        )
        child_fastest_any_days.append(min_proj_day)

        # HARD 45-DAY STATUTORY CEILING: NEVER admit a pathway with projected_ifsp_completion_day > 45.0!
        compliant_45d = [
            sp for sp in scored_with_travel if sp["clears_45d_statutory_limit"]
        ]
        child_candidates.append(compliant_45d)
        child_priorities.append(compute_priority_urgency(child, len(compliant_45d)))

    # -------------------------------------------------------------------------
    # Build Mixed-Integer Linear Program (`scipy.optimize.milp`)
    # Variables:
    #   - x_{i,k} in {0, 1} for each child i and each <=45d candidate path k
    #   - u_i in {0, 1} unroutable slack variable (Alert #1 or capacity overflow)
    #   - s_v >= 0 continuous soft-overflow slot slack on CareNode v (heavily penalized so
    #     normal monthly_slot_capacity - active_waitlist_count is strictly respected first,
    #     and overtime/tele-slots activate ONLY if 100-child cohort exceeds physical NY capacity!)
    # -------------------------------------------------------------------------
    capacitated_nodes = [
        pid
        for pid, p in sorted(prov_map.items())
        if p["node_role"] in {"Part_C_Intake_Coordinator", "Multidisciplinary_Eval_Hub", "EI_Therapy_Vendor"}
    ]
    node_to_idx = {pid: idx for idx, pid in enumerate(capacitated_nodes)}

    # Net open monthly slots per CareNode before congestion
    net_open_slots = {
        pid: max(
            2,
            int(prov_map[pid]["monthly_slot_capacity"])
            - int(round(0.35 * float(prov_map[pid]["active_waitlist_count"]))),
        )
        for pid in capacitated_nodes
    }

    var_costs: list[float] = []
    var_integrality: list[int] = []
    var_lb: list[float] = []
    var_ub: list[float] = []

    x_var_map: dict[tuple[int, int], int] = {}
    u_var_map: dict[int, int] = {}
    s_var_map: dict[str, int] = {}

    for i, child in enumerate(children):
        U_i = float(child_priorities[i]["priority_score"])
        for k, path in enumerate(child_candidates[i]):
            v_idx = len(var_costs)
            x_var_map[(i, k)] = v_idx
            wait_d = float(path["ml_predicted_remaining_wait_days"])
            road_km = float(path["max_patient_road_km"])
            drop_r = float(path["ml_cumulative_dropoff_risk"])
            remote_penalty = 0.0 if path["locally_travel_feasible"] else 18.0

            # Priority-weighted generalized cost
            cost = U_i * (wait_d + 0.04 * road_km + 25.0 * drop_r + remote_penalty)
            var_costs.append(cost)
            var_integrality.append(1)
            var_lb.append(0.0)
            var_ub.append(1.0)

        # Unassigned variable u_i (huge penalty proportional to priority U_i so high-priority
        # children ALWAYS win scarce slots first!)
        u_idx = len(var_costs)
        u_var_map[i] = u_idx
        var_costs.append(10_000.0 * U_i)
        var_integrality.append(1)
        var_lb.append(0.0)
        var_ub.append(1.0)

    # Overtime/overflow slot slack s_v per CareNode (penalty 450 per extra slot so MILP balances
    # load across NY hubs 017, 018, 019, 020 and vendors 026..030 before exceeding base open slots)
    for pid in capacitated_nodes:
        s_idx = len(var_costs)
        s_var_map[pid] = s_idx
        var_costs.append(450.0)
        var_integrality.append(0)
        var_lb.append(0.0)
        var_ub.append(float(len(children)))

    n_vars = len(var_costs)
    n_child_rows = len(children)
    n_cap_rows = len(capacitated_nodes)
    total_rows = n_child_rows + n_cap_rows

    A = lil_matrix((total_rows, n_vars), dtype=float)
    row_lb = np.zeros(total_rows, dtype=float)
    row_ub = np.zeros(total_rows, dtype=float)

    # 1) Assignment constraints: sum_k x_{i,k} + u_i == 1 for each child i
    for i in range(len(children)):
        for k in range(len(child_candidates[i])):
            A[i, x_var_map[(i, k)]] = 1.0
        A[i, u_var_map[i]] = 1.0
        row_lb[i] = 1.0
        row_ub[i] = 1.0

    # 2) Node slot capacity constraints: sum_{i,k: v in path} x_{i,k} - s_v <= net_open_slots[v]
    for c_offset, pid in enumerate(capacitated_nodes):
        r_idx = n_child_rows + c_offset
        A[r_idx, s_var_map[pid]] = -1.0
        row_lb[r_idx] = -np.inf
        row_ub[r_idx] = float(net_open_slots[pid])

    for (i, k), col_idx in x_var_map.items():
        path = child_candidates[i][k]
        for nid in path["node_ids"][1:]:  # Downstream Part C nodes
            if nid in node_to_idx:
                r_idx = n_child_rows + node_to_idx[nid]
                A[r_idx, col_idx] = 1.0

    res = milp(
        c=np.array(var_costs, dtype=float),
        integrality=np.array(var_integrality, dtype=int),
        bounds=Bounds( np.array(var_lb), np.array(var_ub) ),
        constraints=LinearConstraint(A.tocsc(), row_lb, row_ub),
    )
    if not res.success:
        raise RuntimeError(f"MILP optimization failed: {res.message}")

    sol = res.x

    # Assemble per-child decisions, naive comparison, and Alert #1 / Alert #2 classifications
    assignments: list[dict[str, Any]] = []
    node_assigned_counts: dict[str, int] = {pid: 0 for pid in capacitated_nodes}

    for i, child in enumerate(children):
        prio = child_priorities[i]
        chosen_k = None
        for k in range(len(child_candidates[i])):
            if sol[x_var_map[(i, k)]] > 0.5:
                chosen_k = k
                break

        # Find naive comparison for this child's origin clinic
        clinic_breaches = [
            ep
            for ep in naive_summary["top_breached_chains"]
            if ep["origin_clinic_id"] == child["origin_clinic_id"]
        ]
        naive_ep = (
            clinic_breaches[0]
            if clinic_breaches
            else naive_summary["naive_default_bounce_example"]
        )

        if chosen_k is None:
            # ALERT #1: Imminent 45-Day Statutory Breach (no pathway clears 45 days!)
            fastest_day = child_fastest_any_days[i]
            rem_budget = int(child["remaining_45d_budget_days"])
            min_net_wait = round(fastest_day - float(child["days_elapsed_since_referral"]), 1)
            assignments.append(
                {
                    "child_id": child["child_id"],
                    "child_profile": child,
                    "priority": prio,
                    "outcome_status": "ALERT_1_IMMINENT_45D_BREACH",
                    "alert_type": "ALERT_1",
                    "alert_severity": "CRITICAL",
                    "alert_headline": (
                        f"IMMINENT 45-DAY STATUTORY BREACH: Child has only {rem_budget} days remaining "
                        f"on the federal clock, while the fastest eligible network pathway requires "
                        f"{min_net_wait} days (projected Day {round(fastest_day, 1)} > 45)."
                    ),
                    "recommended_pathway": None,
                    "emergency_escalation_protocol": [
                        "REFUSED standard multi-hop referral routing because every standard pathway breaches 34 CFR § 303.310 (45-day IFSP clock).",
                        "Trigger Immediate Regional Part C Supervisor Escalation: schedule single-session Arena Evaluation within 5 business days.",
                        "Assign Interim Service Coordinator today and issue Interim IFSP authorization if clinical eligibility is established.",
                        "Log OSEP Indicator C7 systemic capacity alert (never classify as family delay).",
                    ],
                    "naive_route_comparison": {
                        "naive_case_chain_id": naive_ep["case_chain_id"] if naive_ep else None,
                        "naive_total_hops": naive_ep["total_hops"] if naive_ep else 4,
                        "naive_total_wait_days": naive_ep["total_wait_days"] if naive_ep else 71,
                        "naive_projected_day": (
                            int(child["days_elapsed_since_referral"])
                            + (int(naive_ep["total_wait_days"]) if naive_ep else 71)
                        ),
                    },
                    "caregiver_action_note": _build_per_child_caregiver_note(
                        child=child,
                        outcome_status="ALERT_1_IMMINENT_45D_BREACH",
                        recommended_pathway=None,
                        calendar_schedule=None,
                        alert_2_bundle=None,
                    ),
                }
            )
            continue

        chosen_path = child_candidates[i][chosen_k]
        for nid in chosen_path["node_ids"][1:]:
            if nid in node_assigned_counts:
                node_assigned_counts[nid] += 1

        schedule = _build_calendar_schedule(
            referral_date_str=str(child["referral_date"]),
            days_elapsed=int(child["days_elapsed_since_referral"]),
            hops=chosen_path["hops"],
        )

        # Live Google Maps route check on single-case runs
        live_maps = None
        if len(children) == 1 and chosen_path["patient_travel_legs"]:
            leg0 = chosen_path["patient_travel_legs"][0]
            p_row = prov_map[leg0["provider_id"]]
            live_maps = query_live_google_maps_route(
                float(child["home_lat"]),
                float(child["home_lon"]),
                float(p_row["latitude"]),
                float(p_row["longitude"]),
                travel_mode="DRIVE" if child["has_household_vehicle"] else "TRANSIT",
            )

        naive_wait = int(naive_ep["total_wait_days"]) if naive_ep else 71
        naive_proj_day = int(child["days_elapsed_since_referral"]) + naive_wait
        days_saved_vs_naive = round(
            naive_proj_day - float(chosen_path["projected_ifsp_completion_day"]), 1
        )

        if chosen_path["locally_travel_feasible"]:
            status = "OPTIMIZED_LOCAL_COMPLIANT"
            alert_type = "NONE"
            alert_severity = "INFO"
            alert_headline = (
                f"Compliant local <=45-day electronic pathway found (projected Day "
                f"{chosen_path['projected_ifsp_completion_day']} / 45; saves {days_saved_vs_naive} days vs naive fax route)."
            )
            barrier_bundle = None
        else:
            # ALERT #2: No local physical path clears 45 days within travel cutoffs!
            status = "ALERT_2_NO_LOCAL_COMPLIANT_PATH"
            alert_type = "ALERT_2"
            alert_severity = "WARNING"
            barrier_bundle = _diagnose_local_refusal_barriers(child, prov_df, chosen_path)
            alert_headline = (
                f"NO LOCAL IN-PERSON PATHWAY CLEARS 45 DAYS WITHIN TRAVEL CUTOFF: "
                f"Refused local >45d paper-fax/capability-mismatched hubs; routed onto <=45d "
                f"electronic pathway (Day {chosen_path['projected_ifsp_completion_day']} / 45) "
                f"with mandatory Tele-Assessment / Mobile Eval + Medicaid NEMT workaround."
            )

        assignments.append(
            {
                "child_id": child["child_id"],
                "child_profile": child,
                "priority": prio,
                "outcome_status": status,
                "alert_type": alert_type,
                "alert_severity": alert_severity,
                "alert_headline": alert_headline,
                "recommended_pathway": {
                    "pathway_id": chosen_path["pathway_id"],
                    "n_hops": chosen_path["n_hops"],
                    "node_sequence": [
                        f"{n['provider_id']} ({n['node_role']}, {n['county_name']})"
                        for n in chosen_path["nodes"]
                    ],
                    "nodes": chosen_path["nodes"],
                    "hops": chosen_path["hops"],
                    "ml_predicted_remaining_wait_days": chosen_path["ml_predicted_remaining_wait_days"],
                    "ml_p90_remaining_wait_days": chosen_path["ml_p90_remaining_wait_days"],
                    "projected_ifsp_completion_day": chosen_path["projected_ifsp_completion_day"],
                    "ml_cumulative_dropoff_risk": chosen_path["ml_cumulative_dropoff_risk"],
                    "max_patient_road_km": chosen_path["max_patient_road_km"],
                    "max_patient_transit_minutes": chosen_path["max_patient_transit_minutes"],
                    "locally_travel_feasible": chosen_path["locally_travel_feasible"],
                    "live_google_maps_verification": live_maps,
                },
                "calendar_schedule": schedule,
                "alert_2_barrier_and_workaround": barrier_bundle,
                "naive_route_comparison": {
                    "naive_case_chain_id": naive_ep["case_chain_id"] if naive_ep else None,
                    "naive_total_hops": naive_ep["total_hops"] if naive_ep else 4,
                    "naive_fax_hops": naive_ep["fax_hops"] if naive_ep else 3,
                    "naive_route_wait_days": naive_wait,
                    "naive_projected_completion_day": naive_proj_day,
                    "breaches_45d_by_days": naive_proj_day - 45,
                    "days_saved_by_optimized_route": days_saved_vs_naive,
                    "naive_hops_trace": naive_ep["hops"] if naive_ep else [],
                },
                "caregiver_action_note": _build_per_child_caregiver_note(
                    child=child,
                    outcome_status=status,
                    recommended_pathway=chosen_path,
                    calendar_schedule=schedule,
                    alert_2_bundle=barrier_bundle,
                ),
            }
        )

    # Sort cohort output by priority_score DESC so coordinators act on most urgent children first
    assignments.sort(key=lambda a: a["priority"]["priority_score"], reverse=True)

    slot_table = []
    for pid in capacitated_nodes:
        used = node_assigned_counts[pid]
        if used == 0 and prov_map[pid]["node_role"] != "Multidisciplinary_Eval_Hub":
            continue
        slot_table.append(
            {
                "provider_id": pid,
                "node_role": str(prov_map[pid]["node_role"]),
                "county_name": str(prov_map[pid]["county_name"]),
                "monthly_slot_capacity": int(prov_map[pid]["monthly_slot_capacity"]),
                "baseline_active_waitlist": int(prov_map[pid]["active_waitlist_count"]),
                "net_open_monthly_slots": net_open_slots[pid],
                "cohort_children_assigned": used,
                "overflow_tele_slots_needed": round(float(sol[s_var_map[pid]]), 1),
            }
        )

    n_local = sum(1 for a in assignments if a["outcome_status"] == "OPTIMIZED_LOCAL_COMPLIANT")
    n_alert1 = sum(1 for a in assignments if a["outcome_status"] == "ALERT_1_IMMINENT_45D_BREACH")
    n_alert2 = sum(1 for a in assignments if a["outcome_status"] == "ALERT_2_NO_LOCAL_COMPLIANT_PATH")

    return {
        "solver_status": "OPTIMAL",
        "solver_engine": "scipy.optimize.milp (HiGHS Mixed-Integer Linear Programming)",
        "ml_model_summary": get_ml_model_validation_summary(),
        "cohort_summary": {
            "total_children_evaluated": len(assignments),
            "cleared_45d_with_local_in_person_route": n_local,
            "cleared_45d_via_alert2_telehealth_nemt_workaround": n_alert2,
            "total_clearing_45d_statutory_limit": n_local + n_alert2,
            "alert_1_clock_critical_unroutable_escalations": n_alert1,
            "alert_2_refused_local_breach_with_workaround": n_alert2,
            "priority_tier_counts": {
                "P1_IMMEDIATE": sum(1 for a in assignments if a["priority"]["priority_tier"] == "P1_IMMEDIATE"),
                "P2_HIGH": sum(1 for a in assignments if a["priority"]["priority_tier"] == "P2_HIGH"),
                "P3_STANDARD": sum(1 for a in assignments if a["priority"]["priority_tier"] == "P3_STANDARD"),
            },
            "travel_cutoff_policy": {
                "zero_vehicle_household": f"<= {MAX_LOCAL_KM_NO_VEHICLE} km AND <= {MAX_TRANSIT_MIN_NO_VEHICLE} min transit",
                "vehicle_household": f"<= {MAX_LOCAL_KM_WITH_VEHICLE} km driving",
            },
        },
        "provider_slot_allocation": slot_table,
        "assignments": assignments,
    }


_LAST_ROUTING_DECISIONS: dict[str, Any] | None = None
_LAST_COHORT_ASSIGNMENTS_BY_ID: dict[str, dict[str, Any]] = {}


def get_last_routing_decisions() -> dict[str, Any] | None:
    return _LAST_ROUTING_DECISIONS


def get_cached_cohort_child_assignment(child_id: str) -> dict[str, Any] | None:
    """Returns one child's pre-computed global cohort MILP assignment + per-child caregiver note."""
    return _LAST_COHORT_ASSIGNMENTS_BY_ID.get(child_id.strip().upper())


def get_optimized_child_detail_tool(
    child_id: str,
    tool_context: ToolContext | None = None,
) -> dict[str, Any]:
    """ADK FunctionTool: Retrieves one clicked/selected child's profile, optimized path, and per-child caregiver note.

    If a batch cohort optimization was already run in this session, returns that child's
    globally slot-allocated route immediately; otherwise optimizes this child from today's
    latest BigQuery `active_child_referrals_queue` partition.
    """
    cached = get_cached_cohort_child_assignment(child_id)
    if cached is not None:
        return {
            "source": "cached_global_cohort_milp_solution",
            **cached,
        }
    single_res = run_ml_milp_triage_tool(mode="single", child_id=child_id, tool_context=tool_context)
    if "assignments" in single_res and single_res["assignments"]:
        return {
            "source": "live_single_child_optimization",
            **single_res["assignments"][0],
        }
    return single_res


def run_ml_milp_triage_tool(
    mode: str = "single",
    child_id: str = "",
    child_age_months: int = 22,
    child_home_tract_geoid: str = "36005005100",
    primary_home_language: str = "Spanish",
    medicaid_enrolled: bool = True,
    has_household_vehicle: bool = False,
    concern_domain: str = "Expressive Speech/Language",
    days_elapsed_since_referral: int = 6,
    origin_clinic_id: str = "",
    prior_eval_completed: bool = False,
    cohort_limit: int = 100,
    filter_county: str = "",
    only_spanish: bool = False,
    tool_context: ToolContext | None = None,
) -> dict[str, Any]:
    """ADK FunctionTool: Runs Stage 1 BQML+ML + Stage 2 SciPy MILP optimization for 1 child (by child_id or attributes) or all children in today's latest BigQuery queue."""
    global _LAST_ROUTING_DECISIONS  # noqa: PLW0603
    from .data_loader import fetch_latest_referral_queue

    intake = (tool_context.state.get("intake_context_data") if tool_context else None) or {}
    cases = intake.get("cases")

    if not cases:
        if child_id.strip():
            cases, _run_dt, _src = fetch_latest_referral_queue(child_id=child_id.strip())
            if not cases:
                return {"error": f"child_id '{child_id}' not found in latest active_child_referrals_queue partition."}
        elif mode.strip().lower() == "cohort":
            cases, _run_dt, _src = fetch_latest_referral_queue(
                limit=cohort_limit,
                filter_county=filter_county,
                only_spanish=only_spanish,
            )
        else:
            cases = [
                normalize_single_child_case(
                    child_age_months=child_age_months,
                    child_home_tract_geoid=child_home_tract_geoid,
                    primary_home_language=primary_home_language,
                    medicaid_enrolled=medicaid_enrolled,
                    has_household_vehicle=has_household_vehicle,
                    concern_domain=concern_domain,
                    days_elapsed_since_referral=days_elapsed_since_referral,
                    origin_clinic_id=origin_clinic_id or None,
                    prior_eval_completed=prior_eval_completed,
                )
            ]

    result = optimize_referrals_milp(cases)
    _LAST_ROUTING_DECISIONS = result
    if len(result["assignments"]) > 1:
        _LAST_COHORT_ASSIGNMENTS_BY_ID.clear()
        for a in result["assignments"]:
            _LAST_COHORT_ASSIGNMENTS_BY_ID[str(a["child_id"]).upper()] = a
    elif len(result["assignments"]) == 1:
        a0 = result["assignments"][0]
        _LAST_COHORT_ASSIGNMENTS_BY_ID[str(a0["child_id"]).upper()] = a0
    if tool_context is not None:
        tool_context.state["routing_decisions_data"] = result

    # Keep tool return compact when cohort has 100 children so LLM context stays crisp & fast!
    if len(result["assignments"]) <= 5:
        return result

    alert1_cases = [
        {
            "child_id": a["child_id"],
            "county": a["child_profile"]["county_name"],
            "age_months": a["child_profile"]["child_age_months"],
            "days_elapsed": a["child_profile"]["days_elapsed_since_referral"],
            "remaining_45d_budget": a["child_profile"]["remaining_45d_budget_days"],
            "language": a["child_profile"]["primary_home_language"],
            "priority_score": a["priority"]["priority_score"],
            "alert_headline": a["alert_headline"],
        }
        for a in result["assignments"]
        if a["alert_type"] == "ALERT_1"
    ]
    alert2_cases = [
        {
            "child_id": a["child_id"],
            "county": a["child_profile"]["county_name"],
            "age_months": a["child_profile"]["child_age_months"],
            "days_elapsed": a["child_profile"]["days_elapsed_since_referral"],
            "language": a["child_profile"]["primary_home_language"],
            "has_vehicle": a["child_profile"]["has_household_vehicle"],
            "priority_score": a["priority"]["priority_score"],
            "assigned_pathway": a["recommended_pathway"]["node_sequence"],
            "projected_ifsp_day": a["recommended_pathway"]["projected_ifsp_completion_day"],
            "days_saved_vs_naive": a["naive_route_comparison"]["days_saved_by_optimized_route"],
            "workarounds": a["alert_2_barrier_and_workaround"]["prescribed_telehealth_and_transport_workarounds"],
            "local_refused_providers": [
                f"{p['provider_id']} ({', '.join(p['refusal_reasons'])})"
                for p in a["alert_2_barrier_and_workaround"]["local_physically_within_cutoff_providers_refused"][:3]
            ],
        }
        for a in result["assignments"]
        if a["alert_type"] == "ALERT_2"
    ]
    top_priority_routed = [
        {
            "child_id": a["child_id"],
            "priority_tier": a["priority"]["priority_tier"],
            "priority_score": a["priority"]["priority_score"],
            "priority_rationale": a["priority"]["priority_rationale"],
            "outcome_status": a["outcome_status"],
            "county": a["child_profile"]["county_name"],
            "age_months": a["child_profile"]["child_age_months"],
            "days_elapsed": a["child_profile"]["days_elapsed_since_referral"],
            "projected_ifsp_day": (
                a["recommended_pathway"]["projected_ifsp_completion_day"]
                if a["recommended_pathway"]
                else None
            ),
            "pathway": (
                a["recommended_pathway"]["node_sequence"]
                if a["recommended_pathway"]
                else ["ESCALATED_SUPERVISOR_ARENA_EVAL"]
            ),
        }
        for a in result["assignments"][:15]
    ]

    return {
        "solver_status": result["solver_status"],
        "solver_engine": result["solver_engine"],
        "ml_model_summary": result["ml_model_summary"],
        "cohort_summary": result["cohort_summary"],
        "provider_slot_allocation": result["provider_slot_allocation"],
        "top_15_highest_priority_children": top_priority_routed,
        "all_alert_1_imminent_45d_breach_cases": alert1_cases,
        "sample_alert_2_refused_local_breach_cases": alert2_cases[:12],
        "total_alert_2_count": len(alert2_cases),
    }
