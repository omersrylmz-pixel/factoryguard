"""Run the bounded TASK 03 benchmark or verify its restored disposable database."""

import argparse
import ctypes
import hashlib
import json
import os
import sqlite3
import statistics
from collections import Counter
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_engine
from app.core.security import new_sensor_credential
from app.main import app
from app.models import AssetCommunication, CommunicationContribution, Organization, Sensor, Site
from app.modules.ingestion.schemas import CommunicationIn, ObservationIn
from app.modules.ingestion.service import ingest_bundle
from sensor.daemon import SensorWatchDaemon
from sensor.exporter.http_exporter import SensorExporter, SensorExportError

TABLES = (
    "organizations", "sites", "sensors", "assets", "asset_communications", "asset_observations",
    "risk_findings", "discovery_runs", "communication_contributions", "ingest_receipts",
)
FIXTURE_TIME = datetime(2026, 11, 1, 12, tzinfo=UTC)
RESTORE_BATCH = "task03-restore-sentinel"
RESTORE_SENSOR = "TASK03 Sensor 1"


def require_disposable(url, name):
    if url.host not in {"127.0.0.1", "::1", "localhost"} or url.database != name:
        raise ValueError(f"This command requires the loopback database {name}")


def rss_bytes():
    if os.name == "nt":
        class MemoryCounters(ctypes.Structure):
            _fields_ = [("size", ctypes.c_ulong), ("page_faults", ctypes.c_ulong)] + [
                (name, ctypes.c_size_t) for name in ("peak_rss", "rss", "peak_paged", "paged", "peak_nonpaged",
                                                     "nonpaged", "pagefile", "peak_pagefile")
            ]

        counters = MemoryCounters()
        counters.size = ctypes.sizeof(counters)
        # -1 is the Windows pseudo-handle for the current process.
        if ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.c_void_p(-1), ctypes.byref(counters), counters.size):
            return counters.rss
        return None
    status = Path("/proc/self/status")
    if status.is_file():
        for line in status.read_text(encoding="utf-8").splitlines():
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) * 1024
    return None


def database_metrics(db):
    return {table: {
        "rows": db.scalar(text(f"SELECT count(*) FROM {table}")),
        "relation_bytes": db.scalar(text("SELECT pg_total_relation_size(CAST(:table AS regclass))"), {"table": table}),
    } for table in TABLES}


def checkpoint_metrics(path):
    with closing(sqlite3.connect(path)) as db:
        tables = {table: db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                  for table in ("files", "devices", "dns", "pending", "captures", "capture_files")}
        payload = db.execute("SELECT coalesce(sum(length(CAST(batch AS BLOB)) + length(CAST(changes AS BLOB))),0) FROM pending").fetchone()[0]
    return {
        "disk_bytes": sum(file.stat().st_size for file in path.parent.glob(f"{path.name}*") if file.is_file()),
        "pending_bytes": payload,
        "rows": tables,
    }


def specimen(event_id):
    return CommunicationIn(event_id=event_id, source="zeek", source_ip="10.48.1.1", destination_ip="10.48.1.2",
                           transport="tcp", protocol="modbus", protocol_confidence="observed", destination_port=502,
                           first_seen_at=FIXTURE_TIME, last_seen_at=FIXTURE_TIME)


def sentinel(db, sensor):
    return ingest_bundle(db, sensor, [], [specimen("restore-sentinel")], source="historical", batch_id=RESTORE_BATCH)


