from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.models import AuditLog
from app.modules.sensors import telemetry
from tests.conftest import live_payload
from tests.test_phase12_fleet_async_and_sso import _build_modbus_read_pcap


@pytest.fixture
def evidence_scene(client, make_org, make_user, login, monkeypatch):
    now = [datetime(2026, 12, 15, 10, tzinfo=UTC)]
    monkeypatch.setattr(telemetry, "utc_now", lambda: now[0])
    org = make_org("Baseline evidence fixture")
    outsider = make_org("Separate fixture")
    make_user("evidence-owner@example.com", org)
    make_user("evidence-viewer@example.com", org, role="viewer")
    make_user("evidence-other@example.com", outsider)
    owner = login("evidence-owner@example.com", org_id=org.id)
    viewer = login("evidence-viewer@example.com", org_id=org.id)
    other = login("evidence-other@example.com", org_id=outsider.id)
    site = client.post("/api/v1/sites", headers=owner, json={"name": "Evidence site"}).json()
    sensor = client.post("/api/v1/sensors/enroll", headers=owner, json={"name": "Evidence sensor", "site_id": site["id"], "source_profile": "live_zeek"}).json()
    return now, owner, viewer, other, site, sensor


def send(client, sensor, source, *, observations=(), communications=()):
    body = {"capture_source": source, "observations": list(observations), "communications": list(communications)}
    response = client.post("/api/v1/ingest/batches", headers={"X-Sensor-Token": sensor["sensor_token"]},
                           json=live_payload(body) if source == "sensor" else body)
    assert response.status_code == 200, response.text


def observation(at, ip, **evidence):
    return {"observed_at": at.isoformat(), "device": {"ip": ip}, "evidence": evidence}


def communication(at, src="10.20.1.10", dst="10.20.1.50", port=502, protocol="modbus", confidence="observed"):
    return {
        "source_ip": src, "destination_ip": dst, "protocol": protocol, "protocol_confidence": confidence,
        "transport": "tcp", "destination_port": port, "connection_count": 2,
        "first_seen_at": (at - timedelta(seconds=1)).isoformat(), "last_seen_at": at.isoformat(),
    }


def test_baseline_uses_only_explicit_approval(client, db, evidence_scene):
    now, owner, viewer, other, site, sensor = evidence_scene
    send(client, sensor, "sensor", communications=[communication(now[0])])
    edge, = client.get("/api/v1/communications?scope=sensor", headers=owner).json()
    rel_id = edge["id"]
    assert not edge["is_baseline_approved"] and edge["transport"] == "tcp"
    finding, = client.get("/api/v1/risks?scope=sensor&rule_key=UNEXPECTED_COMMUNICATION", headers=owner).json()["items"]
    assert finding["evidence"]["supporting_data"]["communication_id"] == rel_id
    assert client.patch(f"/api/v1/risks/{finding['id']}/status", headers=owner, json={"status": "resolved"}).status_code == 200
    assert not client.get("/api/v1/communications/graph?scope=sensor", headers=owner).json()["edges"][0]["is_baseline_approved"]
    for item in (edge["source_asset_id"], edge["target_asset_id"]):
        assert client.patch(f"/api/v1/assets/{item}", headers=owner, json={
            "is_verified": True, "device_type": "plc", "verify_fields": ["device_type"],
        }).status_code == 200
    now[0] += timedelta(seconds=1)
    send(client, sensor, "sensor", communications=[communication(now[0])])
    assert not client.get("/api/v1/communications", headers=owner).json()[0]["is_baseline_approved"]
    detail_url = f"/api/v1/assets/{edge['target_asset_id']}"
    assert not client.get(detail_url, headers=owner).json()["communications"][0]["is_baseline_approved"]
    assert client.get("/api/v1/reports/summary?scope=sensor", headers=owner).json()["communications"]["approved_flows"] == 0
    approve_url = f"/api/v1/communications/{rel_id}/approve-baseline"
    assert client.post(approve_url, headers=viewer).status_code == 403
    assert client.post(approve_url, headers=other).status_code == 404
    assert client.post(approve_url, headers=owner).status_code == 200
    assert client.get("/api/v1/communications/graph?scope=sensor", headers=owner).json()["edges"][0]["is_baseline_approved"]
    assert client.get(detail_url, headers=owner).json()["communications"][0]["is_baseline_approved"]
    assert client.get("/api/v1/reports/summary?scope=sensor", headers=owner).json()["communications"]["approved_flows"] == 1
    assert client.get(f"/api/v1/communications?scope=sensor&site_id={site['id']}", headers=other).json() == []
    audit = db.scalar(select(AuditLog).where(AuditLog.action == "communication.approve_baseline"))
    assert audit and audit.target_id == rel_id and audit.user_id is not None


