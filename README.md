# FactoryGuard Lite

**%100 Pasif OT (Operasyonel Teknoloji) Siber Güvenlik, Varlık Görünürlüğü ve Açıklanabilir Risk Yönetim Platformu**

FactoryGuard Lite, üretim tesislerindeki PLC, HMI, SCADA sunucusu, RTU ve endüstriyel switch varlıklarını **saha ağına tek bir aktif tarama paketi göndermeden (`0 Tx Packet Injection`)** yalnızca pasif SPAN / Port Mirroring trafiği, PCAP kayıtları ve Zeek logları üzerinden keşfeden yerel-öncelikli (local-first) bir OT güvenlik platformudur.

---

## Temel Yetenekler

### 1. Pasif Sensör, 7/24 İzleme Servisi & 20 Protokollü Derin Paket Analizi (L7 DPI)
- **7/24 Sürekli Pasif Sensör Servisi (`SensorWatchDaemon`):** `python -m sensor.cli watch` ve Ubuntu Server LTS `systemd` servisi (`deployment/systemd/factoryguard-sensor.service`) ile Zeek log dizinlerini ve PCAP spool klasörünü SHA-256 içerik takibi ve periyodik heartbeat ile kesintisiz izleme.
- **IPv4 + IPv6, TCP Akış Birleştirme & Porttan Bağımsız L7 DPI:** Çok segmentli TCP akışı birleştirme (4 KB pencere), standart dışı portlarda yüksek güvenli imza yakalama ve base64 şişmesi olmayan akışlı ikili yükleme (`POST /api/v1/sensors/{id}/analyze-stream`).
- **Desteklenen Endüstriyel, DCS & IIoT Protokoller (20 Protokol):** `Modbus TCP (:502)`, `Siemens S7comm (:102)`, `IEC 61850 MMS (:102)`, `EtherNet/IP CIP (:44818)`, `OPC UA (:4840)`, `BACnet/IP (:47808)`, `DNP3 (:20000)`, `PROFINET (:34964)`, `IEC 60870-5-104 (:2404)`, `IIoT MQTT (:1883/8883)`, `EtherCAT (:34980)`, `HART-IP (:5094)`, `Omron FINS (:9600)`, `Mitsubishi MELSEC MC-3E (:5007)`, `GE SRTP (:18245)`, `Tridium Niagara Fox (:1911/4911)`, `Beckhoff TwinCAT ADS/AMS (:48898)`, `CODESYS V3 (:11740)`, `Emerson DeltaV DCS (:18507)` ve `Yokogawa CENTUM VP Vnet/IP (:34378)`.
- **Kritik OT Yazma/Durdurma Komutu Tespiti:** Modbus yazma FC'lerine ek olarak `S7comm (write_var, download_block, plc_stop)`, `EtherNet/IP CIP (write_tag, reset)`, `DNP3 (select, operate, direct_operate)`, `IEC-104 (ASDU 45..50)` ve `ADS (write, write_control)` kontrol komutlarının pasif tespiti.
- **IEEE OUI Üretici Çözümleme:** MAC adresinden 35+ OT OEM üreticisi tespiti.
- **Canlı Pasif Paket Akışı & Referans L7 Çözümleyici:** Gerçek oturum sayılarına dayalı `32px` yoğun **Live SPAN Log Table** ve referans L7 çerçeve şablonu inceleyicisi.

### 2. İnteraktif OT Komuta Konsolu & Sıfır-Güven (Zero-Trust) Görselleştirme
- **Genel Bakış & Kanıta Dayalı Telemetri:**
  - Veritabanındaki gerçek L7 oturum hacimlerinden ve baseline onay oranından çizilen **Veri Güdümlü SPAN Oturum Osiloskopu** (`telemetryWaveform.ts`) ve 3 adımlı **İlk Kurulum Sihirbazı (`OnboardingWizard`)**.
  - Holding / çoklu fabrika operasyonları için tesis bazlı güvenlik duruş notu (`A–F`), doğrulama yüzdesi ve sensör sağlığını gösteren **Çok Tesisli (Multi-Site) Fabrika Filo Konsolu** (`GET /api/v1/organizations/{id}/fleet-overview`).
  - **Çok Boyutlu Radyal Güvenlik Kadranı** (`0–100`, `A–F`), hedef duruş eşiği (`85/100`), **What-If skor simülasyonu** ve 4 eksende gerçek etkilenen cihaz oranlarına dayalı tek tıkla iyileştirme.
  - Satır içi cihaz tezgahına (Workbench) sahip **ISA-95 / Purdue Katmanları** ve `1000` kayda kadar sunucu taraflı SQL sayfalamalı **Varlık Envanteri**.
