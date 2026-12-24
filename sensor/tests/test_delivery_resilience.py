import io
import json
import sqlite3
import subprocess
import sys
from datetime import datetime, timedelta, UTC
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread
from urllib.error import HTTPError
from uuid import uuid4

import pytest

from sensor import checkpoint
from sensor.checkpoint import CheckpointStore
from sensor.daemon import SensorWatchDaemon
from sensor.delivery import CollectionPaused, DeliveryLimits
from sensor.exporter.http_exporter import SensorExporter, SensorExportError
from sensor.tests.test_persistent_checkpoint import conn, line, receipt


def daemon(tmp_path, send, *, limits=None, sensor_id="fixture", token="fg_snr_fixture"):
    return SensorWatchDaemon(sensor_id, SensorExporter("http://localhost", token, transport=send),
                             logs_dir=tmp_path, checkpoint_path=tmp_path / "state.sqlite3",
                             limits=limits or DeliveryLimits(send_interval_seconds=0.001))


def failure(code, headers=None):
    raise HTTPError("http://localhost", code, "fixture", headers or {}, io.BytesIO(b"fg_snr_never_store"))


def ready(store):
    with store.transaction() as db:
        db.execute("UPDATE outbox SET next_attempt_at=NULL")


def test_health_reports_real_limits_and_keeps_age_unknown_on_local_clock_reversal(tmp_path):
    limits = DeliveryLimits(queue_bytes=17000, queue_batches=9, min_disk_free=0)
    watch = daemon(tmp_path, lambda *args: {}, limits=limits)
    store = watch._checkpoint
    empty = store.health()
    assert (empty["pending_batches"], empty["queue_bytes"], empty["queue_age_seconds"]) == (0, 0, None)
    assert (empty["max_pending_batches"], empty["max_queue_bytes"], empty["min_disk_free_bytes"]) == (9, 17000, 0)
    (tmp_path / "conn.log").write_bytes(line(conn("clock-reversal")))
    store.stage_zeek(tmp_path)
    with store.transaction() as db:
        db.execute("UPDATE outbox SET created_at=?", ((datetime.now(UTC) + timedelta(hours=1)).isoformat(),))
    reported = store.health()
    assert reported["pending_batches"] == 1 and reported["queue_age_seconds"] is None
    assert reported["age_warning"] is None


def test_outage_restart_multiple_batches_and_exact_replay(tmp_path):
    first_attempts, stored = [], {}
    offline = True

    def transport(url, body, headers, timeout):
        if url.endswith("heartbeat"):
            return {}
        if offline:
            first_attempts.append(body)
            raise TimeoutError()
        stored.setdefault(body["batch_id"], body)
        return receipt(body)

    log = tmp_path / "conn.log"
    log.write_bytes(b"".join(line(conn(str(i), 1765000000 + i)) for i in range(271)))
    watch = daemon(tmp_path, transport)
    assert "connection_timeout" in watch.run_cycle()["errors"]
    assert watch._checkpoint.health()["pending_batches"] == 3
    with log.open("ab") as file:
        file.write(line(conn("later", 1765000300)))
    restarted = daemon(tmp_path, transport)
    assert restarted.run_cycle()["heartbeat_sent"]
    assert restarted._checkpoint.health()["pending_batches"] == 4
    assert len(first_attempts) == 1
    offline = False
    ready(restarted._checkpoint)
    assert restarted.run_cycle()["zeek_exported"]
    assert stored[first_attempts[0]["batch_id"]] == first_attempts[0]
    assert sum(len(batch["communications"]) for batch in stored.values()) == 272
    assert restarted._checkpoint.health()["pending_batches"] == 0


def test_rollback_on_interrupted_write_and_disk_failure(tmp_path, monkeypatch):
    watch = daemon(tmp_path, lambda *args: {})
    log = tmp_path / "conn.log"
    log.write_bytes(line(conn("initial")))
    store = watch._checkpoint
    apply = store._apply

    def interrupt(db, scope, changes):
        apply(db, scope, changes)
        error = sqlite3.OperationalError("synthetic SQLite disk full")
        error.sqlite_errorcode = sqlite3.SQLITE_FULL
        raise error

    monkeypatch.setattr(store, "_apply", interrupt)
    assert "disk_full" in watch.run_cycle()["errors"]
    with store.transaction() as db:
        assert db.execute("SELECT count(*) FROM files").fetchone()[0] == 0
        assert store.pending(db) is None
    monkeypatch.setattr(store, "_apply", apply)
    store.stage_zeek(tmp_path)
    assert store.health()["pending_batches"] == 1


