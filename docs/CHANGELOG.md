# CHANGELOG

## 2026-11-09
- Proje iskeleti, sensör Zeek parser + normalizer + CLI, sentetik örnek loglar, testler, lab script, proje dokümanları.

## 2026-11-10
- Docker Desktop + WSL2 ortamı doğrulandı; Zeek 9.0.1 (resmî imaj) ve PostgreSQL 16 container'ı.
- Gerçek PCAP ile Aşama 0 E2E doğrulaması; iletişim kaydı bölünme hatası düzeltildi; lab script stderr düzeltmesi.
- Aşama 1 tamamlandı: FastAPI modüler monolith (`auth`, `organizations`, `sites`, `zones`, `audit`), SQLAlchemy 2 modelleri, Alembic migration, Argon2id + refresh rotasyonu, bileşik tenant FK, 33 PostgreSQL entegrasyon testi, React + TypeScript + Tailwind v4 arayüzü (Giriş, Genel Bakış, Ayarlar) ve Docker Compose (`postgres` + `backend` + `frontend`).
- Aşama 2 tamamlandı: `sensors`, `discovery_runs`, `assets`, `asset_identifiers`, `asset_observations`, `asset_communications` modelleri ve Alembic migration'ı; sensör kayıt (`enroll`), SHA-256 fingerprint kimlik doğrulaması, heartbeat/sağlık kontrolü, ingestion + dedup + IP değişim geçmişi, `sensor/exporter/http_exporter.py` ve frontend `SensorsPage`.
- Aşama 3 tamamlandı: Kanıta dayalı cihaz sınıflandırma (`discovery/classifier.py`), merkezi cihaz envanteri API'si (`GET /api/v1/assets`, `GET /api/v1/assets/{id}`, `PATCH /api/v1/assets/{id}`, `POST /api/v1/assets/import` CSV içe aktarma), Frontend `AssetsPage` ve `AssetDetailPage`.

## 2026-11-11
- Aşama 4 tamamlandı: `risk_findings`, `vulnerability_catalog`, `asset_vulnerabilities` modelleri ve Alembic migration (`c41e77d29a04`); ağ iletişimleri ve topoloji grafiği API'si (`GET /api/v1/communications`, `GET /api/v1/communications/graph`); merkezi 100 puanlık risk puanlama modeli (`risk_engine/scoring.py`) ve 5 temel açıklanabilir risk kuralı (`NEW_ASSET`, `UNKNOWN_OT_ASSET`, `UNEXPECTED_COMMUNICATION`, `UNAPPROVED_REMOTE_PATH`, `KNOWN_VULNERABILITY`); risk yönetimi ve zafiyet kataloğu uç noktaları (`/api/v1/risks`, `/api/v1/vulnerabilities/catalog`); Frontend `NetworkPage.tsx` ve `RisksPage.tsx`.
- Aşama 5 tamamlandı: Saf Python çok sayfalı PDF 1.4 üreticisi (`reports/pdf_writer.py`), yönetici özeti ve CSV/PDF dışa aktarma uç noktaları (`GET /api/v1/reports/summary`, `GET /api/v1/reports/inventory`, `GET /api/v1/reports/risks`), denetim kaydı entegrasyonu, kimlik doğrulamalı `apiDownload` istemcisi ve `ReportsPage.tsx`.
- Aşama 6 tamamlandı: Gerçek PCAP'ten PDF rapora E2E doğrulama, RBAC matrisi, SQLi/bozuk girdi dayanıklılığı ve 80 cihaz + 120 akış performans testleri (`backend/tests/test_hardening.py`); `python -m app.cli seed-demo`, `deployment/scripts/healthcheck.ps1`, `deployment/scripts/uninstall.ps1` ve `docs/PILOT_CHECKLIST.md`; toplam 53 PostgreSQL backend testi + 16 sensör testi başarılı.

