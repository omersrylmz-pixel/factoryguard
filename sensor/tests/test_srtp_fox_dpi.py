"""GE Fanuc SRTP (TCP:18245) ve Tridium Niagara Fox (TCP:1911/4911) pasif L7 DPI birim testleri."""
from __future__ import annotations

import socket
import struct

from sensor.parsers.pcap_binary import _inspect_industrial_payload, parse_pcap_bytes


def _build_pcap_single_tcp(src_ip: str, dst_ip: str, sport: int, dport: int, payload: bytes) -> bytes:
    eth = bytes.fromhex("000991000010") + bytes.fromhex("000991000001") + struct.pack("!H", 0x0800)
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


def test_ge_srtp_dpi_signatures():
    # SRTP Init Request: 56-byte zeroed handshake starting with 0x00 0x00
    srtp_init = bytes(56)
    assert _inspect_industrial_payload(18245, 51000, srtp_init) == ("srtp", "srtp.init_request")

    # SRTP Message Request: 56-byte header with type=0x02 and service marker 0xC0 at offset 42
    srtp_msg = bytearray(56)
    srtp_msg[0] = 0x02
    srtp_msg[42] = 0xC0
    assert _inspect_industrial_payload(18245, 51000, bytes(srtp_msg)) == ("srtp", "srtp.service_request")

    # Too short payload must not match
    assert _inspect_industrial_payload(18245, 51000, b"\x00" * 16) == (None, None)


def test_niagara_fox_dpi_signatures():
    fox_hello = b"fox a 1 -1 fox hello\n{\nfox.version=s:1.0\nid=i:1\n}\n;;\n"
    assert _inspect_industrial_payload(1911, 54000, fox_hello) == ("fox", "fox.hello")

    fox_msg = b"fox a 0 -1 fox ping\n{\n}\n;;\n"
    assert _inspect_industrial_payload(4911, 54000, fox_msg) == ("fox", "fox.message")

    # Non-Fox garbage must not match
    assert _inspect_industrial_payload(1911, 54000, b"\x16\x03\x01\x00\x20") == (None, None)


def test_niagara_fox_binary_pcap_end_to_end():
    payload = b"fox a 1 -1 fox hello\n{\nfox.version=s:1.0\n}\n;;\n"
    pcap = _build_pcap_single_tcp("10.60.0.12", "10.60.0.5", 52200, 1911, payload)
    res = parse_pcap_bytes(pcap, sensor_id="bms-span-01")
    assert len(res["communications"]) == 1
    comm = res["communications"][0]
    assert comm["protocol"] == "fox"
    assert comm["protocol_confidence"] == "observed"
    assert comm["destination_port"] == 1911
