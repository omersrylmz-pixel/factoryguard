"""Sensor health uses the same controlled clock on every API surface."""
from datetime import timedelta
from uuid import UUID

import pytest

from app.models import Sensor
from tests.conftest import live_payload
from tests.test_phase12_fleet_async_and_sso import _build_modbus_read_pcap
from tests.test_source_integrity import get, observation, post, source_scene


EMPTY_REPORT = {
    "pending_batches": 0, "pending_records": 0, "queue_bytes": 0, "quarantined_batches": 0,
    "coverage_gap_count": 0, "storage_status": "available", "retry_state": "idle",
    "max_queue_bytes": 1000, "max_pending_batches": 8,
}


def heartbeat(client, sensor, queue=None):
    response = client.post("/api/v1/sensors/heartbeat", headers={"X-Sensor-Token": sensor["sensor_token"]},
                           json={} if queue is None else {"queue_health": queue})
    assert response.status_code == 200, response.text
    return response.json()["health"]


def details(client, owner, sensor):
    return get(client, owner, f"sensors/{sensor['id']}")["health"]


def codes(health):
    return {reason["code"] for reason in health["active_reasons"]}


def test_first_contact_and_inclusive_observation_and_connection_boundaries(client, db, source_scene):
    clock, org, owner, _, _, _, enroll = source_scene
    sensor = enroll("Timed sensor", "live_zeek")
    health = sensor["health"]
    assert health["connection_status"] == "awaiting_first_contact"
    assert health["overall_status"] == "setup_pending" and sensor["connectivity_status"] == "offline"
    assert health["delivery_status"] == "unknown"
    start = clock[0]
    health = heartbeat(client, sensor, EMPTY_REPORT)
    assert health["connection_status"] == "online" and health["observation_status"] == "no_observations"
    assert health["delivery_status"] == "no_delivery" and health["overall_status"] == "insufficient_data"
    assert health["queue"]["bytes_pct"] == 0 and health["queue"]["batches_pct"] == 0
    assert "physical_capture" in health["missing_measurements"]
    post(client, sensor, live_payload({"observations": [observation(start, "192.0.2.4")]}))
    clock[0] = start + timedelta(seconds=180)
    health = details(client, owner, sensor)
    assert health["connection_status"] == "online" and health["measurement_freshness"] == "current"
    health_url = get(client, owner, f"sensors/{sensor['id']}/health")
    assert health_url["health"] == health
    clock[0] += timedelta(microseconds=1)
    health = details(client, owner, sensor)
    assert health["connection_status"] == "offline" and health["measurement_freshness"] == "stale"
    assert health["observation_status"] == "current" and health["overall_status"] == "disconnected"
    assert health["queue"]["bytes_pct"] is None
    assert get(client, owner, f"sensors/{sensor['id']}")["last_queue_health"]["pending_records"] == 0
    clock[0] = start + timedelta(seconds=900)
    normal = heartbeat(client, sensor, {**EMPTY_REPORT, "last_successful_send_at": start.isoformat()})
    assert normal["overall_status"] == "normal" and normal["observation_status"] == "current"
    clock[0] += timedelta(microseconds=1)
    assert heartbeat(client, sensor, EMPTY_REPORT)["observation_status"] == "delayed"

    legacy = db.get(Sensor, UUID(sensor["id"]))
    legacy.last_contact_at = None
    db.commit()
    assert details(client, owner, sensor)["connection_status"] == "unknown"


def test_delivery_retry_snapshot_staleness_and_clear_on_confirmed_success(client, source_scene):
    clock, _, owner, _, _, _, enroll = source_scene
    sensor = enroll("Queue recovery", "archive")
    t0 = clock[0]
    failed = {
        "pending_batches": 2, "pending_records": 240, "queue_bytes": 1200, "retry_state": "retry",
        "last_failed_send_at": t0.isoformat(), "last_error_category": "backend_unreachable", "storage_status": "available",
        "age_warning": True,
    }
    findings = heartbeat(client, sensor, failed)
    assert findings["observation_status"] == "not_applicable"
    assert findings["connection_status"] == "online" and findings["delivery_status"] == "delayed"
    assert findings["queue"]["bytes_pct"] is None
    assert {"queue_aged", "delivery_retry"} <= codes(findings)
    assert heartbeat(client, sensor)["delivery_status"] == "delayed"
    clock[0] += timedelta(minutes=18)
    assert details(client, owner, sensor)["overall_status"] == "disconnected"
    recovered_without_report = heartbeat(client, sensor)
    assert recovered_without_report["delivery_status"] == "unknown"
    assert recovered_without_report["overall_status"] == "review"
    previous = get(client, owner, f"sensors/{sensor['id']}")
    assert previous["last_queue_health"]["pending_records"] == 240
    assert previous["health"]["measurement_freshness"] == "stale"
    actual = heartbeat(client, sensor, {
        **EMPTY_REPORT, "last_failed_send_at": t0.isoformat(), "last_error_category": "backend_unreachable",
        "last_successful_send_at": clock[0].isoformat(),
    })
    assert actual["delivery_status"] == "successful" and "delivery_retry" not in codes(actual)
    assert actual["last_successful_delivery"] and actual["last_failed_delivery_attempt"]
    clock[0] += timedelta(seconds=1)
    partial = heartbeat(client, sensor, {"storage_status": "sqlite_write_error"})
    current = get(client, owner, f"sensors/{sensor['id']}")
    assert partial["overall_status"] == "critical"
    assert current["last_queue_health"]["pending_batches"] is None
    assert partial["missing_measurements"] and "queue" in partial["missing_measurements"]