## 2026-11-15
- Faz 1: Web Arayüzünden Tek Tıkla PCAP / Zeek Log Yükleme (`sensor/parsers/pcap_binary.py`, `POST /api/v1/sensors/{id}/analyze-upload`, `SensorsPage.tsx`).
- Faz 2: Endüstriyel MAC OUI üretici sözlüğü (`Siemens`, `Rockwell`, `Schneider`, `Beckhoff`, `ABB`, `Moxa`, `Phoenix Contact` vb.) ve tehlikeli Modbus yazma fonksiyonları (`WRITE_SINGLE_COIL`, `WRITE_MULTIPLE_REGISTERS` vb.) tespiti.
- Faz 3: İletişim Baseline Onaylama (`POST /api/v1/communications/{id}/approve-baseline`, `POST /api/v1/communications/approve-all-baseline`) ve SIEM CEF (Common Event Format) Syslog dışa aktarma (`GET /api/v1/reports/siem-cef`).
- Faz 4: `pcap_binary.py` derin paket imza analizi (Siemens S7comm `0x32` ROSCTR, EtherNet/IP CIP `ListIdentity`/`RegisterSession`/`SendRRData` ve OPC UA `HEL`/`ACK`/`OPN`/`MSG`), Fabrika Siber Güvenlik Duruş Notu (`GET /api/v1/risks/posture`, `A`–`F` derecesi) ve Toplu Risk Durumu Güncelleme (`POST /api/v1/risks/bulk-status`).

## 2026-11-16
- Teknik Denetim, Mimari İnceleme ve Çekirdek Veri Hattı İyileştirmeleri (`docs/TECHNICAL_AUDIT.md`):
  - `sensor/normalizer/normalize.py` ve `sensor/parsers/pcap_binary.py`: Zeek `modbus.log` ve PCAP DPI üzerinden Modbus fonksiyon kodlarının (`evidence.modbus_functions`, `modbus_write_sources`, `modbus_roles`) uçtan uca bağlanması; PCAP paketlerinin 5'li anahtara göre akışlara birleştirilmesi (`connection_count` paket sayısı yerine gerçek akış sayısı); yalnızca port eşleşmelerinin `port_hint` olarak korunması; multicast/broadcast/loopback adreslerinin cihaz envanterinden filtrelenmesi; Zeek `duration` alanının `last_seen_at` hesabına katılması.
  - Veritabanı ve Alembic migration (`20261116_d92f31a84b01`): `asset_communications` tablosuna `sensor_id`, `protocol_confidence`, `is_baseline_approved`, `baseline_approved_at` kolonlarının eklenmesi; `risk_findings` kural kısıtına `ASSET_NOT_SEEN` (`FG-RULE-006`) eklenmesi.
  - Baseline onaylama düzeltmesi (`communications/router.py`): Sahte `RiskFinding` üretmek yerine doğrudan `AssetCommunication.is_baseline_approved` kolonunun güncellenmesi.
  - Tek kaynaklı protokol ve kanıt yardımcısı (`assets/router.py:collect_asset_evidence_maps`): Cihaz listesi (`GET /api/v1/assets`), cihaz detayı (`GET /api/v1/assets/{id}`), ağ topolojisi (`GET /api/v1/communications/graph`) ve raporlar (`GET /api/v1/reports/inventory`) arasında %100 sınıflandırma ve protokol tutarlılığı.
  - Açıklanabilir risk motoru (`risk_engine/service.py`, `risk_engine/router.py`): 6 kurallı katalog (`GET /api/v1/risks/rules`), `ASSET_NOT_SEEN` kuralı, yapılandırılmış kanıt alanları (`rule_id`, `finding_category`, `triggering_condition`, `evaluated_at`), koşulu ortadan kalkan bulguların otomatik `resolved` yapılması ve tekrar oluştuğunda yeniden açılması.
  - Dağıtım ve örnek veri düzeltmeleri: `backend/Dockerfile` ve `deployment/compose.yaml` içine `sensor/` ve `sample-data/` dahil edilmesi; `synthetic-zeek` örnek veri yolunun `sample-data/zeek/lab-basic` olarak düzeltilmesi.
  - Test doğrulaması: **23 sensör testi** + **57 PostgreSQL backend entegrasyon testi** + **Frontend derlemesi** başarılı.

