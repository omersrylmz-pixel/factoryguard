"""IEC 61850 MMS (TCP:102) ve IIoT MQTT (TCP:1883) pasif L7 DPI birim testleri."""
from __future__ import annotations

import socket
import struct

from sensor.parsers.pcap_binary import _inspect_industrial_payload, parse_pcap_bytes


def _build_pcap_single_tcp(src_ip: str, dst_ip: str, sport: int, dport: int, payload: bytes) -> bytes:
    eth = bytes.fromhex("000f73000010") + bytes.fromhex("000f73000001") + struct.pack("!H", 0x0800)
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


def test_iec61850_mms_dpi_signatures():
    # TPKT(03 00 00 10) + COTP(len=2, F0 80) + MMS Initiate-Request (0xA8 ...)
    mms_init = b"\x03\x00\x00\x10\x02\xf0\x80\xa8\x07\x80\x01\x01\x81\x01\x01\x00"
    assert _inspect_industrial_payload(102, 50100, mms_init) == ("mms", "mms.initiate_request")

    # TPKT + COTP + MMS Confirmed-Response (0xA1 ...)
    mms_resp = b"\x03\x00\x00\x0e\x02\xf0\x80\xa1\x05\x02\x01\x01\xa4\x00"
    assert _inspect_industrial_payload(102, 50100, mms_resp) == ("mms", "mms.confirmed_response")

    # Siemens S7comm (0x32) on port 102 must still resolve to s7comm, not mms
    s7_job = b"\x03\x00\x00\x10\x02\xf0\x80\x32\x01\x00\x00\x00\x01\x00\x02\x00"
    assert _inspect_industrial_payload(102, 50100, s7_job) == ("s7comm", "s7comm.job_request")


def test_iiot_mqtt_dpi_signatures():
    # MQTT v3.1.1 CONNECT packet
    mqtt_connect = b"\x10\x10\x00\x04MQTT\x04\x02\x00\x3c\x00\x04plc1"
    assert _inspect_industrial_payload(1883, 55000, mqtt_connect) == ("mqtt", "mqtt.connect")

    # MQTT CONNACK
    assert _inspect_industrial_payload(1883, 55000, b"\x20\x02\x00\x00") == ("mqtt", "mqtt.connack")

    # MQTT PUBLISH telemetry topic
    mqtt_pub = b"\x30\x14\x00\x0afactory/t124.5C"
    assert _inspect_industrial_payload(1883, 55000, mqtt_pub) == ("mqtt", "mqtt.publish")

    # Non-MQTT garbage on port 1883 must not match
    assert _inspect_industrial_payload(1883, 55000, b"\xff\x00\x00\x00") == (None, None)


def test_mqtt_end_to_end_binary_pcap():
    pcap = _build_pcap_single_tcp(
        src_ip="10.30.0.15",
        dst_ip="10.30.0.2",
        sport=49800,
        dport=1883,
        payload=b"\x10\x10\x00\x04MQTT\x04\x02\x00\x3c\x00\x04plc1",
    )
    res = parse_pcap_bytes(pcap, sensor_id="iiot-span-01")
    assert len(res["communications"]) == 1
    assert res["communications"][0]["protocol"] == "mqtt"
    assert res["communications"][0]["protocol_confidence"] == "observed"