def test_process_exit_during_write_leaves_no_partial_outbox_or_checkpoint(tmp_path):
    path = tmp_path / "state.sqlite3"
    program = """
import os
import sys
from pathlib import Path
from sensor.checkpoint import CheckpointStore
from sensor.delivery import DeliveryLimits

store = CheckpointStore(Path(sys.argv[1]), 'fixture', 'fixture-destination', DeliveryLimits())
with store.transaction() as db:
    store.stage(db, 'logs', {'observations': [{}]}, {'files': [('conn', 'i', 'g', 10, 'sig', '{}')]})
    os._exit(72)
"""
    assert subprocess.run([sys.executable, "-c", program, str(path)], check=False).returncode == 72
    reopened = CheckpointStore(path, "fixture", "fixture-destination", DeliveryLimits())
    with reopened.transaction() as db:
        assert reopened.pending(db) is None
        assert not db.execute("SELECT 1 FROM files").fetchone()


def test_rate_limit_server_error_and_quarantine_do_not_lose_content(tmp_path):
    sends = []

    def transport(url, body, headers, timeout):
        if url.endswith("heartbeat"):
            return {}
        sends.append(body)
        if len(sends) == 1:
            failure(429, {"Retry-After": "123"})
        if len(sends) == 2:
            failure(503)
        if len(sends) == 3:
            failure(422)
        return receipt(body)

    watch = daemon(tmp_path, transport)
    (tmp_path / "conn.log").write_bytes(b"".join(line(conn(str(i))) for i in range(121)))
    assert "rate_limited" in watch.run_cycle()["errors"]
    health = watch._checkpoint.health()
    assert datetime.fromisoformat(health["next_attempt_at"]) - datetime.now(UTC) > timedelta(seconds=115)
    ready(watch._checkpoint)
    assert "server_error" in watch.run_cycle()["errors"]
    ready(watch._checkpoint)
    assert watch.run_cycle()["zeek_exported"]
    assert watch._checkpoint.health()["quarantined_batches"] == 1
    assert watch._checkpoint.health()["pending_batches"] == 0
    with watch._checkpoint.transaction() as db:
        row = db.execute("SELECT * FROM outbox").fetchone()
        assert row["state"] == "quarantined" and row["quarantined_at"]
        assert json.loads(row["batch"])["batch_id"] + ":0" == sends[0]["batch_id"]
        assert sends[:3] == [sends[0]] * 3
        assert [row[0] for row in db.execute("SELECT result FROM delivery_attempts ORDER BY attempt")] == [
            "rate_limited", "server_error", "schema_rejected",
        ]
        assert "fg_snr_" not in " ".join(db.iterdump())


def test_quarantine_capacity_keeps_rejected_payload_without_blocking_valid_batches(tmp_path):
    attempts = []

    def transport(url, body, headers, timeout):
        if url.endswith("heartbeat"):
            return {}
        attempts.append(body["batch_id"])
        if len(attempts) <= 2:
            failure(409)
        return receipt(body)

    (tmp_path / "conn.log").write_bytes(b"".join(line(conn(str(i))) for i in range(241)))
    watch = daemon(tmp_path, transport, limits=DeliveryLimits(quarantine_batches=1, send_interval_seconds=0.001))
    summary = watch.run_cycle()
    assert summary["zeek_exported"] and "quarantine_full" in summary["errors"]
    health = watch._checkpoint.health()
    assert (health["pending_batches"], health["quarantined_batches"], health["retry_state"]) == (1, 1, "quarantine_full")
    watch.run_cycle()
    assert len(attempts) == len(set(attempts)) == 3
    expanded = daemon(tmp_path, transport, limits=DeliveryLimits(quarantine_batches=2, send_interval_seconds=0.001))
    expanded.run_cycle()
    assert expanded._checkpoint.health()["quarantined_batches"] == 2
    assert expanded._checkpoint.health()["pending_batches"] == 0
    assert len(attempts) == 3


