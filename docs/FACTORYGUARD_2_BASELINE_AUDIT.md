# FactoryGuard 2.0 — TASK 00 Teknik Denetim ve Başlangıç Durumu

15 Aralık 2026 · FactoryGuard Lite · `main` · `b8aaebea108174838b0abb74af711685d4f2cbc2`

## Yönetici özeti

FactoryGuard Lite, yerel dosyalardan pasif OT keşfi, varlık envanteri, iletişim topolojisi, açıklanabilir risk bulguları ve raporlama sunan çalışan bir araştırma prototipi. Geçici PostgreSQL örneğiyle dokuz arayüz sayfası açıldı. 47 sensör ve 8 frontend testi geçti. Backend'de 71 testin 70'i geçti. Alım ve risk değerlendirmesinin 5 saniyelik performans eşiği tam koşuda 7,41 saniye, tek başına tekrarda 9,14 saniye ile aşıldı.

Operatör kararlarını etkileyen öncelikli bulgular, kanıt yokken `100/A` duruş puanı, sıfır çevrimiçi sensörde `SPAN · LIVE` ve `SAFE`, büyüyen Zeek günlüklerinde fazla oturum sayımı ve demo verisinin gözlem olarak saklanabilmesi. Aynı Modbus örneğinde PCAP ve Zeek dört cihazda uzlaştı, akış sayısı ve protokol güveninde ayrıştı. 2.0 için ilk adım veri güvenilirliği olmalı. Industrial Intelligence tasarımı bu denetimin kapsamı dışında kaldı.

## Git başlangıç durumu ve kapsam

Denetim başında çalışma ağacı ve indeks temizdi. Tek yerel dal `main`, yerel `origin/main` ve `origin/HEAD` aynı commit'i gösteriyordu. Uzak depo sorgulanmadı. Son commit'ler:

| Commit | Değişiklik |
| --- | --- |
| `b8aaebe` | Faz 13 dokümantasyon eşitlemesi |
| `3abc34f` | 20 protokollü sensör filtresi, referans çözümleyiciler, filo CSV |
| `a4c017b`, `e98e739` | DeltaV ve Vnet/IP sınıflandırması ve pasif DPI |
| `1d3360e` | Ubuntu cihaz kurulumu, TLS katmanı ve saha kılavuzu |
| `025daf8`, `f87791a` | Filo ekranı/API, sayfalama, PCAP işleri ve SSO yapılandırması |
| `6adeb5e` | PostgreSQL 16 CI ve Faz 11 dokümantasyonu |

İnceleme kök başlangıç dosyalarını, `.github/workflows`, `docs`, `backend` (modüller, modeller, göçler ve testler), `frontend` (giriş, rotalar, servisler, sayfalar, bileşenler ve testler), `sensor`, `deployment` ve `sample-data` dizinlerini kapsadı. Mevcut yerel Modbus PCAP'i ve depodaki Zeek demoları kullanıldı. Geliştirme veritabanı kullanılmadı. Çalışma ağacına bu rapor ve iki ekran görüntüsü eklendi. Commit, push ve bağımlılık yükseltmesi yapılmadı.

## Mevcut mimari

| Katman | Giriş ve sorumluluk |
| --- | --- |
| Sensör | `sensor/cli.py` içindeki `normalize`, `export`, `watch`; `sensor/daemon.py` dizinleri izler ve API'ye iletir. Zeek JSON/TSV kayıtları `parsers/zeek.py` ve `normalizer/normalize.py` üzerinden, PCAP/PCAPNG dosyaları `parsers/pcap_binary.py` üzerinden işlenir. Cihaz ve iletişim paketleri `exporter/http_exporter.py` ile ayrı uç noktalara gönderilir. |
| API | `backend/app/main.py:app`, FastAPI modüler monolit ve `/api/v1`. SQLAlchemy 2, psycopg 3, Pydantic, Alembic, PyJWT ve Argon2. `app/cli.py` sahip hesabı, demo ve parola kurtarma komutlarını sağlar. `requirements.txt` alt sınırlar, `requirements.lock` yerel sabitleme listesi içerir. |
| Veri alımı ve türetme | `ingestion/router.py` sensör kimliğini kullanır. `ingestion/service.py` IP/MAC kanıtıyla varlık ve tanımlayıcıları eşler, gözlem özetini ilişkilendirir ve iletişimi toplulaştırır. `discovery/classifier.py` kanıta göre tür/üretici önerir. `risk_engine/service.py` bulguları üretir ve günceller. `sensors/router.py` tarayıcıdan ikili dosya, JSON/base64, hazır örnek ve asenkron analiz girişleri sağlar. |
| Tarayıcı | `frontend/src/main.tsx` React 19, React Router, TanStack Query ve dil/kimlik sağlayıcılarını başlatır. `App.tsx` sayfa bazında gecikmeli yükleme yapar. Vite 8, TypeScript, Tailwind 4, React Flow ve GSAP kullanılır. `services/api.ts` aynı kökendeki `/api/v1` API'sine JSON/ikili istekler gönderir. Oturum erişim belirteci, yenileme çerezi ve `X-Organization-ID` ile taşınır. Geliştirmede Vite, dağıtımda Nginx API proxy'si kullanılır. |
| Dağıtım | `deployment/compose.yaml` PostgreSQL 16, API ve Nginx frontend servislerini tanımlar. TLS katmanı, systemd sensör servisi, Ubuntu kurulum betiği, sağlık kontrolü, yedekleme ve geri yükleme betikleri bulunur. Linux servis, TLS, fiziksel SPAN ve geri yükleme tatbikatı bu denetimde çalıştırılmadı. |

