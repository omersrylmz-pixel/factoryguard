# TASK 07E.2B — Kesinti yönetimi ve veri dayanıklılığı

07E.1 denetimindeki kesinti sırasında henüz okunmamış veri sorununa karşı sensörün yerel SQLite kuyruğu genişletildi. 07E.2A kaynak kabulü ve olay tazeliği kuralları aynı şekilde uygulanıyor. [Sensör denetimi](TASK_07E1_SENSOR_ARCHITECTURE_AUDIT.md) · [Kaynak bütünlüğü](TASK_07E2A_SOURCE_INTEGRITY.md) · [Önceki kalıcı alım sözleşmesi](TASK_02_RELIABLE_INGESTION.md) · [Güvenlik modeli](SECURITY_MODEL.md) · [Mimari kararlar](DECISIONS.md)

## Önce ve sonra

| Önce | Sonra |
| --- | --- |
| Bir sensör için tek bekleyen parti. Backend yanıtından önce dosya konumu ilerlemiyordu. | FIFO SQLite kuyruğu. Parti, SHA-256 bütünlük özeti, dosya konumu, nesil ve normalizasyon bağlamı tek WAL işleminde yazılıyor. Yerel commit olmadan konum ilerlemiyor. |
| Gönderim engellenince yeni okuma da duruyordu. Heartbeat aynı döngüde ve veri gönderilmediyse çalışıyordu. | Sürekli çalışma kipinde toplama, teslim ve heartbeat ayrı zamanlanıyor. Ağ çağrıları SQLite transaction dışında. `--once` sınırlı bir senkron tanılama döngüsü ve yerel ölçüm çıktısı veriyor. |
| Kalıcı veri reddi bekleyen tek partiyi kilitliyordu. | Kalıcı ret, orijinal parti ve deneme geçmişiyle karantinaya taşınıyor. Kimlik hatası gönderimi ayrı durduruyor. |
| Kaynak silinmesi ve kuyruk yaşı API üzerinden görünmüyordu. | Yerel kuyruk ölçümü heartbeat ile geliyor. Sunucu ölçümün **kendi alım zamanını** saklıyor ve eski ölçümleri işaretliyor. |

## Kuyruk ve teslim

1. Toplayıcı normalleştirilen partiye yeni sabit kimlik atar. Yakalama kimliği, kaynak, yöntem ve olay zamanlarını gövdeyle beraber saklar. Dosya konumu ve cihaz/DNS bağlamı aynı SQLite commit'i içindedir. Eski bekleyen paket için kimlik ve gövde değiştirilmeden mevcut aday konum aynı işlemle uygulanır.
2. Gönderici sıradaki partinin ilk ve son deneme zamanını, sayısını ve deneme kaydını ağ çağrısından önce yazar. Sunucunun sensör kimliği ilk heartbeat ile eşleşir. Yeni isteklerde `X-Expected-Sensor-Id` de gönderilir.
3. Backend gözlem, katkı ve mevcut alım makbuzunu PostgreSQL'de birlikte commit eder. Birleşik batch API commit veya aynı gövdeyi tekrar teslim sonrası parti ve sensör kimliğini döndürür. İstemci beklenen kimlikleri ve öğe sayılarını kontrol eder. Bir PCAP birden fazla API parçasına bölünüyorsa tamamının makbuzu gerekir.
4. Yerel kayıt ancak bu doğrulamadan sonra kaldırılır. Gönderim sırasında kesinti veya kayıp yanıt aynı gövdeyi ve aynı alt parti kimliğini yeniden gönderir. Server mevcut makbuzu döndürür ve sayım yapmaz. Eski tarayıcı ve sensör istemcileri ek alanları kullanmadan API ile çalışabilir.
5. Karantina, reddedilen asıl gövdeyi, özetini, kimliğini, son kategori ve zamanı, her deneme zamanını ve sonucunu saklar. Başarıyla biten deneme geçmişi yerel kuyruktan çıkar. Son başarılı ağ teslim zamanı ve sunucu makbuzları kalır.

## Yeniden deneme ve karantina

