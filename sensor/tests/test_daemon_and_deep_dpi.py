"""Sürekli izleme servisi (SensorWatchDaemon), IPv6, TCP reassembly, port-bağımsız DPI ve tehlikeli komut testleri."""
from __future__ import annotations

import socket
import struct
from pathlib import Path

from sensor.daemon import SensorWatchDaemon
from sensor.exporter.http_exporter import SensorExporter
from sensor.parsers.pcap_binary import _inspect_industrial_payload, parse_pcap_bytes


def _wrap_pcap(frames: list[bytes]) -> bytes:
    out = [struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1)]
    for idx, frame in enumerate(frames):
        out.append(struct.pack("<IIII", 1793959200 + idx, 0, len(frame), len(frame)))
        out.append(frame)
    return b"".join(out)


def _ipv4_tcp_frame(src_ip: str, dst_ip: str, sport: int, dport: int, payload: bytes) -> bytes:
    eth = bytes.fromhex("001b1b000010") + bytes.fromhex("001b1b000001") + struct.pack("!H", 0x0800)
    tcp = struct.pack("!HHIIBBHHH", sport, dport, 1, 1, 5 << 4, 0x18, 65535, 0, 0)
    ip = struct.pack(
        "!BBHHHBBH4s4s",
        0x45,
        0,
        20 + len(tcp) + len(payload),
        1,
        0,
        64,
        6,
        0,
        socket.inet_aton(src_ip),
        socket.inet_aton(dst_ip),
    )
    return eth + ip + tcp + payload


def _ipv6_tcp_frame(src_ip6: str, dst_ip6: str, sport: int, dport: int, payload: bytes) -> bytes:
    eth = bytes.fromhex("001b1b000020") + bytes.fromhex("001b1b000002") + struct.pack("!H", 0x86DD)
    tcp = struct.pack("!HHIIBBHHH", sport, dport, 1, 1, 5 << 4, 0x18, 65535, 0, 0) + payload
    ip6 = struct.pack(
        "!IHBB16s16s",
        0x60000000,
        len(tcp),
        6,
        64,
        socket.inet_pton(socket.AF_INET6, src_ip6),
        socket.inet_pton(socket.AF_INET6, dst_ip6),
    )
    return eth + ip6 + tcp


def test_ipv6_modbus_and_tcp_reassembly():
    # 1. IPv6 Modbus/TCP frame
    mb_read = struct.pack("!HHHBBHH", 1, 0, 6, 1, 3, 0, 10)
    f_v6 = _ipv6_tcp_frame("fd00:10::5", "fd00:10::20", 51000, 502, mb_read)

    # 2. Multi-segment TCP S7comm PLC STOP command split across 2 TCP frames on non-standard port 10200!
    # TPKT (4B) + COTP (3B: 02 f0 80) + S7 Job (0x32, 0x01, 8B hdr, func=0x29 PLC_STOP)
    s7_stop_full = b"\x03\x00\x00\x16\x02\xf0\x80\x32\x01\x00\x00\x00\x01\x00\x05\x00\x00\x29\x00\x00\x00\x00"
    seg1 = _ipv4_tcp_frame("10.0.0.99", "10.0.0.10", 53000, 10200, s7_stop_full[:6])
    seg2 = _ipv4_tcp_frame("10.0.0.99", "10.0.0.10", 53000, 10200, s7_stop_full[6:])

    res = parse_pcap_bytes(_wrap_pcap([f_v6, seg1, seg2]), sensor_id="deep-dpi-01")
    comms_by_port = {c["destination_port"]: c for c in res["communications"]}
    assert comms_by_port[502]["protocol"] == "modbus"
    assert comms_by_port[502]["protocol_confidence"] == "observed"
    assert comms_by_port[10200]["protocol"] == "s7comm"
    assert comms_by_port[10200]["protocol_confidence"] == "observed"

    obs_by_ip = {o["device"]["ip"]: o for o in res["observations"]}
    assert "s7comm.plc_stop" in obs_by_ip["10.0.0.10"]["evidence"]["ot_write_commands"]
    assert obs_by_ip["10.0.0.10"]["evidence"]["ot_write_sources"] == ["10.0.0.99"]