PostgreSQL şeması `backend/app/models/` ve beş Alembic göçünde tanımlı. Baş göç `e58a91c34f02`. `organizations`, `sites`, `zones`, `users`, `memberships`, `refresh_tokens` kiracı ve oturumu; `sensors`, `discovery_runs` alım kaynağını; `assets`, `asset_identifiers`, `asset_observations`, `asset_communications` envanter ve pasif gözlemleri; `risk_findings`, `vulnerability_catalog`, `asset_vulnerabilities` bulguları; `audit_logs` denetim olaylarını tutar. Bileşik FK'lar tenant ilişkilerini korur. Sensör ve gözlem özeti için tekillik kısıtı vardır. İletişim, tesis/kaynak/hedef/protokol/hedef port bazında birleştirilir. Kalıcı paket olayları veya analiz işi tablosu yoktur.

## Çalıştırılan testler

Windows, Python 3.13.2, pytest 8.3.4, Node 22.17.0, npm 10.9.2, Vite 8.3.7 ve Vitest 5.1.2. PostgreSQL 16, yerelde bulunan Docker imajından geçici depolamayla yalnızca loopback portuna bağlandı. Testler `factoryguard_test`, tarayıcı incelemesi `factoryguard_audit_ui` üzerinde yürütüldü. UI veritabanına Alembic ve mevcut `seed-demo` uygulandı.

| Kontrol | Gerçek sonuç |
| --- | --- |
| `python -m pytest sensor -ra` | **47 geçti**, 0 başarısız, 0 atlandı. Yerel PCAP ve Zeek fixture'ı mevcuttu. |
| Backend `python -m pytest -ra --tb=short` | **70 geçti, 1 başarısız**, 0 atlandı, 1 Starlette TestClient deprecation uyarısı. `test_hardening.py::test_bulk_ingestion_and_risk_evaluation_performance`, 80 varlık ve 120 iletişim kaydıyla **7,41 sn**, eşik `<5 sn`. Tam koşu 51,41 sn. |
| Backend başarısız testinin tekil tekrarı | **1 başarısız**, 0 atlandı. Ölçülen süre **9,14 sn**. İki ölçüm bu Windows/Docker ortamına ait. CI/Linux süreleri ölçülmedi. |
| `tsc --noEmit -p tsconfig.json` | **Geçti**, çıkış kodu 0. İzlenen `tsconfig.tsbuildinfo` dosyasını korumak için proje kontrolü bu komutla çalıştırıldı. |
| `vite build --outDir <geçici-dizin>` | **Geçti**, 114 modül. Rolldown, React compiler runtime `use no memo` yönergesi için uyarı verdi. İzlenen derleme metaverisini ve mevcut `dist` dizinini korumak için `npm run build` adımları ayrı çalıştırıldı. |
| `npm test` | **2 dosya, 8 test geçti**, 0 başarısız, 0 atlandı. |
| Lint | Frontend npm betiklerinde, Python yapılandırmalarında ve CI'da tanımlı lint adımı bulunmadı. Lint çalıştırılmadı. |
| Tarayıcı smoke incelemesi | Demo giriş ve 8 korumalı sayfa açıldı. İki görüntü alındı. Bu inceleme bileşen/E2E otomasyon paketi sayılmaz. |

İlk sandbox koşusunda izole PostgreSQL bağlantısı zaman aşımına uğradı. 71 test fixture kurulum hatasıyla sonuçlandı. Yerel bağlantı izniyle aynı test veritabanına erişilince yukarıdaki tam sonuç elde edildi. Geliştirme veritabanı bu süreçte kullanılmadı.