| Durum | Davranış |
| --- | --- |
| Timeout, backend erişilemiyor, geçici sunucu hatası, 429 veya doğrulanamayan makbuz | Yerel parti korunur. Üstel üst sınır içinde jitter uygulanır, sonraki deneme UTC zamanı SQLite'da kalır. Saniye ve HTTP tarih biçimindeki `Retry-After` gönderim zamanını daha ileri alabilir. |
| Şema reddi, boyut/biçim reddi, parti kimliği çatışması veya yerel özet uyuşmazlığı | Parti ve deneme geçmişi korunarak karantinaya alınır. Kapasite varsa sonraki bekleyen parti gönderilebilir. |
| Karantina dolu | Reddedilmiş parti `quarantine_full` durumunda bekleyen kuyruk bütçesinde kalır ve yeniden gönderilmez. Teslim edilebilir diğer partiler sırayla ilerler. Karantina kapasitesi açıldığında reddedilmiş gövde oraya taşınır. |
| Kimlik bilgisi geçersiz, sensör iptal edilmiş veya kimlik eşleşmiyor | Kimlik kategorisi ayrı saklanır ve gönderim durur. Karantina kullanılmaz. İptal edilmiş anahtar sunucuda reddedilir. Devam bayrağı yalnız aynı kayıt, hedef ve anahtar için giderilmiş bir sorunda kullanılabilir. |
| Disk dolu, boş alan sınırı veya SQLite yazım sorunu | Mevcut gövde ve ofsetler korunur. Kayıt işlemi geri alınır. Yerel hata logu ve ulaşılabilirse heartbeat depolama durumunu gösterir. SQLite okunamıyorsa geri kalan ölçümler bilinmiyor olarak kalır. |

HTTP hata gövdeleri ve token loglanmaz. Dış hedefe yönlendirme takip edilmez. 401 yanıtı geçerli ama iptal edilmiş sensör için sabit hata başlığı taşır, böylece mevcut HTTP durum kodu korunur.

## Kapasite

| Ayar | Varsayılan | Gerekçe |
| --- | ---: | --- |
| `--queue-bytes` | 256 MiB | Yerel bekleyen UTF-8 JSON gövdesi bütçesi. 10.000 sentetik küçük gözlem yaklaşık 1,31 MiB aldı. Gerçek Zeek ve PCAP karışımı daha büyük olabilir. |
| `--queue-batches` | 4096 | Küçük partilerde de durum ve sorgu büyümesi sınırlanır. |
| `--min-disk-free` | 128 MiB | SQLite, WAL ve işletim sistemi için boş alan. Yeni gövde eklenirken gövde boyutunun üç katı kadar ek pay aranır. |
| `--age-warning-seconds` | 900 sn | Geciken teslim ilk tazelik penceresi ölçeğinde görünür olur. Kuyruk yaşı, trafik tazeliğinden ayrı ölçülür. |
| `--retry-min-seconds`, `--retry-max-seconds` | 2–300 sn | Arıza sırasında sık yeniden gönderimi sınırlar. Sunucunun daha uzun bekleme isteği korunur. |
| `--quarantine-bytes`, `--quarantine-batches` | 64 MiB, 128 | Kalıcı retler için sonlu ayrı bütçe. Kayıtlar otomatik silinmez. |
| `--send-interval-seconds` | 0,25 sn | Sürekli serviste ve parçalı teslimde istekler arasında taban aralık. Gerçek hız backend yanıt süresi ve rate limit ile düşebilir. |

Her seçenek için `FG_SENSOR_` önekli büyük harf ve alt çizgili eşdeğer ortam değişkeni var. Kota, bekleyen ve karantina **gövde** baytlarını ayrı ayrı sayar. Dosya sayfaları, WAL, checkpoint bağlamı ve deneme geçmişi disk rezerviyle izlenir. SQLite dosya büyüklüğü mantıksal kuyruk baytına eşit değildir. Tek bir parti kota içine sığmıyorsa konum ilerlemez. Disk sınırında mevcut bekleyen gövdeler korunur ve yer açılınca tekrar okunabilir.

## Zeek rotasyonu ve veri sınırı

- Dosya aygıt ve inode ile izlenir. İmza ve nesil, dosya adından bağımsız olarak konumu doğrular. İzlenen dizinde kalan düz rotasyon dosyaları yeni etkin dosyadan önce bütçe dahilinde okunur.
- Okuma açık dosya tanıtıcısından yapılır. Okunan aralık commit öncesi tekrar okunup karşılaştırılır. Kısa yazım veya okuma sırasında değişen nesil, kararsız konumun kaydedilmesine yol açmaz. Eksik son satır bir sonraki geçişe bırakılır.
- Dosyanın yeniden yazıldığı gözlenirse yeni nesil açılır. Kuyruk doluyken de dosya envanteri izlenir. Bilinen okunmamış konumu olan dosya kaybolursa ayrı kapsama boşluğu kaydı oluşturulur. Kısa süreli oluşup hiç görülmeden silinen bir dosyayı veya son taramadan sonra eklenip silinen satırları sistem sayamaz. Sıkıştırılmış ya da izlenen dizinin dışına taşınmış dosyalar bu okuyucunun dışında kalır.
- Zeek saklama süresi en az hedef kesinti süresi **artı** yeniden başlatma, birikmiş kuyruğu boşaltma ve geride kalan logları okuma payını kapsamalı. Disk hesabında ölçülen tepe normalize edilmiş bayt/saniye × hedef kapalı süre ile ayrı ham log üretim hızı ve saklama süresi çarpımı kullanılır. SQLite/WAL, karantina ve boş alan payları ayrıca eklenir.

