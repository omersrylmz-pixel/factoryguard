# TASK 01 — Veri Bütünlüğü, Güvenlik Duruşu ve Telemetri Doğruluğu

15 Aralık 2026 · `feature/task-01-data-integrity` · başlangıç `b8aaebea108174838b0abb74af711685d4f2cbc2`

## Kök nedenler ve uygulanan değişiklikler

| Konu | TASK 00 davranışı | TASK 01 davranışı |
| --- | --- | --- |
| Güvenlik duruşu | Boş kapsam ve eksik istek yanıtı 100/A gösterebiliyordu. Dashboard, Risk API’si ve Filo farklı formül veya eşikler kullanıyordu. | Tek backend politikası. Yetersiz veya eski kanıtta puan ve not boş. HTTP hatası ayrı gösterilir. Geçerli `0/F` normal puan olarak görünür. |
| What-if | Sabit puan artışları ve istemciye özel not eşikleri vardı. | Backend aynı formül ve eşiklerle karşı-olgusal puan verir. Puan yalnızca geçerli kaynak skoru varsa simüle edilir. |
| Sensör durumu | `last_seen_at` heartbeat, alım ve dosya analizini bir arada temsil ediyordu. Başlıklarda `LIVE`, kenar çubuğunda `SAFE` ve ölçülmemiş 0 Tx iddiası vardı. | Kayıt, kimliği doğrulanmış sensör teması, heartbeat, başarılı alım ve olay zamanları ayrı. Kenar çubuğu pasif çalışma modunu, erişilebilirliği ve gözlem durumunu gösterir. |
| Akışlar ve kanıt | Geçmiş akışlar zamanlayıcıyla dönerken paket akışı gibi sunuluyor, hex şablonu satırdaki IP ve protokol bilgileriyle birleştiriliyordu. | Akış özeti, son gözlem zamanı azalan ve eşitlikte kimlik sırasıyla sabitlenir. Filtreleme, ayrıntı, daha fazla satır ve JSON ihracı korunur. Eğitim referansı ayrı kartta, kayıt ayrıntısı yalnızca saklanan alanları gösterir. |
| Envanter | Bekleyen ve endüstriyel cihaz sayısı, sayfalı envanterde mevcut sayfadan ve Dashboard’da ilk 200 varlıktan hesaplanıyordu. | SQL agregasyonu, sorgunun tamamında aynı kiracı ve filtrelerle çalışır. Kapsam ve sayfa ihracı ayrı etiketlenir. KPI sayıları ara animasyon değerleri çizmeden gösterilir. |
| Bulgu eylemleri | RDP izolasyonu ve firmware yaması metni, yalnızca kayıt durumunu değiştiren işlemleri teknik müdahale gibi sunuyordu. | Dashboard’daki bu işlemler listelenen açık bulguları `investigating` durumuna taşır. Risk ekranındaki açık durum iş akışı kullanılabilir. Yeni ve değişen metinler Türkçe ve İngilizcedir. |

## API sözleşmesi

- `GET /api/v1/risks/posture[?site_id=...]` artık nullable `health_score`, `grade`, `status_label` ve `verified_asset_ratio` döndürür. `evidence_status`, `evidence_reason`, `calculated_at`, `last_observation_at` ve `last_sensor_observation_at` kanıtı açıklar. `projections` geçerli puan olduğunda `verify`, `baseline`, `cve`, `remote` senaryoları için `{health_score, grade}` taşır. `affected_assets` açık ve incelemedeki ilgili kurallara göre farklı varlık kimliklerini sayar.
- `GET /api/v1/organizations/{id}/fleet-overview` site satırlarında aynı duruş sözleşmesini kullanır ve `posture` alanında organizasyon sonucunu döndürür. `average_health_score`, puanlanabilen sitelerin aritmetik ortalamasıdır. `scored_sites` kapsamı açıklar. Puanlanabilen site yoksa ortalama boştur. Kayıtlı varlığı olmayan sitenin doğrulama yüzdesi boştur.
- `/sensors`, `/sensors/{id}`, sağlık ve heartbeat yanıtları `last_contact_at`, `last_heartbeat_at`, `last_ingested_at`, `last_observation_at`, `last_sensor_observation_at`, `last_historical_observation_at`, `last_ingestion_source`, `observation_status` ve iki eşiği verir. `last_seen_at` uyumluluk alanı olarak durur. `/ingest/observations` ve `/ingest/communications` isteğe bağlı `capture_source` (`sensor`, `historical`, `unknown`) kabul eder. `demo`, sunucunun örnek ve CLI yollarından atanır.
- `/assets` önceki `items` ve `total` alanlarını korur, `counts` içinde `total`, `verified`, `unverified`, `industrial` ekler. `/reports/summary.assets` aynı tanımları kullanır. IEC hazırlık alt puanları için gerekli payda yoksa sonuç boştur. Tüm FR puanları hesaplandığında genel hazırlık yüzdesi üretilir.
- İletişim listesi/grafiği ve varlık detayı iletişim/gözlem satırlarına `provenance` eklenir. `protocol_confidence` bununla ayrı taşınır. Yeni Alembic başı `a421db2e910f`. Mevcut satırlar korunur. Yeni sütunlarda eski provenans `unknown`, doğrulanabilir zamanlar boş kalır. Üretime geçerken backend, Alembic göçü, frontend ve yeni kaynak etiketini gönderen sensör sürümü birlikte planlanmalı.