## Özellik olgunluğu

| Yetenek | Mevcut durum ve kanıt | Açık doğrulama |
| --- | --- | --- |
| Zeek, PCAP ve L7 sınıflandırma | 20 protokol ailesi için tanıma mantığı, port ipuçları, paket fixture'ları ve gerçek Modbus Zeek regresyonu. Sensör paketi geçti. | Temsilî bağımsız yakalamalar, yanlış pozitifler, PCAP/Zeek eşdeğerlik koşulları ve uzun süreli sensör çalışması. |
| Varlık, topoloji ve baseline | Envanter, gözlem güveni, kullanıcı doğrulaması, Purdue/React Flow ve akış onayı çalışır. Envanter, cihaz detayı ve topoloji tarayıcıda açıldı. | Büyük grafik, uçtan uca onay/ihracat senaryosu ve sayfa kapsamı. Duvar kuralı üretimi Vitest yardımcı fonksiyonlarıyla kapsanır. |
| Açıklanabilir risk | Dokuz kurallı katalog, kanıt, durum iş akışı, CVE sürüm eşleştirmesi ve MITRE ICS eşlemesi. API testleri ve risk ekranı mevcut. | Kapsama duyarlı puan, tek harf notu politikası ve bağımsız etiketli değerlendirme. |
| Sensör operasyonları | Kayıt, heartbeat, aktarım, ikili yükleme ve hazır örnek. Async API ve process içi iş kaydı uygulanmış. | Kalıcı iş takibi, yeniden başlatma, birden çok worker, eşzamanlı alım, bellek sınırı. UI dosya yüklemesi senkron `/analyze-stream` kullanır. |
| Kimlik ve tenant | Yerel oturum, TOTP, kilitleme, roller, bileşik FK ve RLS göçleri. Standart API tenant testleri geçti. | RLS'yi kısıtlı çalışma rolüyle ayrıca doğrulamak gerekir. LDAP/OIDC için yapılandırma keşfi var, uçtan uca harici kimlik oturumu uygulanmamış. |
| Raporlar ve işletim | Envanter/risk PDF, CSV ve CEF yolları, SIEM gönderimi, IEC 62443 hazırlık göstergeleri, denetim ve bakım. Rapor ekranı açıldı, mevcut testler yerel sink kullanır. | Gerçek SIEM ile uyum, raporların bağımsız yeniden üretimi, saha 0-Tx ölçümü, restore ve üretim TLS doğrulaması. Hazırlık göstergesi ürün içi bir ölçümdür. |

## Veri bütünlüğü bulguları

