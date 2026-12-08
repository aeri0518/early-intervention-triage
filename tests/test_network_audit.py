"""Offline tests on the NY starter data (local parquet backend, no Google credentials)."""
import time

import pytest
from fastapi.testclient import TestClient

from agent.network_audit import analysis as A
from agent.network_audit import api
from agent.network_audit import pathway as P
from agent.network_audit.data import get_backend
from agent.network_audit.server import app
from fake_llm import CALLS, FakeLlm, HangingContextLlm


@pytest.fixture(scope="module")
def b():
    return get_backend()


# ---------- analytics ----------

def test_trace_counts(b):
    t = A.trace_breached_chains(b)
    assert (t["late_chains"], t["total_chains"]) == (26, 44)


def test_causes_lead_with_012_and_symptoms_are_hubs(b):
    cb = A.classify_bottlenecks(b)
    assert cb["causes"][0] == "SYN-PROV-NY-012"
    assert set(cb["causes"]) == {"SYN-PROV-NY-009", "SYN-PROV-NY-010", "SYN-PROV-NY-011", "SYN-PROV-NY-012"}
    assert all(A.node_label(b, n).startswith("Eval hub") for n in cb["symptoms"])


def test_fix_simulator(b):
    s = A.simulate_fix(b, "e_referral", "012")
    assert (s["cleared"], s["affected_late_chains"], s["child_days_removed"]) == (7, 7, 194)
    assert s["verdict"] == "fund_first"
    assert A.simulate_fix(b, "eval_slots", "016")["cleared"] == 0
    assert A.simulate_fix(b, "vendor_credential", "025")["cleared"] == 0
    assert A.simulate_fix(b, "clinic_e_referral", "004")["confounded"] is True


def test_ladder_reaches_100(b):
    rungs = A.fix_ladder(b)["rungs"]
    assert [r["on_time_share"] for r in rungs] == [41, 57, 73, 86, 100]


def test_replay_splits_at_coordinator(b):
    r = A.replay_pair(b)
    assert r["split_hop"] == 2 and r["coordinator_id"] == "SYN-PROV-NY-012"


# ---------- traced path, travel guardrail, caregiver note ----------

def test_traced_paths(b):
    ok_ = P.trace_path(b, "CHAIN-NY-012")
    assert [h["cumulative_days"] for h in ok_["hops"]] == [8, 22, 37]
    assert ok_["within_clock"] and ok_["days_under"] == 8
    assert all(h["channel"] == "ehr_electronic_portal" for h in ok_["hops"])
    bad = P.trace_path(b, "CHAIN-NY-004")
    assert bad["breached_at_hop"] == 3 and bad["total_days"] == 72 and bad["days_over"] == 27
    tp = P.traced_paths(b, "012")
    assert tp["compliant"]["trace"]["labels"] == ["Clinic 004", "Coordinator 012", "Eval hub 020", "Vendor 027"]
    assert tp["breached"]["total_days"] > 45


def test_travel_guardrail(b):
    g = P.travel_guardrail(b, "012")
    assert (g["hub_id"], g["children"], g["over_far_km"], g["flagged_high"]) == ("SYN-PROV-NY-020", 7, 5, 2)
    high = [x for x in g["checks"] if x["flag"] == "high"]
    assert all(x["low_car_tract"] and x["far"] and "tele-assessment" in x["action"] for x in high)
    assert high[0]["nearer_qualified_hubs"]  # Bronx children have a fast bilingual hub nearby
    eq = A.equity_audit(b, "e_referral", "012")
    assert eq["after_fix"]["over_60_km_low_car_tract"] == 2 and eq["travel_guardrail"]["flagged_high"] == 2


def test_routing_never_reads_audit_columns(b, monkeypatch):
    tracts = b.tracts()
    no_audit = tracts[[c for c in tracts.columns if not c.startswith("audit_")]]
    before = (P.travel_guardrail(b, "012"), P.caregiver_facts(b, referral_date="2026-12-08"), P.traced_paths(b))
    monkeypatch.setattr(b, "tracts", lambda: no_audit)
    after = (P.travel_guardrail(b, "012"), P.caregiver_facts(b, referral_date="2026-12-08"), P.traced_paths(b))
    assert before == after


def test_caregiver_note_template(b):
    out = P.caregiver_note(b, referral_date="2026-12-08", use_llm=False)
    f, note = out["facts"], out["note"]
    assert out["source"] == "template" and f["deadline"] == "2027-01-22"
    assert [s["target_date"] for s in f["steps"]] == ["2026-12-15", "2026-12-29", "2027-01-14"]
    assert f["route_choice"].startswith("Rerouted for travel")  # zero-vehicle Bronx child is not sent 160 km
    assert f["travel"]["flag"] == "ok" and f["travel"]["original"]["flag"] == "high"
    assert P.check_note(note, f) == []
    assert "miércoles" not in note["english"] and "martes 15 de diciembre de 2026" in note["spanish"]
    far = P.caregiver_note(b, chain_id="CHAIN-NY-028", referral_date="2026-12-08", use_llm=False)
    assert far["facts"]["travel"]["flag"] != "ok" and "video" in far["note"]["english"]


