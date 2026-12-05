"""IEC 60870-5-104 (TCP:2404) pasif L7 DPI imza analizi birim testleri."""
from __future__ import annotations

import socket
import struct

from sensor.parsers.pcap_binary import _inspect_industrial_payload, parse_pcap_bytes


def _build_eth_ipv4_tcp_pcap(
    src_ip: str,
    dst_ip: str,
    sport: int,
    dport: int,
    payload: bytes,
) -> bytes:
    eth = bytes.fromhex("001b1b000002") + bytes.fromhex("001b1b000001") + struct.pack("!H", 0x0800)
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


def test_iec104_dpi_u_s_i_formats():
    # U-Format STARTDT act: 0x68, len=4, 0x07, 0x00, 0x00, 0x00
    assert _inspect_industrial_payload(2404, 51200, b"\x68\x04\x07\x00\x00\x00") == (
        "iec104",
        "iec104.u_format",
    )
    # S-Format supervisory ack: 0x68, len=4, 0x01, 0x00, 0x02, 0x00
    assert _inspect_industrial_payload(2404, 51200, b"\x68\x04\x01\x00\x02\x00") == (
        "iec104",
        "iec104.s_format",
    )
    # I-Format information transfer: 0x68, len=14, 0x00, 0x00, 0x00, 0x00 + ASDU
    assert _inspect_industrial_payload(2404, 51200, b"\x68\x0e\x00\x00\x00\x00\x2d\x01\x06\x00\x01\x00\x01\x00\x00\x01") == (
        "iec104",
        "iec104.i_format",
    )
    # Invalid start byte must NOT be falsely classified as observed
    assert _inspect_industrial_payload(2404, 51200, b"\x00\x04\x07\x00\x00\x00") == (None, None)


def test_iec104_binary_pcap_parse_end_to_end():
    pcap = _build_eth_ipv4_tcp_pcap(
        src_ip="10.20.1.10",
        dst_ip="10.20.1.50",
        sport=52400,
        dport=2404,
        payload=b"\x68\x04\x07\x00\x00\x00",
    )
    res = parse_pcap_bytes(pcap, sensor_id="substation-span-01")
    assert len(res["communications"]) == 1
    comm = res["communications"][0]
    assert comm["protocol"] == "iec104"
    assert comm["protocol_confidence"] == "observed"
    assert comm["destination_port"] == 2404
