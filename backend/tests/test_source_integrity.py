from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from alembic import command
from sqlalchemy import select, text

from app.core.db import get_engine
from app.models import AssetObservation, CommunicationContribution, IngestReceipt, Sensor
from app.modules.sensors import telemetry
from tests.conftest import _alembic_cfg, live_payload
from tests.test_phase12_fleet_async_and_sso import _build_modbus_read_pcap


@pytest.fixture
def source_scene(client, make_org, make_user, login, monkeypatch):
    clock = [datetime(2026, 12, 22, 12, tzinfo=UTC)]
    monkeypatch.setattr(telemetry, "utc_now", lambda: clock[0])
    org = make_org("Source admission")
    other_org = make_org("Separate source admission")
    make_user("owner@source.example", org)
    make_user("viewer@source.example", org, role="viewer")
    make_user("outside@source.example", other_org)
    owner = login("owner@source.example", org_id=org.id)
    viewer = login("viewer@source.example", org_id=org.id)
    other = login("outside@source.example", org_id=other_org.id)
    site = client.post("/api/v1/sites", headers=owner, json={"name": "Source site"}).json()

    def enroll(name, profile=None):
        body = {"site_id": site["id"], "name": name}
        if profile:
            body["source_profile"] = profile
        response = client.post("/api/v1/sensors/enroll", headers=owner, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    return clock, org, owner, viewer, other, site, enroll


def observation(at, ip):
    return {"observed_at": at.isoformat(), "device": {"ip": ip}, "event_id": f"{ip}:{at.isoformat()}"}


def flow(at, event="known", target="192.0.2.2"):
    return {"event_id": event, "source": "zeek", "source_ip": "192.0.2.1", "destination_ip": target,
            "transport": "tcp", "destination_port": 502, "protocol": "modbus", "protocol_confidence": "observed",
            "first_seen_at": (at - timedelta(seconds=1)).isoformat(), "last_seen_at": at.isoformat()}


def get(client, headers, path):
    response = client.get("/api/v1/" + path, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def post(client, sensor, body, path="batches"):
    response = client.post("/api/v1/ingest/" + path, headers={"X-Sensor-Token": sensor["sensor_token"]}, json=body)
    assert response.status_code == 200, response.text
    return response.json()


def test_profile_and_method_gate_preserve_all_sources_and_counters(client, db, source_scene):
    clock, org, owner, viewer, outsider, _, enroll = source_scene
    archive = enroll("Archive by default")
    live = enroll("Declared watch", "live_zeek")
    assert archive["source_profile"] == "archive"
    archive_path = "/api/v1/sensors/" + archive["id"] + "/source-profile"
    assert client.patch(archive_path, headers=viewer, json={"source_profile": "live_zeek"}).status_code == 403
    assert client.patch(archive_path, headers=outsider, json={"source_profile": "live_zeek"}).status_code == 404
    now = clock[0]
    post(client, archive, live_payload({"observations": [observation(now, "192.0.2.30")]}))
    post(client, live, {"capture_source": "sensor", "observations": [observation(now, "192.0.2.31")]}, "observations")
    post(client, live, {"observations": [observation(now, "192.0.2.32")]})
    post(client, live, live_payload({"input_method": "pcap_spool", "communications": [flow(now, "wrong", "192.0.2.33")]}))
    live_detail = get(client, owner, f"sensors/{live['id']}")
    assert live_detail["last_operational_observation_at"] is None and live_detail["is_connected"]
    assert live_detail["last_ingest_integrity"]["groups"][0]["decision"] == "profile_mismatch"
    assert get(client, owner, "assets?scope=sensor")["total"] == 0
    assert get(client, owner, "communications/graph?scope=sensor")["edges"] == []
    assert get(client, owner, "risks/posture")["health_score"] is None

    capture = _build_modbus_read_pcap("192.0.2.3", "192.0.2.4")
    response = client.post(f"/api/v1/sensors/{live['id']}/analyze-stream", content=capture, headers=owner)
    assert response.status_code == 200 and response.json()["observation_scope"] == "historical"
    assert get(client, owner, f"sensors/{live['id']}")["last_operational_observation_at"] is None
    assert client.post(f"/api/v1/sensors/{live['id']}/analyze-upload", headers=owner, json={"sample": "lab-basic"}).status_code == 200
    assert get(client, owner, "assets?scope=demo")["total"] > 0

    body = live_payload({"observations": [observation(now, "192.0.2.1")], "communications": [flow(now)]})
    fresh = post(client, live, body)
    assert fresh["replayed"] is False
    before = get(client, owner, f"sensors/{live['id']}")
    assert datetime.fromisoformat(before["last_operational_observation_at"]) == now
    assert before["last_heartbeat_at"] is None
    assert before["observation_status"] == "fresh"
    assert post(client, live, body)["replayed"] is True
    assert get(client, owner, f"sensors/{live['id']}") == before
    scope = "scope=sensor"
    graph = get(client, owner, f"communications/graph?{scope}")
    risks = get(client, owner, f"risks?{scope}&status=active")
    report = get(client, owner, f"reports/summary?{scope}")
    assert report["communications"]["total_flows"] == len(graph["edges"]) == 1
    assert report["assets"]["total"] == get(client, owner, f"assets?{scope}")["total"] == 2
    assert report["risks"]["open_total"] == risks["total"] > 0
    cef = client.get("/api/v1/reports/siem-cef?scope=sensor", headers=owner).text
    assert "cs3=sensor" in cef and "192.0.2.33" not in cef
    assert get(client, outsider, f"assets?{scope}")["total"] == 0
    assert get(client, outsider, f"risks?{scope}")["total"] == 0
    assert db.scalar(select(IngestReceipt).where(IngestReceipt.batch_id == body["batch_id"])).source_integrity["groups"]
    assert client.patch(archive_path, headers=owner, json={"source_profile": "live_zeek"}).json()["source_profile"] == "live_zeek"
    assert get(client, owner, f"assets?{scope}")["total"] == 2


def test_future_and_delayed_time_and_baseline_never_become_fresh_through_upload(client, db, source_scene):
    clock, org, owner, _, _, _, enroll = source_scene
    live = enroll("Watch", "live_zeek")
    headers = {"X-Sensor-Token": live["sensor_token"]}
    now = clock[0]
    assert client.post("/api/v1/sensors/heartbeat", headers=headers, json={"version": "fixture"}).json()["observation_status"] == "no_observations"
    delayed = now - timedelta(hours=1)
    future = now + timedelta(minutes=3)
    body = live_payload({"observations": [observation(delayed, "192.0.2.1"), observation(future, "192.0.2.44")],
                         "communications": [flow(delayed), flow(future, "future")]})
    post(client, live, body)
    detail = get(client, owner, f"sensors/{live['id']}")
    assert detail["observation_status"] == "stale"
    assert datetime.fromisoformat(detail["last_operational_observation_at"]) == delayed
    assert datetime.fromisoformat(detail["last_ingested_at"]) == now
    assert {group["time_quality"] for group in detail["last_ingest_integrity"]["groups"]} == {"delayed", "future"}
    assert get(client, owner, "risks/posture")["health_score"] is None
    edge, = get(client, owner, "communications/graph?scope=sensor")["edges"]
    assert datetime.fromisoformat(edge["last_seen_at"]) == delayed and edge["connection_count"] == 1
    future_row = db.scalars(select(AssetObservation).where(AssetObservation.observed_at == future)).one()
    assert future_row.source_integrity["decision"] == "future_event"
    clock[0] = future + timedelta(seconds=1)
    assert post(client, live, body)["replayed"]
    post(client, live, {**body, "batch_id": "different-delivery"})
    detail = get(client, owner, f"sensors/{live['id']}")
    assert datetime.fromisoformat(detail["last_operational_observation_at"]) == delayed
    assert len(db.scalars(select(CommunicationContribution).where(CommunicationContribution.organization_id == org.id)).all()) == 2

    # Archival approval on that relation is retained, but requires a scoped decision for operational use.
    post(client, live, {"capture_source": "historical", "input_method": "archive_export",
                        "communications": [flow(delayed, "historical-approval")]})
    baseline = "/api/v1/communications/" + edge["id"] + "/approve-baseline"
    assert client.post(baseline + "?scope=historical", headers=owner).status_code == 200
    assert get(client, owner, "communications/graph?scope=sensor")["edges"][0]["is_baseline_approved"] is False
    assert client.post(baseline + "?scope=sensor", headers=owner).status_code == 200
    assert get(client, owner, "communications/graph?scope=sensor")["edges"][0]["is_baseline_approved"] is True


def test_populated_upgrade_retains_old_claims_without_admitting_them(client, source_scene):
    clock, org, owner, _, _, site, enroll = source_scene
    sensor = enroll("Existing watch", "live_zeek")
    cfg = _alembic_cfg()
    prior = "06d2a55e7001"
    now = clock[0]
    asset_id, observation_id, finding_id = uuid4(), uuid4(), uuid4()
    command.downgrade(cfg, prior)
    try:
        with get_engine().begin() as connection:
            connection.execute(text("update sensors set last_sensor_observation_at=:at where id=:id"), {"at": now, "id": sensor["id"]})
            connection.execute(text("""insert into assets (id, organization_id, site_id, ip_address, asset_type,
                evidence_origin, first_seen_at, last_seen_at, confidence, is_verified, is_active)
                values (:asset, :org, :site, '192.0.2.90', 'plc', 'operational', :at,  :at, 0.5, false, true)"""),
                {"asset": asset_id, "org": org.id, "site": site["id"], "at": now})
            connection.execute(text("""insert into asset_observations (id, organization_id, asset_id, sensor_id,
                source, provenance, observed_at, dedup_hash)
                values (:obs, :org, :asset, :sensor, 'zeek', 'sensor', :at, 'retained-legacy')"""),
                {"obs": observation_id, "org": org.id, "asset": asset_id, "sensor": sensor["id"], "at": now})
            connection.execute(text("""insert into risk_findings (id, organization_id, asset_id, rule_key,
                title, description, severity, score, confidence, evidence, recommendation, status, first_seen_at, last_seen_at)
                values (:finding, :org, :asset, 'NEW_ASSET', 'Retained', 'Retained evidence', 'high', 52,
                        0.5, cast(:evidence as jsonb), 'Review', 'accepted', :at, :at)"""),
                {"finding": finding_id, "org": org.id, "asset": asset_id, "evidence": '{"observation_scope":"sensor"}', "at": now})
    finally:
        command.upgrade(cfg, "head")

    status = get(client, owner, f"sensors/{sensor['id']}")
    assert status["source_profile"] == "archive" and status["last_operational_observation_at"] is None
    assert get(client, owner, "assets?scope=sensor")["total"] == 0
    assert get(client, owner, "assets?scope=unknown")["total"] == 1
    finding = get(client, owner, f"risks/{finding_id}")
    assert finding["observation_scope"] == "unknown" and finding["evidence"]["observation_scope"] == "sensor"
    assert finding["status"] == "accepted" and finding["score"] == 52
    with get_engine().connect() as connection:
        row = connection.execute(text("select provenance, source_integrity from asset_observations where id=:id"), {"id": observation_id}).one()
        assert tuple(row) == ("sensor", None)
    assert client.patch(f"/api/v1/sensors/{sensor['id']}/source-profile", headers=owner,
                        json={"source_profile": "live_zeek"}).status_code == 200
    post(client, sensor, live_payload({"observations": [observation(now, "192.0.2.90")]}))
    current, = get(client, owner, "risks?scope=sensor&status=active")["items"]
    assert current["id"] != str(finding_id)
    assert get(client, owner, f"risks/{finding_id}")["status"] == "accepted"
