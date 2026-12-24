import json
import sqlite3
import struct
from datetime import datetime
from pathlib import Path

from sensor.daemon import SensorWatchDaemon
from sensor.exporter.http_exporter import SensorExporter, SensorExportError


def conn(uid: str, ts: int = 1_765_000_000) -> dict:
    return {"uid": uid, "ts": ts, "id.orig_h": "10.0.0.1", "id.resp_h": "10.0.0.2",
            "id.orig_p": 40001, "id.resp_p": 502, "proto": "tcp"}


def line(record) -> bytes:
    return (json.dumps(record) + "\n").encode()


def read_positions(path: Path):
    with sqlite3.connect(path) as db:
        return db.execute("SELECT generation, position FROM files WHERE input = 'conn' ORDER BY position").fetchall()


def receipt(payload, sensor_id=None):
    return {"receipt_batch_id": payload["batch_id"], "receipt_sensor_id": sensor_id, **{
        key: {"received": len(payload[key])} if payload[key] else None
        for key in ("observations", "communications")
    }}


def watch(tmp_path, *, failure=None, pcap=False):
    sends = []
    def transport(url, payload, headers, timeout):
        if url.endswith("/ingest/batches"):
            sends.append(payload)
            if failure and failure():
                raise SensorExportError("backend_unreachable")
            return receipt(payload)
        return {"ok": True}

    spool = tmp_path / "spool" if pcap else None
    if spool:
        spool.mkdir(exist_ok=True)
    db_path = tmp_path / "checkpoint.sqlite3"
    exporter = SensorExporter("http://localhost", "fg_snr_fixture", transport=transport)
    return (SensorWatchDaemon("fixture", exporter, logs_dir=tmp_path, pcap_spool_dir=spool,
                              checkpoint_path=db_path), sends, db_path)


def test_appends_and_restarts_read_only_complete_new_connections(tmp_path):
    log = tmp_path / "conn.log"
    log.write_bytes(b"".join(line(conn(str(i), 1_765_000_000 + i)) for i in range(100)))
    watcher, sends, db_path = watch(tmp_path)
    assert watcher.run_cycle()["zeek_exported"] is True
    assert len(sends[-1]["communications"]) == 100
    assert watcher.run_cycle()["zeek_exported"] is False
    with log.open("ab") as file:
        file.writelines(line(conn(str(i), 1_765_000_000 + i)) for i in range(100, 120))
        file.write(line(conn("120", 1_765_000_120))[:-1])
    assert watcher.run_cycle()["zeek_exported"] is True
    assert len(sends[-1]["communications"]) == 20
    previous = read_positions(db_path)
    assert previous[0][1] < log.stat().st_size
    restarted, restarts, _ = watch(tmp_path)
    assert restarted.run_cycle()["zeek_exported"] is False
    assert not restarts
    with log.open("ab") as file:
        file.write(b"\n")
        file.writelines(line(conn(str(i), 1_765_000_000 + i)) for i in range(121, 125))
    assert restarted.run_cycle()["zeek_exported"] is True
    assert len(restarts[-1]["communications"]) == 5
    assert read_positions(db_path)[0][1] == log.stat().st_size


def test_rotation_drains_retained_generation_and_regrown_truncation_gets_new_generation(tmp_path):
    log = tmp_path / "conn.log"
    log.write_bytes(line(conn("old")))
    watcher, sends, db_path = watch(tmp_path)
    watcher.run_cycle()
    initial = read_positions(db_path)[0]
    with log.open("ab") as file:
        file.write(line(conn("before-rotation")))
    log.rename(tmp_path / "conn.log.1")
    log.write_bytes(line(conn("new-generation")))
    watcher.run_cycle()
    assert len(sends[-1]["communications"]) == 2
    assert initial[0] in {row[0] for row in read_positions(db_path)}
    before = {row[0] for row in read_positions(db_path)}
    log.write_bytes(line(conn("regrown-after-truncate-longer-than-the-prior-generation")))
    watcher.run_cycle()
    assert len(sends[-1]["communications"]) == 1
    assert len({row[0] for row in read_positions(db_path)} - before) == 1


