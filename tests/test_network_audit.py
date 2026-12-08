"""Offline tests on the NY starter data (local parquet backend, no Google credentials)."""
import time

import pytest
from fastapi.testclient import TestClient

from agent.network_audit import analysis as A
from agent.network_audit import api
from agent.network_audit.data import get_backend
from agent.network_audit.server import app
from fake_llm import CALLS, FakeLlm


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


# ---------- REST ----------

@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.mark.parametrize("path", ["healthz", "overview", "insights", "bottlenecks", "flat-baseline", "chains",
                                  "chains/CHAIN-NY-040", "fix-ladder", "replay", "working-well",
                                  "equity?fix_type=e_referral&node_id=012", "guardrails", "risk-edges", "graph",
                                  "workflow"])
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