| Konu ve doğrulama | Kök neden ve kullanıcı etkisi | Önerilen düzeltme |
| --- | --- | --- |
| **1. Veri yokken 100 — doğrulandı.** Boş izole tenant'ta `get_risk_posture` sonucu `100/A`, doğrulama oranı `1.0`. İstek hatası yolu kaynakta doğrulandı. | `risk_engine/router.py:225` boş varlık/bulgu setinde ceza üretmez. `DashboardPage.tsx:321` eksik yanıtı `100` yapar. Veri bekleme/hata ve ölçülmüş iyi durum birbirine karışır. | `insufficient_data`, `stale` ve istek hatasını açıkça taşı. Ölçülemeyen puan/notu `null` sun. Boş filo sitesi ve what-if hesabı da aynı sözleşmeyi izlesin. |
| **2. Harf notu eşikleri — kaynakta doğrulandı.** | Dashboard `85/70/55/40`, `/risks/posture` `90/75/60/40`, filo API'si `85/70/55/40` kullanır (`DashboardPage.tsx:325`, `risk_engine/router.py:262`, `organizations/router.py:363`). Örneğin 87, Dashboard'da A ve Risk ekranında B olur. Dashboard what-if sırasında aynı yerel hesabı kullanır. | Sürümlü ortak politika ve backend notu. Tesis ve organizasyon kapsamlarını göster. What-if için aynı eşiklerle ayrı projeksiyon alanı kullan. |
| **3. Sıfır çevrimiçi sensörde SPAN LIVE — tarayıcıda doğrulandı.** | `components/ui.tsx:62` rozeti breadcrumb varlığına bağlar. Demo heartbeat'i yaşlandırılınca `0/1` ve `SPAN · LIVE` birlikte göründü. Operatör yakalamanın sürdüğünü düşünebilir. | Son heartbeat ve son alım zamanını ayrı göster. Çevrimiçi sensör bağlantısının yanında gözlem tazeliğini de değerlendir. |
| **4. Gözlem yokluğunda SAFE — tarayıcı ve kaynak doğrulaması.** | `layouts/AppLayout.tsx:269` yeşil `SAFE` rozetini sensörden ve gözlem sorgularından bağımsız basar. Tarayıcıda güncel gözlem sağlayan sensör yokken rozet `0/1` ile birlikteydi. Tamamen boş veri setinde koşulsuz dal kaynakta görüldü. Pasif çalışma biçimi ortam sağlığıyla karışır. | Pasif çalışma modu ve ölçüm durumu için ayrı alanlar. `Gözlem yok`, `Eski veri`, `Bağlantı hatası` durumlarını açıkça göster. |
| **5. Bekleyen doğrulama — kod kapsam farkı doğrulandı.** Filtrelenmemiş beş cihazlık tarayıcı demosunda Dashboard ve envanterde iki bekleyen vardı. | Dashboard yalnızca ilk 200 öğeden bekleyenleri sayar. Envanter filtreli mevcut sayfayı sayar, varsayılan boyut 15. Sihirbaz toplamdan yüklenmiş doğrulananları çıkarır. Rapor sunucuda kendi kapsamından sayar (`DashboardPage.tsx:246`, `AssetsPage.tsx:151`, `OnboardingWizard.tsx:45`, `reports/router.py:165`). Sayfalama ve filtrelerle bir etiket farklı paydaları temsil eder. | Aynı filtre ve kapsama göre `total`, `verified`, `unverified` sayaçlarını API'den al. Sayfa sayısını açıkça etiketle. 200 üzeri fixture ile regresyonu ölç. |
| **6. Protokol sayısı 7/18/20 — tarayıcı ve kaynak doğrulaması.** | Giriş sayfası 7, `OnboardingWizard` 18, `SensorsPage.tsx:40` filtresi 20 listeler. README özetinde 20, yapı ve test bölümlerinde 7 kullanılır. 18 geçmiş faz için geçerli olsa da güncel sihirbaz metnine taşınmış. Filtre seçeneği, parser desteği ve sahada doğrulanan kapsam farklı metriklerdir. | Kaynak türü ve doğrulama seviyesi içeren yetenek kataloğu. UI ve güncel doküman aynı manifestten beslensin. |
| **7. Risk kuralı 6/9 — kaynakta doğrulandı, Dashboard'da 9 görüldü.** | `risk_engine/service.py:66` kataloğu 9. `CommandPalette.tsx:202` 6 gösterir ve `RisksPage.tsx:523` yorumunda 6 kalmış. Changelog'da 6 tarihsel; `PROJECT_STATUS.md` başarı özeti eski sayıyı bugünkü uygulamayla aynı anlatıda veriyor. | Görünen aktif sayıyı `/risks/rules` kataloğundan türet. Tarihsel sayıların fazını belirt. |
| **8. Karışık Türkçe/İngilizce — tarayıcıda doğrulandı.** | İngilizce Dashboard'da risk başlıkları Türkçe, sütun ve eylemler İngilizceydi. `risk_engine/service.py` sunucu metinleri, `DashboardPage.tsx` doğrudan gösterim ve `App.tsx` sabit yükleme metinleri etkili. `telemetryWaveform.ts` de İngilizce boş durum metni üretir. | Risk kodu ve parametrelerinden yerelleştirilmiş başlık üret. Geçmiş bulgular ve kullanıcı tarafından yazılan metinler için açık politika, TR/EN kontrolü ve etiket kataloğu. |
| **9. Geçmiş kayıtların canlı paket akışı gibi döngüsü — kaynakta doğrulandı.** Başlık demo ekranında görüldü. | `SensorsPage.tsx:129` her 1,6 sn sayaç artırır, `:632` aynı graph edge listesini modüler indeksle döndürür. Kaynak `last_seen_at` ve birikimli akış toplamlarıdır. Yeni paket alınmış izlenimi oluşur. `telemetryWaveform.ts` de olayları gerçek zaman aralıklarından ziyade sıralı indeks dilimlerine yerleştirir. | Mevcut tabloyu geçmiş akış özeti olarak sabit sırada sun. Canlı görünüm için yeni olay kimliği ve tazelik kanıtı gerektir. Osiloskop eksenini gerçek zaman dilimiyle ilişkilendir veya görselleştirme türünü açıkça belirt. |
| **10. Referans şablonları ve gözlem verisi — tarayıcıda doğrulandı.** | `SensorsPage.tsx:584–882` akış bilgileriyle sabit protokol açıklaması ve hex şablonunu aynı inceleyiciye koyar. Referans uyarısı mevcut. Yerleşim ve protokol alanlarının ayrıntısı, şablonun seçili akıştan çözümlendiği izlenimine yol açabilir. | Referansı ayrı panelde sun. Gözlenen alanları güven, kaynak ve zamanla göster. Kopyalama ve dışa aktarmada referans niteliğini koru. |
| **11. Büyüyen Zeek günlüğünde fazla sayım — yerel olarak yeniden üretildi.** | `sensor/daemon.py:65` değişiklikte bütün dizini baştan normalleştirir. Yerel örnek kopyasında ilk paket 1, bir yeni oturum eklenince paket 2 oturum taşıdı. Ayrı DB doğrulamasında `ingestion/service.py:432` tek satırın sayısını `1 → 3` yaptı. Aynı ikinci paketin tam tekrarı 3'te kaldı ve `duplicates_skipped=1` döndü. Etki mükerrer satırdan ziyade şişen oturum toplamı ve türetilen metriklerdir. | Döndürme ve restart için kalıcı cursor/event kimliği, onaylı delta veya sürümlü kümülatif snapshot semantiği. DB düzeyinde atomik idempotency ve geç gelen kayıt kuralı. |
| **12. Sensör restart sonrası işleme belleği kaybı — yerel olarak yeniden üretildi.** | `sensor/daemon.py:47` digest ve PCAP dosya haritasını process belleğinde tutar. Sabit Zeek dizini aynı process'te tekrar çıkmadı, yeni daemon nesnesi aynı iki oturumu yeniden aktardı. PCAP için aynı kod yolu statik olarak görüldü. Mükerrer iş ve yeniden ayrıştırma oluşur, backend tam tekrar koruması kısmi güvence sağlar. | Son onaylanan checkpoint'i ve dosya kimliğini atomik sakla. Rotation, kısmi dosya ve kısmi HTTP başarılarını test et. |
| **13. PCAP ve Zeek analiz farkı — aynı yerel yakalamayla doğrulandı.** | Her ikisi 4 cihaz ve 3 Modbus akışı buldu. PCAP toplam 3 akış ve Modbus oturum sayıları `2/3/1`, Zeek 4 akış ve `2/2/1` üretti. PCAP'te ilk Modbus akışı `port_hint`, Zeek'te üçü de `observed`. Zeek ayrıca TCP/4446 satırı taşıdı. `pcap_binary.py:412` ve `normalize.py:182` bağlantı kimliğini ve kanıtı farklı türetir. PCAP gözlemi bu örnekte hangi yöntemin yer gerçeği olduğunu tek başına belirlemez. | Ortak akış tanımı ve eşleştirme toleransı belirle. Kaynak kanıtını ve farklılık nedenini sakla. PCAP'in 5'li anahtar/TCP pencere davranışını ve Zeek `uid`/servis zenginleştirmesini aynı fixture üzerinde ayrı ölç. |

