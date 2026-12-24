# TASK 07E.2C — Sensör sağlık modeli ve telemetri güvenilirliği

07E.2C, kayıtlı bir sensörün bağlantısını, operasyonel kanıtını ve veri teslimini ayrı boyutlarda değerlendirir. Dashboard, uygulama çubuğu, sensör ayrıntısı ve filo API'si aynı backend kararlarını kullanır. [07E.1 denetimi](TASK_07E1_SENSOR_ARCHITECTURE_AUDIT.md) · [07E.2A kaynak kabulü](TASK_07E2A_SOURCE_INTEGRITY.md) · [07E.2B teslim](TASK_07E2B_DELIVERY_RESILIENCE.md) · [07D.4 kapsam sözleşmesi](TASK_07D4_FINDINGS_FINAL.md) · [Güvenlik modeli](SECURITY_MODEL.md) · [Kararlar](DECISIONS.md)

## Sağlık modeli ve karar matrisi

| Boyut | Karar | Kanıt ve sınır |
| --- | --- | --- |
| Bağlantı | `awaiting_first_contact`, `online`, `offline`, `disabled`, `unknown` | Yeni kayıtta ilk doğrulanmış temas beklenir. Eski ve kökeni belirsiz `last_seen_at` tek başına çevrimiçi yapmaz. Son doğrulanmış temas, varsayılan olarak `now − 180 s ≤ at ≤ now` aralığında ise çevrimiçi. İptal önceliklidir. Gelecek temas saati bilinmiyor olarak kalır. |
| Operasyonel gözlem | `current`, `delayed`, `no_observations`, `unmeasurable`, `not_applicable` | 07E.2A ile kabul edilmiş olay zamanı değerlendirilir. `now − 900 s ≤ at ≤ now` güncel. Daha eski kabul edilmiş olay gecikmiş olarak görünür. Gelecek veya doğrulanmamış eski zaman tazelik yaratmaz. Archive profili için canlı gözlem uygulanamaz. |
| Teslim | `no_delivery`, `successful`, `pending`, `retrying`, `delayed`, `identity_issue`, `quarantined`, `unknown` | Yalnız güncel yerel rapordan. Son başarılı gönderim ve son başarısız deneme ayrı zamanlardır. Başarı daha yeniyse eski geçici hata aktif sayılmaz. Etkin retry, karantina ve kimlik duruşu ayrıca görünür. Heartbeat başarılı teslim kanıtı oluşturmaz. |
| Kuyruk | `empty`, `backlog`, `aged`, `capacity`, `unknown` | Öğe sayısı, bayt, en eski olay/parti zamanı ve yaş ayrı. Kullanım ile yapılandırılmış sınır ikisi de varsa iki ayrı yüzde hesaplanır. Sınıra dayanım gerçek değerle karşılaştırılır ve gösterim yuvarlamasına bağlı değildir. Yerel saat geriye gittiyse negatif yaş yerine yaş bilinmiyor olarak kalır. |
| Depolama | `available`, `queue_capacity`, `disk_reserve`, `disk_full`, `sqlite_write_error`, kaynak sorunları veya `unknown` | Güncel sensör raporu kullanılır. Yerel disk rezervi, dolu disk veya SQLite yazma sorunu, birikmiş kuyrukla aynı anlama gelmez. |
| Veri kalitesi | `accepted`, `delayed`, `attention`, `unknown` | Son doğrulanmış sensör girişinin öğe bazlı kabul kararları kullanılır. Olay zamanı gelecekteyse veya köken kanıtı yetersizse ayrı nedenler üretilir. Kabul görünümü son sensör alımından itibaren yapılandırılmış gözlem penceresi boyunca günceldir. Web üzerinden yapılan dosya ve demo analizleri bu kalite özetini silmez. |
| Kapsama | `gaps_detected`, `no_detected_gaps`, `unknown` | Yalnız bildirilen, dosya düzeyinde tespit edilmiş boşluk sayısı. Ölçülen sıfır ile eksik değer ayrı tutulur. |
| Ölçüm güncelliği | `current`, `stale`, `unknown` | Sunucu kuyruk bildiriminin alım zamanını tutar. Sensör çevrimiçiyse ve bildirim temas eşiği içindeyse kuyruk güncel sayılır. Eski ölçümün ham değeri ve zamanı erişilebilir kalır. Yeni ölçümsüz heartbeat, eski raporu tazelemez. |

