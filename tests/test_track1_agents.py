"""Automated test suite for the NY IDEA Part C Multi-Agent Case Manager (Track 1)."""

from __future__ import annotations

import json
import os

from fastapi.testclient import TestClient
import pytest

from agent.today_referral.agent import build_root_agent
from agent.today_referral.config import COHORT_JSON_PATH, FAST_MODEL, REASONING_MODEL
from agent.today_referral.tools import (
    compute_equity_audit_report,
    discover_and_compare_graph_pathways,
    evaluate_child_travel_to_providers,
    get_data_trap_diagnostics,
    get_ml_model_validation_summary,
    normalize_single_child_case,
    optimize_referrals_milp,
    simulate_hub_fax_to_ehr_fix_gql,
)
from agent.today_referral.tools.ml_models import BANNED_COLUMNS, CATEGORICAL_FEATURES, NUMERIC_FEATURES
import server


def test_multi_agent_hierarchy_and_hybrid_models():
    from google.adk.tools import AgentTool

    root = build_root_agent()
    assert root.name == "case_manager_coordinator"
    assert root.model == REASONING_MODEL

    agent_tools = [t for t in root.tools if isinstance(t, AgentTool)]
    assert [t.agent.name for t in agent_tools] == [
        "intake_and_geo_agent",
        "graph_pathway_agent",
        "ml_priority_optimizer_agent",
        "alert_action_advisor_agent",
        "equity_audit_agent",
    ]
    # Verify hybrid Flash (fast tool workers) + Pro (coordinator synthesis & alert action advisor)
    assert agent_tools[0].agent.model == FAST_MODEL
    assert agent_tools[1].agent.model == FAST_MODEL
    assert agent_tools[2].agent.model == FAST_MODEL
    assert agent_tools[3].agent.model == REASONING_MODEL
    assert agent_tools[4].agent.model == FAST_MODEL


def test_data_traps_and_bias_exclusion():
    traps = get_data_trap_diagnostics()
    assert traps["acs_limited_english_rate_trap"]["all_zero_confirmed"] is True
    assert traps["acs_limited_english_rate_trap"]["total_tracts"] == 89
    assert traps["nsch_statewide_grain_trap"]["rows_in_state"] == 6
    assert traps["nsch_statewide_grain_trap"]["geographic_levels"] == ["Statewide"]

    feature_set = set(NUMERIC_FEATURES + CATEGORICAL_FEATURES)
    assert feature_set.isdisjoint(BANNED_COLUMNS)


def test_graph_traversal_exempts_origin_clinic_vendor_flag():
    res = discover_and_compare_graph_pathways(
        requires_bilingual_spanish=True,
        medicaid_enrolled=True,
        allow_2hop_fast_track=False,
        origin_clinic_id="SYN-PROV-NY-001",
    )
    assert res["origin_clinic_candidate_count"] > 0
    top_path = res["candidate_pathways"][0]
    # Origin clinic has part_c_vendor_enrolled=False, while all downstream nodes are True!
    assert top_path["nodes"][0]["node_role"] == "Screening_Pediatric_Clinic"
    assert top_path["nodes"][0]["part_c_vendor_enrolled"] is False
    for downstream_node in top_path["nodes"][1:]:
        assert downstream_node["part_c_vendor_enrolled"] is True
        assert downstream_node["accepts_medicaid"] is True
        assert downstream_node["bilingual_services_listed"] is True


def test_ml_cross_validation_and_counterfactual_simulation():
    ml_rep = get_ml_model_validation_summary()
    cv = ml_rep["wait_days_5fold_cv_comparison"]
    assert cv["hybrid_ridge_gbdt_ensemble"]["cv_mae_days"] < 1.5
    assert cv["hybrid_ridge_gbdt_ensemble"]["cv_r2"] > 0.88
    assert (
        cv["hybrid_ridge_gbdt_ensemble"]["cv_mae_days"]
        < cv["naive_mean_baseline"]["cv_mae_days"]
    )

    cf = simulate_hub_fax_to_ehr_fix_gql("SYN-PROV-NY-012")
    assert cf["top_recommended_network_fix"]["breaches_prevented"] >= 6
    assert cf["top_recommended_network_fix"]["total_child_wait_days_saved"] > 150.0


