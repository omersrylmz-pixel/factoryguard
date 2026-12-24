"""End-to-end delivery fixtures with the application and isolated PostgreSQL."""
from datetime import datetime, timedelta
import json
import time
from urllib.error import HTTPError
from uuid import UUID

from sqlalchemy import func, select

from app.models import AssetObservation, IngestReceipt, Sensor
from sensor.daemon import SensorWatchDaemon
from sensor.delivery import DeliveryLimits
from sensor.exporter.http_exporter import SensorExporter
from tests.test_source_integrity import get, observation, source_scene


def test_queue_health_is_versioned_by_heartbeat_and_tenant(client, db, source_scene):
    clock, org, owner, _, outsider, _, enroll = source_scene
    sensor = enroll("Reported queue", "live_zeek")
    second = enroll("Other identity")
    raw = {"X-Sensor-Token": sensor["sensor_token"]}
    heartbeat = "/api/v1/sensors/heartbeat"
    initial = get(client, owner, f"sensors/{sensor['id']}")
    assert initial["queue_health_status"] == "unknown" and initial["last_queue_health"] is None
    reported = client.post(heartbeat, headers={**raw, "X-Expected-Sensor-Id": sensor["id"]}, json={
        "queue_health": {"pending_batches": 7, "coverage_gap_count": 1, "storage_status": "queue_capacity"},
    })
    assert reported.status_code == 200, reported.text
    reported = reported.json()
    assert reported["last_queue_health"]["pending_batches"] == 7
    assert reported["last_queue_health"]["pending_records"] is None
    assert reported["queue_health_status"] == "reported"
    assert reported["last_queue_health_at"] == clock[0].isoformat().replace("+00:00", "Z")
    clock[0] += timedelta(seconds=181)
    mismatch = client.post(heartbeat, headers={**raw, "X-Expected-Sensor-Id": second["id"]}, json={})
    assert mismatch.status_code == 403 and mismatch.headers["X-FactoryGuard-Error"] == "sensor_identity_mismatch"
    mismatched_ingestion = client.post("/api/v1/ingest/batches", headers={**raw, "X-Expected-Sensor-Id": second["id"]},
                                       json={"batch_id": "wrong-identity", "observations": [observation(clock[0], "192.0.2.3")]})
    assert mismatched_ingestion.status_code == 403
    legacy = client.post(heartbeat, headers=raw, json={"version": "legacy"}).json()
    assert legacy["queue_health_status"] == "stale" and legacy["is_connected"]
    assert legacy["last_queue_health_at"] == reported["last_queue_health_at"]
    assert legacy["observation_status"] == "no_observations"
    assert client.get(f"/api/v1/sensors/{sensor['id']}", headers=outsider).status_code == 404
    record = db.get(Sensor, UUID(sensor["id"]))
    record.status = "revoked"
    db.commit()
    revoked = client.post(heartbeat, headers=raw, json={"queue_health": {"pending_batches": 0}})
    assert revoked.status_code == 401 and revoked.headers["X-FactoryGuard-Error"] == "sensor_revoked"
    assert get(client, owner, f"sensors/{sensor['id']}")["last_queue_health"]["pending_batches"] == 7
    assert db.scalar(select(func.count()).select_from(IngestReceipt)) == 0


def test_10000_observations_reconcile_after_link_loss_and_lost_commit_response(client, db, source_scene, tmp_path):
    clock, org, owner, _, _, _, enroll = source_scene
    sensor = enroll("10k delivery", "live_zeek")
    offline = True
    response_lost = False
    sent_unique = 0
    replayed = 0
    offline_requests = 0
    first_committed_body = None

    def transport(url, body, headers, timeout):
        nonlocal response_lost, sent_unique, replayed, offline_requests, first_committed_body
        path = "/api/v1/" + url.split("/api/v1/", 1)[1]
        if offline:
            offline_requests += 1
            raise TimeoutError()
        response = client.post(path, headers=headers, json=body)
        if response.status_code != 200:
            raise HTTPError(url, response.status_code, "fixture", dict(response.headers), None)
        result = response.json()
        if path.endswith("/batches"):
            if result["replayed"]:
                replayed += len(body["observations"])
                assert body == first_committed_body
            else:
                sent_unique += result["observations"]["observations_stored"]
                if not response_lost:
                    response_lost = True
                    first_committed_body = body
                    raise TimeoutError()  # server commit succeeded, client never saw it
        return result

    path = tmp_path / "outbox.sqlite3"
    exporter = SensorExporter("http://localhost", sensor["sensor_token"], transport=transport)
    watcher = SensorWatchDaemon(sensor["id"], exporter, checkpoint_path=path,
                                limits=DeliveryLimits(send_interval_seconds=0.001))
    produced = 10_000
    base = clock[0] - timedelta(hours=2)
    for start in range(0, produced, 500):
        bundle = {
            "capture_id": "synthetic-zeek-observations", "capture_source": "sensor", "input_method": "zeek_watch",
            "sensor_processed_at": clock[0].isoformat(), "communications": [],
            "observations": [observation(base + timedelta(milliseconds=i), "192.0.2.10")
                             for i in range(start, start + 500)],
        }
        with watcher._checkpoint.transaction() as write:
            watcher._checkpoint.stage(write, "synthetic-log", bundle, {})
        if start == 0:
            assert not watcher.run_cycle()["heartbeat_sent"]
    assert offline_requests == 1
    queued = watcher._checkpoint.health()
    assert queued["pending_records"] == produced and queued["pending_batches"] == 20
    peak_disk = sum(p.stat().st_size for p in tmp_path.glob("outbox.sqlite3*"))
    offline = False
    clock[0] += timedelta(hours=1)
    watcher = SensorWatchDaemon(sensor["id"], exporter, checkpoint_path=path, limits=watcher.limits)
    started = time.perf_counter()
    assert "connection_timeout" in watcher.run_cycle()["errors"]
    with watcher._checkpoint.transaction() as write:
        write.execute("UPDATE outbox SET next_attempt_at=NULL")  # simulated backoff expiration
    while watcher._checkpoint.health()["pending_batches"]:
        output = watcher.run_cycle()
        assert output["zeek_exported"], output
    duration = time.perf_counter() - started
    health = watcher._checkpoint.health()
    assert health["quarantined_batches"] == 0 and health["coverage_gap_count"] == 0
    assert sent_unique == produced and replayed == 500
    assert db.scalar(select(func.count()).select_from(AssetObservation)) == produced
    assert db.scalar(select(func.count()).select_from(IngestReceipt)) == 20
    state = get(client, owner, f"sensors/{sensor['id']}")
    assert state["observation_status"] == "stale"
    assert datetime.fromisoformat(state["last_operational_observation_at"]) == base + timedelta(milliseconds=produced - 1)
    print("RESILIENCE_MEASUREMENT " + json.dumps({
        "generated": produced, "queued": queued["pending_records"], "accepted_unique": sent_unique,
        "replayed": replayed, "quarantined": health["quarantined_batches"], "verified_missing": produced - sent_unique,
        "detected_gaps": health["coverage_gap_count"], "unobservable_gaps": None, "peak_batches": queued["pending_batches"],
        "peak_payload_bytes": queued["queue_bytes"], "local_sqlite_bytes_at_peak_queue": peak_disk,
        "drain_seconds": round(duration, 3),
    }))
