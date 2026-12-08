"""Actionable coordinator playbooks for Alert #1 and Alert #2 statutory guardrails."""

from __future__ import annotations

from typing import Any

from google.adk.tools.tool_context import ToolContext

from .cohort_optimizer import (
    get_cached_cohort_child_assignment,
    get_last_routing_decisions,
    run_ml_milp_triage_tool,
)
from .graph_queries import simulate_hub_fax_to_ehr_fix_gql


def _single_child_action_plan(assignment: dict[str, Any]) -> dict[str, Any]:
    child = assignment["child_profile"]
    alert_type = assignment.get("alert_type", "NONE")
    age_m = int(child["child_age_months"])
    county = str(child["county_name"])
    req_es = bool(child["requires_bilingual_spanish"])
    medicaid = bool(child["medicaid_enrolled"])
    no_veh = not bool(child["has_household_vehicle"])
    days_elapsed = int(child["days_elapsed_since_referral"])
    rem_days = int(child["remaining_45d_budget_days"])

    if alert_type == "NONE":
        return {
            "child_id": assignment["child_id"],
            "alert_type": "NONE",
            "status": "NO_ALERT_STANDARD_EXECUTION",
            "recommended_coordinator_actions": [
                {
                    "timeframe": "Today (Same Day)",
                    "owner": "Part C Intake Coordinator",
                    "action": (
                        f"Submit electronic e-referral via {assignment['recommended_pathway']['node_sequence'][1]} "
                        "to lock in the <=45-day slot and avoid paper-fax delays."
                    ),
                },
                {
                    "timeframe": "Within 48 Hours",
                    "owner": "Service Coordinator",
                    "action": "Send the bilingual Caregiver Action Note and confirm family appointment attendance.",
                },
            ],
        }

    actions: list[dict[str, str]] = []

    if alert_type == "ALERT_1":
        actions.append(
            {
                "timeframe": "Immediate (Within 4 Hours)",
                "owner": "Regional Part C Supervisor",
                "action": (
                    f"Bypass standard multi-hop queue (only {rem_days}d left of 45d; {days_elapsed}d already elapsed). "
                    f"Convene a single-session NYS DOH Arena Multidisciplinary Evaluation within 5 business days"
                    + (" with a certified Spanish-bilingual evaluator." if req_es else ".")
                ),
            }
        )
        actions.append(
            {
                "timeframe": "Within 24 Hours",
                "owner": "Interim Service Coordinator",
                "action": (
                    "Obtain parent consent for an Interim IFSP under 34 CFR § 303.345 so immediate "
                    f"{child['concern_domain']} support begins without waiting for full administrative sign-off."
                ),
            }
        )
        if age_m >= 30:
            actions.append(
                {
                    "timeframe": "Within 48 Hours (36-Month Age-Out Cliff Protection)",
                    "owner": "Transition Coordinator",
                    "action": (
                        f"Child is {age_m} months old ({36 - age_m} months until Part C age-out). "
                        "Initiate parallel IDEA Part B CPSE (Committee on Preschool Special Education) "
                        "transition notification so services do not lapse at age 3."
                    ),
                }
            )
        if medicaid and no_veh:
            actions.append(
                {
                    "timeframe": "Within 24 Hours",
                    "owner": "Service Coordinator",
                    "action": (
                        "Book NY Medicaid Non-Emergency Medical Transportation (NEMT via Medical Answering "
                        "Services / MAS) or schedule an in-home mobile Arena Evaluation so zero-vehicle "
                        "status does not cause a missed evaluation."
                    ),
                }
            )
        actions.append(
            {
                "timeframe": "At Case Logging",
                "owner": "Quality & Compliance Lead",
                "action": (
                    "Record delay code as OSEP Indicator C7 System Capacity Delay (never family delay) "
                    "to protect statutory audit integrity."
                ),
            }
        )
        return {
            "child_id": assignment["child_id"],
            "alert_type": "ALERT_1",
            "severity": "CRITICAL",
            "action_plan_title": "Emergency Statutory Breach Mitigation & Arena-Eval Playbook",
            "recommended_coordinator_actions": actions,
        }

    # ALERT_2: Local physical hub refused due to fax bounce/missing bilingual/distance barrier
    rec_path = assignment.get("recommended_pathway") or {}
    nodes = rec_path.get("node_sequence") or []
    eval_node = nodes[2] if len(nodes) > 2 else (nodes[-1] if nodes else "assigned electronic hub")
    barrier_info = assignment.get("alert_2_barrier_and_workaround") or {}

    actions.append(
        {
            "timeframe": "Today (Same Day)",
            "owner": "Part C Intake Coordinator",
            "action": (
                f"Do NOT fax to saturated or non-bilingual local hubs in {county}. Transmit an "
                f"electronic e-referral (`ehr_electronic_portal`) directly to {eval_node} to stay "
                f"under the 45-day deadline (projected Day {rec_path.get('projected_ifsp_completion_day')} / 45)."
            ),
        }
    )
    actions.append(
        {
            "timeframe": "Within 48 Hours",
            "owner": "Evaluation Scheduling Desk",
            "action": (
                f"Authorize NYS DOH Early Intervention Tele-Assessment or a Mobile Home-Visiting "
                f"Multidisciplinary Team through {eval_node} so the family avoids infeasible cross-county travel"
                + (" (with Spanish-bilingual clinician confirmed)." if req_es else ".")
            ),
        }
    )
    if medicaid and no_veh:
        actions.append(
            {
                "timeframe": "At Appointment Confirmation",
                "owner": "Service Coordinator",
                "action": (
                    "Submit a NY Medicaid NEMT (Medical Answering Services / MAS) voucher request "
                    "for any hands-on clinical component that cannot be completed via telehealth."
                ),
            }
        )
    if age_m >= 30:
        actions.append(
            {
                "timeframe": "Within 7 Days (Age-Out Safeguard)",
                "owner": "Transition Coordinator",
                "action": (
                    f"Child is {age_m} months old; flag file for early Part B CPSE transition planning."
                ),
            }
        )
    actions.append(
        {
            "timeframe": "At IFSP Authorization",
            "owner": "IFSP Service Coordinator",
            "action": (
                "Specify Natural-Environment Home or Tele-Therapy delivery on the IFSP so the "
                "therapy vendor travels to or connects remotely with the family."
            ),
        }
    )

    return {
        "child_id": assignment["child_id"],
        "alert_type": "ALERT_2",
        "severity": "WARNING",
        "action_plan_title": "Local Barrier Bypass + Telehealth / Mobile Eval / NEMT Action Plan",
        "refused_local_barriers": barrier_info.get("local_physically_within_cutoff_providers_refused", []),
        "recommended_coordinator_actions": actions,
    }


