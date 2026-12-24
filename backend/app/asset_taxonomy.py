"""Canonical device codes and their compatibility projection to the original asset_type."""
from __future__ import annotations

import re
from typing import NamedTuple


class DeviceKind(NamedTuple):
    category: str
    legacy_type: str
    tr: str
    en: str


DEVICE_TYPES = {
    "plc": DeviceKind("control", "plc", "PLC", "PLC"),
    "rtu": DeviceKind("control", "unknown_device", "Uzak terminal birimi (RTU)", "Remote terminal unit (RTU)"),
    "dcs_controller": DeviceKind("control", "unknown_device", "DCS denetleyicisi", "DCS controller"),
    "robot_controller": DeviceKind("control", "unknown_device", "Robot kontrolörü", "Robot controller"),
    "remote_io": DeviceKind("control", "unknown_device", "Uzak G/Ç", "Remote I/O"),
    "hmi": DeviceKind("supervisory", "hmi", "Operatör paneli (HMI)", "Operator panel (HMI)"),
    "scada_server": DeviceKind("supervisory", "scada_server", "SCADA sunucusu", "SCADA server"),
    "engineering_workstation": DeviceKind("supervisory", "engineering_workstation", "Mühendislik istasyonu", "Engineering workstation"),
    "industrial_pc": DeviceKind("supervisory", "industrial_pc", "Endüstriyel PC", "Industrial PC"),
    "historian": DeviceKind("supervisory", "server", "Proses veri arşivleyicisi", "Process historian"),
    "industrial_switch": DeviceKind("network", "network_device", "Endüstriyel ağ anahtarı", "Industrial switch"),
    "router": DeviceKind("network", "network_device", "Yönlendirici", "Router"),
    "firewall": DeviceKind("network", "network_device", "Güvenlik duvarı", "Firewall"),
    "industrial_gateway": DeviceKind("network", "network_device", "Endüstriyel ağ geçidi", "Industrial gateway"),
    "wireless_access_point": DeviceKind("network", "network_device", "Kablosuz erişim noktası", "Wireless access point"),
    "vfd": DeviceKind("field", "unknown_device", "Değişken frekans sürücüsü", "Variable frequency drive"),
    "networked_sensor": DeviceKind("field", "unknown_device", "Ağ bağlantılı sensör", "Networked sensor"),
    "industrial_camera": DeviceKind("field", "unknown_device", "Endüstriyel kamera", "Industrial camera"),
    "energy_meter": DeviceKind("field", "unknown_device", "Enerji sayacı", "Energy meter"),
    "computer": DeviceKind("generic", "computer", "Bilgisayar", "Computer"),
    "server": DeviceKind("generic", "server", "Sunucu", "Server"),
    "network_device": DeviceKind("generic", "network_device", "Ağ cihazı", "Network device"),
    "unknown_device": DeviceKind("generic", "unknown_device", "Bilinmeyen cihaz", "Unknown device"),
}

FORM_FACTORS = ("modular", "compact", "rack", "panel", "din_rail", "desktop", "embedded", "virtual")
INDUSTRIES = ("textile", "water_wastewater", "food_beverage", "automotive", "energy", "manufacturing", "logistics", "other")
IDENTITY_FIELDS = ("device_type", "form_factor", "vendor", "model_family", "model", "firmware_version")
CONTEXT_FIELDS = ("functional_role", "production_line", "process_description", "installation_location")
INTELLIGENCE_FIELDS = (*IDENTITY_FIELDS, *CONTEXT_FIELDS)

# Specific hostname tokens are candidates. General and conflicting names stay ambiguous.
HOSTNAME_KINDS = {
    "plc": "plc", "rtu": "rtu", "hmi": "hmi", "scada": "scada_server",
    "hist": "historian", "historian": "historian", "ipc": "industrial_pc",
    "ews": "engineering_workstation", "workstation": "engineering_workstation",
    "sw": "industrial_switch", "switch": "industrial_switch", "router": "router",
    "fw": "firewall", "firewall": "firewall", "gw": "industrial_gateway", "gateway": "industrial_gateway",
    "srv": "server", "server": "server",
}


def hostname_device_type(hostname: str | None) -> str | None:
    tokens = re.split(r"[-_.]+", (hostname or "").lower(), maxsplit=8)
    candidates = {HOSTNAME_KINDS[token] for part in tokens if (token := part.rstrip("0123456789")) in HOSTNAME_KINDS}
    return next(iter(candidates)) if len(candidates) == 1 else None
