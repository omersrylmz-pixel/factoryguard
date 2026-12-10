# FactoryGuard Lite

**%100 Pasif OT (Operasyonel Teknoloji) Siber Güvenlik, Varlık Görünürlüğü ve Açıklanabilir Risk Yönetim Platformu**

FactoryGuard Lite, üretim tesislerindeki PLC, HMI, SCADA sunucusu, RTU ve endüstriyel switch varlıklarını **saha ağına tek bir aktif tarama paketi göndermeden (`0 Tx Packet Injection`)** yalnızca pasif SPAN / Port Mirroring trafiği, PCAP kayıtları ve Zeek logları üzerinden keşfeden yerel-öncelikli (local-first) bir OT güvenlik platformudur.

---

## Temel Yetenekler

### 1. Pasif Sensör & 18 Protokollü Derin Paket Analizi (L7 DPI)
- **Desteklenen Endüstriyel & IIoT Protokoller:** `Modbus TCP (:502)`, `Siemens S7comm (:102)`, `IEC 61850 MMS (:102)`, `EtherNet/IP CIP (:44818)`, `OPC UA (:4840)`, `BACnet/IP (:47808)`, `DNP3 (:20000)`, `PROFINET (:34964)`, `IEC 60870-5-104 (:2404)`, `IIoT MQTT (:1883/8883)`, `EtherCAT (:34980)`, `HART-IP (:5094)`, `Omron FINS (:9600)`, `Mitsubishi MELSEC MC-3E (:5007)`, `GE SRTP (:18245)`, `Tridium Niagara Fox (:1911/4911)`, `Beckhoff TwinCAT ADS/AMS (:48898)` ve `CODESYS V3 (:11740)`.
- **IEEE OUI Üretici Çözümleme:** MAC adresinden Siemens, Rockwell / Allen-Bradley, Schneider Electric, ABB, Beckhoff, Omron, Mitsubishi, Yokogawa, Honeywell, KUKA, FANUC, Yaskawa, Tridium, Johnson Controls, Keyence, Pilz, Festo, Moxa vb. donanım üreticisi tespiti.
- **Canlı Pasif Paket Akışı & L7 Hex/ASCII Çözümleyici:** `32px` yoğun **Live SPAN Log Table** (Pause/Resume, IP/Port araması, 18 protokol filtresi, JSON anlık görüntü indirme) ve tek tıkla kopyalanabilen Wireshark tarzı L7 Hex/ASCII paket inceleyici.

### 2. İnteraktif OT Komuta Konsolu & Görselleştirme
- **Genel Bakış & Aksiyon Alınabilir Grafikler:**
  - Tıklanabilir **SPAN Telemetri Osiloskopu** & 7 protokol spektrum kumandası.
  - **Çok Boyutlu Radyal Güvenlik Kadranı** (`0–100`, `A–F`), sektör kıyaslaması, **What-If skor simülasyonu** ve 4 eksende tek tıkla iyileştirme (*Cihaz Doğrulama, Baseline Kilitleme, CVE Çözümü, RDP/SSH İzolasyonu*).
  - Satır içi cihaz tezgahına (Workbench) sahip **ISA-95 / Purdue Katmanları** ve **Donanım Üreticisi** çubukları.
- **React Flow (`@xyflow/react`) Ağ Topolojisi & Blast Radius:**
  - `Purdue L3/IT` → `L2 SCADA/HMI` → `L1/L0 PLC` alt-akış grupları, animasyonlu trafik akışları, **Blast Radius (Etki Alanı)** odaklanma modu ve sağdan kayan inceleme çekmecesi (`SlideOverDrawer`).
  - **IEC 62443 Otomatik Güvenlik Duvarı & Conduit Kural Üretici:** Onaylı baseline akışlarından **FortiGate (`FortiOS`)**, **Palo Alto (`PAN-OS`)**, **Cisco Industrial ACL** ve **Linux `nftables`** kural çıktısı.
- **CAD Kalitesinde 3B Donanım Dijital İkizleri:** PLC (DIN rayı, OLED ekran, RUN/STOP anahtarı, RJ45 portlar), HMI (P&ID tank/pompa şeması) ve 2U SCADA Sunucusu şasileri.
- **Hızlı Erişim:** Global **`Ctrl+K` Komut Paleti**, Çift Dilli arayüz (**`TR | EN`**) ve **Zinc-950 Karbon Koyu / Açık Mod (`🌙 / ☀️`)**.

### 3. Açıklanabilir Risk Motoru, MITRE ATT&CK® ICS & Uyumluluk
- **6 Deterministik OT Kuralı:** `NEW_ASSET`, `UNKNOWN_OT_ASSET`, `UNEXPECTED_COMMUNICATION`, `UNAPPROVED_REMOTE_PATH`, `KNOWN_VULNERABILITY`, `ASSET_NOT_SEEN`.
- **İnteraktif MITRE ATT&CK® for ICS Matrisi** (`TA0108`, `TA0102`, `TA0100`, `TA0109`, `TA0106`, `TA0107`) ve **ICS-CERT / CVE Firmware Eşleştirme Kataloğu**.
- **IEC 62443-3-3 (`FR1–FR7`) Uyumluluk Matrisi**, **PDF / CSV / Yazdırılabilir Yönetici Özeti** ve kurumsal SIEM sistemleri için **ArcSight CEF** dışa aktarımı.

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
