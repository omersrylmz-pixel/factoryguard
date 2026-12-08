"""Omron FINS (UDP/TCP:9600) ve Mitsubishi MELSEC MC-3E (TCP/UDP:5007) pasif L7 DPI birim testleri."""
from __future__ import annotations

import socket
import struct

from sensor.parsers.pcap_binary import _inspect_industrial_payload, parse_pcap_bytes


def _build_pcap_single_tcp(src_ip: str, dst_ip: str, sport: int, dport: int, payload: bytes) -> bytes:
    eth = bytes.fromhex("00005a000010") + bytes.fromhex("00005a000001") + struct.pack("!H", 0x0800)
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


def test_omron_fins_dpi_signatures():
    # FINS UDP command: ICF=0x80 (command), RSV=0x00, GCT=0x02, DNA..SID, MRC=0x01, SRC=0x01 (Memory Area Read)
    fins_cmd = bytes([0x80, 0x00, 0x02, 0x00, 0x01, 0x00, 0x00, 0x0A, 0x00, 0x01, 0x01, 0x01])
    assert _inspect_industrial_payload(9600, 52000, fins_cmd) == ("fins", "fins.command")

    # FINS UDP response: ICF=0xC0 (response), RSV=0x00, GCT=0x02
    fins_resp = bytes([0xC0, 0x00, 0x02, 0x00, 0x0A, 0x00, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01])
    assert _inspect_industrial_payload(9600, 52000, fins_resp) == ("fins", "fins.response")

    # FINS/TCP magic header "FINS"
    fins_tcp = b"FINS" + b"\x00\x00\x00\x0c\x00\x00\x00\x00\x00\x00\x00\x00"
    assert _inspect_industrial_payload(9600, 52000, fins_tcp) == ("fins", "fins.tcp_frame")

    # Invalid FINS header must not match
    assert _inspect_industrial_payload(9600, 52000, b"\x00\xff\xff\x00" * 3) == (None, None)


def test_mitsubishi_melsec_dpi_signatures():
    # MELSEC MC 3E binary request: subheader 0x50 0x00, network=0x00, pc=0xFF, io=0x03FF, st=0x00, len=12, timer=0x0010, cmd=0x0401
    mc_req = b"\x50\x00\x00\xff\xff\x03\x00\x0c\x00\x10\x00\x01\x04\x00\x00"
    assert _inspect_industrial_payload(5007, 53100, mc_req) == ("melsec", "melsec.mc3e_request")

    # MELSEC MC 3E binary response: subheader 0xD0 0x00
    mc_resp = b"\xd0\x00\x00\xff\xff\x03\x00\x04\x00\x00\x00\x12\x34"
    assert _inspect_industrial_payload(5007, 53100, mc_resp) == ("melsec", "melsec.mc3e_response")

    # Invalid subheader must not match
    assert _inspect_industrial_payload(5007, 53100, b"\x11\x22\x33\x44\x55\x66\x77\x88\x99\xaa\xbb") == (None, None)


def test_melsec_binary_pcap_end_to_end():
    mc_req = b"\x50\x00\x00\xff\xff\x03\x00\x0c\x00\x10\x00\x01\x04\x00\x00"
    pcap = _build_pcap_single_tcp("10.50.0.10", "10.50.0.25", 51500, 5007, mc_req)
    res = parse_pcap_bytes(pcap, sensor_id="cnc-span-01")
    assert len(res["communications"]) == 1
    comm = res["communications"][0]
    assert comm["protocol"] == "melsec"
    assert comm["protocol_confidence"] == "observed"
    assert comm["destination_port"] == 5007