def test_single_child_three_outcomes_and_alerts():
    # 1) Local compliant Bronx case (Spanish, Medicaid, zero vehicle, 6d elapsed -> Bronx Hub 017/018)
    c_local = normalize_single_child_case(
        child_age_months=22,
        child_home_tract_geoid="36005005100",
        primary_home_language="Spanish",
        medicaid_enrolled=True,
        has_household_vehicle=False,
        days_elapsed_since_referral=6,
    )
    r_local = optimize_referrals_milp([c_local])["assignments"][0]
    assert r_local["outcome_status"] == "OPTIMIZED_LOCAL_COMPLIANT"
    assert r_local["recommended_pathway"]["projected_ifsp_completion_day"] <= 45.0

    # 2) Alert #1: Clock-critical case (34 days elapsed -> only 11 days left, impossible via standard 3-hop)
    c_alert1 = normalize_single_child_case(
        child_age_months=33,
        child_home_tract_geoid="36005005100",
        primary_home_language="Spanish",
        medicaid_enrolled=True,
        has_household_vehicle=False,
        days_elapsed_since_referral=34,
    )
    r_alert1 = optimize_referrals_milp([c_alert1])["assignments"][0]
    assert r_alert1["outcome_status"] == "ALERT_1_IMMINENT_45D_BREACH"
    assert r_alert1["alert_type"] == "ALERT_1"
    assert r_alert1["recommended_pathway"] is None

    # 3) Alert #2: Upstate Chautauqua County toddler (zero vehicle; all <=45d eval hubs >15km away)
    c_alert2 = normalize_single_child_case(
        child_age_months=20,
        child_home_tract_geoid="36013035400",
        primary_home_language="Spanish",
        medicaid_enrolled=True,
        has_household_vehicle=False,
        days_elapsed_since_referral=5,
    )
    r_alert2 = optimize_referrals_milp([c_alert2])["assignments"][0]
    assert r_alert2["outcome_status"] == "ALERT_2_NO_LOCAL_COMPLIANT_PATH"
    assert r_alert2["alert_type"] == "ALERT_2"
    assert r_alert2["recommended_pathway"]["projected_ifsp_completion_day"] <= 45.0
    assert r_alert2["alert_2_barrier_and_workaround"] is not None

    # 4) Verify Alert Action Advisor tool produces concrete operational steps for Alert #1 & Alert #2
    from agent.today_referral.tools import build_alert_action_plan_tool
    from agent.today_referral.tools.cohort_optimizer import _LAST_COHORT_ASSIGNMENTS_BY_ID

    _LAST_COHORT_ASSIGNMENTS_BY_ID["TEST-A1"] = {**r_alert1, "child_id": "TEST-A1"}
    plan1 = build_alert_action_plan_tool(mode="single", child_id="TEST-A1")
    assert plan1["alert_type"] == "ALERT_1"
    assert len(plan1["recommended_coordinator_actions"]) >= 4

    _LAST_COHORT_ASSIGNMENTS_BY_ID["TEST-A2"] = {**r_alert2, "child_id": "TEST-A2"}
    plan2 = build_alert_action_plan_tool(mode="single", child_id="TEST-A2")
    assert plan2["alert_type"] == "ALERT_2"
    assert len(plan2["recommended_coordinator_actions"]) >= 4