## 2026-11-18
- Faz 5:
  - `sensor/parsers/pcap_binary.py` ve `sensor/normalizer/normalize.py`: **BACnet/IP** (UDP 47808 BVLC `0x81`), **DNP3** (Port 20000 Data Link `0x05 0x64`) ve **PROFINET IO CM** (Port 34964 DCE/RPC `0x04`) pasif derin paket imza analizi (DPI).
  - `backend/app/modules/discovery/classifier.py` ve `backend/app/modules/assets/router.py`: ISA-95 / **Purdue Referans Modeli** (`L1`, `L2`, `L3`, `L4/L5`) katman sınıflandırması, Dış Ağ (`is_external`) tespiti ve Toplu Cihaz Doğrulama (`POST /api/v1/assets/bulk-verify`) API uç noktası.
  - `frontend/src/pages/AssetsPage.tsx` ve `AssetDetailPage.tsx`: Purdue katman rozetleri, Dış Ağ uyarı etiketi ve tek tıkla toplu cihaz doğrulama aksiyonu (**24 sensör testi** + **57 PostgreSQL testi** başarılı).

## 2026-11-28 – 2026-12-03
- Faz 6 (Endüstriyel OT SOC Arayüzü & Kurumsal Görselleştirme):
  - `frontend/src/index.css`, `frontend/src/components/ui.tsx`, `frontend/src/layouts/AppLayout.tsx`: Zinc-950 Karbon koyu/açık tema (`@custom-variant dark`), `JetBrains Mono` (`tabular-nums`), özel tema uyumlu `Select`, `SlideOverDrawer` (Sheet) ve sadeleştirilmiş üst bar.
  - `frontend/src/components/deviceVisuals.tsx`: CAD sınıfı 3B metalik PLC / HMI / SCADA / Switch donanım ikizleri (`DeviceHardwareChassisCard`, `DeviceHardwareThumb`).
  - `frontend/src/pages/NetworkPage.tsx`: `@xyflow/react` (React Flow) tabanlı Purdue alt-akış şeritleri, animasyonlu trafik akışları, **Blast Radius** odaklanma modu ve **IEC 62443 Güvenlik Duvarı Kural Üreticisi** (`FortiGate`, `Palo Alto`, `Cisco ACL`, `Linux nftables`).
  - `frontend/src/components/CommandPalette.tsx`: Global `Ctrl+K` / `Cmd+K` komut ve varlık/risk arama paleti.
  - `frontend/src/pages/SensorsPage.tsx`: Kompakt `h-11` PCAP araç çubuğu, örnek yakalama menüsü, `32px` yoğun **Live SPAN Log Table** ve 5 katmanlı L7 Hex/ASCII paket çözümleyici.
  - `frontend/src/pages/RisksPage.tsx` ve `ReportsPage.tsx`: **MITRE ATT&CK® for ICS** taktiksel matrisi, **IEC 62443-3-3 FR1–FR7** uyumluluk matrisi ve yatay A4 `@media print` yönetici raporu baskı stili.
- Faz 7 (Aksiyon Alınabilir Dashboard, Derin Bağlantılar & Performans):
  - `frontend/src/pages/DashboardPage.tsx`: 4 görsel panelin tamamı aksiyon alınabilir hale getirildi (etkileşimli SPAN osiloskopu, What-If skor önizlemeli radyal kadran + 4 eksende tek tıkla iyileştirme, Purdue/Üretici cihaz tezgahı ve protokol halka grafiği).
  - `frontend/src/components/reactBits.tsx`: `SpotlightCard` ızgara sarmalayıcı hatası ve dinamik sayfalarda kaydırmayı yukarı atan sanal `Lenis` kaydırma çakışması giderildi.
  - `frontend/src/App.tsx` ve `frontend/vite.config.ts`: Rota bazlı `React.lazy` yükleme ve Vite 8 Rolldown vendor kod bölme (`vendor-react`, `vendor-query`, `vendor-xyflow`, `vendor-motion`).
  - `frontend/src/pages/RisksPage.tsx`, `AssetsPage.tsx`, `AssetDetailPage.tsx`, `ui.tsx`: Çift yönlü URL filtre/seçim senkronizasyonu (`?rule`, `?severity`, `?status`, `?id`) ve SOC operatörleri için tek tıkla panoya kopyalama (`CopyButton`).

