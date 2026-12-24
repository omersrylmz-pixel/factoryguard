from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import json
from threading import Barrier
from uuid import UUID

from alembic import command
from sqlalchemy import func, select, text

from app.core.config import get_settings
from app.core.db import get_engine
from app.core.security import hash_token
from app.models import AssetObservation, AuditLog, Sensor, SensorPairing
from app.modules.sensors.jobs import execute_capture_analysis_job, job_registry
from sensor.daemon import SensorWatchDaemon
from sensor.exporter.http_exporter import SensorExporter
from sensor.pairing import pair
from tests.conftest import _alembic_cfg, live_payload
from tests.test_source_integrity import get, observation, source_scene

BASE = "/api/v1/sensors"


def register(client, owner, site, profile="archive"):
    response = client.post(BASE + "/register", headers=owner,
                           json={"site_id": site["id"], "name": "Managed " + profile, "source_profile": profile})
    assert response.status_code == 201, response.text
    result = response.json()
    assert "sensor_token" not in result and not result["is_connected"]
    assert result["installation"]["pairing_status"] == "registered"
    assert result["created_by"]
    return result


def issue(client, owner, sensor):
    response = client.post(f"{BASE}/{sensor['id']}/pairing", headers=owner)
    assert response.status_code == 201, response.text
    assert response.headers["cache-control"] == "no-store"
    return response.json()["pairing_code"]


def claim(client, code, sensor_id=None):
    headers = {"X-Pairing-Code": code}
    if sensor_id:
        headers["X-Expected-Sensor-Id"] = sensor_id
    return client.post(BASE + "/pairing/claim", headers=headers)


def activate(client, credential, sensor_id=None):
    return client.post(BASE + "/pairing/activate", headers={
        "X-Sensor-Token": credential["sensor_token"], "X-Expected-Sensor-Id": sensor_id or credential["sensor_id"],
        "X-Expected-Source-Profile": credential["source_profile"],
    })


def heartbeat(client, token):
    return client.post(BASE + "/heartbeat", headers={"X-Sensor-Token": token}, json={})


def test_archive_pairing_progress_and_audit(client, db, source_scene):
    clock, org, owner, _, _, site, _ = source_scene
    sensor = register(client, owner, site)
    code = issue(client, owner, sensor)
    pending = get(client, owner, f"sensors/{sensor['id']}")["installation"]
    assert pending["pairing_status"] == "awaiting_pairing" and pending["connection_status"] == "awaiting_first_contact"
    receipt = claim(client, code, sensor["id"])
    assert receipt.status_code == 200, receipt.text
    credential = receipt.json()
    assert credential["site_id"] == site["id"] and credential["site_name"] == site["name"]
    assert credential["organization_id"] == str(org.id) and credential["source_profile"] == "archive"
    assert credential["previous_fingerprint"] is None
    assert claim(client, code).status_code == 401
    assert heartbeat(client, credential["sensor_token"]).status_code == 401
    assert activate(client, credential, str(org.id)).status_code == 401
    assert activate(client, credential).status_code == 200
    assert activate(client, credential).status_code == 200
    paired = get(client, owner, f"sensors/{sensor['id']}")["installation"]
    assert paired["pairing_status"] == "paired" and paired["connection_status"] == "awaiting_first_contact"
    contact = heartbeat(client, credential["sensor_token"])
    assert contact.json()["installation"]["delivery_status"] == "pending"
    assert contact.json()["installation"]["connection_status"] == "online"
    response = client.post("/api/v1/ingest/batches", headers={"X-Sensor-Token": credential["sensor_token"]}, json={
        "capture_source": "historical", "input_method": "pcap_spool",
        "observations": [observation(clock[0], "192.0.2.60")],
    })
    assert response.status_code == 200, response.text
    installed = get(client, owner, f"sensors/{sensor['id']}")["installation"]
    assert installed["delivery_status"] == "received" and installed["observation_status"] == "not_applicable"
    challenge = db.scalar(select(SensorPairing).where(SensorPairing.sensor_id == UUID(sensor["id"])))
    assert challenge.code_hash == hash_token(code) and challenge.candidate_hash == hash_token(credential["sensor_token"])
    actions = list(db.scalars(select(AuditLog).where(AuditLog.target_id == sensor["id"])))
    assert {entry.action for entry in actions} == {
        "sensor.registered", "sensor.pairing_issued", "sensor.pairing_claimed", "sensor.paired",
    }
    assert len(actions) == 4
    assert all(entry.user_id and entry.organization_id == org.id and entry.meta["result"] == "success" for entry in actions)
    assert all(code not in json.dumps(entry.meta) and credential["sensor_token"] not in json.dumps(entry.meta) for entry in actions)