def test_dangerous_commands_enip_dnp3_iec104():
    # ENIP SendRRData (0x006F) with 2 CPF items -> CIP service 0x4D (Write Tag)
    enip_hdr = struct.pack("<HHII8sI", 0x006F, 20, 0x1234, 0, b"\x00" * 8, 0)
    cpf = struct.pack("<IHHHHHH", 0, 0, 2, 0x0000, 0, 0x00B2, 4) + b"\x4d\x02\x20\x6b"
    assert _inspect_industrial_payload(44818, 50000, enip_hdr + cpf) == ("enip", "enip.cip_write_tag")

    # DNP3 Direct Operate (app FC = 0x05 at byte 12)
    dnp3_op = b"\x05\x64\x0e\xc4\x01\x00\x02\x00\x00\x00\xc0\xc1\x05\x0c\x01"
    assert _inspect_industrial_payload(20000, 50000, dnp3_op) == ("dnp3", "dnp3.app_direct_operate")

    # IEC 60870-5-104 Single Command (ASDU Type 45 at byte 6) recorded as dangerous command in PCAP parse
    iec_cmd = b"\x68\x0e\x00\x00\x00\x00\x2d\x01\x06\x00\x01\x00\x01\x00\x00\x01"
    res = parse_pcap_bytes(_wrap_pcap([_ipv4_tcp_frame("10.20.0.5", "10.20.0.50", 51000, 2404, iec_cmd)]), "sub-01")
    obs_by_ip = {o["device"]["ip"]: o for o in res["observations"]}
    assert "iec104.command_asdu_45" in obs_by_ip["10.20.0.50"]["evidence"]["ot_write_commands"]


def test_sensor_watch_daemon_zeek_and_pcap_spool(tmp_path: Path):
    calls: list[tuple[str, dict | None]] = []

    def fake_transport(url: str, payload: dict | None, headers: dict, timeout: float) -> dict:
        calls.append((url, payload))
        if url.endswith("/ingest/batches"):
            return {"receipt_batch_id": payload["batch_id"],
                    **{key: {"received": len(payload[key])} for key in ("observations", "communications")}}
        return {"ok": True}

    exporter = SensorExporter(
        api_base_url="http://127.0.0.1:8000",
        sensor_token="fg_snr_test_daemon_token_12345",
        transport=fake_transport,
    )

    zeek_dir = Path(__file__).resolve().parents[2] / "sample-data" / "zeek" / "lab-basic"
    spool_dir = tmp_path / "spool"
    spool_dir.mkdir()
    mb_write = struct.pack("!HHHBBHH", 1, 0, 6, 1, 5, 0, 0xFF00)
    (spool_dir / "capture1.pcap").write_bytes(
        _wrap_pcap([_ipv4_tcp_frame("10.1.1.5", "10.1.1.20", 51111, 502, mb_write)])
    )

    daemon = SensorWatchDaemon(
        sensor_id="span-daemon-01",
        exporter=exporter,
        checkpoint_path=tmp_path / 'checkpoint.sqlite3',
        logs_dir=zeek_dir,
        pcap_spool_dir=spool_dir,
        interval_seconds=0.01,
    )

    # First cycle: exports both Zeek logs and spool PCAP
    c1 = daemon.run_cycle()
    assert c1["zeek_exported"] is True
    assert c1["pcaps_exported"] == 1
    assert c1["heartbeat_sent"] is True
    assert c1["errors"] == []

    # Second cycle (unchanged files): skips duplicate export and sends heartbeat instead
    calls.clear()
    c2 = daemon.run_cycle()
    assert c2["zeek_exported"] is False
    assert c2["pcaps_exported"] == 0
    assert c2["heartbeat_sent"] is True
    assert len(calls) == 1 and calls[0][0].endswith("/api/v1/sensors/heartbeat")
