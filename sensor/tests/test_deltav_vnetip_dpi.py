"""Emerson DeltaV DCS (UDP:18507) ve Yokogawa CENTUM VP Vnet/IP (UDP:34378) pasif L7 DPI testleri."""
from __future__ import annotations

import struct

from sensor.parsers.pcap_binary import _pack_ethernet_ipv4_frame, parse_pcap_bytes


def _wrap_pcap(frames: list[bytes]) -> bytes:
    ghdr = struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1)
    out = [ghdr]
    for i, f in enumerate(frames):
        out.append(struct.pack("<IIII", 1794000000 + i, 0, len(f), len(f)))
        out.append(f)
    return b"".join(out)


def test_emerson_deltav_dcs_l7_and_control_write_dpi():
    # Emerson DeltaV header: 0xFACE magic + msg_type (0x0002 = controller_write, 0x0001 = status_poll) + seq + payload
    write_payload = struct.pack("!HHII", 0xFACE, 0x0002, 101, 16) + b"\x00" * 8
    frame = _pack_ethernet_ipv4_frame(
        src_mac="00:00:a7:11:22:10",
        dst_mac="00:20:38:11:22:20",
        src_ip="10.80.1.10",
        dst_ip="10.80.1.20",
        sport=54100,
        dport=18507,
        transport="udp",
        payload=write_payload,
    )
    bundle = parse_pcap_bytes(_wrap_pcap([frame]), "snr-dcs-1")
    assert len(bundle["communications"]) == 1
    comm = bundle["communications"][0]
    assert comm["protocol"] == "deltav"
    assert comm["protocol_confidence"] == "observed"

    by_ip = {o["device"]["ip"]: o["evidence"] for o in bundle["observations"]}
    assert "deltav" in by_ip["10.80.1.20"]["observed_protocols"]
    assert "deltav.control_write" in by_ip["10.80.1.20"]["ot_write_commands"]
    assert "10.80.1.10" in by_ip["10.80.1.20"]["ot_write_sources"]


def test_yokogawa_vnetip_dcs_l7_and_port_hint_fallback():
    # Yokogawa Vnet/IP: ASCII "VNIP" (0x564E4950) + version 0x01 + frame_type (0x01 = cyclic_data)
    vnip_payload = b"VNIP" + bytes([0x01, 0x01, 0x00, 0x10]) + b"\x00" * 8
    f_valid = _pack_ethernet_ipv4_frame(
        src_mac="00:00:64:aa:bb:01",
        dst_mac="00:00:64:aa:bb:02",
        src_ip="10.85.2.10",
        dst_ip="10.85.2.30",
        sport=55100,
        dport=34378,
        transport="udp",
        payload=vnip_payload,
    )
    # Port-only opaque UDP frame on 18507 must remain port_hint ("deltav?"), never observed
    f_hint = _pack_ethernet_ipv4_frame(
        src_mac="00:00:a7:11:22:33",
        dst_mac="00:20:38:11:22:44",
        src_ip="10.80.9.1",
        dst_ip="10.80.9.2",
        sport=55101,
        dport=18507,
        transport="udp",
        payload=b"\x99\x88\x77\x66",
    )
    bundle = parse_pcap_bytes(_wrap_pcap([f_valid, f_hint]), "snr-dcs-2")
    comms = {c["destination_ip"]: c for c in bundle["communications"]}
    assert comms["10.85.2.30"]["protocol"] == "vnetip"
    assert comms["10.85.2.30"]["protocol_confidence"] == "observed"
    assert comms["10.80.9.2"]["protocol"] == "deltav?"
    assert comms["10.80.9.2"]["protocol_confidence"] == "port_hint"
