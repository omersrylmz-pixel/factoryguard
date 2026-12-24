from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
import json
from pathlib import Path
from threading import Barrier
from uuid import uuid4

from alembic import command
from sqlalchemy import func, select, text

from app.core.db import get_engine
from app.models import Asset, AssetCommunication, AssetObservation, CommunicationContribution, DiscoveryRun, IngestReceipt, RiskFinding, Sensor
from app.modules.ingestion import service
from app.modules.ingestion.schemas import CommunicationIn, ObservationIn
from sensor.daemon import SensorWatchDaemon
from sensor.exporter.http_exporter import SensorExporter
from tests.conftest import _alembic_cfg, live_payload
from tests.test_phase12_fleet_async_and_sso import _build_modbus_read_pcap

T0 = datetime(2026, 12, 1, 10, tzinfo=UTC)


def scope(client, make_org, make_user, login, suffix="one", org=None, headers=None):
    if org is None:
        org = make_org(f"Task02 {suffix}")
        email = f"task02-{suffix}@example.com"
        make_user(email, org=org, role="owner")
        headers = login(email)
    site = client.post("/api/v1/sites", json={"name": suffix}, headers=headers).json()
    sensor = client.post("/api/v1/sensors/enroll", json={"site_id": site["id"], "name": suffix, "source_profile": "live_zeek"}, headers=headers)
    assert sensor.status_code == 201, sensor.text
    return org, site, sensor.json(), headers


def post(client, sensor, payload, path="batches"):
    if path == "batches" and payload.get("capture_source") == "sensor":
        payload = live_payload(payload)
    return client.post(f"/api/v1/ingest/{path}", json=payload, headers={"X-Sensor-Token": sensor["sensor_token"]})


def observation(event_id="obs", *, when=T0):
    return {"event_id": event_id, "device": {"ip": "10.42.0.1"}, "observed_at": when.isoformat(), "source": "zeek"}


def communication(event_id="event", *, when=T0, confidence="port_hint", protocol="modbus?"):
    return {"event_id": event_id, "source_ip": "10.42.0.1", "destination_ip": "10.42.0.2",
            "source_port": 40500, "destination_port": 502, "transport": "tcp", "protocol": protocol,
            "protocol_confidence": confidence, "last_seen_at": when.isoformat()}


def counts(db, org_id):
    totals = [db.scalar(select(func.count()).select_from(table).where(table.organization_id == org_id))
              for table in (AssetObservation, AssetCommunication, Asset, RiskFinding, IngestReceipt)]
    total_sessions = db.scalar(select(func.coalesce(func.sum(AssetCommunication.connection_count), 0))
                               .where(AssetCommunication.organization_id == org_id))
    return (*totals, total_sessions)


def test_atomic_ack_loss_and_concurrent_replay(client, db, make_org, make_user, login, monkeypatch):
    org, _, sensor, _ = scope(client, make_org, make_user, login)
    payload = {"batch_id": "same-batch", "capture_source": "sensor", "observations": [observation()],
               "communications": [communication()]}
    real_evaluation = service.evaluate_organization_risks

    def fail_before_commit(*args, **kwargs):
        raise RuntimeError("injected failure after writes and before receipt commit")

    monkeypatch.setattr(service, "evaluate_organization_risks", fail_before_commit)
    try:
        post(client, sensor, payload)
    except RuntimeError as exc:
        assert str(exc).startswith("injected failure")
    else:
        raise AssertionError("Expected simulated transaction failure")
    assert counts(db, org.id) == (0, 0, 0, 0, 0, 0)
    monkeypatch.setattr(service, "evaluate_organization_risks", real_evaluation)
    gate = Barrier(2)

    def submit():
        gate.wait(timeout=10)
        return post(client, sensor, payload)

    with ThreadPoolExecutor(max_workers=2) as workers:
        requests = [workers.submit(submit), workers.submit(submit)]
        responses = [request.result(timeout=20) for request in requests]
    assert [r.status_code for r in responses] == [200, 200], [r.text for r in responses]
    assert sorted(r.json()["replayed"] for r in responses) == [False, True]
    assert sum(r.json()["observations"]["observations_stored"] for r in responses) == 1
    assert responses[0].json()["observations"]["discovery_run_id"] == responses[1].json()["observations"]["discovery_run_id"]
    committed = counts(db, org.id)
    assert committed[:3] == (1, 1, 2) and committed[-2:] == (1, 1)
    assert post(client, sensor, payload).json()["replayed"] is True
    assert post(client, sensor, {**payload, "communications": [communication("other")]}).status_code == 409
    assert counts(db, org.id) == committed