def test_expiry_cancel_reissue_rls_and_rate_limit(client, source_scene, monkeypatch):
    clock, _, owner, viewer, outsider, site, _ = source_scene
    sensor = register(client, owner, site)
    other_site = client.post("/api/v1/sites", headers=outsider, json={"name": "Other site"}).json()
    assert client.post(BASE + "/register", headers=owner, json={"site_id": other_site["id"], "name": "Outside"}).status_code == 404
    for action, method in (("pairing", "POST"), ("pairing", "DELETE"), ("revoke", "POST")):
        path = f"{BASE}/{sensor['id']}/{action}"
        assert client.request(method, path, headers=viewer).status_code == 403
        assert client.request(method, path, headers=outsider).status_code == 404
    expired = issue(client, owner, sensor)
    clock[0] += timedelta(seconds=600)
    expired_result = claim(client, expired)
    assert expired_result.status_code == 401
    cancelled = issue(client, owner, sensor)
    assert client.delete(f"{BASE}/{sensor['id']}/pairing", headers=owner).status_code == 204
    assert claim(client, cancelled).json() == expired_result.json()
    replaced = issue(client, owner, sensor)
    valid = issue(client, owner, sensor)
    assert claim(client, replaced).json() == expired_result.json()
    clock[0] += timedelta(seconds=599, microseconds=999999)
    assert claim(client, valid).status_code == 200
    clock[0] += timedelta(minutes=2)
    monkeypatch.setattr(get_settings(), "sensor_pairing_max_attempts_per_minute", 2)
    assert claim(client, "bad-format").status_code == 401
    assert claim(client, "bad-format").status_code == 401
    blocked = claim(client, "bad-format")
    assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) <= 60


def test_concurrent_claim_and_live_rotation_preserves_evidence(client, db, source_scene):
    clock, org, owner, _, _, site, _ = source_scene
    sensor = register(client, owner, site, "live_zeek")
    code = issue(client, owner, sensor)
    barrier = Barrier(2)

    def worker():
        barrier.wait(timeout=5)
        return claim(client, code)

    with ThreadPoolExecutor(max_workers=2) as pool:
        issued = [pool.submit(worker) for _ in range(2)]
        results = [future.result(timeout=12) for future in issued]
    assert sorted(result.status_code for result in results) == [200, 401]
    old = next(result.json() for result in results if result.status_code == 200)
    assert activate(client, old).status_code == 200
    body = live_payload({"observations": [observation(clock[0], "192.0.2.61")]})
    old_headers = {"X-Sensor-Token": old["sensor_token"]}
    assert client.post("/api/v1/ingest/batches", json=body, headers=old_headers).status_code == 200
    progress = get(client, owner, f"sensors/{sensor['id']}")["installation"]
    assert progress["observation_status"] == "accepted" and progress["delivery_status"] == "received"

    abandoned = claim(client, issue(client, owner, sensor)).json()
    assert heartbeat(client, old["sensor_token"]).status_code == 200
    new = claim(client, issue(client, owner, sensor)).json()
    assert new["previous_fingerprint"] == hash_token(old["sensor_token"])
    assert activate(client, abandoned).status_code == 401
    assert heartbeat(client, new["sensor_token"]).status_code == 401
    assert activate(client, {**new, "source_profile": "archive"}).status_code == 401
    assert heartbeat(client, old["sensor_token"]).status_code == 200
    assert activate(client, new).status_code == 200
    assert heartbeat(client, old["sensor_token"]).status_code == 401
    assert client.post("/api/v1/ingest/batches", json=body, headers=old_headers).status_code == 401
    replay = client.post("/api/v1/ingest/batches", json=body, headers={"X-Sensor-Token": new["sensor_token"]})
    assert replay.status_code == 200 and replay.json()["replayed"]
    assert db.scalar(select(func.count()).select_from(AssetObservation)) == 1
    assert db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action == "sensor.credential_rotated")) == 1