def test_tsv_and_cross_log_dns_context_survive_separate_acknowledgements(tmp_path):
    (tmp_path / "dns.log").write_bytes(line({"query": "plc.example", "qtype_name": "A", "answers": ["10.0.0.2"]}))
    watcher, sends, _ = watch(tmp_path)
    assert watcher.run_cycle()["zeek_exported"] is False
    log = tmp_path / "conn.log"
    log.write_bytes(b"#separator \\x09\n#fields\tuid\tts\tid.orig_h\tid.resp_h\tid.orig_p\tid.resp_p\tproto\n"
                    b"#types\tstring\ttime\taddr\taddr\tport\tport\tenum\n"
                    b"one\t1765000000\t10.0.0.1\t10.0.0.2\t40000\t502\ttcp\n")
    assert watcher.run_cycle()["zeek_exported"] is True
    assert sends[-1]["observations"][1]["device"]["hostname"] == "plc.example"
    with log.open("ab") as file:
        file.write(b"two\t1765000001\t10.0.0.1\t10.0.0.2\t40000\t502\ttcp\n")
    restarted, sends, _ = watch(tmp_path)
    assert restarted.run_cycle()["zeek_exported"] is True
    assert len(sends[-1]["communications"]) == 1
    assert sends[-1]["observations"][1]["device"]["hostname"] == "plc.example"


def test_lost_acknowledgement_replays_stored_batch_while_collection_continues(tmp_path):
    log = tmp_path / "conn.log"
    log.write_bytes(line(conn("initial")))
    watcher, failed, db_path = watch(tmp_path, failure=lambda: True)
    assert watcher.run_cycle()["errors"]
    assert read_positions(db_path)[0][1] == log.stat().st_size
    with sqlite3.connect(db_path) as db:
        assert db.execute("SELECT state FROM outbox").fetchone() == ("retry",)
        db.execute("UPDATE outbox SET next_attempt_at=NULL")  # advance the retry schedule without waiting
        assert "fg_snr_" not in " ".join(db.iterdump())
    with log.open("ab") as file:
        file.write(line(conn("next", 1_765_000_000)))
    restarted, retried, _ = watch(tmp_path)
    assert restarted.run_cycle()["zeek_exported"] is True
    assert retried[0] == failed[0]
    assert retried[0]["input_method"] == "zeek_watch"
    assert retried[0]["capture_source"] == "sensor"
    assert datetime.fromisoformat(retried[0]["sensor_processed_at"]).tzinfo is not None
    assert len(retried[1]["communications"]) == 1
    assert retried[0]["batch_id"] != retried[1]["batch_id"]


def test_pcap_replay_and_renamed_copy_only_acknowledged_once(tmp_path):
    # A plain IPv4 UDP exchange with no command payload.
    ethernet = bytes(12) + b"\x08\x00"
    ipv4 = bytes.fromhex("4500001c00010000401100000a0000010a000002")
    udp = struct.pack("!HHHH", 40000, 9999, 8, 0)
    frame = ethernet + ipv4 + udp
    pcap = (struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1)
            + struct.pack("<IIII", 1_765_000_000, 0, len(frame), len(frame)) + frame)
    watcher, sends, _ = watch(tmp_path, pcap=True)
    original = tmp_path / "spool" / "one.pcap"
    original.write_bytes(pcap)
    assert watcher.run_cycle()["pcaps_exported"] == 1
    assert sends[0]["capture_source"] == "historical"
    assert sends[0]["input_method"] == "pcap_spool"
    (tmp_path / "spool" / "copy.pcap").write_bytes(pcap)
    original.rename(tmp_path / "spool" / "renamed.pcap")
    restarted, sends, _ = watch(tmp_path, pcap=True)
    assert restarted.run_cycle()["pcaps_exported"] == 0
    assert sends == []