## Kanıt yeterliliği ve puan politikası

- **Hazır (`ready`)** için seçilen organizasyon veya tesiste en az bir varlık ve yetkisi iptal edilmemiş bir sensörden taze, `capture_source=sensor` olarak alınmış bir gözlem/akış zaman damgası gerekir. Kimlik doğrulaması, sensörün beyan edilen çalışma akışını tanımlar. Bu seviyede fiziksel yakalama, tüm ağın kapsanması veya zaman damgasının dış kaynaktan doğrulanması garanti edilmez.
- **Yetersiz (`insufficient_data`)** boş varlık kapsamı veya sensör gözlemi yokluğu anlamına gelir. Tarihsel, demo ve kaynağı bilinmeyen veriler tek başına güncel puan oluşturmaz. **Eski (`stale`)** son sensör gözleminin tazelik penceresi dışında kalmasıdır. Her iki durumda puan ve not `null`; HTTP hatalarında arayüz ayrı hata metni gösterir ve önbellekteki puanı gizler.
- Yetkili kapsamın `open` ve `investigating` bulguları ağırlıklandırılır. Kritik 18, yüksek 9, orta 4, düşük 1. Envanter cezası `int((1 − round(doğrulanan / toplam, 2)) × 15)`. `100 − cezalar` sonucu 0–100 aralığına sıkıştırılır. Korunan Risk API eşikleri A ≥ 90, B ≥ 75, C ≥ 60, D ≥ 40, F < 40. Formül metnindeki eski yuvarlama hatası düzeltildi.
- What-if, tüm varlıklar doğrulansaydı veya seçilen kurala ait tüm açık/incelemedeki bulgu cezaları kaldırılmış olsaydı puanın ne olacağını hesaplar. Kartların incelemeye alma işlemi bu karşı-olgusal sonucu uygulamaz. Puan 0’a sıkıştırılmış olsa bile simülasyon toplam ham cezadan başlar.

## Sensör erişilebilirliği, UTC ve provenans

| Alan | Anlam |
| --- | --- |
| `created_at` | Sensör kaydı. Çevrimiçi olma veya veri gönderme kanıtı sayılmaz. |
| `last_contact_at`, `last_heartbeat_at` | Kimliği doğrulanmış sensör temasının ve özel heartbeat’in sunucu zamanı. Sensör anahtarıyla sağlık isteği de mevcut heartbeat davranışını sürdürür. Varsayılan çevrimdışı eşiği 180 sn (`FG_SENSOR_OFFLINE_THRESHOLD_SECONDS`). |
| `last_ingested_at`, `last_ingestion_source` | Sensör veya dosya yolundan kabul edilen en son veri paketinin sunucu zamanı ve kaynak türü. Salt heartbeat bu alanları değiştirmez. |
| `last_observation_at` | Kabul edilmiş demo dışı kayıtların en yeni geçerli olay zamanı. Bu değer tek başına akışın canlı olduğunu göstermez. Gelecekteki olay zamanları tazelik ilerletmez. |
| `last_sensor_observation_at`, `last_historical_observation_at` | Sensör olarak beyan edilen sürekli girişler ve dosya/tarihsel analizler için ayrı son olay zamanları. Tazelik eşiği varsayılan 900 sn (`FG_OBSERVATION_FRESHNESS_SECONDS`). |