def test_100_child_cohort_milp_and_post_output_equity_audit():
    cohort = json.loads(COHORT_JSON_PATH.read_text(encoding="utf-8"))
    assert len(cohort) == 100

    opt = optimize_referrals_milp(cohort)
    assert opt["solver_status"] == "OPTIMAL"
    s = opt["cohort_summary"]
    assert s["total_children_evaluated"] == 100
    assert s["cleared_45d_with_local_in_person_route"] > 0
    assert s["alert_1_clock_critical_unroutable_escalations"] > 0
    assert s["alert_2_refused_local_breach_with_workaround"] > 0

    # Verify assignments are monotonically sorted by priority_score DESC
    scores = [a["priority"]["priority_score"] for a in opt["assignments"]]
    assert scores == sorted(scores, reverse=True)

    # Verify every child has its own tailored per-child bilingual caregiver action note
    for a in opt["assignments"]:
        note = a["caregiver_action_note"]
        assert a["child_id"] in note["english"]
        assert a["child_id"] in note["spanish"]

    # Verify Post-Output Equity Audit runs cleanly after routing
    eq = compute_equity_audit_report(opt)
    assert eq["active_run_post_routing_equity_audit"]["evaluated_children"] == 100


def test_fastapi_and_adk_web_endpoints():
    client = TestClient(server.app)

    r_health = client.get("/healthz")
    assert r_health.status_code == 200
    body = r_health.json()
    assert body["state"] == "NY"
    assert body["models"]["fast_routing_and_mcp_tier"] == FAST_MODEL
    assert body["models"]["reasoning_equity_and_brief_tier"] == REASONING_MODEL

    r_cohort = client.get("/api/queue/latest?limit=10")
    assert r_cohort.status_code == 200
    body_q = r_cohort.json()
    assert body_q["count"] == 10
    assert "latest_run_date" in body_q

    # Verify per-child drill-down endpoint returns child_profile + pathway + per-child caregiver note
    r_detail = client.get("/api/cohort/result/NY-INT-2026-001")
    assert r_detail.status_code == 200
    det = r_detail.json()
    assert det["child_id"] == "NY-INT-2026-001"
    assert "child_profile" in det
    assert "caregiver_action_note" in det
    assert "NY-INT-2026-001" in det["caregiver_action_note"]["english"]

    # Verify ADK Web's built-in /list-apps endpoint discovers our `today_referral` app!
    r_apps = client.get("/list-apps")
    assert r_apps.status_code == 200
    assert "today_referral" in r_apps.json()


@pytest.mark.skipif(
    os.getenv("A4I_OFFLINE_PARQUET", "0") == "1",
    reason="Skipped in offline Parquet mode; runs against live BigQuery GQL, BQML & partitioned queue",
)
def test_live_bigquery_iso_gql_and_bqml_models():
    from agent.today_referral.tools import fetch_latest_referral_queue

    rows, latest_dt, src = fetch_latest_referral_queue(limit=100)
    assert src == "bigquery_partitioned_active_child_referrals_queue"
    assert len(rows) == 100
    assert latest_dt == "2026-12-08"

    one_row, _, one_src = fetch_latest_referral_queue(child_id="NY-INT-2026-001")
    assert one_src == "bigquery_partitioned_active_child_referrals_queue"
    assert len(one_row) == 1
    assert one_row[0]["child_id"] == "NY-INT-2026-001"

    gql_res = discover_and_compare_graph_pathways(
        requires_bilingual_spanish=True,
        medicaid_enrolled=True,
        allow_2hop_fast_track=False,
        origin_clinic_id="SYN-PROV-NY-001",
    )
    assert gql_res["execution_mode"] == "bigquery_iso_gql"
    assert gql_res["origin_clinic_candidate_count"] > 0

    ml_rep = get_ml_model_validation_summary()
    assert ml_rep["bigquery_ml_warehouse_model"]["status"] == "LIVE_IN_BIGQUERY"

    child = normalize_single_child_case()
    opt = optimize_referrals_milp([child])["assignments"][0]
    hop0 = opt["recommended_pathway"]["hops"][0]
    assert hop0["ml_prediction_source"] == "bqml_plus_sklearn_ensemble"
    assert hop0["bqml_predicted_wait_days"] is not None

