# PROJECT STATUS

**Güncel aşama:** Aşama 6 + Faz 1–13 (20 Protokollü PLC/DCS/IIoT Pasif L7 DPI, Multi-Site Filo Konsolu, Async Kuyruk & 0-Tx Saha Cihazı) ✅ TAMAMLANDI · Son güncelleme: 2026-12-13

## Ortam
| Bileşen | Sürüm / durum |
|---|---|
| Windows 11 Pro + WSL2 | Ubuntu-24.04, Docker Engine 29.9.3, Compose v5.7.0 ✅ |
| Zeek | `zeek/zeek:latest` → 9.0.1 ✅ |
| PostgreSQL | `postgres:16` → 16.15, healthy (`127.0.0.1:5432`) ✅ |
| Backend | Python 3.13, FastAPI 0.162, SQLAlchemy 2.1, Alembic 1.20, Argon2-cffi (`127.0.0.1:8000`) ✅ |
| Frontend | React 19, TypeScript, Vite 8 (Rolldown), Tailwind CSS v4, `@xyflow/react`, TanStack Query 5 (`127.0.0.1:3000`) ✅ |

## Aşama 6 başarı kriteri — karşılandı
Gerçek Zeek 9.0.1 PCAP çıktısından (`MODBUS-TestDataPart1.pcap`) başlayıp sensör normalizer, 7 protokollü pasif L7 DPI ayrıştırıcısı, HTTP exporter, PostgreSQL ingestion, kanıta dayalı cihaz envanteri, React Flow topoloji grafiği, 6 kurallı açıklanabilir risk motoru, MITRE ATT&CK® for ICS matrisi, IEC 62443 uyumluluk karnesi ve CSV/PDF/SIEM CEF raporlamaya kadar tüm akış uçtan uca otomatik testlerle doğrulandı.

## Tamamlananlar (Aşama 0 – Faz 7)
- **Aşama 0–6 (Çekirdek Platform):** Zeek JSON/TSV parser, normalizer, FastAPI modüler monolith (`auth`, `organizations`, `sites`, `zones`, `audit`), Argon2id + refresh rotasyonu, sensör kimlik doğrulama & ingestion, kanıta dayalı cihaz sınıflandırma, 6 kurallı açıklanabilir risk motoru, PDF 1.4 / CSV / SIEM CEF raporlama ve RBAC/tenant/performans sertleştirme testleri (`backend/tests/test_hardening.py`).
- **Faz 1–5 (7 Protokollü Pasif L7 DPI & Purdue):**
  - Web üzerinden `.pcap`/`.pcapng`/`.log` yükleme ve anında analiz (`POST /api/v1/sensors/{id}/analyze-upload`).
  - `Modbus TCP`, `S7comm`, `EtherNet/IP CIP`, `OPC UA`, `BACnet/IP`, `DNP3` ve `PROFINET` L7 imza çözümleme + IEEE MAC OUI üretici sözlüğü.
  - ISA-95 / **Purdue Referans Modeli** (`L1`, `L2`, `L3`, `L4/L5`) sınıflandırması, Dış Ağ tespiti, toplu cihaz doğrulama ve iletişim baseline kilitleme.
- **Faz 6 (SOC Kontrol Odası UI/UX Modernizasyonu):**
  - Zinc-950 Karbon Koyu/Açık tema (`@custom-variant dark`), `Plus Jakarta Sans` / `Space Grotesk` / `JetBrains Mono` (`tabular-nums`) tipografi, özel açılır menüler (`Select`), `SlideOverDrawer` ve tek tıkla panoya kopyalama (`CopyButton`).
  - **React Flow (`@xyflow/react`) Topoloji & Blast Radius:** Purdue katmanlı alt-akış şeritleri, animasyonlu trafik hatları, odaklanma modu ve **IEC 62443 Otomatik Güvenlik Duvarı Kural Üreticisi** (`FortiGate`, `Palo Alto`, `Cisco ACL`, `nftables`).
  - **`Ctrl+K` Komut Paleti (`CommandPalette`):** IP/MAC/cihaz/risk araması, derin bağlantı (`/risks?id=...`) ve tek tıkla 7 protokollü DPI tetikleme.
  - **Yoğun Live SPAN Log Tablosu & L7 Hex/ASCII Çözümleyici:** `SensorsPage` üzerinde kompakt PCAP araç çubuğu ve durdurulabilir 32px canlı paket akışı.
  - **Kurumsal Görselleştirmeler:** CAD donanım ikizleri (`DeviceHardwareChassisCard`), **MITRE ATT&CK® for ICS** taktiksel matrisi ve **IEC 62443-3-3 FR1–FR7** uyumluluk matrisi + yatay A4 `@media print` baskı stili.