### Ek bulgular

- Demo tohumlama `backend/app/cli.py` içinde güncel zaman damgaları, elle tanımlı iletişimler ve `protocol_confidence="observed"` üretiyor. `real-modbus-pcap` hazır örnek dalı ikili PCAP yerine saklanan Zeek çıktısını okur. `multi-ot-pcap` üretilmiş paket baytlarını işler. Güven alanı protokol sınıflandırmasını anlatıyor, veri kaynağı ve gerçeklik sınıfını belirtmiyor. Demo fixture ve gerçek yakalamalar için ayrı provenans gerekir.
- Dashboard'daki `Isolate … RDP` eylemi bulgu durumunu `resolved` yapıyor (`DashboardPage.tsx:201,703`). Arayüz metni ağda işlemin uygulandığı izlenimi veriyor. Ağ aksiyonu yerine kayıt durumunu adlandırmak, pasif ürün sınırını anlaşılır kılar.
- Duruş API yanıtındaki formül metni `round` gösterirken uygulama yuvarlanmış doğrulama oranı üzerinden `int` uygular (`risk_engine/router.py:110,254`). Gösterilen aritmetik ve ölçülen değer aynı sürümlü formülden türetilmeli.
- `PROJECT_STATUS.md` ve `ROADMAP.md` saha hazırlığı, 71 başarılı backend testi ve önceki kapsamlarla ilgili tarihsel ifadeler içeriyor. Bu koşuda performans sonucu farklıydı. `NEXT_SESSION.md` Kasım başlangıç notu olarak, `TECHNICAL_AUDIT.md` tarihsel denetim olarak okunmalı. `README.md` içindeki canlı akış ve akışlı yükleme ifadeleri, ilgili ekranın ve bellek davranışının ölçülen kapsamına göre daraltılmalı.

