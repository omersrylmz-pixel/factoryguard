"""Watch, deliver and report health with separate scheduling."""
from __future__ import annotations

import errno
import hashlib
import json
import logging
import sqlite3
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Event, Thread
from uuid import UUID

from sensor import SENSOR_VERSION
from sensor.checkpoint import CheckpointStore
from sensor.delivery import CollectionPaused, DeliveryLimits
from sensor.exporter.http_exporter import SensorExporter, SensorExportError

log = logging.getLogger(__name__)


def _summary():
    return {"zeek_exported": False, "pcaps_exported": 0, "heartbeat_sent": False, "errors": []}


def _storage_error(exc):
    if getattr(exc, "sqlite_errorcode", None) == sqlite3.SQLITE_FULL or getattr(exc, "errno", None) == errno.ENOSPC:
        return "disk_full"
    return "sqlite_write_error" if isinstance(exc, sqlite3.Error) else "source_io_error"


@dataclass
class SensorWatchDaemon:
    sensor_id: str
    exporter: SensorExporter
    logs_dir: Path | None = None
    pcap_spool_dir: Path | None = None
    interval_seconds: float = 15.0
    version: str = SENSOR_VERSION
    checkpoint_path: Path | None = None
    limits: DeliveryLimits = field(default_factory=DeliveryLimits)
    expected_sensor_id: str | None = None
    archive_only: bool = False
    _checkpoint: CheckpointStore = field(init=False, repr=False)
    _storage_status: str | None = field(default=None, init=False)
    _server_sensor_id: str | None = field(default=None, init=False)
    _identity_confirmed: Event = field(default_factory=Event, init=False, repr=False)
    _auth_paused: Event = field(default_factory=Event, init=False, repr=False)

    def __post_init__(self) -> None:
        path = self.checkpoint_path or Path.home() / ".factoryguard" / "sensor-checkpoints.sqlite3"
        try:
            local_uuid = str(UUID(self.sensor_id))
        except ValueError:
            local_uuid = None
        self._server_sensor_id = str(UUID(self.expected_sensor_id)) if self.expected_sensor_id else local_uuid
        if local_uuid and self._server_sensor_id != local_uuid:
            raise CollectionPaused("checkpoint_identity_mismatch")
        destination = self.exporter.destination_binding()
        if self._server_sensor_id:
            destination += ":" + self._server_sensor_id
        self._checkpoint = CheckpointStore(path, self.sensor_id, destination, self.limits)
        if self.archive_only:
            self._checkpoint.require_archive_queue()

    def _collect(self, summary):
        self._storage_status = None
        for directory, kind in ((self.logs_dir, "zeek"), (self.pcap_spool_dir, "pcap")):
            if directory is None:
                continue
            try:
                if not directory.is_dir():
                    raise CollectionPaused("source_unavailable")
                if kind == "zeek":
                    for _ in range(8):
                        if self._checkpoint.stage_zeek(directory) is None:
                            break
                else:
                    for path in sorted(directory.iterdir()):
                        if path.suffix.lower() in (".pcap", ".pcapng") and path.is_file() and not path.is_symlink():
                            try:
                                self._checkpoint.stage_capture(path)
                            except ValueError:
                                summary["errors"].append("capture_unreadable")
            except CollectionPaused as exc:
                self._storage_status = str(exc)
            except (sqlite3.Error, OSError) as exc:
                self._storage_status = _storage_error(exc)
            except ValueError:
                self._storage_status = "source_record_invalid"
            if self._storage_status and self._storage_status not in summary["errors"]:
                summary["errors"].append(self._storage_status)

    def _send_one(self, summary):
        if self._auth_paused.is_set() or self._server_sensor_id is not None and not self._identity_confirmed.is_set():
            return False
        try:
            pending = self._checkpoint.start_attempt()
            if pending is None:
                return False
            try:
                if hashlib.sha256(pending["batch"].encode()).hexdigest() != pending["digest"]:
                    raise SensorExportError("local_checksum_mismatch", permanent=True)
                self.exporter.export_normalized_bundle(
                    json.loads(pending["batch"]), sensor_id=self._server_sensor_id,
                    require_receipt=True, chunk_interval=self.limits.send_interval_seconds,
                )
            except SensorExportError as exc:
                if exc.auth:
                    self._auth_paused.set()
                    self._identity_confirmed.clear()
                delay = self.limits.retry_delay(pending["attempts"], exc.retry_after)
                next_attempt = (datetime.now(timezone.utc) + timedelta(seconds=delay)).isoformat()
                state = self._checkpoint.failed(pending, exc.category, next_attempt, permanent=exc.permanent, auth=exc.auth)
                summary["errors"].append(exc.category)
                if state == "quarantine_full":
                    summary["errors"].append(state)
                return state in ("quarantined", "quarantine_full")
            self._checkpoint.acknowledge(pending["id"])
            if pending["scope"] == "pcap":
                summary["pcaps_exported"] += 1
            else:
                summary["zeek_exported"] = True
            return True
        except (sqlite3.Error, OSError) as exc:
            summary["errors"].append(_storage_error(exc))
            return False

    def _heartbeat(self, summary):
        if self._auth_paused.is_set():
            return None
        try:
            if self._checkpoint.delivery_paused():
                return None
            health = self._checkpoint.health(self._storage_status)
        except (sqlite3.Error, OSError) as exc:
            summary["errors"].append(_storage_error(exc))
            health = {"storage_status": _storage_error(exc)}
        try:
            response = self.exporter.send_heartbeat(version=self.version, queue_health=health, sensor_id=self._server_sensor_id)
            if self._server_sensor_id is not None and response.get("sensor_id") != self._server_sensor_id:
                raise SensorExportError("sensor_identity_mismatch", auth=True)
            self._identity_confirmed.set()
            summary["heartbeat_sent"] = True
        except SensorExportError as exc:
            summary["errors"].append(exc.category)
            if exc.auth:
                self._auth_paused.set()
                self._identity_confirmed.clear()
                try:
                    self._checkpoint.pause(exc.category)
                except (sqlite3.Error, OSError) as storage:
                    summary["errors"].append(_storage_error(storage))
            return exc.retry_after
        return None

    def _local_health(self):
        try:
            return self._checkpoint.health(self._storage_status)
        except (sqlite3.Error, OSError) as exc:
            return {"storage_status": _storage_error(exc)}

    @staticmethod
    def _log_errors(summary):
        for error in set(summary["errors"]):
            log.warning("Sensor delivery: %s", error)

    def run_cycle(self) -> dict:
        summary = _summary()
        with self._checkpoint.watcher():
            self._collect(summary)
            if self._server_sensor_id is not None and not self._identity_confirmed.is_set():
                self._heartbeat(summary)
            for _ in range(8):
                if not self._send_one(summary):
                    break
                time.sleep(self.limits.send_interval_seconds)
            if not summary["heartbeat_sent"] and (self._server_sensor_id is None or self._identity_confirmed.is_set()):
                self._heartbeat(summary)
            summary["queue_health"] = self._local_health()
        self._log_errors(summary)
        return summary

    def resume_delivery(self) -> None:
        with self._checkpoint.watcher():
            self._checkpoint.resume()
            self._auth_paused.clear()

    def serve_forever(self, max_cycles: int | None = None) -> None:
        stop = Event()

        def deliver():
            while not stop.is_set():
                summary = _summary()
                sent = self._send_one(summary)
                self._log_errors(summary)
                stop.wait(self.limits.send_interval_seconds if sent else min(self.interval_seconds, 1.0))

        def heartbeat():
            while not stop.is_set():
                summary = _summary()
                retry_after = self._heartbeat(summary)
                self._log_errors(summary)
                stop.wait(max(self.interval_seconds, retry_after or 0))

        with self._checkpoint.watcher():
            workers = [Thread(target=deliver, name="sensor-delivery"), Thread(target=heartbeat, name="sensor-heartbeat")]
            for worker in workers:
                worker.start()
            try:
                cycles = 0
                while True:
                    summary = _summary()
                    self._collect(summary)
                    self._log_errors(summary)
                    cycles += 1
                    if max_cycles is not None and cycles >= max_cycles:
                        break
                    stop.wait(self.interval_seconds)
            finally:
                stop.set()
                for worker in workers:
                    worker.join()