def test_caregiver_note_llm_checks(b, monkeypatch):
    f = P.caregiver_facts(b, referral_date="2026-12-08")
    good = P.template_note(f)
    monkeypatch.setattr(P, "gemini_note", lambda facts: {"english": good["english"] + " Extra.", "spanish": good["spanish"]})
    assert P.caregiver_note(b, referral_date="2026-12-08", use_llm=True)["source"] == "gemini"
    monkeypatch.setattr(P, "gemini_note", lambda facts: {"english": "Soon.", "spanish": "Pronto."})
    bad = P.caregiver_note(b, referral_date="2026-12-08", use_llm=True)
    assert bad["source"] == "template_fallback" and bad["checks_failed"]

    def boom(facts):
        raise RuntimeError("no credentials")
    monkeypatch.setattr(P, "gemini_note", boom)
    err = P.caregiver_note(b, referral_date="2026-12-08", use_llm=True)
    assert err["source"] == "template_fallback" and "no credentials" in err["checks_failed"][0]


# ---------- REST ----------

@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.mark.parametrize("path", ["healthz", "overview", "insights", "bottlenecks", "flat-baseline", "chains",
                                  "chains/CHAIN-NY-040", "fix-ladder", "replay", "working-well",
                                  "equity?fix_type=e_referral&node_id=012", "guardrails", "risk-edges", "graph",
                                  "workflow", "pathway", "pathway?coordinator_id=011", "pathway?chain_id=CHAIN-NY-004",
                                  "compliant-routes", "travel", "travel?coordinator_id=011",
                                  "travel?tract=36005017500", "caregiver-note?referral_date=2026-12-08",
                                  "caregiver-note?chain_id=CHAIN-NY-028"])
def test_read_endpoints(client, path):
    r = client.get(f"/api/audit/{path}")
    assert r.status_code == 200, r.text


def test_simulate_endpoint(client):
    r = client.post("/api/audit/simulate", json={"fix_type": "e_referral", "node_id": "012"})
    assert r.json()["cleared"] == 7
    assert client.post("/api/audit/simulate", json={"fix_type": "e_referral", "node_id": "999"}).status_code == 404


def _wait(client, rid, until=("running",), timeout=30):
    t0 = time.time()
    while time.time() - t0 < timeout:
        s = client.get(f"/api/audit/runs/{rid}").json()
        if s["status"] not in until:
            return s
        time.sleep(0.05)
    raise AssertionError("run did not progress")


def test_run_approve_and_patch(client):
    api.set_manager(None)
    rid = client.post("/api/audit/runs", json={"question": "Why is Metro North below 60%?"}).json()["run_id"]
    s = _wait(client, rid)
    assert s["status"] == "awaiting_approval"
    assert s["pending_approval"]["payload"]["recommended_fix"]["node_id"] == "SYN-PROV-NY-012"
    sims = [e for e in s["events"] if e["type"] == "node_completed" and e["node"] == "fix_simulator"]
    assert [e["route"] for e in sims] == ["RETRY", "DONE"]
    assert client.post(f"/api/audit/runs/{rid}/approve", json={"approved": True, "rungs": 2}).status_code == 200
    s = _wait(client, rid)
    assert s["status"] == "completed" and s["result"]["brief"]
    doc = s["result"]["brief_document"]
    for section in ("## Traced breach", "## Compliant pathway", "## Hub intervention", "## Equity audit",
                    "### English", "### Español", "| Hop | From | To | Channel"):
        assert section in doc, section
    assert s["result"]["caregiver_note"]["source"] == "template"
    assert s["node_status"]["caregiver_note_writer"] == "done" and s["node_status"]["brief_assembler"] == "done"
    patch = client.get("/api/audit/network-patch").json()
    assert [f["node_id"] for f in patch["fixes"]] == ["SYN-PROV-NY-012", "SYN-PROV-NY-011"]
    with client.stream("GET", f"/api/audit/runs/{rid}/events") as resp:
        body = "".join(resp.iter_text())
    assert "event: awaiting_approval" in body and "event: run_completed" in body


def test_run_declined(client):
    api.set_manager(None)
    rid = client.post("/api/audit/runs", json={"question": "Fund one bilingual evaluator at hub 016"}).json()["run_id"]
    s = _wait(client, rid)
    assert s["pending_approval"]["payload"]["attempts"][0]["fix_type"] == "eval_slots"
    client.post(f"/api/audit/runs/{rid}/approve", json={"approved": False})
    assert _wait(client, rid)["status"] == "declined"