## Arayüz incelemesi

Masaüstü tarayıcıda mevcut demo oturumu. Liste, rapor ve detay sayfaları görüntülendi. Test veritabanına özel heartbeat yaşlandırması dışında yönetim ve müdahale düğmeleri tetiklenmedi.

| Sayfa | Gözlem |
| --- | --- |
| Giriş | Demo doldurma ile yerel giriş çalıştı. Dil ve tema denetimleri ile isteğe bağlı TOTP alanı var. 7 protokol metni eski. |
| Dashboard | Sihirbaz, 5 cihaz, 2 bekleyen, 10 açık bulgu, filo ve kadran görüntülendi. Demo skoru 24/F. Yaşlandırılan sensörle `0/1`, `SAFE` ve `SPAN · LIVE` bir aradaydı. |
| Cihaz Envanteri | Varlık araması, filtre ve sayfalama ile detay bağlantıları mevcut. KPI kapsamı değişebiliyor. |
| Cihaz Detayı | Demo PLC üzerinde sınıflandırma kanıtı, donanım/yazılım kimliği, iletişim, risk puanı kırılımı ve saatlik yoğunluk kartı açıldı. |
| Ağ Topolojisi | React Flow/Purdue haritası ve beş demo iletişim akışı görüldü. Yoğun tesis düzeni, klavye dolaşımı ve dar ekran ölçülmedi. |
| Risk Bulguları | 10 demo bulgusu, MITRE matrisi ve kanıt paneli açıldı. İngilizce arayüzde Türkçe sunucu başlıkları kaldı. |
| Sensörler ve PCAP | Dosya/örnek analizi, filtre, geçmiş akış tablosu ve referans inceleyici görüldü. Sensör kaydı ve dosya yükleme mutasyonları tarayıcıdan çalıştırılmadı. |
| Raporlar | PDF/CSV/CEF seçenekleri, dağılımlar ve FR1–FR7 hazırlık matrisi görüntülendi. SIEM'e dış bağlantı yapılmadı. |
| Ayarlar | Organizasyon, tesis, bölge, üyeler, TOTP, saklama ve denetim kartları açıldı. |

[Dashboard — sıfır çevrimiçi sensör](FACTORYGUARD_2_BASELINE_DASHBOARD.jpg) · [Sensörler ve PCAP](FACTORYGUARD_2_BASELINE_SENSORS.jpg)

## Mimari, performans ve bakım borcu