@pytest.mark.parametrize(("headers", "category"), [({}, "invalid_credentials"),
                         ({"X-FactoryGuard-Error": "sensor_revoked"}, "sensor_revoked")])
def test_auth_pause_is_durable_and_does_not_quarantine(tmp_path, headers, category):
    calls = []

    def transport(url, body, request_headers, timeout):
        calls.append(url)
        failure(401, headers)

    (tmp_path / "conn.log").write_bytes(line(conn("initial")))
    watch = daemon(tmp_path, transport)
    assert category in watch.run_cycle()["errors"]
    restarted = daemon(tmp_path, transport)
    restarted.run_cycle()
    assert len(calls) == 1
    health = restarted._checkpoint.health()
    assert health["pending_batches"] == 1 and health["quarantined_batches"] == 0
    assert health["retry_state"] == "auth_paused"


def test_capacity_protects_pending_and_reports_missing_rotated_input(tmp_path):
    def transport(url, body, headers, timeout):
        if url.endswith("heartbeat"):
            return {}
        raise SensorExportError("backend_unreachable")

    log = tmp_path / "conn.log"
    log.write_bytes(b"".join(line(conn(str(i))) for i in range(121)))
    watch = daemon(tmp_path, transport, limits=DeliveryLimits(queue_batches=1, send_interval_seconds=0.001))
    assert "queue_capacity" in watch.run_cycle()["errors"]
    with watch._checkpoint.transaction() as db:
        assert db.execute("SELECT position FROM files").fetchone()[0] < log.stat().st_size
    log.rename(tmp_path / "conn.log.1")
    log.write_bytes(line(conn("new")))
    watch.run_cycle()  # records the renamed inode even though the queue is full
    (tmp_path / "conn.log.1").unlink()
    watch.run_cycle()
    assert watch._checkpoint.health()["coverage_gap_count"] == 1
    watch.run_cycle()
    assert watch._checkpoint.health()["coverage_gap_count"] == 1


def test_capacity_recovery_reads_retained_log_without_losing_records(tmp_path):
    accepted = []
    offline = True

    def transport(url, body, headers, timeout):
        if url.endswith("heartbeat"):
            return {}
        if offline:
            raise SensorExportError("backend_unreachable")
        accepted.extend(row["event_id"] for row in body["communications"])
        return receipt(body)

    (tmp_path / "conn.log").write_bytes(b"".join(line(conn(str(i))) for i in range(121)))
    watch = daemon(tmp_path, transport, limits=DeliveryLimits(queue_batches=1, send_interval_seconds=0.001))
    assert "queue_capacity" in watch.run_cycle()["errors"]
    assert watch._checkpoint.health()["pending_batches"] == 1
    offline = False
    ready(watch._checkpoint)
    watch.run_cycle()
    watch.run_cycle()
    assert len(accepted) == len(set(accepted)) == 121
    assert watch._checkpoint.health()["coverage_gap_count"] == 0


def test_disk_reserve_and_identity_change_leave_queue_untouched(tmp_path):
    log = tmp_path / "conn.log"
    log.write_bytes(line(conn("initial")))
    watch = daemon(tmp_path, lambda *args: {})
    watch._checkpoint.stage_zeek(tmp_path)
    for kwargs in ({"sensor_id": "other"}, {"token": "fg_snr_other"}):
        with pytest.raises(CollectionPaused, match="checkpoint_identity_mismatch"):
            daemon(tmp_path, lambda *args: {}, **kwargs)
    with pytest.raises(CollectionPaused, match="checkpoint_identity_mismatch"):
        SensorWatchDaemon(str(uuid4()), watch.exporter, checkpoint_path=tmp_path / "invalid.sqlite3",
                          expected_sensor_id=str(uuid4()))
    restarted = daemon(tmp_path, lambda *args: {}, limits=DeliveryLimits(min_disk_free=2**60))
    with pytest.raises(CollectionPaused, match="disk_reserve"):
        restarted._checkpoint.stage_zeek(tmp_path)
    assert restarted._checkpoint.health()["pending_batches"] == 1