Saatler timezone-aware UTC olarak değerlendirilir. İsteklerdeki farklı ofsetler UTC’ye çevrilir. Eski istemcilerin ofsetsiz kayıtları UTC kabul edilir. `watch` Zeek dizininden çıkan paketleri sensör gözlemi olarak beyan eder. PCAP spool, tek seferlik Zeek export ve kullanıcı dosya yüklemeleri tarihsel analizdir. Örnek gerçek Modbus senaryosu tarihsel, üretilmiş ve elle yazılmış örnekler demo olarak işaretlenir. Eşikler API ortam değişkenleri ve Compose ortamı üzerinden ayarlanabilir.

Sensör çevrimdışı olduktan sonra son gözlem bir süre daha taze olabilir. Benzer biçimde çevrimiçi sensörün hiç gözlemi olmayabilir. Arayüz iki bilgiyi birlikte ve ayrı etiketlerle gösterir. Birleşik akış farklı bilinen kaynaklardan yeni oturumlar içeriyorsa `mixed` gösterilebilir. Kaynağı belirlenemeyen eski katkılarda `unknown` korunur. Modbus referans hex’i sabit eğitim örneğidir. Hiçbir akış kaydından ham paket içeriği türetilmez.

## Sayaç tanımları

| Metrik | Tanım |
| --- | --- |
| Toplam varlık | Mevcut organizasyon/tesis ve sorgu filtrelerindeki envanter satırları. Envanter sayfa boyutu ve offset hariç. |
| Doğrulanan / bekleyen | Aynı kapsamda `is_verified=true` / `toplam − doğrulanan`. |
| Endüstriyel varlık | Kayıtlı PLC, HMI, SCADA sunucusu, endüstriyel PC veya mühendislik iş istasyonu. Port ve isim ipuçları sayaç tanımına dahil edilmez. |
| Kayıtlı iletişim | Birleştirilmiş iletişim satırı. Paket veya oturum toplamından farklıdır. Saklanan demo, tarihsel ve kaynak bilgisi belirsiz kayıtlar da sayılabilir. Network arama/protokol filtresi, eşleşen grafiği sayar. Topoloji düğümleri yalnızca akışa bağlı varlıklardır. |
| Çevrimiçi sensör | İptal edilmemiş ve kimliği doğrulanmış son teması erişilebilirlik penceresinde bulunan sensör. Gözlem üretme durumundan bağımsız sayılır. |

Dashboard toplamları tüm organizasyonu, envanter mevcut API filtrelerini, rapor seçilen tesisi veya tüm organizasyonu kapsar. Envanter JSON ihracı mevcut sayfayı, CSV tüm organizasyon envanterini çıkarır ve bu kapsamlar düğmelerde yazılıdır. Filtreli görünümde seçimsiz toplu doğrulama yalnızca gösterilen sayfadaki bekleyen varlıkları hedefler.

## Değişen dosyalar

- **Backend sözleşmeleri ve hesap:** `backend/app/modules/risk_engine/{posture,router}.py`, `organizations/router.py`, `assets/{metrics,router,schemas}.py`, `communications/router.py`, `reports/router.py`.
- **Telemetri ve kaynak:** `backend/app/modules/sensors/{telemetry,router,jobs}.py`, `ingestion/{router,schemas,service}.py`, `backend/app/models/{asset,sensor}.py`, `backend/app/{cli.py,core/config.py}`, `backend/migrations/versions/20261215_a421db2e910f_telemetry_provenance.py`, `sensor/{cli.py,daemon.py,exporter/http_exporter.py}`.
- **Dağıtım ayarları:** `deployment/compose.yaml`, `deployment/.env.example`.
- **Frontend:** `frontend/src/types/api.ts`, `utils/telemetryStatus.ts`, `layouts/AppLayout.tsx`, `components/{ui.tsx,CommandPalette.tsx}`, `components/dashboard/{MultiSiteFleetCard,OnboardingWizard,SpanTelemetryOscilloscope}.tsx`, `components/sensors/ProtocolReference.tsx`, `pages/{DashboardPage,RisksPage,AssetsPage,AssetDetailPage,SensorsPage,NetworkPage,ReportsPage,LoginPage}.tsx`.
- **Testler:** `backend/tests/test_task01_data_integrity.py`, `test_hardening.py`, `test_phase12_fleet_async_and_sso.py`, `test_sensors_ingestion.py`, `frontend/src/__tests__/dataIntegrity.test.tsx`. Eski başarı iddiaları korunarak yeni saat ve kanıt alanlarına uygun fixture hazırlandı.