## Sağlık ve kaynak bütünlüğü

Heartbeat ölçümü, bekleyen parti ve kayıt, gövde boyutu ve yaşı, en eski parti ve olay zamanı, karantina, son başarılı ve başarısız gönderim, hata kategorisi, sonraki deneme, depolama ve tespit edilmiş kapsama boşluğu bilgilerini taşır. Eski istemci veya ölçüm alınmadığında ilgili alanlar boştur. Eski heartbeat yeni ölçüm zamanı oluşturmaz. Sunucu offline eşiğine göre süresi dolmuş ölçümü `stale` verir. Sensör ayrıntıları böyle bir ölçümü tarihsel gösterir ve güncel kuyruğun bilinmediğini belirtir. Temasın yenilenmesi kuyruğun veya operasyonel gözlemin tazeliğini değiştirmez.

Geç teslim olay zamanını güncellemez. 07E.2A öncesinden devreden tek partiye yeni yöntem veya başka bir kaynak kanıtı eklenmez. Aynı sunucu makbuzunun geri dönmesi yeni trafik sayılmaz. Kapsama boşluğu sayacı yalnız tespit edilmiş dosya olaylarını ölçer. Fiziksel paket kaybı ve kayıp paket adedi bu kayıtlardan çıkarılamaz.

## Kurulum, geçiş ve geri dönüş

1. Eski çalışanı durdurup SQLite'ın tutarlı yedeğini al. Canlı WAL kullanan kurulumda tutarlı yedek için SQLite backup işlemini kullan. Önce ayrı ortamda backend migration ve yeni API'yi doğrula.
2. Backend'i önce yükselt. Yeni watch işlemini eski checkpoint yolu, aynı yerel sensör kimliği, URL ve anahtarla başlat. Yerel kimlik eski bir takma ad ise `--server-sensor-id` ile daha önce o checkpoint'i üreten kayıtlı sunucu UUID'sini gir. Bağlantı olmadan da yeni parti yazabilir. İlk teslim sunucu kimliği teyidi gerektirir.
3. Linux'ta durum dizinini servise özel `0700` tut. SQLite ana, WAL ve SHM dosyaları mevcutsa `0600` uygulanır ve yeni dosyalar için özel izin kullanılır. Windows'ta servis hesabına özel klasör ACL'si gerekir. Kuyruk şifreli değildir. Hedefe ve anahtara bağlı SHA-256 özet saklanır. URL veya anahtar değişiminde ayrı checkpoint kullanılır ve eski veritabanı arşivlenir.
4. PostgreSQL `07e2b51c0001` yalnız iki nullable sağlık alanı ekler. SQLite geçişi yeniden çalıştırılabilir. Eski daemon yeni kuyruğu işleyemez. Geri dönüş gerekirse son checkpoint'i ve karantinayı ayrıca arşivle ve izole olarak önceden alınmış tutarlı yedekten başla. Önceki koda doğrudan aynı checkpoint'i vererek bekleyen yeni kayıtları teslim edilmiş kabul etme.

Mevcut uygulama veritabanına migration uygulanmadı.

## Dayanıklılık ölçümü

10.000 sentetik normalleştirilmiş Zeek gözlemi yerel SQLite'a 500'erli 20 parti halinde yazıldı. PostgreSQL ve FastAPI gerçek test uygulamasında çalıştı. İstemci taşıyıcısı bağlantı kesintisini ve sunucu commit'inden sonra düşen yanıtı simüle etti. Deney, olay zamanından saatler sonra ingest yapıp gözlemin eski kaldığını da doğruladı. Testte gönderim aralığı 1 ms olarak ayarlandı ve bekleme saati simüle edildi. Süre, kurulum varsayılanlarının veya fabrika kapasitesinin ölçümü değildir.

| Ölçüm | Sonuç |
| --- | ---: |
| Üretilen / yerel kuyruğa alınan / benzersiz kabul edilen | 10.000 / 10.000 / 10.000 |
| Yeniden teslim edilen / eklenen mükerrer gözlem | 500 / 0 |
| Karantinaya alınan / eksik olduğu doğrulanan | 0 / 0 |
| Kaydedilmiş kapsama boşluğu / ölçülemeyen kapsama | 0 / bilinmiyor |
| Tepe kuyruk | 20 parti, 1.374.480 bayt gövde |
| Tepe kuyruk anında yerel SQLite dosyaları | 1.482.752 bayt |
| Bağlantı döndükten sonra boşalma | Son hedefli çalıştırmada 17,298 sn, tam pakette 12,683 sn. Retry bekleme süresi simüle edildi. |