def test_truncation_while_reading_never_stages_the_unstable_generation(tmp_path, monkeypatch):
    path = tmp_path / "conn.log"
    path.write_bytes(line(conn("initial")))
    watch = daemon(tmp_path, lambda *args: {})
    watch._checkpoint.stage_zeek(tmp_path)
    with path.open("ab") as file:
        file.write(line(conn("record-before-truncate")))
    parse = checkpoint.parse_zeek_line

    def truncate(text, header):
        path.write_bytes(line(conn("rewritten-generation-after-truncate")))
        monkeypatch.setattr(checkpoint, "parse_zeek_line", parse)
        return parse(text, header)

    monkeypatch.setattr(checkpoint, "parse_zeek_line", truncate)
    assert watch._checkpoint.stage_zeek(tmp_path) is None
    assert watch._checkpoint.health()["pending_batches"] == 1
    watch._checkpoint.stage_zeek(tmp_path)
    assert watch._checkpoint.health()["pending_batches"] == 2
    assert watch._checkpoint.health()["coverage_gap_count"] == 1


def test_legacy_pending_is_migrated_without_evidence_or_body_changes(tmp_path):
    path = tmp_path / "legacy.sqlite3"
    payload = json.dumps({"observations": [{"observed_at": "2025-12-06T00:00:00+00:00"}],
                          "capture_source": "sensor", "batch_id": "original"})
    with sqlite3.connect(path) as old:
        old.execute("""CREATE TABLE pending(sensor TEXT PRIMARY KEY,id TEXT,scope TEXT,
                       batch TEXT,changes TEXT,created_at TEXT,status TEXT)""")
        old.execute("INSERT INTO pending VALUES(?,?,?,?,?,?,?)", (
            "fixture", "original", "logs", payload, '{"files":[["conn","i","g",10,"sig","{}"]]}',
            "2025-12-06T00:00:00+00:00", "pending",
        ))
    store = CheckpointStore(path, "fixture", "fixture-destination", DeliveryLimits())
    with store.transaction() as db:
        assert store.pending(db)["batch"] == payload
        assert db.execute("SELECT position FROM files").fetchone()[0] == 10
        assert db.execute("SELECT count(*) FROM pending").fetchone()[0] == 0
    assert CheckpointStore(path, "fixture", "fixture-destination", DeliveryLimits()).health()["pending_batches"] == 1


def test_mock_http_requires_exact_committed_receipt_and_expected_identity(tmp_path):
    sensor_id = str(uuid4())
    sent = []
    match = False

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            assert self.headers["X-Expected-Sensor-Id"] == sensor_id
            if self.path.endswith("heartbeat"):
                result = {"sensor_id": sensor_id}
            else:
                sent.append(body)
                result = receipt(body, sensor_id) if match else {"ok": True}
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps(result).encode())

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            (tmp_path / "conn.log").write_bytes(line(conn("mock-http")))
            exporter = SensorExporter(f"http://127.0.0.1:{server.server_port}", "fg_snr_fixture")
            watch = SensorWatchDaemon(sensor_id, exporter, logs_dir=tmp_path, checkpoint_path=tmp_path / "state.sqlite3")
            assert "receipt_invalid" in watch.run_cycle()["errors"]
            assert watch._checkpoint.health()["pending_batches"] == 1
            match = True
            ready(watch._checkpoint)
            assert watch.run_cycle()["zeek_exported"]
            assert sent[0] == sent[1]
        finally:
            server.shutdown()
            thread.join()


def test_collection_and_heartbeat_keep_running_while_a_delivery_is_blocked(tmp_path):
    started, release, status = Event(), Event(), Event()
    log = tmp_path / "conn.log"
    log.write_bytes(line(conn("first")))

    def transport(url, body, headers, timeout):
        if url.endswith("heartbeat"):
            if started.is_set() and body["queue_health"]["pending_batches"] >= 2:
                status.set()
            return {}
        started.set()
        if not release.wait(5):
            raise TimeoutError()
        return receipt(body)

    watch = daemon(tmp_path, transport)
    watch._checkpoint.stage_zeek(tmp_path)
    watch.interval_seconds = 0.1
    thread = Thread(target=watch.serve_forever, kwargs={"max_cycles": 15})
    thread.start()
    try:
        assert started.wait(3)
        with log.open("ab") as file:
            file.write(line(conn("second")))
        assert status.wait(3)
    finally:
        release.set()
        thread.join(15)
    assert not thread.is_alive()