def test_legacy_partial_delivery_and_out_of_order_events(client, db, make_org, make_user, login):
    org, _, sensor, _ = scope(client, make_org, make_user, login)
    observations = {"capture_source": "sensor", "observations": [observation("new", when=T0 + timedelta(minutes=10))]}
    first = post(client, sensor, observations, "observations").json()
    assert first["observations_stored"] == 1
    # The observation response was lost and the communication half had not reached the API.
    repeated = post(client, sensor, observations, "observations").json()
    assert repeated["duplicates_skipped"] == 1
    assert first["discovery_run_id"] == repeated["discovery_run_id"]
    assert post(client, sensor, {"capture_source": "sensor", "communications": [communication("late", when=T0 + timedelta(hours=1))]},
                "communications").status_code == 200
    older = {"capture_source": "unknown", "observations": [observation("old")],
             "communications": [communication("early"), communication("simultaneous")]}
    assert post(client, sensor, older, "batches").status_code == 200
    assert counts(db, org.id)[-1] == 3
    flow = db.scalar(select(AssetCommunication).where(AssetCommunication.organization_id == org.id))
    assert (flow.first_seen_at, flow.last_seen_at) == (T0, T0 + timedelta(hours=1))
    assert counts(db, org.id)[0] == 2


def test_checkpoint_end_to_end_exact_connection_series(tmp_path: Path, client, db, make_org, make_user, login):
    org, _, sensor, _ = scope(client, make_org, make_user, login)
    path = tmp_path / "conn.log"
    state = tmp_path / "state.sqlite3"
    def append(start, stop):
        with path.open("a", encoding="utf-8") as file:
            for i in range(start, stop):
                file.write(json.dumps({"uid": f"session-{i}", "ts": T0.timestamp() + i,
                                       "id.orig_h": "10.42.0.1", "id.resp_h": "10.42.0.2",
                                       "id.orig_p": 40500, "id.resp_p": 502, "proto": "tcp"})+"\n")

    lose_ack = [True]
    def transport(url, payload, headers, timeout):
        response = client.post(url.split("localhost")[-1], json=payload, headers=headers)
        assert response.status_code == 200, response.text
        if url.endswith("batches") and lose_ack[0]:
            lose_ack[0] = False
            raise TimeoutError("commit succeeded, response lost")
        return response.json()

    def watcher():
        return SensorWatchDaemon(sensor["id"], SensorExporter("http://localhost", sensor["sensor_token"], transport=transport),
                                 logs_dir=tmp_path, checkpoint_path=state)

    series = []
    append(0, 100)
    daemon = watcher()
    assert daemon.run_cycle()["errors"]
    series.append(counts(db, org.id))
    with daemon._checkpoint.transaction() as checkpoint:
        checkpoint.execute("UPDATE outbox SET next_attempt_at=NULL")
    assert watcher().run_cycle()["zeek_exported"] is True
    series.append(counts(db, org.id))
    append(100, 120)
    assert daemon.run_cycle()["zeek_exported"] is True
    series.append(counts(db, org.id))
    assert watcher().run_cycle()["zeek_exported"] is False
    series.append(counts(db, org.id))
    append(120, 125)
    assert watcher().run_cycle()["zeek_exported"] is True
    series.append(counts(db, org.id))
    assert [row[-1] for row in series] == [100, 100, 120, 120, 125]
    assert series[0] == series[1] and series[2] == series[3]
    assert db.scalar(select(func.count()).select_from(DiscoveryRun)) == 3
    assert series[-1][:3] == (6, 1, 2)


def test_provenance_and_confidence_are_independent_of_delivery(client, db, make_org, make_user, login, monkeypatch):
    org, site, sensor, headers = scope(client, make_org, make_user, login)
    from app.modules.sensors import telemetry
    monkeypatch.setattr(telemetry, "utc_now", lambda: T0 + timedelta(seconds=45))
    initial = {"capture_source": "sensor", "observations": [observation()], "communications": [communication()]}
    assert post(client, sensor, initial).status_code == 200
    upgrade = {"capture_source": "sensor", "communications": [communication(confidence="observed", protocol="modbus")]}
    assert post(client, sensor, upgrade).status_code == 200
    assert counts(db, org.id)[-1] == 1
    ref = client.get("/api/v1/risks/posture", headers=headers).json()
    second = client.post("/api/v1/sensors/enroll", json={"site_id": site["id"], "name": "sensor 2"}, headers=headers).json()
    capture = _build_modbus_read_pcap("10.42.0.1", "10.42.0.2")
    for name in ("one.pcap", "renamed.pcap"):
        response = client.post(f"/api/v1/sensors/{second['id']}/analyze-stream?filename={name}", content=capture, headers=headers)
        assert response.status_code == 200, response.text
    assert counts(db, org.id)[-1] == 2
    flow = client.get("/api/v1/communications/graph", headers=headers).json()["edges"][0]
    assert flow["provenance"] == "mixed" and flow["sensor_id"] is None
    assert flow["protocol_confidence"] == "observed"
    assert {(c["provenance"], c["connection_count"]) for c in flow["contributions"]} == {("sensor", 1), ("historical", 1)}
    posture = client.get("/api/v1/risks/posture", headers=headers).json()
    assert posture["last_sensor_observation_at"] == ref["last_sensor_observation_at"]
    assert posture["evidence_status"] == "ready"


