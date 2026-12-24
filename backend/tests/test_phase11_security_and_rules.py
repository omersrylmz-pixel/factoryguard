"""Faz 11 entegrasyon ve güvenlik testleri:
- Kalıcı PostgreSQL giriş kilidi (bellek sıfırlansa bile korunur)
- RFC 6238 TOTP MFA kurulum, doğrulama, giriş ve devre dışı bırakma
- 9 kurallı risk motoru (PURDUE_VIOLATION, CLEARTEXT_OT_ADMIN, DANGEROUS_OT_COMMAND) + akışlı PCAP yükleme
- Semantik CVE sürüm aralığı + CISA KEV beslemesi
- Veri saklama (retention) temizliği ve canlı UDP Syslog CEF aktarımı
- Gerçek veritabanı oranlarına dayalı IEC 62443 FR1–FR7 hazırlık hesaplaması
"""
from __future__ import annotations

import socket
import struct
from datetime import UTC, datetime, timedelta

from app.models import AssetObservation
from app.modules.auth.service import throttle
from app.modules.auth.totp import totp_code
from app.modules.vulnerabilities.version_match import matches_firmware_version
from tests.conftest import PASSWORD, live_payload


def _build_s7_stop_pcap(src_ip: str, dst_ip: str) -> bytes:
    eth = bytes.fromhex("001b1b000010") + bytes.fromhex("001b1b000001") + struct.pack("!H", 0x0800)
    payload = b"\x03\x00\x00\x16\x02\xf0\x80\x32\x01\x00\x00\x00\x01\x00\x05\x00\x00\x29\x00\x00\x00\x00"
    tcp = struct.pack("!HHIIBBHHH", 52000, 102, 1, 1, 5 << 4, 0x18, 65535, 0, 0)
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
        + struct.pack("<IIII", 1793959200, 0, len(frame), len(frame))
        + frame
    )


def test_firmware_version_range_matcher():
    assert matches_firmware_version("4.4.1", "<4.5.0") is True
    assert matches_firmware_version("v4.5.0", "<4.5.0") is False
    assert matches_firmware_version("2.8.3", ">=2.0.0,<2.9.4") is True
    assert matches_firmware_version("1.9.9", ">=2.0.0,<2.9.4") is False
    assert matches_firmware_version("2.9.7", "2.9.*") is True
    assert matches_firmware_version("2.10.0", "2.9.x") is False
    assert matches_firmware_version("17.0.0", "17.0.0") is True


def test_persistent_db_lockout_and_totp_mfa_flow(client, make_org, make_user):
    org = make_org("Kilit & MFA Fabrika")
    make_user("secops@factoryguard.com", org=org, role="owner")

    # 1. 5 hatalı giriş yap -> bellek içi throttle'ı temizlesek bile DB kilidi 429 döndürmeli
    for _ in range(5):
        r = client.post("/api/v1/auth/login", json={"email": "secops@factoryguard.com", "password": "wrong"})
        assert r.status_code == 401
    throttle.reset()
    locked_resp = client.post("/api/v1/auth/login", json={"email": "secops@factoryguard.com", "password": PASSWORD})
    assert locked_resp.status_code == 429

    # 2. Yeni kullanıcıda TOTP MFA kurulum ve zorunlu doğrulama akışı
    make_user("mfa-admin@factoryguard.com", org=org, role="admin")
    h = {"Authorization": f"Bearer {client.post('/api/v1/auth/login', json={'email': 'mfa-admin@factoryguard.com', 'password': PASSWORD}).json()['access_token']}"}

    setup = client.post("/api/v1/auth/mfa/setup", headers=h)
    assert setup.status_code == 200
    secret = setup.json()["secret"]
    assert "otpauth://totp/" in setup.json()["otpauth_uri"]

    enable = client.post("/api/v1/auth/mfa/enable", headers=h, json={"code": totp_code(secret)})
    assert enable.status_code == 200
    assert enable.json()["mfa_enabled"] is True

    # Kodsuz giriş reddedilmeli
    no_code = client.post("/api/v1/auth/login", json={"email": "mfa-admin@factoryguard.com", "password": PASSWORD})
    assert no_code.status_code == 401

    # Geçerli RFC 6238 TOTP koduyla giriş başarılı olmalı
    with_code = client.post(
        "/api/v1/auth/login",
        json={"email": "mfa-admin@factoryguard.com", "password": PASSWORD, "totp_code": totp_code(secret)},
    )
    assert with_code.status_code == 200

    # Devre dışı bırakma
    dis = client.post("/api/v1/auth/mfa/disable", headers=h, json={"code": totp_code(secret)})
    assert dis.status_code == 200 and dis.json()["mfa_enabled"] is False