## Doğrulama

Windows, Python 3.13.2 ve yerel, geçici PostgreSQL 16. Geliştirme veritabanı testlerde kullanılmadı. Tarayıcı, backend testlerinden ayrı geçici veritabanıyla çalıştı.

| Kontrol | Sonuç |
| --- | --- |
| Tam sensör pytest | 47 geçti, 0 başarısız, 0 atlandı. |
| Tam backend pytest | 83 geçti, 1 başarısız, 0 atlandı. 49,23 sn. Başarısız olan mevcut `test_bulk_ingestion_and_risk_evaluation_performance`. Bir Starlette TestClient uyarısı. |
| Backend performans testi tekil tekrar | 0 geçti, 1 başarısız, 0 atlandı. Ölçülen iş süresi **7,31 sn**; tüm test süresi 11,14 sn. |
| Frontend Vitest | 3 dosya, 14 geçti, 0 başarısız, 0 atlandı. |
| TypeScript ve üretim derlemesi | `tsc --noEmit -p tsconfig.json` ve `vite build --outDir <geçici-dizin>` başarılı. İzlenen derleme önbelleği korunarak adımlar ayrı çalıştırıldı. Rolldown mevcut React compiler runtime `use no memo` derleme uyarısını verdi. |
| Lint | Repo/npm/CI’da lint betiği bulunmadı. Lint çalıştırılmadı. |

5 sn eşiği korundu. Aynı testin TASK 00 ölçümleri tam koşuda **7,41 sn**, tekil koşuda **9,14 sn**. TASK 01 ölçümleri sırasıyla **5,84 sn** ve **7,31 sn**. Bu değerler iki yerel koşunun süreleridir. Yük/altyapı etkisi ayrıştırılmadığı için performans iyileşmesi olarak genellenemez.

Tarayıcıda boş organizasyon, çevrimdışı sensör, 2004 tarihli yerel PCAP’in 2026’daki alımı, taze gözlem ve gerçek istek hatası görüldü. İzole API durdurulunca Dashboard önceki skoru gizledi. Taze kanıt bulunan kapsamda Dashboard, Risk ve Filo `0/F` gösterdi. 240 varlık, 120 doğrulanan, 120 bekleyen ve 40 endüstriyel varlık Dashboard/Envanter/Raporlar arasında karşılaştırıldı. Envanterin ikinci sayfası aynı 240 kayıt kapsamını gösterdi. Otomatik testler deterministik saatle eski/taze gözlemleri, not sınırlarını, organizasyon/tesis izolasyonunu ve Türkçe/İngilizce durumları kapsadı.

[Boş kapsam](TASK_01_EMPTY.jpg) · [Geçmiş akış ve protokol referansı](TASK_01_HISTORICAL.jpg) · [Geçerli duruş](TASK_01_FRESH.jpg) · [Envanter](TASK_01_INVENTORY.jpg) · [API hatası](TASK_01_API_ERROR.jpg)

## Kalan sınırlar ve önerilen TASK 02

Güncel puan, taze sensör kanıtı olan kapsam içindeki tüm mevcut bulgu ve envanteri kullanır. Tek gözlem tüm tesisin izleme kapsamını kanıtlamaz. Kural ve varlık girdileri demo/tarihsel verilerle birleştirilebilir. Tarihsel akışlar için paket kimliği ve saklanan ham içerik bulunmadığından eski katkılara geriye dönük kaynak ataması yapılamıyor. Canlı paket akışı sunulmuyor. Testler üretim OT ağına bağlanmadı. Fiziksel SPAN doğrulaması ve uzun süreli yük ölçümü ayrı çalışma gerektiriyor.

Önerilen TASK 02, Zeek checkpoint’i ve idempotent alımı birlikte ele almalı. Büyüyen günlüklerin kümülatif sayımını, döndürme ve yeniden başlatmayı, birden çok kaynak katkısını, kalıcı capture/batch kimliklerini ve geçmiş sayaçlar için kontrollü düzeltme politikasını kapsamalı. Aynı aşamada alım sorgu sayısını ve 5 saniyelik performans testinin darboğazını ölçmek, gerçek PCAP/Zeek doğrulamasının tekrarlanabilirliğini artırır.