- **React Flow (`@xyflow/react`) Ağ Topolojisi & Blast Radius:**
  - `Purdue L3/IT` → `L2 SCADA/HMI` → `L1/L0 PLC` alt-akış grupları, animasyonlu trafik akışları, **Blast Radius (Etki Alanı)** odaklanma modu ve sağdan kayan inceleme çekmecesi (`SlideOverDrawer`).
  - **Sıfır-Güven (Zero-Trust) Kilitli IEC 62443 Güvenlik Duvarı Kural Üretici:** Onaysız hiçbir akışı beyaz listeye almayan güvenlik kilidiyle yalnızca mühendis onaylı baseline akışlarından **FortiGate (`FortiOS`)**, **Palo Alto (`PAN-OS`)**, **Cisco Industrial ACL** ve **Linux `nftables`** kural çıktısı.
- **CAD Kalitesinde 3B Donanım Dijital İkizleri:** PLC, HMI ve 2U SCADA Sunucusu şasileri.
- **Hızlı Erişim:** Global **`Ctrl+K` Komut Paleti**, Çift Dilli arayüz (**`TR | EN`**) ve **Zinc-950 Karbon Koyu / Açık Mod (`🌙 / ☀️`)**.

### 3. 9 Kurallı Açıklanabilir Risk Motoru, Kurumsal Güvenlik & Uyumluluk
- **9 Deterministik OT Kuralı:** `NEW_ASSET`, `UNKNOWN_OT_ASSET`, `UNEXPECTED_COMMUNICATION`, `UNAPPROVED_REMOTE_PATH`, `KNOWN_VULNERABILITY`, `ASSET_NOT_SEEN`, `PURDUE_VIOLATION (L3→L1)`, `CLEARTEXT_OT_ADMIN (Telnet/FTP/HTTP/SNMP/VNC)` ve `DANGEROUS_OT_COMMAND`.
- **Backend Tabanlı MITRE ATT&CK® for ICS Matrisi** ve **Semantik Sürüm Aralıklı (`<4.5.0`, `>=2.0.0,<2.9.4`, `2.9.*`) CISA KEV / ICS-CERT Kataloğu** (`POST /api/v1/vulnerabilities/seed-kev`).
- **Gerçek Backend Hesaplamalı IEC 62443-3-3 (`FR1–FR7`) Hazırlık Göstergesi**, **PDF / CSV / CEF Dışa Aktarımı** ve **Canlı SIEM İletimi** (`POST /api/v1/reports/push-siem` — RFC 5424 UDP Syslog + CEF & HTTPS Webhook).
- **Kurumsal Sertleştirme:** **RFC 6238 TOTP MFA**, PostgreSQL kalıcı hesap kilitleme, 8 kiracı tablosunda **PostgreSQL Row-Level Security (`RLS`)**, zamanlanmış veri saklama temizliği (`FG_RETENTION_DAYS`) ve `backup_db.ps1` / `restore_db.ps1` yedekleme betikleri.

---

## Hızlı Başlangıç

### 1. Docker Compose ile PostgreSQL & Yığın Başlatma
```powershell
docker compose -f deployment/compose.yaml up -d postgres
```

### 2. Backend (FastAPI + Demo Veri Yükleme)
```powershell
cd backend
..\.venv\Scripts\python -m alembic upgrade head
..\.venv\Scripts\python -m app.cli seed-demo
..\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 3. Frontend (React 19 + Vite 8 + Tailwind CSS v4)
```powershell
cd frontend
npm install
npm run dev
```
- **Web Arayüzü:** `http://localhost:3000`
- **API Sağlık Kontrolü:** `http://127.0.0.1:8000/api/v1/health`
- **Varsayılan Demo Hesabı:** `admin@factoryguard.com` / `FactoryGuard2026!`

---

## Testler ve Derleme

```powershell
# Sensör 7-Protokol L7 DPI testleri (25 test)
.\.venv\Scripts\python -m pytest sensor -q

# Backend entegrasyon testleri
cd backend
..\.venv\Scripts\python -m pytest

# Frontend TypeScript & Production derlemesi
cd ..\frontend
npm run build
```

## Proje Yapısı
- `sensor/` — Pasif Zeek log ve ikili `.pcap/.pcapng` 7-protokol L7 DPI ayrıştırıcı + IEEE OUI çözümleyici
- `backend/` — FastAPI modüler monolith (`auth`, `organizations`, `sites`, `zones`, `assets`, `ingestion`, `risk_engine`, `reports`, `audit`), SQLAlchemy 2, Alembic
- `frontend/` — React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + TanStack Query + React Flow (`@xyflow/react`) + GSAP
- `sample-data/` — Gerçek Modbus PCAP ve çok protokollü OT laboratuvar kayıtları
- `deployment/` — Docker Compose yapılandırması
- `docs/` — Mimari kararlar, güvenlik modeli ve proje durumu
