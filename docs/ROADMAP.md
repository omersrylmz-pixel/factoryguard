# ROADMAP

| Aşama / Faz | İçerik | Tamamlanma kriteri | Durum |
|---|---|---|---|
| Aşama 0 — Laboratuvar | Zeek, PCAP analizi, normalizer | Örnek trafikten IP/port/protokol/bağlantı çıkarılır | ✅ Gerçek PCAP + Zeek 9.0.1 ile doğrulandı |
| Aşama 1 — Altyapı | FastAPI, PostgreSQL, Alembic, auth, org/site/zone, React iskeleti, Compose | Giriş + fabrika kaydı + DB okuma/yazma | ✅ Tamamlandı |
| Aşama 2 — Sensör aktarımı | Sensör kimliği, ingestion, heartbeat, dedup | Sensör verisi PostgreSQL'e yazılır | ✅ Tamamlandı |
| Aşama 3 — Cihaz keşfi | Asset eşleştirme, identifiers, confidence, manuel düzenleme, CSV | Görülen cihazlar envanterde, düzenlenebilir | ✅ Tamamlandı |
| Aşama 4 — İlişkiler + risk | Communications, 6 kural, puanlama, durumlar | Olaydan açıklanabilir bulgu | ✅ Tamamlandı |
| Aşama 5 — Frontend + rapor | Tüm sayfalar, CSV/PDF/SIEM CEF | Panelde cihaz/risk/rapor | ✅ Tamamlandı |
| Aşama 6 — Sertleştirme | Güvenlik/tenant/performans testleri, kurulum/kaldırma, pilot | Kontrollü pilota hazır | ✅ Tamamlandı |
| Faz 1–5 — 7 Protokollü DPI & Purdue | Modbus, S7comm, ENIP, OPC UA, BACnet, DNP3, PROFINET L7 DPI, OUI, Purdue L1–L5 | 7 endüstriyel protokol pasif L7 imza tespiti | ✅ Tamamlandı |
| Faz 6 — OT SOC UI/UX Modernizasyonu | Zinc-950 tema, React Flow topoloji + Blast Radius, `Ctrl+K`, Live Log Table, MITRE & IEC 62443 | 7/24 SOC konsolu standardı | ✅ Tamamlandı |
| Faz 7 — İnteraktif Grafikler & Performans | Aksiyon alınabilir Dashboard, What-If skor simülasyonu, URL derin bağlantıları, Vite code-splitting | Sıfır paket uyarısı, tek tıkla iyileştirme | ✅ Tamamlandı |
| Faz 8 — Enerji/IIoT DPI & CI | IEC 60870-5-104, IEC 61850 MMS, MQTT L7 DPI, genişletilmiş OUI, CSV/JSON denetim çıktıları, GitHub Actions CI | 10 protokol pasif DPI + otomatik CI | ✅ Tamamlandı |
| Faz 9 — Saha/Robotik DPI & Dışa Aktarım | EtherCAT, HART-IP, Omron FINS, Mitsubishi MELSEC L7 DPI, KUKA/FANUC/Yaskawa OUI, Topoloji/SPAN JSON & Audit CSV | 14 protokol pasif DPI + tam denetim çıktıları | ✅ Tamamlandı |
| Faz 10 — BMS/PLC Runtime DPI & Adli Çıktılar | GE SRTP, Niagara Fox, Beckhoff ADS/AMS, CODESYS V3 L7 DPI, BMS OUI, Risk JSON & Cihaz Adli Dosyası JSON | 18 protokol pasif DPI + SOC/SOAR entegrasyon çıktıları | ✅ Tamamlandı |
| Faz 11 — Veri Bütünlüğü, 7/24 Sensör, 9 Kural & Kurumsal Güvenlik | Zero-Trust firewall kilidi, gerçek backend FR1–FR7 hesabı, `SensorWatchDaemon` + systemd, IPv6 + TCP reassembly + kritik OT yazma DPI, 9 kural + semantik CISA KEV, TOTP MFA, kalıcı DB kilitleme, PostgreSQL RLS, canlı SIEM Syslog/Webhook, Vitest + PostgreSQL CI | Uçtan uca sıfır simülasyonlu saha güvenlik cihazı standardı | ✅ Tamamlandı |
| Faz 12 — Ürünleştirme, Multi-Site Filo, Async Kuyruk & Saha Cihazı | Gerçek oturum verili osiloskop (`telemetryWaveform.ts`), 3 adımlı `OnboardingWizard`, sayfa modülerleştirmesi, Multi-Site filo konsolu (`fleet-overview`), sunucu taraflı SQL sayfalama, bloklamayan `analyze-async` iş kuyruğu, CLI Break-Glass parola/MFA sıfırlama, LDAP/OIDC SSO hazırlığı, `install-sensor-appliance.sh` (`0-Tx` NIC), TLS 1.3 Nginx ve `FIELD_ENGINEER_GUIDE.md` | Çok tesisli kurumsal dağıtım ve fiziksel SPAN saha kurulumuna hazır | ✅ Tamamlandı |
| Faz 13 — Proses Kontrol (DCS) L7 DPI & Filo CSV Raporlama | Emerson DeltaV DCS (`UDP:18507`, `0xFACE`) ve Yokogawa CENTUM VP Vnet/IP (`UDP:34378`, `VNIP`) pasif L7 DPI + kontrol yazma tespiti, Emerson OUI kayıtları, 20 protokollü SPAN filtresi & çözümleyici, Multi-Site Filo CSV dışa aktarımı | 20 protokol pasif PLC/DCS/IIoT DPI + holding filo CSV çıktısı | ✅ Tamamlandı |

## Sonraki Hedefler (Pilot & Ölçekleme)
- Gerçek fabrika SPAN / TAP saha pilotu (Ubuntu Server LTS + Zeek canlı arayüz dinleme)
- Ek saha protokol desteği (`CANopen`, `CC-Link IE`, `DeviceNet`)
- Çoklu fabrika (Multi-site) merkezi yönetim ve MSSP / Partner konsolu