Temas ve operasyonel tazelik eşikleri yapılandırılabilir. Sınırlar dahil, gelecekteki zamanlar hariçtir. Operasyonel gözlem ve bağlantı bağımsızdır. Bir sensör 180 saniye sonra çevrimdışı iken en son kabul edilen gözlemi hâlâ 900 saniyelik pencerede olabilir. Trafik kaydı yokluğu tek başına arıza nedeni olarak kullanılmaz.

## Genel durum ve etkin nedenler

Öncelik sırası `disabled → disconnected → critical → review → delayed → setup_pending → insufficient_data → normal`.

- Kritik nedenler arasında kimlik nedeniyle teslimin durması, kuyruk sınırı, disk rezervi/dolu disk ve SQLite yazma hatası bulunur.
- İnceleme nedenleri arasında karantina, geçici teslim sorunu, kaynak okuma sorunu, geçersiz veya yetersiz kaynak kanıtı ve tespit edilmiş kapsama boşluğu bulunur. Temas güncelken eski kuyruk bildirimi de inceleme nedeni olur.
- Gecikme, operasyonel gözlem yaşının, yerel kuyruk yaşının veya kabul edilmiş geç gelen olayların sonucudur. Aynı anda teslim yeniden deneniyorsa gecikme nedeni API'de korunur.
- `normal`, bildirilen ölçümlerin tutarlı olduğu durumdur. Çevrimiçi temas, başarılı teslim, boş kuyruk, uygun depolama, güncel kapsama ölçümü ve kabul edilmiş kaynak kanıtı gerekir. Canlı profilde güncel operasyonel gözlem gerekir. Archive profili bu son koşuldan muaftır.

API bütün etkin nedenlerin kodunu ve düzeyini döndürür. `missing_measurements` ölçülmeyen veya yeterli kanıtı olmayan alanları belirtir. Fiziksel yakalama, Zeek süreç sağlığı, NIC durumu, paket kaybı ve saat sapması mevcut kanıtla bağımsız ölçülemez. Arayüz normal durumu “Bildirilen göstergeler normal” diye gösterir. Veri kaynağı veya donanım için sabit TX ve bağlantı hızı ifadesi kullanılmaz. Mevcut güvenlik riski puanına dokunulmadı ve sensör sağlığı için sayısal bir puan eklenmedi.

## API, uyumluluk ve çoklu sensör

- `GET /api/v1/sensors`, `GET /sensors/{id}`, `GET /sensors/{id}/health`, kayıt, profil güncelleme ve heartbeat yanıtı aynı `health` nesnesini kullanır. Nesne bağlantı, gözlem, teslim, depolama, kuyruk, veri kalitesi, kapsama, ölçüm güncelliği, genel durum, tüm nedenler ve eksik ölçümleri içerir.
- `evaluated_at` sunucu değerlendirme zamanı, `reported_at` son kuyruk bildiriminin sunucu alım zamanı. `last_authenticated_contact` ve `last_operational_observation` ayrı tutulur. `last_successful_delivery` ve `last_failed_delivery_attempt` yerel sensörün bildirdiği geçmiş zamanlardır. Backend başına ölçülmüş saat farkı olarak kullanılmazlar.
- `GET /api/v1/sensors/summary?site_id=…` toplam, çevrimiçi, çevrimdışı, ilk temas bekleyen, devre dışı, bilinmeyen ve inceleme gerektiren sensör sayılarını döndürür. Filo özeti kuruluş ve tesis için aynı toplama modelini kullanır. Bağlantı kategorileri ayrık ve toplam sayıya eşittir. `requires_attention` ayrıca sayılır ve çevrimiçi veya çevrimdışı kategorisiyle örtüşebilir. Bir sağlıklı cihaz başka bir sensörün sorununu gizlemez.
- Eski `connectivity_status`, `is_connected`, `observation_status`, kuyruk göstergeleri ve zaman alanları korunur. Örneğin eski sözleşmede ilk temas bekleyen kayıt `offline` kalır. Yeni UI ayrımı `health.connection_status` üzerinden yapar. Eski istemcilerin kapasite alanlarını göndermesi gerekmez.
- Yeni sensör heartbeat'inde `max_queue_bytes`, `max_pending_batches` ve `min_disk_free_bytes` isteğe bağlı bildirilir. PostgreSQL şeması değişmedi. Son sensör kalite kanıtı mevcut alım JSON'u içinde saklanır ve web analizi eski alan anlamını korur.
- Dashboard, uygulama çubuğu ve Sensörler sayfası backend'in sensör durumlarını toplar ve etiketler. Tarayıcı eşikleri yeniden uygulamaz. Veri kapsamı seçicisi risk ve gözlem sorgularına etki eder. Sensör bağlantı sayıları kuruluş ve tesis filtresine bağlıdır.