def test_source_scopes_and_late_history_stay_independent(client, evidence_scene):
    now, owner, _, other, _, sensor = evidence_scene
    src, dst = "10.20.1.10", "10.20.1.50"
    send(client, sensor, "sensor", observations=[observation(now[0], dst)], communications=[
        communication(now[0], protocol="modbus?", confidence="port_hint"),
    ])
    scope_query = "scope=sensor"
    posture_before = client.get("/api/v1/risks/posture", headers=owner).json()
    assert posture_before["health_score"] is not None
    before_graph = client.get(f"/api/v1/communications/graph?{scope_query}", headers=owner).json()
    before_asset = client.get(f"/api/v1/assets?{scope_query}&ip={dst}", headers=owner).json()["items"][0]
    upload = client.post(f"/api/v1/sensors/{sensor['id']}/analyze-stream?filename=old.pcap", headers=owner,
                         content=_build_modbus_read_pcap(src, dst))
    assert upload.status_code == 200 and upload.json()["observation_scope"] == "historical"
    demo = client.post(f"/api/v1/sensors/{sensor['id']}/analyze-upload", headers=owner, json={"sample": "lab-basic"})
    assert demo.status_code == 200 and demo.json()["observation_scope"] == "demo"
    send(client, sensor, "unknown", observations=[observation(now[0], "10.20.9.99")])
    assert client.get("/api/v1/risks/posture", headers=owner).json() == posture_before
    assert client.get(f"/api/v1/communications/graph?{scope_query}", headers=owner).json() == before_graph
    raw = client.get(f"/api/v1/assets/{before_asset['id']}", headers=owner).json()
    assert raw["last_seen_at"] == before_asset["last_seen_at"]
    assert {row["provenance"] for row in raw["observations"]} >= {"sensor", "historical"}
    history = client.get("/api/v1/communications?scope=historical", headers=owner).json()
    assert history and {flow["provenance"] for flow in history} == {"historical"}
    history_risks = client.get("/api/v1/risks?scope=historical&status=active", headers=owner).json()["items"]
    assert any(item["rule_key"] == "UNKNOWN_OT_ASSET" for item in history_risks)
    assert client.get("/api/v1/assets?scope=demo", headers=owner).json()["total"] > 0
    assert client.get("/api/v1/assets?scope=unknown", headers=owner).json()["total"] == 1
    risks = client.get(f"/api/v1/risks?{scope_query}&status=active", headers=owner).json()
    assert all(item["observation_scope"] == "sensor" and item["rule_key"] != "UNKNOWN_OT_ASSET" for item in risks["items"])
    support = next(item["evidence"]["supporting_data"] for item in risks["items"] if item["rule_key"] == "UNEXPECTED_COMMUNICATION")
    assert support["protocol_confidence"] == "port_hint" and support["policy_evaluation"] == "not_evaluated"
    report = client.get(f"/api/v1/reports/summary?{scope_query}", headers=owner).json()
    assert report["risks"]["open_total"] == risks["total"] == posture_before["total_open"]
    assert report["assets"]["total"] == client.get(f"/api/v1/assets?{scope_query}", headers=owner).json()["total"]
    assert report["communications"]["total_flows"] == len(before_graph["edges"])
    assert client.get(f"/api/v1/risks?{scope_query}", headers=other).json()["total"] == 0


def test_006_requires_same_sensor_coverage_and_does_not_claim_offline(client, evidence_scene):
    now, owner, _, _, _, sensor = evidence_scene
    now_base = now[0]
    old, other_device = "192.0.2.10", "192.0.2.11"
    query = "/api/v1/risks?rule_key=ASSET_NOT_SEEN&scope=sensor&status=active"
    send(client, sensor, "sensor", observations=[observation(now_base - timedelta(days=8), old)])
    assert client.get(query, headers=owner).json()["total"] == 0
    send(client, sensor, "historical", observations=[observation(now_base, other_device)])
    assert client.get(query, headers=owner).json()["total"] == 0
    send(client, sensor, "sensor", observations=[observation(now_base, other_device)])
    gap, = client.get(query, headers=owner).json()["items"]
    assert gap["asset_ip"] == old and gap["evidence"]["supporting_data"]["sensor_id"] == sensor["id"]
    assert "Cihaz durumu" in gap["description"]
    now[0] = now_base + timedelta(seconds=181)
    status = client.get(f"/api/v1/sensors/{sensor['id']}", headers=owner).json()
    assert not status["is_connected"] and status["observation_status"] == "fresh"
    client.post("/api/v1/risks/evaluate", headers=owner)
    assert client.get(query, headers=owner).json()["total"] == 1
    history = client.get(f"/api/v1/risks/{gap['id']}/history", headers=owner).json()
    assert history["total"] == 1 and history["items"][0]["metadata"]["event"] == "created"
    now[0] += timedelta(seconds=1)
    send(client, sensor, "sensor", observations=[observation(now[0], old)])
    assert client.get(query, headers=owner).json()["total"] == 0
    assert client.get(f"/api/v1/risks/{gap['id']}", headers=owner).json()["status"] == "resolved"
    history = client.get(f"/api/v1/risks/{gap['id']}/history", headers=owner).json()
    assert history["items"][0]["metadata"]["reason"] == "asset_seen_by_operational_sensor"