## 2026-12-05 – 2026-12-06
- Faz 8 (10 Protokollü Enerji/IIoT DPI, Denetim Dışa Aktarımları & CI):
  - `sensor/parsers/pcap_binary.py` ve `sensor/normalizer/normalize.py`: **IEC 60870-5-104 (`TCP:2404`)**, **IEC 61850 MMS (`TCP:102`)** ve **IIoT MQTT (`TCP:1883/8883`)** pasif L7 DPI imza çözümleme desteği eklendi (`30/30` sensör testi başarılı).
  - `backend/app/modules/discovery/classifier.py`, `backend/tests/test_classifier.py`, `backend/tests/test_scoring.py`: `ABB`, `Omron`, `Mitsubishi`, `Yokogawa`, `Honeywell`, `GE Fanuc`, `B&R`, `Festo`, `Pilz`, `Delta` ve `Cisco Industrial` OUI kayıtları, `iec104`/`mms`/`mqtt` protokol tanıma ve saf birim testleri (`8/8` başarılı).
  - `frontend/src/pages/SensorsPage.tsx`, `NetworkPage.tsx`, `ReportsPage.tsx`, `RisksPage.tsx`, `AssetsPage.tsx`: Canlı SPAN IP/port araması + 10 protokol L7 çözümleyici, IEC 62443 firewall kural dosyası indirme, uyumluluk matrisi CSV dışa aktarımı, CVE/IP kopyalama ve filtrelenmiş envanter JSON dışa aktarımı.
  - `.github/workflows/ci.yml`: Sensör DPI testleri, backend birim testleri ve frontend derlemesi için GitHub Actions CI iş akışı eklendi.

## 2026-12-07 – 2026-12-08
- Faz 9 (14 Protokollü Saha/Robotik DPI & Tam Dışa Aktarım Ekosistemi):
  - `sensor/parsers/pcap_binary.py` ve `sensor/normalizer/normalize.py`: **EtherCAT (`UDP:34980`)**, **HART-IP (`TCP/UDP:5094`)**, **Omron FINS (`UDP/TCP:9600`)** ve **Mitsubishi MELSEC MC-3E (`TCP/UDP:5007`)** pasif L7 DPI imza çözümleyicileri eklendi (`36/36` sensör testi başarılı).
  - `backend/app/modules/discovery/classifier.py` ve `backend/tests/test_classifier.py`: `ethercat`, `hartip`, `fins`, `melsec` protokol tanıma, robotik/CNC OEM (`KUKA`, `FANUC`, `Yaskawa`, `Advantech`) OUI kayıtları ve hostname desen matrisi birim testleri (`9/9` başarılı).
  - `frontend/src/pages/SensorsPage.tsx`, `NetworkPage.tsx`, `SettingsPage.tsx`: 14 protokollü canlı SPAN filtresi + L7 çözümleyici profilleri, canlı SPAN akışı JSON anlık görüntü indirme, Purdue topoloji JSON dışa aktarma, kiracı/IP kopyalama ve güvenlik denetim kaydı CSV dışa aktarma eklendi.