- **Frontend karmaşıklığı.** Dashboard 1.494, Sensörler 1.241, Topoloji 1.130, Risk 1.104 ve Ayarlar 1.078 satır. Paylaşılan `ui.tsx`, çekmeceler ve görünüm bileşenleri var. Sayfalar sorgu, mutasyon, türetme ve tablo/eylem sunumunu birlikte yürütüyor. Varlık detay çekmecesi/sayfası ve doğrulama/akış kartları benzer mantığı tekrarlıyor. Veri sözleşmeleri oturduktan sonra ortak sayaç, durum ve sorgu kancalarını çıkar.
- **İstemci istekleri.** Dashboard sahibi için audit dahil sekiz ilk kaynak artı filo isteği var. TanStack Query organizasyon anahtarları ve çekmecelerde `enabled` kullanıyor. Protokol bazlı akış onayı seri HTTP çağrıları yapıyor (`DashboardPage.tsx:182`). Graph ve sensör sorgularında periyodik yenileme görünmüyor. Kaynakların tazelik politikası, sunucu tarafı filtre ve ölçülmüş istek bütçesi belirlenmeli.
- **Veritabanı ve risk değerlendirmesi.** SQL offset/limit ve tenant indeksleri mevcut. `/communications/graph` tüm kapsamı, duruş ve risk motoru ilgili kayıtların listelerini yüklüyor. Ingestion döngüsü öğe başına varlık/akış sorguları yürütüyor, paket türlerinin her biri risk değerlendirmesini tetikleyebiliyor. Önce sorgu sayısını ve süreyi ölç. Ardından toplu eşleme/upsert, uygun indeks ve SQL agregasyonunu veriye göre değerlendir. Bu denetimde sorgu profili veya `EXPLAIN` alınmadı.
- **Büyük dosya belleği.** İkili yükleme base64 masrafını kaldırıyor, fakat `/analyze-stream` ve `/analyze-async` 50 MiB'ye kadar parçaları bellekte biriktirip birleştiriyor (`sensors/router.py:463–602`). Parser tüm `bytes` ve akış sözlüklerini tutuyor. Daemon değişmemiş PCAP'leri de hash için tekrar okuyor. Eşzamanlı büyük yük, tepe RSS ve işlem süresi ölçülmeli.
- **İş kalıcılığı ve kısmi hata.** FastAPI `BackgroundTasks` ve 200 kayıtlık process içi `AnalysisJobRegistry` farklı worker'larda paylaşılmaz ve restart'ta kaybolur. Ayrı alım çağrıları, ingestion commit'leri ve ardından risk/audit işlemleri kısmi başarıya izin verir. Kullanıcıya durum ve tekrar semantiği verilmeli. Bakım zamanlayıcısı API lifespan'ında process bazında çalışır.
- **Sensör ve hata görünürlüğü.** Daemon hataları loglar ve sonraki turda yineler. Hash aşamasında okuma hatasını atlar. Zeek parser bozuk kaydı atlayabilir. Sağlık, kayıt reddi, son başarılı teslim ve son gözlem ayrı ölçülmeli. Parser'ın TCP birleştirmesi sıra numarasına göre tam yeniden kurulum yerine 4 KiB kayan bayt penceresi kullanıyor. Sıra dışı segment/retransmission doğruluğu ve yükü ayrıca ölçülmeli.
- **Tenant savunması.** RLS göçü sekiz tabloda `FORCE ROW LEVEL SECURITY` etkinleştiriyor. Politika tenant ayarı boşsa satıra izin veriyor ve API ayarı işlem kapsamına bağlı (`core/deps.py`, `20261212_e58a91c34f02_phase11_rules_mfa_rls.py`). Docker bootstrap kullanıcısıyla geçen fixture sonuçları, RLS'nin kısıtlı servis rolündeki davranışını kanıtlamaz. Tenant bağlamı yokken kapalı davranan uygulama rolü ve CLI/bakım için ayrı yetki modeliyle test gerekli.
- **Test sınırları ve tekrarlanabilirlik.** Backend API ve göç kapsamı geniş, frontend Vitest yardımcı fonksiyonlara odaklı. UI boş/hata/eski durumları, analizin restart/çoklu worker davranışı, gerçek trafik karşılaştırmaları ve DB rol matrisi için otomasyon eksik. Harici font bağlantıları (`frontend/index.html`) nedeniyle hava boşluklu tipografi ayrıca ele alınmalı. CI bağımlılık kurulumları backend lock dosyasıyla eşleşecek şekilde doğrulanmalı.

## Akademik araştırma hazırlığı

Mevcut sistem, aynı commit ve sabit fixture ile yöntem gösterimi ve regresyon deneyi için kullanılabilir. Yerel `MODBUS-TestDataPart1.pcap` SHA-256 değeri örnek README'sindeki `94942B3D014810710F50836C95D3FAF6DF6E6370A6560BAE541397C1DF50213D` ile eşleşti. Depodaki Zeek 9.0.1 çıktısı kullanıldı. Zeek yeniden çalıştırılmadı. `zeek/lab-basic` sentetik, `build_multi_protocol_ot_pcap()` programatik sentetik, CLI demo envanteri karışık/kurgu veri içeriyor. Başlık, zaman, cihaz adı ve risk kanıtları demo senaryosuna ait olabilir. Kaynak PCAP için dağıtım lisansı örnek README'sinde belirsiz.

Gözlem güveni bazı yerlerde `observed`/`port_hint`/`none` olarak ayırt ediliyor. Bunlar gerçek, sentetik, demo veya referans ayrımını korumuyor. Tekrarlanabilir deney kaydı, girdinin hash'i ve lisansı, yakalama/fixture kimliği, ayrıştırıcı/Zeek sürümü, dönüşüm ayarları, UTC referans zamanı, değerlendirme zamanı, kural/katalog sürümü ve dışa aktarma şemasını taşımalı. Zamana duyarlı risk kuralları ve demo zaman damgaları sabit bir deney saatiyle koşulmalı.

Eğitim laboratuvarı için fiziksel OT'den ayrı, yönlendirmesiz sanal segment, yerelde mevcut PCAP/Zeek dosyaları, ayrı bir yönetim arayüzü, geçici PostgreSQL, görüntü/bağımlılık sabitleme, temiz başlangıç snapshot'ı ve test planı oluştur. Önce dosya tabanlı tekrar ile başla. Sanal SPAN/ayna deneyi yalnızca bu izole segmentte pasif ölçümle yapılabilir. Pasif veri yolu, sensör yönetim trafiğinden ayrı ölçülmeli. Cihaz, protokol ve kaynak provenansı veri setiyle birlikte kayıt altına alınmalı.