@pytest.mark.parametrize("storage", ["queue_capacity", "disk_reserve", "disk_full", "sqlite_write_error"])
def test_health_preserves_simultaneous_reasons_and_handles_revocation(client, db, source_scene, storage):
    clock, _, owner, _, _, _, enroll = source_scene
    sensor = enroll("Multiple issues", "live_zeek")
    old = clock[0] - timedelta(hours=2)
    future = clock[0] + timedelta(minutes=3)
    post(client, sensor, live_payload({"observations": [observation(old, "192.0.2.14"), observation(future, "192.0.2.15")]}))
    snapshot = heartbeat(client, sensor, {
        "pending_batches": 3, "pending_records": 5, "queue_bytes": 1250, "max_queue_bytes": 1000,
        "max_pending_batches": 6, "retry_state": "auth_paused", "quarantined_batches": 1,
        "storage_status": storage, "coverage_gap_count": 2,
    })
    assert snapshot["overall_status"] == "critical"
    assert snapshot["delivery_status"] == "identity_issue"
    assert snapshot["observation_status"] == "delayed"
    assert snapshot["coverage_status"] == "gaps_detected"
    assert snapshot["queue"]["bytes_pct"] == 125 and snapshot["queue"]["batches_pct"] == 50
    assert {storage, "coverage_gaps_detected", "delivery_quarantine", "delivery_identity",
            "event_time_future", "delayed_source_events", "operational_observation_delayed"} <= codes(snapshot)
    row = db.get(Sensor, UUID(sensor["id"]))
    row.status = "revoked"
    db.commit()
    snapshot = details(client, owner, sensor)
    assert snapshot["connection_status"] == "disabled" and snapshot["overall_status"] == "disabled"
    assert snapshot["measurement_freshness"] == "stale"


def test_web_analyses_do_not_change_contact_or_hide_sensor_quality(client, source_scene):
    clock, _, owner, _, _, _, enroll = source_scene
    untouched = enroll("First contact after web file", "archive")
    live = enroll("Rejected event", "live_zeek")
    post(client, live, live_payload({"observations": [observation(clock[0] + timedelta(seconds=1), "192.0.2.18")]}))
    original = details(client, owner, live)
    assert original["observation_status"] == "no_observations" and "event_time_future" in codes(original)
    for sensor in (untouched, live):
        clock[0] += timedelta(seconds=1)
        stream = client.post(f"/api/v1/sensors/{sensor['id']}/analyze-stream?filename=fixture.pcap", headers=owner,
                             content=_build_modbus_read_pcap("192.0.2.22", "192.0.2.23"))
        assert stream.status_code == 200, stream.text
        demo = client.post(f"/api/v1/sensors/{sensor['id']}/analyze-upload", headers=owner, json={"sample": "lab-basic"})
        assert demo.status_code == 200, demo.text
    still = details(client, owner, untouched)
    assert still["connection_status"] == "awaiting_first_contact" and still["observation_status"] == "not_applicable"
    assert still["last_successful_delivery"] is None
    quality = details(client, owner, live)
    assert quality["last_authenticated_contact"] == original["last_authenticated_contact"]
    assert quality["last_operational_observation"] is None
    assert quality["last_sensor_admission_at"] == original["last_sensor_admission_at"]
    assert "event_time_future" in codes(quality)


def test_archived_sensor_future_record_has_known_source_and_partial_delivery_error_is_reported(client, source_scene):
    clock, _, owner, _, _, _, enroll = source_scene
    archive = enroll("Archive source")
    post(client, archive, {"capture_source": "historical", "input_method": "pcap_spool",
                           "observations": [observation(clock[0] + timedelta(seconds=1), "192.0.2.25")]})
    snapshot = heartbeat(client, archive, {
        "last_failed_send_at": clock[0].isoformat(), "last_error_category": "schema_rejected",
    })
    assert snapshot["delivery_status"] == "quarantined"
    assert "event_time_future" in codes(snapshot) and "source_evidence_incomplete" not in codes(snapshot)
    assert details(client, owner, archive)["observation_status"] == "not_applicable"


def test_fleet_site_and_tenant_keep_connection_and_attention_independent_of_evidence_scope(client, source_scene):
    clock, org, owner, _, outside, site, enroll = source_scene
    normal = enroll("Reported normal", "live_zeek")
    post(client, normal, live_payload({"observations": [observation(clock[0], "192.0.2.42")]}))
    assert heartbeat(client, normal, {**EMPTY_REPORT, "last_successful_send_at": clock[0].isoformat()})["overall_status"] == "normal"
    other_site = client.post("/api/v1/sites", headers=owner, json={"name": "Second health site"}).json()
    problematic = client.post("/api/v1/sensors/enroll", headers=owner,
                              json={"name": "Reported issue", "site_id": other_site["id"], "source_profile": "archive"}).json()
    assert heartbeat(client, problematic, {"storage_status": "disk_full"})["overall_status"] == "critical"
    enroll("First contact still pending")
    overview = get(client, owner, f"organizations/{org.id}/fleet-overview?scope=demo")
    assert overview["sensor_health"] == {
        "total": 3, "online": 2, "offline": 0, "awaiting_first_contact": 1, "disabled": 0, "unknown": 0,
        "requires_attention": 1,
    }
    assert overview["sensor_health"] == get(client, owner, f"organizations/{org.id}/fleet-overview?scope=sensor")["sensor_health"]
    assert overview["sensor_health"] == get(client, owner, "sensors/summary")
    assert get(client, owner, f"sensors/summary?site_id={site['id']}")["requires_attention"] == 0
    assert get(client, owner, f"sensors/summary?site_id={other_site['id']}")["requires_attention"] == 1
    assert get(client, outside, "sensors/summary")["total"] == 0
    assert client.get(f"/api/v1/sensors/{problematic['id']}/health", headers=outside).status_code == 404