def build_alert_action_plan_tool(
    mode: str = "single",
    child_id: str = "",
    tool_context: ToolContext | None = None,
) -> dict[str, Any]:
    """ADK FunctionTool: Generates concrete coordinator action plans for Alert #1 and Alert #2 cases."""
    if mode.strip().lower() == "cohort" or (not child_id.strip() and get_last_routing_decisions() and len(get_last_routing_decisions().get("assignments", [])) > 1):
        routing = get_last_routing_decisions()
        if not routing:
            routing = run_ml_milp_triage_tool(mode="cohort", cohort_limit=100, tool_context=tool_context)
            routing = get_last_routing_decisions() or routing

        assignments = routing.get("assignments", [])
        alert1 = [a for a in assignments if a.get("alert_type") == "ALERT_1"]
        alert2 = [a for a in assignments if a.get("alert_type") == "ALERT_2"]
        ageout_alert1 = [a for a in alert1 if a["child_profile"]["child_age_months"] >= 30]
        spanish_alert2 = [a for a in alert2 if a["child_profile"]["requires_bilingual_spanish"]]
        nemt_alert2 = [
            a
            for a in alert2
            if a["child_profile"]["medicaid_enrolled"] and not a["child_profile"]["has_household_vehicle"]
        ]

        cf = simulate_hub_fax_to_ehr_fix_gql("SYN-PROV-NY-012")
        top_fix = cf.get("top_recommended_network_fix", {})

        return {
            "mode": "cohort",
            "alert_counts": {
                "alert_1_critical_escalations": len(alert1),
                "alert_1_with_36m_ageout_cliff": len(ageout_alert1),
                "alert_2_telehealth_nemt_workarounds": len(alert2),
                "alert_2_requiring_spanish_bilingual": len(spanish_alert2),
                "alert_2_requiring_medicaid_nemt": len(nemt_alert2),
            },
            "cohort_action_playbook": {
                "for_alert_1_cases": [
                    f"Convene emergency single-session NYS Arena Evaluations within 5 business days for all {len(alert1)} clock-critical children (prioritizing the {len(ageout_alert1)} toddlers aged 30-35m at risk of Part C age-out).",
                    "Authorize Interim IFSPs under 34 CFR § 303.345 within 24 hours and log as OSEP C7 System Capacity Delays.",
                ],
                "for_alert_2_cases": [
                    f"Batch-authorize NYS DOH Tele-Assessment / Mobile Home-Visiting Evaluations for all {len(alert2)} children whose local hubs were refused due to fax queues, missing Spanish evaluators ({len(spanish_alert2)} cases), or travel distance cutoffs.",
                    f"Pre-authorize NY Medicaid MAS NEMT transportation vouchers for the {len(nemt_alert2)} zero-vehicle Medicaid families.",
                ],
                "systemic_network_fix_recommended": (
                    f"Upgrade {top_fix.get('coordinator_id', 'SYN-PROV-NY-012')} from paper_fax to "
                    f"ehr_electronic_portal + bilingual pre-check — prevents {top_fix.get('breaches_prevented', 7)} "
                    f"historical breaches and saves {top_fix.get('total_child_wait_days_saved', 248)} child-days."
                ),
            },
            "sample_alert_1_child_ids": [a["child_id"] for a in alert1[:8]],
            "sample_alert_2_child_ids": [a["child_id"] for a in alert2[:8]],
        }

    # Single-child action plan
    assignment = None
    if child_id.strip():
        assignment = get_cached_cohort_child_assignment(child_id.strip())
    if assignment is None:
        last = get_last_routing_decisions()
        if last and last.get("assignments"):
            if child_id.strip():
                assignment = next(
                    (a for a in last["assignments"] if a["child_id"].upper() == child_id.strip().upper()),
                    last["assignments"][0],
                )
            else:
                assignment = last["assignments"][0]
    if assignment is None and child_id.strip():
        res = run_ml_milp_triage_tool(mode="single", child_id=child_id.strip(), tool_context=tool_context)
        if res.get("assignments"):
            assignment = res["assignments"][0]
    if assignment is None:
        return {"error": "No routing decision found to build an alert action plan."}

    return _single_child_action_plan(assignment)