def test_demo_does_not_affect_operational_posture_and_scopes_are_isolated(client, db, make_org, make_user, login, monkeypatch):
    org, site, sensor, headers = scope(client, make_org, make_user, login)
    from app.modules.sensors import telemetry
    monkeypatch.setattr(telemetry, "utc_now", lambda: T0 + timedelta(seconds=30))
    live = {"batch_id": "same-name", "capture_source": "sensor", "observations": [observation()], "communications": [communication()]}
    assert post(client, sensor, live).status_code == 200
    before = client.get("/api/v1/risks/posture", headers=headers).json()
    in_db = db.get(Sensor, sensor["id"])
    service.ingest_bundle(
        db, in_db,
        [ObservationIn.model_validate({**observation("demo-same-endpoint"), "evidence": {"observed_protocols": ["demo-only"]}})],
        [CommunicationIn.model_validate(communication("demo-same-endpoint", confidence="observed", protocol="demo-only"))],
        source="demo",
    )
    db.expire_all()
    demo_fixture = client.post(f"/api/v1/sensors/{sensor['id']}/analyze-upload", headers=headers, json={"sample": "lab-basic"})
    assert demo_fixture.status_code == 200, demo_fixture.text
    assert client.get("/api/v1/risks/posture", headers=headers).json() == before
    demo_flows = client.get("/api/v1/communications/graph", headers=headers).json()["edges"]
    assert any(row["provenance"] == "demo" for row in demo_flows)
    assert {row["protocol"] for row in demo_flows if row["provenance"] == "sensor"} == {"modbus"}

    _, site2, sensor2, _ = scope(client, make_org, make_user, login, "site-two", org=org, headers=headers)
    other, _, sensor3, other_headers = scope(client, make_org, make_user, login, "other-tenant")
    for device in (sensor2, sensor3):
        assert post(client, device, live).json()["replayed"] is False
    live_rows = db.scalars(select(CommunicationContribution).where(CommunicationContribution.provenance == "sensor")).all()
    assert {row.organization_id for row in live_rows} == {org.id, other.id}
    assert {str(row.sensor_id) for row in live_rows} == {device["id"] for device in (sensor, sensor2, sensor3)}
    assert client.get(f"/api/v1/communications/graph?site_id={site2['id']}", headers=headers).json()["edges"][0]["connection_count"] == 1
    assert client.get(f"/api/v1/communications/graph?site_id={site['id']}", headers=other_headers).json()["edges"] == []


def test_populated_task01_migration_preserves_unknown_and_legacy_counts(client, make_org, make_user, login):
    org, site, _, _ = scope(client, make_org, make_user, login)
    cfg = _alembic_cfg()
    command.downgrade(cfg, "a421db2e910f")
    try:
        src, dst = uuid4(), uuid4()
        with get_engine().begin() as conn:
            for device, ip in ((src, "10.50.0.1"), (dst, "10.50.0.2")):
                conn.execute(text("""INSERT INTO assets (id,organization_id,site_id,ip_address,first_seen_at,last_seen_at)
                    VALUES (:id,:org,:site,:ip,:seen,:seen)"""),
                    {"id": device, "org": org.id, "site": site["id"], "ip": ip, "seen": T0})
            conn.execute(text("""INSERT INTO asset_communications
                (id,organization_id,site_id,source_asset_id,target_asset_id,protocol,connection_count,first_seen_at,last_seen_at)
                VALUES (:id,:org,:site,:src,:dst,'modbus',345,:seen,:seen)"""),
                {"id": uuid4(), "org": org.id, "site": site["id"], "src": src, "dst": dst, "seen": T0})
    finally:
        command.upgrade(cfg, "head")
    with get_engine().connect() as conn:
        assert conn.execute(text("SELECT connection_count,provenance,flow_key FROM asset_communications")).one() == (345, "unknown", None)
        assert conn.scalar(text("SELECT count(*) FROM communication_contributions")) == 0