@pytest.mark.parametrize("q,node", [("Replay a late child next to an on-time one", "replay_builder"),
                                    ("What is working well?", "working_well_finder")])
def test_other_routes(client, q, node):
    api.set_manager(None)
    rid = client.post("/api/audit/runs", json={"question": q}).json()["run_id"]
    s = _wait(client, rid)
    assert s["status"] == "completed"
    assert s["node_status"][node] == "done" and s["node_status"]["fix_proposer"] == "idle"


def test_gemini_mode_graph_with_fake_model(client):
    """Same graph with LlmAgent nodes and a tool call, driven by a scripted model."""
    api.set_manager(api.RunManager(llm_mode="gemini", model=FakeLlm()))
    try:
        rid = client.post("/api/audit/runs", json={"question": "Would a bilingual evaluator at 016 fix it?"}).json()["run_id"]
        s = _wait(client, rid)
        assert s["status"] == "awaiting_approval", s.get("error")
        types_ = [(e["type"], e.get("node")) for e in s["events"]]
        assert ("tool_call", "context_agent") in types_
        assert s["pending_approval"]["payload"]["recommended_fix"]["node_id"] == "SYN-PROV-NY-012"
        client.post(f"/api/audit/runs/{rid}/approve", json={"approved": True})
        s = _wait(client, rid)
        assert s["status"] == "completed"
        assert "e-referral" in (s["result"]["brief"] or "")
        # the fake model drops the dates, so the check node must fall back to the template
        assert s["result"]["caregiver_note"]["source"] == "template_fallback"
        assert ("agent_message", "caregiver_note_writer") in [(e["type"], e.get("node")) for e in s["events"]]
        assert "### Español" in s["result"]["brief_document"]
        assert any("You propose ONE fix" in c for c in CALLS)
    finally:
        api.set_manager(None)


def test_insight_card_sets_route(client):
    api.set_manager(None)
    rid = client.post("/api/audit/runs", json={"question": "Do our fast hubs have room if we reroute the late children?",
                                               "insight_id": "capacity"}).json()["run_id"]
    s = _wait(client, rid)
    assert s["node_status"]["working_well_finder"] == "done"
    assert client.post("/api/audit/runs", json={"question": "abc", "insight_id": "nope"}).status_code == 404


def test_context_timeout_falls_back(client, monkeypatch):
    """A stuck context LLM or MCP server must not stall the run."""
    monkeypatch.setenv("AUDIT_CONTEXT_TIMEOUT", "1")
    api.set_manager(api.RunManager(llm_mode="gemini", model=HangingContextLlm()))
    try:
        rid = client.post("/api/audit/runs", json={"question": "Would a bilingual evaluator at 016 fix it?"}).json()["run_id"]
        s = _wait(client, rid)
        assert s["status"] == "awaiting_approval", s.get("error")
        ctx = [e for e in s["events"] if e["type"] == "node_completed" and e["node"] == "context_agent"]
        assert len(ctx) == 1 and ctx[0]["data"]["source"] == "fallback"
    finally:
        api.set_manager(None)


# ---------- Track 3: screening planner ----------

def test_screening_plan(b):
    from agent.network_audit import screening as S

    out = S.compare_screening(b, n_days=5)
    today, after = out["today"], out["after_fix"]
    assert len(today["tracts"]) == 89 and sum(today["counts"].values()) == 89
    assert all(x["status"] != "fix_first" and x["route_days"] <= 45 for x in today["selected"])
    assert after["counts"]["fix_first"] <= today["counts"]["fix_first"]
    p = b.providers().set_index("provider_id")
    for hub in {x["eval_hub_id"] for x in today["selected"]}:
        used = 5 * sum(x["eval_hub_id"] == hub for x in today["selected"])
        assert used <= p.loc[hub, "monthly_slot_capacity"] - p.loc[hub, "active_waitlist_count"]
    assert S.plan_screening(b, 5, referrals_per_day=1000)["selected"] == []


def test_screening_question_runs_through_workflow():
    api.set_manager(api.RunManager(llm_mode="gemini", model=FakeLlm(model="fake")))
    with TestClient(app) as client:
        run = client.post("/api/audit/runs", json={"question": "We have 3 screening days. Where should we go?"}).json()
        for _ in range(100):
            got = client.get(f"/api/audit/runs/{run['run_id']}").json()
            if got["status"] not in ("running", "queued"):
                break
            time.sleep(0.2)
        assert got["status"] == "completed", got
        res = got["result"]
        # only 2 NY tracts qualify today, so a 3-day request places 2
        assert len(res["screening"]["today"]["selected"]) == 2
        assert len(res["screening"]["after_fix"]["selected"]) == 3
        assert "## Screening-day plan" in res["brief_document"]
        assert got["node_status"]["brief_writer"] != "done"  # no LLM-written figures on this route
        assert client.get("/api/audit/screening?days=2").status_code == 200
    api.set_manager(None)
