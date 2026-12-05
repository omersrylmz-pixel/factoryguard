"""Kanıta dayalı pasif cihaz sınıflandırma, Purdue katmanı ve MAC OUI birim testleri."""
from __future__ import annotations

from app.modules.discovery.classifier import (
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
    assert infer_purdue_level(asset_type="server", observed_protocols=["https"], ip_address="1.1.1.1").startswith("L4/L5")
