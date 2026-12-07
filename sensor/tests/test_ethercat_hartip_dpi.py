"""EtherCAT (UDP:34980) ve HART-IP (TCP/UDP:5094) pasif L7 DPI birim testleri."""
from __future__ import annotations

import socket
import struct

from sensor.parsers.pcap_binary import _inspect_industrial_payload, parse_pcap_bytes


def _build_pcap_single_udp(src_ip: str, dst_ip: str, sport: int, dport: int, payload: bytes) -> bytes:
    eth = bytes.fromhex("000105000010") + bytes.fromhex("000105000001") + struct.pack("!H", 0x0800)
    udp_hdr = struct.pack("!HHHH", sport, dport, 8 + len(payload), 0)
    total_len = 20 + len(udp_hdr) + len(payload)
    ip_hdr = struct.pack(
        "!BBHHHBBH4s4s",
        0x45,
        0,
        total_len,
        1,
        0,
        64,
        17,
        0,
        socket.inet_aton(src_ip),
        socket.inet_aton(dst_ip),
    )
    frame = eth + ip_hdr + udp_hdr + payload
    global_hdr = struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1)
    pkt_hdr = struct.pack("<IIII", 1793959200, 0, len(frame), len(frame))
    return global_hdr + pkt_hdr + frame


def test_ethercat_udp_dpi_signatures():
    # EtherCAT Frame Header (2B little-endian): Type=0x1 (bits 12..15), Length=16 (0x0010) -> 0x1010
    ecat_payload = struct.pack("<H", 0x1010) + b"\x04\x01\x00\x00\x00\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00\x00"
    assert _inspect_industrial_payload(34980, 34980, ecat_payload) == ("ethercat", "ethercat.ecat_datagram")

    # Invalid EtherCAT frame type (0x0) must not match
    bad_ecat = struct.pack("<H", 0x0010) + b"\x00" * 16
    assert _inspect_industrial_payload(34980, 34980, bad_ecat) == (None, None)


def test_hartip_dpi_signatures():
    # HART-IP v1 Request (0x00), SessionInitiate (0x00), status=0, seq=1, byte_count=13
    hart_init = struct.pack("!BBBBHH", 1, 0, 0, 0, 1, 13) + b"\x01\x00\x00\x75\x30"
    assert _inspect_industrial_payload(5094, 52100, hart_init) == ("hartip", "hartip.session_initiate")

    # HART-IP v1 Response (0x01), PassThrough (0x03), status=0, seq=2, byte_count=12
    hart_pt = struct.pack("!BBBBHH", 1, 1, 3, 0, 2, 12) + b"\x82\x00\x00\x00"
    assert _inspect_industrial_payload(5094, 52100, hart_pt) == ("hartip", "hartip.pass_through")

    # Wrong version (0x02) must not match
    bad_hart = struct.pack("!BBBBHH", 2, 0, 0, 0, 1, 8)
    assert _inspect_industrial_payload(5094, 52100, bad_hart) == (None, None)


def test_ethercat_udp_binary_pcap_end_to_end():
    ecat_payload = struct.pack("<H", 0x1010) + b"\x04\x01" + b"\x00" * 14
    pcap = _build_pcap_single_udp("10.40.0.5", "10.40.0.20", 34980, 34980, ecat_payload)
    res = parse_pcap_bytes(pcap, sensor_id="motion-span-01")
    assert len(res["communications"]) == 1
    comm = res["communications"][0]
    assert comm["protocol"] == "ethercat"
    assert comm["protocol_confidence"] == "observed"
    assert comm["destination_port"] == 34980