def test_nine_rules_stream_upload_kev_retention_and_syslog_push(client, make_org, make_user, login, db):
    org = make_org("Faz11 Otomotiv A.S.")
    make_user("owner@factoryguard.com", org=org, role="owner")
    h = login("owner@factoryguard.com", org_id=org.id)

    site = client.post("/api/v1/sites", headers=h, json={"name": "Bursa Tesis", "timezone": "Europe/Istanbul"}).json()
    enroll = client.post(
        "/api/v1/sensors/enroll",
        headers=h,
        json={"site_id": site["id"], "name": "span-bursa-01", "version": "0.2.0", "source_profile": "live_zeek"},
    ).json()
    sensor_id = enroll["id"]
    s_headers = {"X-Sensor-Token": enroll["sensor_token"]}

    # 1. Akışlı ikili PCAP yükleme ile S7comm PLC STOP komutu -> DANGEROUS_OT_COMMAND tetiklenmeli
    stream_res = client.post(
        f"/api/v1/sensors/{sensor_id}/analyze-stream?filename=s7-stop.pcap",
        headers={**h, "Content-Type": "application/octet-stream"},
        content=_build_s7_stop_pcap("10.0.0.90", "10.0.0.10"),
    )
    assert stream_res.status_code == 200, stream_res.text

    # 2. L3 sunucu (10.0.0.90) -> L1 PLC (10.0.0.10) Telnet:23 -> PURDUE_VIOLATION ve CLEARTEXT_OT_ADMIN
    assets = client.get("/api/v1/assets", headers=h).json()["items"]
    by_ip = {a["ip_address"]: a for a in assets}
    client.patch(
        f"/api/v1/assets/{by_ip['10.0.0.90']['id']}",
        headers=h,
        json={"asset_type": "server", "is_verified": True},
    )
    client.patch(
        f"/api/v1/assets/{by_ip['10.0.0.10']['id']}",
        headers=h,
        json={
            "asset_type": "plc",
            "vendor": "Fixture Lab",
            "model": "Range Controller",
            "firmware_version": "4.2.1",
            "is_verified": True,
            "verify_fields": ["vendor", "model", "firmware_version"],
        },
    )
    event = datetime.now(UTC)
    admitted = client.post(
        "/api/v1/ingest/batches",
        headers=s_headers,
        json=live_payload({
            "communications": [
                {
                    "sensor_id": "span-bursa-01",
                    "source": "zeek",
                    "source_ip": "10.0.0.90",
                    "destination_ip": "10.0.0.10",
                    "transport": "tcp",
                    "protocol": "telnet",
                    "protocol_confidence": "observed",
                    "destination_port": 23,
                    "connection_count": 3,
                    "first_seen_at": (event - timedelta(seconds=10)).isoformat(),
                    "last_seen_at": event.isoformat(),
                }
            ]
        }),
    )
    assert admitted.status_code == 200, admitted.text

    # 3. Yerel KEV yükleme ve bağımsız sentetik sürüm aralığı eşleşmesi
    kev = client.post("/api/v1/vulnerabilities/seed-kev", headers=h)
    assert kev.status_code == 200 and kev.json()["inserted"] >= 6
    assert client.post("/api/v1/vulnerabilities/catalog", headers=h, json={
        "cve_id": "FG-TEST-RANGE", "vendor": "Fixture Lab", "product": "Range Controller",
        "version_exact": ">=4.0,<4.5.0", "cvss": 6.0, "description": "Sentetik sürüm aralığı fixture kaydı.",
    }).status_code == 201

    risks = client.get("/api/v1/risks?limit=200", headers=h).json()["items"]
    rule_keys = {r["rule_key"] for r in risks}
    assert {"DANGEROUS_OT_COMMAND", "PURDUE_VIOLATION", "CLEARTEXT_OT_ADMIN", "KNOWN_VULNERABILITY"} <= rule_keys

    # 4. IEC 62443 FR1–FR7 tüm 7 gereksinim raporda dönmeli
    summary = client.get("/api/v1/reports/summary", headers=h).json()
    assert len(summary["iec62443"]["requirements"]) == 7

    # 5. Canlı UDP Syslog CEF gönderimi gerçek yerel UDP soketine ulaşmalı
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp_srv:
        udp_srv.bind(("127.0.0.1", 0))
        udp_srv.settimeout(2.0)
        port = udp_srv.getsockname()[1]
        push = client.post(
            "/api/v1/reports/push-siem",
            headers=h,
            json={"mode": "udp_syslog", "syslog_host": "127.0.0.1", "syslog_port": port},
        )
        assert push.status_code == 200 and push.json()["events_pushed"] >= 4
        pkt, _ = udp_srv.recvfrom(4096)
        assert b"CEF:0|FactoryGuard|Lite|" in pkt

    # 6. Saklama (retention) temizliği: 120 günlük eski gözlemi silmeli
    old_obs = db.scalar(select_obs := AssetObservation.__table__.select().limit(1))
    assert old_obs is not None
    db.query(AssetObservation).update({"observed_at": datetime.now(UTC) - timedelta(days=120)})
    db.commit()
    maint = client.post(f"/api/v1/organizations/{org.id}/maintenance/run", headers=h, json={"retention_days": 90})
    assert maint.status_code == 200
    assert maint.json()["observations_purged"] >= 1