def test_revoke_blocks_ingestion_and_analysis_without_erasing_history(client, db, source_scene, monkeypatch):
    clock, org, owner, _, _, _, enroll = source_scene
    sensor = enroll("Legacy compatible", "live_zeek")
    active = {"X-Sensor-Token": sensor["sensor_token"]}
    assert heartbeat(client, sensor["sensor_token"]).status_code == 200
    body = live_payload({"observations": [observation(clock[0], "192.0.2.62")]})
    assert client.post("/api/v1/ingest/batches", json=body, headers=active).status_code == 200
    challenge = claim(client, issue(client, owner, sensor)).json()
    sid = UUID(sensor["id"])
    user_id = db.get(Sensor, sid).created_by
    job = job_registry.create(organization_id=org.id, sensor_id=sid, filename="example.pcap")
    assert client.post(f"{BASE}/{sid}/revoke", headers=owner).status_code == 204
    assert heartbeat(client, sensor["sensor_token"]).headers["x-factoryguard-error"] == "sensor_revoked"
    assert client.post("/api/v1/ingest/batches", json=body, headers=active).status_code == 401
    assert activate(client, challenge).status_code == 401
    assert client.post(f"{BASE}/{sid}/pairing", headers=owner).status_code == 409
    assert client.post(f"{BASE}/{sid}/analyze-async", headers=owner, content=b"fixture").status_code == 400
    assert client.post(f"{BASE}/{sid}/analyze-upload", headers=owner, json={"sample": "lab-basic"}).status_code == 400
    assert client.post(f"{BASE}/{sid}/analyze-stream", headers=owner, content=b"fixture").status_code == 400
    parses = []
    monkeypatch.setattr("app.modules.sensors.jobs.parse_pcap_bytes", lambda *_: parses.append("unexpected"))
    execute_capture_analysis_job(job_id=job.job_id, organization_id=org.id, sensor_id=sid, user_id=user_id,
                                 filename=job.filename, raw_bytes=b"fixture", ip_address=None)
    assert job_registry.get_for_org(job.job_id, org.id).status == "failed"
    assert not parses
    final = get(client, owner, f"sensors/{sid}")
    assert final["health"]["overall_status"] == "disabled" and final["installation"]["pairing_status"] == "revoked"
    assert db.scalar(select(func.count()).select_from(AssetObservation)) == 1


def test_cli_uses_real_activation_to_renew_and_drain_existing_sqlite_queue(client, db, source_scene, tmp_path):
    clock, _, owner, _, _, _, enroll = source_scene
    sensor = enroll("Existing managed archive")
    checkpoint, config, credentials = (tmp_path / name for name in ("checkpoint.sqlite3", "sensor.json", "sensor.token"))
    origin = "https://management.example.invalid"
    config.write_text(json.dumps({
        "schema_version": 1, "sensor_id": sensor["id"], "api_url": origin, "profile": "archive",
        "spool": str(tmp_path), "checkpoint": str(checkpoint),
    }))
    config.chmod(0o640)
    credentials.write_text(sensor["sensor_token"] + "\n")
    credentials.chmod(0o600)
    watcher = SensorWatchDaemon(sensor["id"], SensorExporter(origin, sensor["sensor_token"]), checkpoint_path=checkpoint)
    with watcher._checkpoint.transaction() as local:
        staged = watcher._checkpoint.stage(local, "pcap", {
            "capture_source": "historical", "capture_id": "synthetic-file", "input_method": "pcap_spool",
            "observations": [observation(clock[0] - timedelta(hours=1), "192.0.2.63")],
        }, {})
    pairing_code = issue(client, owner, sensor)

    class ApiPairing:
        def request(self, phase, headers):
            response = client.post(f"{BASE}/pairing/{phase}", headers=headers)
            assert response.status_code == 200, response.text
            return response.json()

    result = pair(config, credentials, code_input=lambda: pairing_code, client_factory=lambda *_: ApiPairing())
    assert result["sensor_id"] == sensor["id"]
    assert heartbeat(client, sensor["sensor_token"]).status_code == 401

    def transport(url, body, headers, timeout):
        response = client.post(url.removeprefix(origin), json=body, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    replacement = credentials.read_text().strip()
    exporter = SensorExporter(origin, replacement, transport=transport)
    watcher = SensorWatchDaemon(sensor["id"], exporter, checkpoint_path=checkpoint)
    with watcher._checkpoint.transaction() as local:
        assert watcher._checkpoint.pending(local)["batch"] == staged["batch"]
    assert watcher.run_cycle()["pcaps_exported"] == 1
    assert watcher._checkpoint.health()["pending_batches"] == 0
    assert exporter.export_normalized_bundle(json.loads(staged["batch"]))["replayed"]
    assert db.scalar(select(func.count()).select_from(AssetObservation)) == 1


def test_populated_migration_roundtrip_preserves_legacy_credential_and_profile(client, source_scene):
    _, _, owner, _, _, _, enroll = source_scene
    sensor = enroll("Preserved legacy", "live_zeek")
    fp = hash_token(sensor["sensor_token"])
    config = _alembic_cfg()
    command.downgrade(config, "07e2b51c0001")
    try:
        with get_engine().connect() as database:
            assert database.execute(text("SELECT credential_fingerprint,source_profile FROM sensors WHERE id=:id"),
                                    {"id": UUID(sensor["id"])}).one() == (fp, "live_zeek")
    finally:
        command.upgrade(config, "head")
    assert heartbeat(client, sensor["sensor_token"]).status_code == 200
    assert get(client, owner, f"sensors/{sensor['id']}")["installation"]["pairing_status"] == "legacy"
