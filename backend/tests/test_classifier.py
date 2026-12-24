"""Kanıta dayalı pasif cihaz sınıflandırma, Purdue katmanı ve MAC OUI birim testleri."""
from __future__ import annotations

from app.modules.discovery.classifier import (
    infer_from_evidence,
    infer_purdue_level,
    is_external_unicast_ip,
    lookup_mac_oui_vendor,
)


def test_lookup_mac_oui_formats():
    assert lookup_mac_oui_vendor("00:1B:1B:44:55:66") == "Siemens AG"
    assert lookup_mac_oui_vendor("00-0f-73-aa-bb-cc") == "ABB Automation"
    assert lookup_mac_oui_vendor("0000.0a11.2233") == "Omron Corporation"
    assert lookup_mac_oui_vendor("00:08:72:01:02:03") == "Pilz GmbH (Safety PLC)"
    assert lookup_mac_oui_vendor("00:0e:f0:aa:bb:cc") == "Festo SE"
    assert lookup_mac_oui_vendor("00:0c:0b:12:34:56") == "KUKA Roboter GmbH"
    assert lookup_mac_oui_vendor("00:0d:71:11:22:33") == "FANUC Corporation"
    assert lookup_mac_oui_vendor("00:e0:91:44:55:66") == "Yaskawa Electric Corporation"
    assert lookup_mac_oui_vendor("00:10:8d:aa:bb:cc") == "Johnson Controls (BMS)"
    assert lookup_mac_oui_vendor("00:01:fc:12:34:56") == "Keyence Corporation"
    assert lookup_mac_oui_vendor("00-01-05-aa-bb-cc") == "Beckhoff Automation"
    assert lookup_mac_oui_vendor("00:00:a7:11:22:33") == "Emerson Process Management (DeltaV)"
    assert lookup_mac_oui_vendor("00:20:38:44:55:66") == "Emerson Process Management (DeltaV)"
    assert lookup_mac_oui_vendor("00:00:64:aa:bb:cc") == "Yokogawa Electric"
    assert lookup_mac_oui_vendor("de:ad:be:ef:00:01") is None
    assert lookup_mac_oui_vendor("") is None
    assert lookup_mac_oui_vendor(None) is None


def test_external_ip_detection():
    assert is_external_unicast_ip("8.8.8.8") is True
    assert is_external_unicast_ip("10.0.0.57") is False
    assert is_external_unicast_ip("192.168.10.20") is False
    assert is_external_unicast_ip("172.16.5.10") is False
    assert is_external_unicast_ip("127.0.0.1") is False
    assert is_external_unicast_ip("224.0.0.251") is False
    assert is_external_unicast_ip("not-an-ip") is False


def test_purdue_level_classification():
    assert infer_purdue_level(asset_type="plc", observed_protocols=["modbus"], ip_address="10.0.0.8").startswith("L1")
    assert infer_purdue_level(asset_type="hmi", observed_protocols=["opcua"], ip_address="10.0.0.57").startswith("L2")
    assert infer_purdue_level(asset_type="network_device", observed_protocols=[], ip_address="10.0.0.1").startswith("L3")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["s7comm"], ip_address="10.0.0.99").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["iec104"], ip_address="10.20.1.50").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["mms"], ip_address="10.20.1.51").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["mqtt"], ip_address="10.30.0.15").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["ethercat"], ip_address="10.40.0.5").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["hartip"], ip_address="10.40.0.6").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["fins"], ip_address="10.50.0.10").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["melsec"], ip_address="10.50.0.25").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["srtp"], ip_address="10.60.0.10").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["fox"], ip_address="10.60.0.12").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["ads"], ip_address="10.70.0.20").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["codesys"], ip_address="10.70.0.30").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["deltav"], ip_address="10.80.1.20").startswith("L1/L2")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["vnetip"], ip_address="10.85.2.30").startswith("L1/L2")
    # Port-hint-only evidence ("ads?", "deltav?") must not elevate the asset to an OT control layer
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["ads?"], ip_address="10.70.0.21").startswith("Belirsiz")
    assert infer_purdue_level(asset_type="unknown_device", observed_protocols=["deltav?"], ip_address="10.80.1.21").startswith("Belirsiz")
    assert infer_purdue_level(asset_type="server", observed_protocols=["https"], ip_address="1.1.1.1").startswith("L4/L5")


def test_hostname_pattern_matrix():
    cases = [
        ("hmi-line2", "hmi"),
        ("scada-hist-01", "scada_server"),
        ("ews-eng-01", "engineering_workstation"),
        ("sw-core-plant", "network_device"),
        ("ipc-vision-03", "industrial_pc"),
    ]
    for hostname, expected_type in cases:
        res = infer_from_evidence(
            current_type="unknown_device",
            type_verified=False,
            vendor=None,
            hostname=hostname,
            observed_protocols=[],
            base_confidence=0.2,
        )
        assert res.inferred_type == expected_type
        assert res.confidence >= 0.65


def test_infer_from_evidence_no_guessing_and_verified_override():
    bare = infer_from_evidence(
        current_type="unknown_device",
        type_verified=False,
        vendor=None,
        hostname=None,
        observed_protocols=[],
        base_confidence=0.2,
    )
    assert bare.inferred_type == "unknown_device"
    assert bare.classification_label == "Bilinmeyen cihaz"
    assert bare.vendor_status_label == "Üretici bilgisi doğrulanmadı"

    inferred = infer_from_evidence(
        current_type="unknown_device",
        type_verified=False,
        vendor=None,
        hostname="plc-substation-01",
        observed_protocols=["mms"],
        base_confidence=0.3,
        mac_address="00:0f:73:11:22:33",
    )
    assert inferred.inferred_type == "plc"
    assert inferred.confidence >= 0.65
    assert any("ABB Automation" in r for r in inferred.reasons)

    verified = infer_from_evidence(
        current_type="plc",
        type_verified=True,
        vendor_verified=True,
        vendor="Siemens AG",
        hostname="plc-press-01",
        observed_protocols=["s7comm"],
        base_confidence=0.5,
    )
    assert verified.confidence == 1.0
    assert "(Doğrulandı)" in verified.classification_label
    assert verified.vendor_status_label == "Siemens AG"
