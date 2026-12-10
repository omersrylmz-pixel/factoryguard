"""Beckhoff TwinCAT ADS/AMS (TCP:48898) ve CODESYS V3 (TCP:11740) pasif L7 DPI birim testleri."""
from __future__ import annotations

import socket
import struct

from sensor.parsers.pcap_binary import _inspect_industrial_payload, parse_pcap_bytes


def _build_pcap_single_tcp(src_ip: str, dst_ip: str, sport: int, dport: int, payload: bytes) -> bytes:
    eth = bytes.fromhex("000105000010") + bytes.fromhex("000105000001") + struct.pack("!H", 0x0800)
    tcp_hdr = struct.pack("!HHIIBBHHH", sport, dport, 1, 1, 5 << 4, 0x18, 65535, 0, 0)
    total_len = 20 + len(tcp_hdr) + len(payload)
    ip_hdr = struct.pack(
        "!BBHHHBBH4s4s",
        0x45,
        0,
        total_len,
        1,
        0,
        64,
        6,
        0,
        socket.inet_aton(src_ip),
        socket.inet_aton(dst_ip),
    )
    frame = eth + ip_hdr + tcp_hdr + payload
    global_hdr = struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1)
    pkt_hdr = struct.pack("<IIII", 1793959200, 0, len(frame), len(frame))
    return global_hdr + pkt_hdr + frame


def _build_ads_frame(cmd_id: int, state_flags: int, data: bytes = b"") -> bytes:
    target = bytes([5, 1, 2, 3, 1, 1]) + struct.pack("<H", 851)
    source = bytes([10, 70, 0, 20, 1, 1]) + struct.pack("<H", 32905)
    ams_hdr = target + source + struct.pack("<HHIII", cmd_id, state_flags, len(data), 0, 1)
    body = ams_hdr + data
    return struct.pack("<HI", 0, len(body)) + body


def test_beckhoff_ads_dpi_signatures():
    read_req = _build_ads_frame(0x0002, 0x0004, struct.pack("<III", 0x4020, 0, 4))
    assert _inspect_industrial_payload(48898, 50100, read_req) == ("ads", "ads.read.request")

    write_resp = _build_ads_frame(0x0003, 0x0005, struct.pack("<I", 0))
    assert _inspect_industrial_payload(50100, 48898, write_resp) == ("ads", "ads.write.response")

    # Unknown command id must not match
    assert _inspect_industrial_payload(48898, 50100, _build_ads_frame(0x00FF, 0x0004)) == (None, None)

    # Too short payload must not match
    assert _inspect_industrial_payload(48898, 50100, b"\x00" * 12) == (None, None)


def test_codesys_v3_dpi_signatures():
    block = b"\x00\x01\x17\xe8" + struct.pack(">I", 24) + bytes(16)
    assert _inspect_industrial_payload(11740, 52000, block) == ("codesys", "codesys.v3_block")

    # Wrong magic must not match
    assert _inspect_industrial_payload(11740, 52000, b"\xde\xad\xbe\xef" + bytes(12)) == (None, None)


def test_beckhoff_ads_binary_pcap_end_to_end():
    payload = _build_ads_frame(0x0001, 0x0004)
    pcap = _build_pcap_single_tcp("10.70.0.20", "10.70.0.5", 50100, 48898, payload)
    res = parse_pcap_bytes(pcap, sensor_id="twincat-span-01")
    assert len(res["communications"]) == 1
    comm = res["communications"][0]
    assert comm["protocol"] == "ads"
    assert comm["protocol_confidence"] == "observed"
    assert comm["destination_port"] == 48898
