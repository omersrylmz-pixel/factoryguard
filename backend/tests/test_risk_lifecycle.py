from datetime import timedelta
from uuid import UUID

from sqlalchemy import delete, select

from app.models import AssetObservation, AuditLog, RiskFinding, Sensor
from app.modules.ingestion.schemas import DeviceInfo, ObservationIn
from app.modules.ingestion.service import ingest_bundle
from app.modules.maintenance import run_organization_maintenance
from app.modules.risk_engine.posture import WEIGHTS
from app.modules.risk_engine.scoring import SCORING_MODEL_VERSION
from tests.test_baseline_evidence import communication, evidence_scene, observation, send


def risk_rows(client, headers, query=""):
    response = client.get(f"/api/v1/risks?limit=200&{query}", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["items"]


def history(client, headers, finding_id):
    response = client.get(f"/api/v1/risks/{finding_id}/history", headers=headers)
    assert response.status_code == 200, response.text
    return [item["metadata"] for item in response.json()["items"]]


def test_replay_and_parallel_flows_have_independent_evidence(client, evidence_scene):
    now, owner, _, _, _, sensor = evidence_scene
    first = communication(now[0], port=23)
    parallel = {**first, "transport": "udp"}
    reverse = communication(now[0], src=first["destination_ip"], dst=first["source_ip"], port=23)
    flows = [first, parallel, reverse]
    send(client, sensor, "sensor", communications=flows)
    before = risk_rows(client, owner, "scope=sensor&status=active")
    affected = [row for row in before if row["rule_key"] == "UNEXPECTED_COMMUNICATION"]
    assert len(affected) == len({row["evidence"]["supporting_data"]["communication_id"] for row in affected}) == 3
    assert {row["evidence"]["supporting_data"]["source_ip"] for row in affected} == {first["source_ip"], first["destination_ip"]}
    for row in before:
        explanation = row["score_explanation"]
        assert explanation["model_version"] == SCORING_MODEL_VERSION
        assert explanation["contributions"]["total"] == row["score"]
        assert sum(value for name, value in explanation["contributions"].items() if name != "total") == row["score"]
        assert explanation["evidence_reference"]["scope"] == "sensor"

    posture = client.get("/api/v1/risks/posture", headers=owner).json()
    grouped = {}
    for row in before:
        key = row["evidence"]["supporting_data"].get("communication_id") or row["id"]
        grouped[key] = max(grouped.get(key, 0), WEIGHTS[row["severity"]])
    assert posture["total_open"] == len(before) > len(grouped) == posture["penalty_evidence_count"]
    assert sum(value for key, value in posture["penalty_breakdown"].items() if key != "unverified_inventory_penalty") == sum(grouped.values())
    assert posture["health_score"] == max(0, 100 - sum(posture["penalty_breakdown"].values()))
    projection = {}
    for row in before:
        if row["rule_key"] == "UNEXPECTED_COMMUNICATION":
            continue
        key = row["evidence"]["supporting_data"].get("communication_id") or row["id"]
        projection[key] = max(projection.get(key, 0), WEIGHTS[row["severity"]])
    assert posture["projections"]["baseline"]["health_score"] == max(0, 100 - sum(projection.values()) - posture["penalty_breakdown"]["unverified_inventory_penalty"])

    now[0] += timedelta(seconds=2)
    send(client, sensor, "sensor", communications=flows)
    evaluation = client.post("/api/v1/risks/evaluate", headers=owner).json()
    assert evaluation["created"] == evaluation["updated"] == 0
    assert {row["id"]: row for row in before} == {row["id"]: row for row in risk_rows(client, owner, "scope=sensor&status=active")}
    assert all(len(history(client, owner, row["id"])) == 1 for row in affected)


def test_manual_resolution_reopen_notes_and_score_audit(client, evidence_scene):
    now, owner, viewer, other, _, sensor = evidence_scene
    first = communication(now[0])
    send(client, sensor, "sensor", communications=[first])
    finding, = risk_rows(client, owner, "scope=sensor&rule_key=UNEXPECTED_COMMUNICATION")
    base = f"/api/v1/risks/{finding['id']}"
    now[0] += timedelta(seconds=10)
    assert client.patch(f"{base}/status", headers=owner, json={"status": "investigating"}).status_code == 200
    now[0] += timedelta(seconds=10)
    decision = {"status": "resolved", "resolution_note": "Bakım biletine bağlı karar"}
    assert client.patch(f"{base}/status", headers=owner, json=decision).status_code == 200
    assert client.patch(f"{base}/status", headers=owner, json=decision).status_code == 200
    send(client, sensor, "sensor", communications=[first])
    client.post("/api/v1/risks/evaluate", headers=owner)
    assert client.get(base, headers=owner).json()["status"] == "resolved"
    assert len(history(client, owner, finding["id"])) == 3

    now[0] += timedelta(seconds=10)
    send(client, sensor, "sensor", communications=[communication(now[0])])
    reopened = client.get(base, headers=owner).json()
    assert reopened["status"] == "open" and reopened["evidence"]["resolution_note"] == decision["resolution_note"]
    now[0] += timedelta(seconds=10)
    changed = client.patch(f"/api/v1/assets/{finding['asset_id']}", headers=owner, json={"criticality": "critical"})
    assert changed.status_code == 200
    evaluated = client.get(base, headers=owner).json()
    assert evaluated["score"] > reopened["score"]
    events = history(client, viewer, finding["id"])
    assert [entry["event"] for entry in events] == ["evaluated", "reopened", "user_decision", "user_decision", "created"]
    assert events[0]["old_score"] == reopened["score"] and events[0]["new_score"] == evaluated["score"]
    assert events[1]["old_status"] == "resolved" and events[1]["reason"] == "newer_observation_after_resolution"
    assert events[2]["actor"] == "user" and events[2]["after"]["resolution_note"] == decision["resolution_note"]
    assert events[0]["after"]["evidence_reference"]["communication_id"] == events[1]["after"]["evidence_reference"]["communication_id"]
    assert client.get(f"{base}/history?limit=2&offset=1", headers=viewer).json()["total"] == 5
    assert client.get(f"{base}/history", headers=other).status_code == 404


def test_missing_telemetry_cannot_resolve_and_retention_keeps_history(client, db, evidence_scene):
    now, owner, _, _, _, sensor = evidence_scene
    send(client, sensor, "sensor", observations=[observation(now[0], "10.50.10.20", observed_protocols=["modbus"])])
    finding, = risk_rows(client, owner, "scope=sensor&rule_key=UNKNOWN_OT_ASSET")
    prior_ids = {row["id"] for row in risk_rows(client, owner, "scope=all")}
    org_id = UUID(finding["organization_id"])
    db.execute(delete(AssetObservation).where(AssetObservation.asset_id == UUID(finding["asset_id"])))
    event = db.scalar(select(AuditLog).where(AuditLog.target_id == finding["id"]))
    event.created_at = event.created_at - timedelta(days=120)
    db.commit()
    run_organization_maintenance(db, org_id, retention_days=1)
    assert client.get(f"/api/v1/risks/{finding['id']}", headers=owner).json()["status"] == "open"
    assert {row["id"] for row in risk_rows(client, owner, "scope=all")} == prior_ids
    assert [item["event"] for item in history(client, owner, finding["id"])] == ["created"]


def test_unrelated_asset_observation_does_not_reopen_protocol_finding(client, evidence_scene):
    now, owner, _, _, _, sensor = evidence_scene
    ip = "10.50.10.22"
    send(client, sensor, "sensor", observations=[observation(now[0], ip, observed_protocols=["modbus"])])
    finding, = risk_rows(client, owner, "scope=sensor&rule_key=UNKNOWN_OT_ASSET")
    url = f"/api/v1/risks/{finding['id']}"
    now[0] += timedelta(seconds=10)
    assert client.patch(f"{url}/status", headers=owner, json={"status": "resolved"}).status_code == 200
    now[0] += timedelta(seconds=10)
    send(client, sensor, "sensor", observations=[observation(now[0], ip)])
    unchanged = client.get(url, headers=owner).json()
    assert unchanged["status"] == "resolved" and unchanged["last_seen_at"] == finding["last_seen_at"]
    assert len(history(client, owner, finding["id"])) == 2
    now[0] += timedelta(seconds=10)
    send(client, sensor, "sensor", observations=[observation(now[0], ip, observed_protocols=["modbus"])])
    assert client.get(url, headers=owner).json()["status"] == "open"


def test_legacy_same_scope_id_survives_and_demo_decision_is_not_copied(client, db, evidence_scene):
    now, owner, _, _, _, sensor_info = evidence_scene
    sensor = db.get(Sensor, UUID(sensor_info["id"]))
    ip = "10.50.10.21"
    ingest_bundle(db, sensor, [ObservationIn(observed_at=now[0], device=DeviceInfo(ip=ip))], [], source="demo")
    demo, = risk_rows(client, owner, "scope=demo&rule_key=NEW_ASSET")
    row = db.get(RiskFinding, UUID(demo["id"]))
    row.dedup_key = "unverified_asset"
    row.evidence = {"observation_scope": "demo"}
    db.commit()
    assert client.get(f"/api/v1/risks/{row.id}", headers=owner).json()["score_explanation"] is None
    same_source = client.post("/api/v1/risks/evaluate", headers=owner).json()
    assert same_source["created"] == 0
    demo_after, = risk_rows(client, owner, "scope=demo&rule_key=NEW_ASSET")
    assert demo_after["id"] == demo["id"]
    assert any(event["before"] and event["before"]["model_version"] is None for event in history(client, owner, demo["id"]))
    now[0] += timedelta(seconds=5)
    client.patch(f"/api/v1/risks/{row.id}/status", headers=owner, json={"status": "accepted", "resolution_note": "Demo only"})
    now[0] += timedelta(seconds=5)
    send(client, sensor_info, "sensor", observations=[observation(now[0], ip)])
    operation, = risk_rows(client, owner, "scope=sensor&rule_key=NEW_ASSET")
    assert operation["asset_id"] == demo["asset_id"]
    assert operation["id"] != demo["id"] and operation["status"] == "open"
    assert "resolution_note" not in operation["evidence"]
    assert [event["event"] for event in history(client, owner, operation["id"])] == ["created"]