def benchmark(cycles):
    with Session(get_engine(), expire_on_commit=False) as db, TestClient(app) as client, TemporaryDirectory() as directory:
        if db.scalar(select(func.count()).select_from(Organization)):
            raise ValueError("Run the benchmark in a fresh migrated disposable database")
        baseline = database_metrics(db)
        org = Organization(name="TASK 03 Ölçüm Örneği")
        db.add(org)
        db.flush()
        sites = [Site(organization_id=org.id, name=name) for name in ("Üretim A", "Üretim B")]
        db.add_all(sites)
        db.flush()

        counts = Counter()
        inputs = []
        sensors = []
        db_path = Path(directory) / "checkpoint.sqlite3"
        received_batches = {}
        interrupt = {}

        def send(url, payload, headers, timeout):
            path = url.removeprefix("http://localhost")
            if path.endswith("/batches"):
                ident = payload["batch_id"]
                mode = interrupt.pop("next", None)
                if mode == "before":
                    raise SensorExportError("fixture: disconnected before submission")
                received_batches[ident] = (path, payload, headers)
                counts["batch_requests"] += 1
            else:
                mode = None
            response = client.post(path, json=payload, headers=headers)
            response.raise_for_status()
            result = response.json()
            if result.get("replayed"):
                counts["duplicate_acknowledgements"] += 1
            if mode == "after":
                raise SensorExportError("fixture: acknowledgement lost after commit")
            return result

        for index in range(3):
            token, fingerprint = new_sensor_credential()
            sensor = Sensor(organization_id=org.id, site_id=sites[index // 2].id,
                            name=f"TASK03 Sensor {index + 1}", credential_fingerprint=fingerprint)
            sensors.append(sensor)
            db.add(sensor)
            input_dir = Path(directory) / f"sensor-{index}"
            input_dir.mkdir()
            exporter = SensorExporter("http://localhost", token, transport=send)
            inputs.append((input_dir, exporter))
        db.commit()

        def start(index):
            source, exporter = inputs[index]
            return SensorWatchDaemon(str(sensors[index].id), exporter, logs_dir=source, checkpoint_path=db_path)

        watchers = [start(i) for i in range(3)]
        sqlite_start = checkpoint_metrics(db_path)
        rss = [rss_bytes()]
        peak_pending = 0
        peak_checkpoint = sqlite_start["disk_bytes"]
        durations = []
        started = perf_counter()
        for cycle in range(1, cycles + 1):
            tick = perf_counter()
            for index, (source, _) in enumerate(inputs):
                before = len(received_batches)
                record = {"uid": f"task03-{cycle}", "ts": int(FIXTURE_TIME.timestamp()) + cycle,
                          "id.orig_h": "10.48.1.1", "id.resp_h": "10.48.1.2", "id.orig_p": 40000,
                          "id.resp_p": 502, "proto": "tcp", "service": "modbus"}
                with (source / "conn.log").open("a", encoding="utf-8") as log:
                    log.write(json.dumps(record) + "\n")
                mode = {25: "before", 50: "after", 75: "before", 100: "after"}.get(cycle) if index == 0 else None
                if mode:
                    interrupt["next"] = mode
                result = watchers[index].run_cycle()
                if mode:
                    assert len(result["errors"]) == 1 and "fixture:" in result["errors"][0], result
                    counts[f"injected_{mode}"] += 1
                    observed = checkpoint_metrics(db_path)
                    peak_pending = max(peak_pending, observed["pending_bytes"])
                    peak_checkpoint = max(peak_checkpoint, observed["disk_bytes"])
                    watchers[index] = start(index)
                    counts["restarts"] += 1
                    result = watchers[index].run_cycle()
                if result["errors"]:
                    counts["unexpected_errors"] += len(result["errors"])
                assert not result["errors"] and result["zeek_exported"], result
                assert len(received_batches) == before + 1
                if index == 0 and cycle % 10 == 0:
                    path, body, headers = next(reversed(received_batches.values()))
                    assert send(f"http://localhost{path}", body, headers, 10)["replayed"] is True
                    counts["explicit_duplicate_deliveries"] += 1
                if index == 1 and cycle % 20 == 0:
                    watchers[index] = start(index)
                    counts["restarts"] += 1
                    repeated = watchers[index].run_cycle()
                    assert not repeated["errors"] and not repeated["zeek_exported"]
                    counts["unchanged_restart_polls"] += 1
            actual = dict(db.execute(select(CommunicationContribution.sensor_id,
                                            func.sum(CommunicationContribution.connection_count)).where(
                CommunicationContribution.provenance == "sensor").group_by(CommunicationContribution.sensor_id)).all())
            assert actual == {sensor.id: cycle for sensor in sensors}, actual
            db.rollback()
            rss.append(rss_bytes())
            peak_checkpoint = max(peak_checkpoint, checkpoint_metrics(db_path)["disk_bytes"])
            durations.append((perf_counter() - tick) * 1000)
        elapsed = perf_counter() - started

        live_time = db.get(Sensor, sensors[0].id).last_sensor_observation_at
        assert sentinel(db, sensors[0]).replayed is False
        demo_observation = ObservationIn(event_id="demo", observed_at=FIXTURE_TIME,
                                         device={"ip": "10.48.1.1"}, source="zeek")
        assert ingest_bundle(db, sensors[0], [demo_observation], [specimen("demo")], source="demo").replayed is False
        db.expire_all()
        assert db.get(Sensor, sensors[0].id).last_sensor_observation_at == live_time
        source_counts = dict(db.execute(select(CommunicationContribution.provenance,
                                                func.sum(CommunicationContribution.connection_count)).group_by(
                                                    CommunicationContribution.provenance)).all())
        assert source_counts == {"sensor": cycles * 3, "historical": 1, "demo": 1}, source_counts
        assert db.scalar(select(func.sum(AssetCommunication.connection_count))) == cycles * 3 + 2
        rss.append(rss_bytes())
        return {
            "cycles": cycles, "sensors": len(sensors), "live_expected": cycles * 3, "source_sessions": source_counts,
            "seconds": elapsed, "cycle_ms": {"min": min(durations), "median": statistics.median(durations),
                                              "max": max(durations)},
            "delivery": dict(counts), "rss_bytes": {"start": rss[0], "end": rss[-1],
                                                     "sampled_peak": max((v for v in rss if v is not None), default=None)},
            "sqlite_start": sqlite_start, "sqlite_end": checkpoint_metrics(db_path),
            "sqlite_sampled_peak_bytes": peak_checkpoint, "pending_peak_payload_bytes": peak_pending,
            "postgres_before": baseline, "postgres_after": database_metrics(db),
        }


def snapshot(db):
    return {table: tuple(db.execute(text(f"SELECT count(*), md5(coalesce(string_agg(row_to_json(t)::text, '|' "
                                        f"ORDER BY t.id), '')) FROM {table} AS t")).one()) for table in TABLES}


def verify_restore(source_url, restored_url):
    source = create_engine(source_url)
    restored = create_engine(restored_url)
    try:
        with Session(source) as original, Session(restored) as copy:
            before = snapshot(original)
            assert snapshot(copy) == before
            constraints = text("SELECT count(*) FROM pg_constraint WHERE contype='f' AND convalidated "
                               "AND connamespace = 'public'::regnamespace")
            assert copy.scalar(constraints) == original.scalar(constraints) > 0
            assert copy.scalar(text("SELECT version_num FROM alembic_version")) == original.scalar(text("SELECT version_num FROM alembic_version"))
            sensor = copy.scalar(select(Sensor).where(Sensor.name == RESTORE_SENSOR))
            assert sentinel(copy, sensor).replayed is True
            assert snapshot(copy) == before
            return {"rows": {table: values[0] for table, values in before.items()},
                    "validated_foreign_keys": copy.scalar(constraints), "replayed_after_restore": True}
    finally:
        source.dispose()
        restored.dispose()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cycles", type=int, default=120, choices=range(100, 241), metavar="100–240")
    parser.add_argument("--verify-restore", action="store_true")
    args = parser.parse_args()
    source = make_url(get_settings().database_url)
    require_disposable(source, "factoryguard_task03_benchmark")
    if args.verify_restore:
        restored = make_url(os.environ["FG_TASK03_RESTORE_URL"])
        require_disposable(restored, "factoryguard_task03_restore")
        result = verify_restore(source, restored)
    else:
        result = benchmark(args.cycles)
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