## 2026-12-09 – 2026-12-10
- Faz 10 (18 Protokollü BMS/PLC Runtime DPI & Adli Dışa Aktarımlar):
  - `sensor/parsers/pcap_binary.py` ve `sensor/normalizer/normalize.py`: **GE SRTP (`TCP:18245`)**, **Tridium Niagara Fox (`TCP:1911/4911`)**, **Beckhoff TwinCAT ADS/AMS (`TCP:48898`)** ve **CODESYS V3 (`TCP:11740`)** pasif L7 DPI imza çözümleyicileri eklendi; ADS komut kimliği + istek/yanıt bayrağı ayrıştırması (`42/42` sensör testi başarılı).
  - `backend/app/modules/discovery/classifier.py` ve `backend/tests/test_classifier.py`: `srtp`, `fox`, `ads`, `codesys` protokol tanıma, `Tridium`, `Johnson Controls`, `Keyence`, `Unitronics` OUI kayıtları ve yalnızca port ipucuna (`ads?`) dayalı kanıtın OT katmanına yükseltilmediğini doğrulayan test (`9/9` başarılı).
  - `frontend/src/pages/SensorsPage.tsx`, `RisksPage.tsx`, `AssetDetailPage.tsx`: 18 protokollü canlı SPAN filtresi + L7 çözümleyici profilleri, filtrelenmiş risk bulguları JSON dışa aktarımı ve tek cihazlık adli dosya (`factoryguard.asset_dossier.v1`) JSON dışa aktarımı eklendi.

## 2026-12-12
- Faz 11 (Kapsamlı Eksiklik Analizi Uygulaması — Sıfır-Güven, 7/24 Sensör, 9 Kural, TOTP MFA, PostgreSQL RLS & Tam CI):
  - **Veri Bütünlüğü & Sıfır-Güven Güvenliği (P0):** `frontend/src/utils/firewallPolicy.ts` ile onaysız akışlardan allowlist üretimini engelleyen **Zero-Trust Safety Lock**; `backend/app/modules/reports/router.py` üzerinde canlı envanter/akış/bulgu verilerinden hesaplanan **IEC 62443-3-3 FR1–FR7** hazırlık motoru; `DashboardPage.tsx` ve `SensorsPage.tsx` üzerindeki tüm simüle sayaçların gerçek oturum ve varlık metrikleriyle değiştirilmesi.
  - **7/24 Sensör Daemon & Derin DPI (P1):** `sensor/daemon.py` (`SensorWatchDaemon`), `python -m sensor.cli watch` ve `deployment/systemd/factoryguard-sensor.service`; `sensor/parsers/pcap_binary.py` içine **IPv6 (`0x86DD`)**, 4 KB **TCP segment reassembly**, porttan bağımsız L7 imza yakalama ve 5 protokolde (`S7comm`, `ENIP/CIP`, `DNP3`, `IEC-104`, `ADS`) kritik yazma/durdurma komutu çözümleme; Zeek `dnp3.log` ve `s7comm.log` ayrıştırıcıları; base64 şişmesi olmayan akışlı ikili PCAP yükleme (`POST /api/v1/sensors/{id}/analyze-stream`) (**45/45 sensör testi** başarılı).
  - **9 Kurallı Risk Motoru, Backend MITRE & Semantik CISA KEV (P1):** `PURDUE_VIOLATION`, `CLEARTEXT_OT_ADMIN` ve `DANGEROUS_OT_COMMAND` kuralları; tüm kurallarda backend tabanlı MITRE ATT&CK® for ICS taktik/teknik eşleştirmesi; `vulnerabilities/version_match.py` semantik firmware sürüm aralığı eşleştiricisi (`<4.5.0`, `>=2.0.0,<2.9.4`, `2.9.*`) ve CISA ICS-CERT KEV tohumlama uç noktası (`POST /api/v1/vulnerabilities/seed-kev`).
  - **Kurumsal Güvenlik, Operasyon, Vitest & PostgreSQL CI (P1–P3):** Alembic migration (`20261212_e58a91c34f02`) ile 8 kiracı tablosunda **PostgreSQL Row-Level Security (`RLS`)**, kalıcı giriş kilitleme (`failed_login_attempts`, `locked_until`) ve **RFC 6238 TOTP MFA** (`auth/totp.py`); arka plan veri saklama ve periyodik risk zamanlayıcısı (`app/modules/maintenance.py`); canlı SIEM UDP Syslog (RFC 5424 + CEF) ve HTTPS Webhook iletimi (`POST /api/v1/reports/push-siem`); `backup_db.ps1` / `restore_db.ps1` yedekleme betikleri; ortak `download.ts` yardımcısı, `lenis` temizliği, **Vitest** test paketi (`4/4` başarılı) ve `postgres:16` servis konteynerli `.github/workflows/ci.yml` (**69/69 PostgreSQL backend testi** başarılı).