Ayrı kapasite deneyinde parti limiti bire düşürüldü. İlk 120 Zeek oturumu kuyrukta korunurken 121. satır logda bekledi. Yer açılınca 121 benzersiz oturumun tamamı teslim edildi. İkinci varyantta okunmamış satırı içeren rotasyon dosyası silindi. Tek kapsama boşluğu kaydı oluştu, mevcut parti tutuldu. Bu tespit gerçek paket kaybını ölçmez.

## Bilinen sınırlar

- Fiziksel Zeek yakalama durumu, paket kaybı ve hiç görülmemiş dosyalar gözlemden ölçülemez. Hızlı inode yeniden kullanımı ve aynı baytlarla yeniden yazım bazı dış rotasyonları ayırt edilemez kılabilir.
- Eski yerel takma adlar, sunucu UUID'sini SQLite içinde kanıtlamaz. Bu eşlemenin doğru kayıttan geldiğini geçişi yapan yönetici teyit eder. Önceden birden çok sensörün paylaştığı eski SQLite dosyası otomatik açılmaz. Böyle bir kurulumda özgün dosya saklanmalı ve sensöre ait eski satırlar ayrılmış bir checkpoint kopyasına alınmalıdır.
- Aynı checkpoint için tek daemon kilidi var. Bir PCAP'ın alt partileri ayrı commit edilir. Geçerli önceki parçalar işlenmişken sonraki parça reddedilebilir. Orijinal gövde karantinada saklanır. Makbuzlar alt parti bazındadır.
- PCAP ayrıştırıcısı dosyayı belleğe okur. Büyük arşivler için spool boyutlandırması ve üreticinin tamamlanmış dosyayı atomik adlandırması gerekir. Disk kotası yerel gövdeyi korur. Ham kaynak dosyalarının tutulması işletim politikasına bağlıdır.
- Dosya envanteri ve deneme geçmişi SQLite'da fiziksel alan kullanır. Sistem disk rezervine dayanır. Gözlem kanıtlarına otomatik silme uygulanmaz. Gerçek fabrika ağı veya kurulum ACL'leri bu testlerde kullanılmadı.

## Test sonuçları

| Kontrol | Sonuç |
| --- | --- |
| Tam backend, izole PostgreSQL | **113 geçti**. Boş şemada Alembic yükseltme ve geri dönüş, dolu önceki şemadan kanıtı koruyan geçiş, kuruluş izolasyonu, kaynak kabulü, 10.000 gözlem mutabakatı ve mevcut performans eşikleri doğrulandı. |
| Son teslim entegrasyonu kontrolü | **3 geçti**. Son kuyruk kontrollerinden sonra 10.000 gözlem deneyi, sağlık ayrımı ve uçtan uca tekrar teslim yeniden çalıştırıldı. |
| Tam sensör | **66 geçti**. Gerçek yerel mock HTTP, kontrollü bağlantı kesintisi, süreç ortasında kapatma, dosya rotasyonu ve truncation, disk/kuyruk kapasitesi, karantina ve kimlik testleri dahil. |
| Tam frontend | **99 geçti**. Süresi dolmuş sağlık raporu ve ölçülmeyen sayılar Türkçe ve İngilizce doğrulandı. |
| Frontend typecheck ve üretim derlemesi | İkisi de başarılı. Derlemede Rolldown bağımlılık direktifi ve eklenti zamanlaması uyarıları görüldü. |

Backend test araçları Starlette `TestClient` bağımlılık uyarısı verdi. SQLite legacy migration testi özgün gövdenin baytlarını, parti kimliğini ve aday konumu kontrol eder. [PostgreSQL teslim senaryoları](../backend/tests/test_delivery_resilience.py) · [Sensör dayanıklılık senaryoları](../sensor/tests/test_delivery_resilience.py) · [Frontend veri bütünlüğü](../frontend/src/__tests__/dataIntegrity.test.tsx)

## Değişen dosyalar

- Sensör: `sensor/checkpoint.py`, `sensor/delivery.py`, `sensor/daemon.py`, `sensor/cli.py`, `sensor/exporter/http_exporter.py`.
- Backend: `backend/app/core/deps.py`, `backend/app/models/sensor.py`, `backend/app/modules/ingestion/{router,schemas,service}.py`, `backend/app/modules/sensors/{router,telemetry}.py`, `backend/migrations/versions/20261223_07e2b51c0001_queue_health.py`.
- Arayüz: `frontend/src/pages/SensorsPage.tsx`, `frontend/src/types/api.ts`.
- Regresyonlar: `backend/tests/{test_delivery_resilience,test_task02_reliable_ingestion}.py`, `sensor/tests/{test_delivery_resilience,test_persistent_checkpoint,test_daemon_and_deep_dpi}.py`, `frontend/src/__tests__/dataIntegrity.test.tsx`.