- **Faz 7 (Aksiyon Alınabilir Grafikler & Performans Optimizasyonu):**
  - Dashboard üzerindeki 4 görsel panelin tamamı interaktif hale getirildi: tıklanabilir SPAN osiloskopu, **What-If skor simülasyonlu** radyal güvenlik kadranı ve tek tıkla iyileştirme aksiyonları, Purdue/Üretici cihaz tezgahı ve protokol halka grafiği aksiyonları.
  - Rota bazlı `React.lazy` yükleme ve Vite 8 Rolldown vendor kod bölme (`vendor-react`, `vendor-query`, `vendor-xyflow`, `vendor-motion`) ile ana paket boyutu `928 kB` → `64 kB`'ye düşürüldü.
- **Faz 8 (10 Protokollü Enerji/IIoT DPI, Denetim Dışa Aktarımları & CI):**
  - `IEC 60870-5-104 (TCP:2404)`, `IEC 61850 MMS (TCP:102)` ve `IIoT MQTT (TCP:1883/8883)` pasif L7 DPI ayrıştırıcıları, genişletilmiş 30+ OT OEM MAC OUI sözlüğü ve canlı SPAN IP/Port araması.
  - Tek tıkla IEC 62443 uyumluluk matrisi CSV dışa aktarımı, filtrelenmiş OT varlık envanteri JSON dışa aktarımı, firewall konfigürasyon dosyası indirme ve `.github/workflows/ci.yml` otomatik CI hattı.
- **Faz 9 (14 Protokollü Saha/Robotik DPI & Tam Dışa Aktarım Ekosistemi):**
  - `EtherCAT (UDP:34980)`, `HART-IP (TCP/UDP:5094)`, `Omron FINS (UDP/TCP:9600)` ve `Mitsubishi MELSEC MC-3E (TCP/UDP:5007)` pasif L7 DPI imza çözümleyicileri ile `KUKA`, `FANUC` ve `Yaskawa` robotik OUI kayıtları.
  - Canlı SPAN akışı JSON anlık görüntü indirme, Purdue topoloji JSON dışa aktarma, kiracı/IP kopyalama ve güvenlik denetim kaydı CSV dışa aktarma.
- **Faz 10 (18 Protokollü BMS/PLC Runtime DPI & Adli Dışa Aktarımlar):**
  - `GE SRTP (TCP:18245)`, `Tridium Niagara Fox (TCP:1911/4911)`, `Beckhoff TwinCAT ADS/AMS (TCP:48898)` ve `CODESYS V3 (TCP:11740)` pasif L7 DPI imza çözümleyicileri ile `Tridium`, `Johnson Controls`, `Keyence` ve `Unitronics` OUI kayıtları.
  - Filtrelenmiş risk bulguları JSON dışa aktarımı (SOC/SOAR) ve cihaz detay sayfasında tek cihazlık adli dosya (`factoryguard.asset_dossier.v1`) JSON dışa aktarımı.