## 2026-12-13
- Faz 12 (Ürünleştirme, Veri Güdümlü Osiloskop, Multi-Site Filo Konsolu, Async İş Kuyruğu & Saha Cihazı Paketlemesi):
  - **Sıfır-Simülasyonlu Osiloskop, Onboarding & Modülerleştirme:** `frontend/src/utils/telemetryWaveform.ts` ve `SpanTelemetryOscilloscope.tsx` ile sabit SVG dalgalarının gerçek L7 oturum hacimleri ve baseline onay yüzdelerinden üretilmesi; boş veritabanı destekli 3 adımlı `OnboardingWizard.tsx`; `PurdueFlowNodes.tsx` ayrıştırmasıyla büyük sayfa dosyalarının küçültülmesi (**7/7 Vitest testi** başarılı).
  - **Multi-Site Filo Konsolu & Sunucu Taraflı Sayfalama:** `GET /api/v1/organizations/{id}/fleet-overview` uç noktası, `MultiSiteFleetCard.tsx` fabrika karşılaştırma tablosu ve `GET /api/v1/assets` üzerinde `1000` kayda kadar sunucu taraflı SQL sayfalama (`limit` + `offset` + `site_id`).
  - **Bloklamayan PCAP İş Kuyruğu, CLI Break-Glass & Kurumsal SSO:** `backend/app/modules/sensors/jobs.py` ile `POST /api/v1/sensors/{id}/analyze-async` (`202 Accepted`) ve `GET /api/v1/sensors/jobs/{job_id}`; hava boşluklu OT kurtarma için `python -m app.cli reset-password --clear-mfa`; LDAP/AD ve OIDC SSO yapılandırma uç noktası (`GET /api/v1/auth/sso-config`).
  - **Saha Sensör Cihazı Kurulumu, TLS 1.3 & Mühendis Kılavuzu:** Ubuntu Server 24.04 LTS üzerinde SPAN arayüzünü donanım/çekirdek seviyesinde `0-IP / -arp / promisc` moduna kilitleyen `deployment/appliance/install-sensor-appliance.sh`, üretim HTTPS ters vekili (`deployment/nginx/nginx-tls.conf`, `deployment/compose.tls.yaml`) ve `docs/FIELD_ENGINEER_GUIDE.md` (**71/71 PostgreSQL backend testi** + **45/45 sensör testi** başarılı).
- Faz 13 (20 Protokollü Proses Kontrol / DCS L7 DPI & Multi-Site Filo CSV Dışa Aktarımı):
  - `sensor/parsers/pcap_binary.py` ve `sensor/normalizer/normalize.py`: **Emerson DeltaV DCS (`UDP:18507`, `0xFACE`)** ve **Yokogawa CENTUM VP Vnet/IP (`UDP:34378`, `VNIP`)** pasif L7 DPI imza çözümleyicileri ve kontrol yazma (`deltav.control_write`, `vnetip.control_write`) tespiti eklendi (**47/47 sensör testi** başarılı).
  - `backend/app/modules/discovery/classifier.py` ve `backend/tests/test_classifier.py`: `deltav` ve `vnetip` protokol sınıflandırması, `Emerson Process Management (DeltaV)` MAC OUI kayıtları ve port-ipucu güvenlik testi eklendi.
  - `frontend/src/pages/SensorsPage.tsx` ve `MultiSiteFleetCard.tsx`: 20 protokollü canlı SPAN filtresi + DCS L7 çözümleyici profilleri ve çok tesisli fabrika filo konsolu CSV dışa aktarımı (`↓ Filo CSV`) eklendi (**8/8 Vitest testi** başarılı).