## Bilinen sınırlamalar

- Sensör bağlantı kuramadığı veya anahtar iptal edildiği sırada yerel hatasını sunucuya bildiremeyebilir. Backend son ölçümün yaşını ve temas ayrımını gösterir. İptal edilmiş kayıt sunucu tarafından ayrı tanınır.
- Son kuyruk sağlık bildirimi bir snapshot'tır. İki heartbeat arasındaki yerel durum geçmişi tutulmaz. Son kaynak kalitesi güncel küçük bir pencereyi değerlendirir. Daha eski olay kanıtları alım makbuzlarında ve kaynak kayıtlarında kalır.
- “Tespit edilen boşluk yok” ifadesi denetlenen yerel kaynakların raporuna aittir. Hiç görülmeden silinen loglar, fiziksel aynalama, NIC sayacı ve paket kaybı bu değerlendirmeyle doğrulanamaz.
- Mevcut uygulama veritabanı ve saha ağı doğrulama kapsamında kullanılmadı.

## Test sonuçları

| Kontrol | Sonuç |
| --- | --- |
| Tam backend, izole PostgreSQL | **122 geçti**, 168,62 saniye. Starlette `TestClient` bağımlılık uyarısı verdi. |
| Tam sensör | **67 geçti**, 19,88 saniye. |
| Tam frontend | **100 geçti**, 10 test dosyası. |
| Typecheck ve üretim derlemesi | İkisi de başarılı. Rolldown, bağımlılıktaki `use no memo` direktifi için uyarı verdi. |

Kontrollü saat senaryoları ilk teması, çevrimdışı ve geri dönüşü, 180/900 saniyenin dahil sınırlarını, hiç veya eski gözlemi, teslim hatasıyla birlikte başarılı heartbeat'i, kuyruk boşalmasını, karantinayı, disk/SQLite hatasını, kapsama boşluğunu, eski ölçümü ve gerçek sıfırı doğruladı. Geçmiş PCAP ve demo analizleri, archive profili, iptal, gelecekteki ve gecikmiş olay, eşzamanlı nedenler, farklı tesisler ve kuruluş izolasyonu da sınandı. Sensör testi saat geri alındığında kuyruk yaşının bilinmiyor kaldığını, frontend testi karışık filo sayaçlarını ve iki dilde eski ölçüm metnini kontrol etti. [Backend sağlık testleri](../backend/tests/test_sensor_health.py) · [Sensör teslim testleri](../sensor/tests/test_delivery_resilience.py) · [Frontend sağlık gösterimi](../frontend/src/__tests__/dataIntegrity.test.tsx)

## Değişen dosyalar

- **Backend** · `backend/app/modules/sensors/{health,telemetry,router}.py`, `backend/app/modules/organizations/router.py`.
- **Sensör** · `sensor/checkpoint.py`.
- **Frontend** · `frontend/src/types/api.ts`, `frontend/src/utils/telemetryStatus.ts`, `frontend/src/pages/SensorsPage.tsx`, `frontend/src/layouts/AppLayout.tsx`, `frontend/src/components/dashboard/{dashboardData,DashboardPanels,DashboardSecondaryAnalysis,MultiSiteFleetCard,SpanTelemetryOscilloscope,useDashboardOverview}.*`.
- **Testler** · `backend/tests/test_sensor_health.py`, `sensor/tests/test_delivery_resilience.py`, `frontend/src/__tests__/dataIntegrity.test.tsx`.

## 07E.3 ve 07E.4 için mevcut sağlık alanları

- Kurulum doğrulaması için profil, ilk temas bekleme durumu, son doğrulanmış temas, son heartbeat, son ölçüm, son başarılı teslim, son operasyonel gözlem ve etkin kaynak kabul nedenleri.
- Sensör arayüzü için genel durum ve bütün nedenler, boyut durumları, kuyruk ve karantina, iki kapasite sınırı, bekleyen en eski olay, disk/kapsama durumu, ölçüm güncelliği ve eksik ölçüm listesi.
- Filo görünümü için kuruluş ve tesis düzeyinde bağlantı dağılımı ve örtüşebilen inceleme sayısı.