- **Faz 11 (Veri Bütünlüğü, 7/24 Sensör Daemon, 9 Kurallı Risk Motoru, TOTP MFA & PostgreSQL RLS):**
  - **Sıfır-Güven & Gerçek Telemetri (P0):** `firewallPolicy.ts` Sıfır-Güven güvenlik kilidi (onaysız akışları asla beyaz listeye almaz), backend tarafından canlı hesaplanan **IEC 62443-3-3 FR1–FR7** hazırlık göstergeleri ve ön yüzdeki tüm yapay sayaç/kıyaslama değerlerinin kaldırılması.
  - **7/24 Sensör & Derin DPI (P1):** `SensorWatchDaemon` (`python -m sensor.cli watch`) + `factoryguard-sensor.service` systemd birimi, **IPv6 (`0x86DD`)**, 4 KB çok segmentli **TCP akış birleştirme**, porttan bağımsız L7 imza yakalama, Zeek `dnp3.log` / `s7comm.log` ayrıştırma, 5 protokolde kritik yazma/durdurma komutu tespiti ve base64 şişmesi olmayan akışlı ikili PCAP yükleme (`POST /api/v1/sensors/{id}/analyze-stream`).
  - **9 Kurallı Risk Motoru & Semantik CISA KEV (P1):** `PURDUE_VIOLATION`, `CLEARTEXT_OT_ADMIN` ve `DANGEROUS_OT_COMMAND` kuralları, backend MITRE ATT&CK® for ICS eşleştirmesi, semantik firmware sürüm aralığı eşleştiricisi (`version_match.py`) ve CISA ICS-CERT KEV beslemesi (`POST /api/v1/vulnerabilities/seed-kev`).
  - **Kurumsal Güvenlik, Operasyon & CI (P1–P3):** **RFC 6238 TOTP MFA**, PostgreSQL kalıcı giriş kilitleme, 8 kiracı tablosunda **PostgreSQL Row-Level Security (`RLS`)**, arka plan veri saklama ve risk zamanlayıcısı (`maintenance.py`), canlı SIEM UDP Syslog (RFC 5424 + CEF) / Webhook iletimi (`POST /api/v1/reports/push-siem`), PostgreSQL yedekleme/geri yükleme betikleri, **Vitest** test paketi ve `postgres:16` servis konteynerli GitHub Actions CI.
- **Faz 12 (Ürünleştirme, Veri Güdümlü Osiloskop, Multi-Site Filo, Async İş Kuyruğu & Saha Cihazı Kurulumu):**
  - **Gerçek Oturum Osiloskopu, Onboarding & Modülerleştirme:** `telemetryWaveform.ts`, `SpanTelemetryOscilloscope.tsx`, 3 adımlı `OnboardingWizard.tsx` ve `PurdueFlowNodes.tsx` ile sıfır simülasyonlu dalga grafikleri ve büyük sayfa dosyalarının parçalanması.
  - **Multi-Site Filo Konsolu & Büyük Ölçek Sayfalama:** `GET /api/v1/organizations/{id}/fleet-overview`, `MultiSiteFleetCard.tsx` ve `1000` kayda kadar sunucu taraflı SQL sayfalama.
  - **Bloklamayan PCAP İş Kuyruğu, CLI Break-Glass & Kurumsal SSO:** `POST /api/v1/sensors/{id}/analyze-async` (`202 Accepted`) + `/jobs/{job_id}`, `python -m app.cli reset-password --clear-mfa` ve `GET /api/v1/auth/sso-config` (LDAP/AD + OIDC hazırlığı).
  - **0-Tx Saha Cihazı, TLS 1.3 & Kılavuz:** `deployment/appliance/install-sensor-appliance.sh`, `deployment/nginx/nginx-tls.conf`, `deployment/compose.tls.yaml` ve `docs/FIELD_ENGINEER_GUIDE.md`.
- **Faz 13 (20 Protokollü Proses Kontrol / DCS L7 DPI & Filo CSV Dışa Aktarımı):**
  - `Emerson DeltaV DCS (UDP:18507, 0xFACE)` ve `Yokogawa CENTUM VP Vnet/IP (UDP:34378, VNIP)` pasif L7 DPI imza çözümleyicileri, kontrol yazma (`deltav.control_write`, `vnetip.control_write`) tespiti, `Emerson Process Management` OUI kayıtları ve Multi-Site Filo CSV dışa aktarımı.

## Son test ve derleme sonuçları
- Sensör testleri: `.venv/Scripts/python -m pytest sensor -q` → **47 passed**.
- Backend entegrasyon ve güvenlik testleri (gerçek PostgreSQL 16 `factoryguard_test` + Alembic upgrade/downgrade + RLS): `pytest -q` → **71 passed**.
- Frontend Vitest birim testleri: `npm test` → **8 passed**.
- Frontend tip kontrolü ve üretim derlemesi: `npm run build` (`tsc -b && vite build`) → **0 hata, 0 chunk boyutu uyarısı**.
