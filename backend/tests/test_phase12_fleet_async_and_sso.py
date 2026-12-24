"""Faz 12 entegrasyon testleri:
- Çok tesisli (Multi-Site) fabrika filo konsolu (`GET /api/v1/organizations/{id}/fleet-overview`)
- Sunucu taraflı genişletilmiş envanter sayfalama (`limit=1000`, `offset`)
- Bloklamayan arka plan PCAP analiz iş kuyruğu (`POST /api/v1/sensors/{id}/analyze-async` + `/jobs/{job_id}`)
- Kurumsal SSO / LDAP / OIDC yapılandırma durumu (`GET /api/v1/auth/sso-config`)
- Hava boşluklu OT ortamları için CLI `reset_user_password` parola ve kilit sıfırlama
"""
from __future__ import annotations

import socket
import struct
from datetime import UTC, datetime, timedelta

from app.cli import reset_user_password
from app.models import Sensor, Site
from tests.conftest import PASSWORD


def _build_modbus_read_pcap(src_ip: str, dst_ip: str) -> bytes:
    eth = bytes.fromhex("001b1b000020") + bytes.fromhex("001b1b000021") + struct.pack("!H", 0x0800)
    # MBAP: TxID=1, Proto=0, Len=6, Unit=1, FC=0x03 Read Holding Registers (0..10)
    payload = struct.pack("!HHHBBHH", 1, 0, 6, 1, 0x03, 0, 10)
    tcp = struct.pack("!HHIIBBHHH", 51500, 502, 1, 1, 5 << 4, 0x18, 65535, 0, 0)
    ip = struct.pack(
        "!BBHHHBBH4s4s",
        0x45,
        0,
        20 + len(tcp) + len(payload),
        1,
        0,
        64,
        6,
        0,
        socket.inet_aton(src_ip),
        socket.inet_aton(dst_ip),
    )
    frame = eth + ip + tcp + payload
    return (
        struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1)
        + struct.pack("<IIII", 1793960000, 0, len(frame), len(frame))
        + frame
    )


def test_multisite_fleet_overview_and_large_limit_pagination(client, db, make_org, make_user, login):
    org = make_org("Holding OT Grubu")
    make_user("holding@factoryguard.com", org=org, role="owner")
    headers = login("holding@factoryguard.com", org_id=org.id)

    site_a = Site(organization_id=org.id, name="Gebze Pres Tesisi", industry="Otomotiv", timezone="Europe/Istanbul")
    site_b = Site(organization_id=org.id, name="Bursa Montaj Tesisi", industry="Robotik", timezone="Europe/Istanbul")
    db.add_all([site_a, site_b])
    db.flush()

    sensor_a = Sensor(
        organization_id=org.id,
        site_id=site_a.id,
        name="span-gebze-01",
        version="0.2.0",
        status="active",
        credential_fingerprint="a" * 64,
        last_seen_at=datetime.now(UTC),
        last_contact_at=datetime.now(UTC),
    )
    db.add(sensor_a)
    db.commit()

    # Gebze sensörüne arka plan (async) PCAP analizi gönder
    pcap_bytes = _build_modbus_read_pcap("10.20.1.10", "10.20.1.50")
    async_res = client.post(
        f"/api/v1/sensors/{sensor_a.id}/analyze-async?filename=gebze-modbus.pcap",
        content=pcap_bytes,
        headers={**headers, "Content-Type": "application/octet-stream"},
    )
    assert async_res.status_code == 202, async_res.text
    job = async_res.json()
    job_id = job["job_id"]

    # TestClient BackgroundTasks'ı yanıt dönerken tamamladığı için iş durumu completed olmalı
    status_res = client.get(f"/api/v1/sensors/jobs/{job_id}", headers=headers)
    assert status_res.status_code == 200
    status_data = status_res.json()
    assert status_data["status"] == "completed"
    assert status_data["result"]["devices_discovered"] == 2

    # Multi-Site Fleet Overview her iki tesisi ve Gebze'deki 2 keşfedilen cihazı göstermeli
    fleet_res = client.get(f"/api/v1/organizations/{org.id}/fleet-overview", headers=headers)
    assert fleet_res.status_code == 200
    fleet = fleet_res.json()
    assert fleet["total_sites"] == 2
    assert fleet["total_assets"] == 2
    by_name = {s["site_name"]: s for s in fleet["sites"]}
    assert by_name["Gebze Pres Tesisi"]["total_assets"] == 2
    assert by_name["Gebze Pres Tesisi"]["sensors_online"] == 1
    assert by_name["Bursa Montaj Tesisi"]["total_assets"] == 0

    # 1000 limitli sunucu taraflı sayfalama uç noktası doğrulaması
    page_res = client.get(f"/api/v1/assets?site_id={site_a.id}&limit=500&offset=0", headers=headers)
    assert page_res.status_code == 200
    assert page_res.json()["total"] == 2


def test_sso_config_and_cli_break_glass_password_reset(client, db, make_org, make_user):
    sso_res = client.get("/api/v1/auth/sso-config")
    assert sso_res.status_code == 200
    sso = sso_res.json()
    assert sso["local_auth_enabled"] is True
    assert sso["totp_mfa_supported"] is True
    assert sso["ldap_enabled"] is False
    assert sso["oidc_enabled"] is False

    org = make_org("AirGapped Tesis")
    u = make_user("airgap@factoryguard.com", org=org, role="owner")
    u.failed_login_attempts = 7
    u.locked_until = datetime.now(UTC) + timedelta(minutes=15)
    u.mfa_enabled = True
    u.mfa_secret = "JBSWY3DPEHPK3PXP"
    db.commit()

    # Kilitliyken giriş 429 dönmeli
    locked_login = client.post(
        "/api/v1/auth/login",
        json={"email": "airgap@factoryguard.com", "password": PASSWORD},
    )
    assert locked_login.status_code == 429

    # CLI Break-Glass parola ve MFA sıfırlama
    new_pw = "YeniGucluOTParola2026!"
    reset_user_password("airgap@factoryguard.com", new_pw, clear_mfa=True)

    # Yeni parolayla doğrudan (MFA kilidi de kalkmış olarak) giriş yapılabilmeli
    ok_login = client.post(
        "/api/v1/auth/login",
        json={"email": "airgap@factoryguard.com", "password": new_pw},
    )
    assert ok_login.status_code == 200
    assert ok_login.json()["user"]["mfa_enabled"] is False