Protokol karşılaştırma ölçütü için her ailede birden fazla bağımsız, izinli yakalama ve açık gerçek etiketler gerekir. Eğitim/test ayrımını paketler yerine kaynak yakalama ve cihaz ailesi düzeyinde kur. Standart/standart dışı port, ortak port, şifreli/eksik trafik, IPv4/IPv6 ve TCP bölümleme koşullarıyla birlikte negatif örnekleri dahil et. Akış bazında precision, recall, F1, yanlış pozitif ve bilinmeyen oranları, `observed`/`port_hint` kırılımı, oturum sayısı hatası ve kaynak tüketimini raporla. 20 tanıma yolu, 20 protokolde sahada ölçülmüş doğruluk iddiasına temel oluşturmaz. Tek Modbus karşılaştırması mevcut eşdeğerlik farkını kanıtlar ve diğer ailelere genellenemez.

## Öncelikler ve uygulama sırası

| Öncelik | İş |
| --- | --- |
| **P0** | Kanıtsız puanı ve yanlış canlı/güvenli göstergelerini düzelt. Tek duruş sözleşmesi ve kanıt tazeliği tanımla. Zeek replay/fazla sayım için güvenli idempotency tasarla. RLS rol ve bağlam davranışını üretim iddiasından önce doğrula. |
| **P1** | Provenans ve kapsam sayaçları, sensör checkpoint'i, kalıcı iş kaydı, performans profili ve PCAP/Zeek referans koşusu. Ürün metnindeki `Isolate` ve canlı paket ifadelerini gerçek davranışla eşleştir. |
| **P2** | Ortak protokol/kural kataloğu, TR/EN metinleri, sorgu ve bileşen sadeleştirmesi, grafik ve büyük dosya yük testleri, CI ve hava boşluklu çalıştırma doğrulaması. |
| **P3** | Industrial Intelligence arayüz tasarımı, görsel sistem, yerelleştirilmiş topoloji etkileşimi ve referans materyallerinin yerleşimi. Bu sırada deney arayüzü ölçüm anlamını korumalı. |

Önerilen sıra **TASK 01 duruş ve telemetri doğruluğu → alım bütünlüğü ve provenans → kalıcı işler, ölçek ve lab benchmark → Industrial Intelligence arayüzü**. RLS rol doğrulaması ve performans profili ilk iki adımla paralel yürütülebilir. Var olan geçmiş oturumlarda fazla sayım şüphesi ayrı bir veri düzeltme kararı gerektirir.

## TASK 01 önerilen kabul ölçütleri

1. İzole boş tenant, çevrimdışı tenant, gecikmiş telemetri ve zorlanmış istek hatasında API ve UI uygun durumu gösterir. Kanıt yetersizse puan/not boştur ve Dashboard sahte yüzde çizmez. Hazır ve güncel veri seti geçerli puanı korur.
2. Dashboard, Risk ve Filo eş kapsamlı ve eş puanlı fixture için aynı harf notunu gösterir. Seçilen eşiklerin bir altı, kendisi ve bir üstü test edilir. What-if projeksiyonu açık etiketlidir ve kaynak skoru değiştirmez.
3. `0/0` ve `0/1` sensör durumlarında canlı rozet görünmez. Güncel heartbeat bulunan fakat yeni gözlem gelmeyen durumda sensör sağlığı ve gözlem tazeliği farklı okunur. Pasif çalışma modu rozetinin metni ortamın güvenli olduğunu iddia etmez.
4. Yeni olay almayan akış tablosu kendiliğinden dönmez ve geçmiş akış özeti olarak görünür. Şablon, gözlem kanıtından ayrıdır. En az bir demo satırı ile bir gözlenen/port ipuçlu satırda TR/EN durumu ve kaynak etiketi doğrulanır.
5. Aynı organizasyon/tesis ve filtre için Dashboard, Envanter ve Rapor sayaçları sayfa büyüklüğü veya sayfa numarası değiştiğinde sabit kalır. 200'den fazla varlıklı ve boş fixture'lar test edilir. Görünür kapsam değiştiğinde sayaç etiketi de kapsamı gösterir.
6. Mevcut sensör ve frontend kontrolleri tekrar çalıştırılır. Backend tam koşusu aynı izole yöntemle kaydedilir. Performans eşiği ayrıca ölçülür ve mevcut başarısızlık raporlanır. Yeni davranışlar boş/hata/eski veri ve sınır değer regresyonlarıyla korunur.
