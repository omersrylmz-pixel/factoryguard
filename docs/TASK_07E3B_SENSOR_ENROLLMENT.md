# TASK 07E.3B — Sensör eşleştirme ve kimlik yaşam döngüsü

FactoryGuard, mevcut sensör belirtecini SHA-256 parmak iziyle doğrulamaya devam eder. Yeni akışta yönetici kayıt açar, kısa ömürlü bir kod verir ve Linux sensörü kendi anahtarını korumalı dosyaya yazar. Sensörün ilk doğrulanmış teması, sunucuda kalıcı ilk veri alımı ve kabul edilmiş ilk operasyonel gözlem ayrı kanıtlardır. [Kurulum altyapısı](TASK_07E3A_SENSOR_INSTALLATION.md) · [Hızlı başlangıç](SENSOR_QUICKSTART.md) · [Kaynak bütünlüğü](TASK_07E2A_SOURCE_INTEGRITY.md) · [Teslim dayanıklılığı](TASK_07E2B_DELIVERY_RESILIENCE.md) · [Sensör sağlığı](TASK_07E2C_SENSOR_HEALTH.md) · [Önceki denetim](TASK_07E1_SENSOR_ARCHITECTURE_AUDIT.md) · [Güvenlik modeli](SECURITY_MODEL.md) · [Mimari kararlar](DECISIONS.md)

## Kayıt ve kimlik yaşam döngüsü

1. Yönetici adı, tesisi ve profiliyle kaydı açar. Kuruluş ve tesis eşleşmesi mevcut tenant ve bileşik FK ile doğrulanır. Kayıt zamanı ile oluşturan kullanıcı saklanır. Sensör henüz çevrimiçi sayılmaz.
2. Yönetici 32 bayt rastgele veriden üretilen tek kullanımlık bir kod alır. Kodun süresi varsayılan 600 saniyedir. `FG_SENSOR_PAIRING_TTL_SECONDS` ile 30–3600 saniye arası ayarlanabilir. `now >= expires_at` geçersizdir. Yeniden üretim önceki kodu ve etkinleştirilmemiş adayı iptal eder. Veritabanı yalnız özet saklar.
3. CLI kodu doğrulamalı HTTPS üzerinden, token veya kodu URI'ya koymadan sunar. Sunucu sensör satırını kilitler, kodu atomik tüketir ve yeni sensör anahtarını bir kez döndürür. Yönetici yetkisi kod kullanıldığında tekrar kontrol edilir. Aday anahtar bu aşamada heartbeat veya ingestion işlemlerinde kullanılamaz.
4. CLI adayı korumalı yerel kurtarma dosyasına atomik yazar. Adayı ayrı istekle kanıtlayarak etkinleştirir. Sunucu eski parmak izi yerine yenisini yazar. Bu değişiklik ile audit aynı işlemde commit edilir. CLI yapılandırmayı ve servis anahtarını tamamlar.
5. Bağlantı ve teslim ilk kez kendi uçlarından doğrulanır. Kayıt ve kurulumu hazırlamak trafik, fiziksel yakalama veya teslim kanıtı oluşturmaz.

Kodun bilinmemesi, kullanılmış olması, süresinin dolması ve iptal aynı genel 401 yanıtını verir. Eşleştirme ve etkinleştirme ayrı dakika kovalarına göre istemci IP’si başına sınırlandırılır. Varsayılan her faz için 20 istek/dakikadır. Sayaç PostgreSQL’de atomik ve ortak tutulur. `FG_SENSOR_PAIRING_MAX_ATTEMPTS_PER_MINUTE` değeri 2–300 aralığındadır. 429 yanıtı `Retry-After` döndürür. Paylaşılan proxy adresleri ortak kota kullanabilir. Kod ve anahtar başlıkları ters proxy, APM ve HTTP loglarında maskelenmelidir. Varsayılan uygulama logları bu değerleri yazmaz.

## Yetki ve audit

| İşlem | Yetki |
| --- | --- |
| Kayıt, kod oluşturma, kod iptali, anahtar yenileme ya da yeniden eşleştirme, sensör iptali | İlgili kuruluşta admin veya owner. |
| Kodu tüketme | Geçerli tek kullanımlık kod ve halen yetkili kod oluşturucu. Sunucu kuruluş, tesis ve profili kendi kaydından alır. |
| Adayı etkinleştirme | Aday anahtar ve beklenen sensör UUID'si. Bekleyen aday için kod oluşturucu halen yetkili olmalıdır. |
| Heartbeat ve veri gönderme | Yalnız etkin sensör anahtarı. Kuruluş, tesis ve profil değiştiremez. |
| Analiz ve durum okuma | Mevcut üyelik ve rol kontrolleri. Analiz analyst ve üzeri, salt sağlık okuma kuruluş üyelerine açık. |

Başarılı kayıt, kod üretme, tüketme, iptal, eşleştirme, yenileme ve sensör iptali audit kaydı bırakır. Kayıt işlem adı, sensör, kuruluş, yetkilendiren yönetici, zaman ve sonuç taşır. Aday/etkin anahtar, kod ve parmak izi audit metadata’sına eklenmez. Kimliği bilinmeyen başarısız denemeler yalnız hız sınırı sayacını ilerletir. Devre dışı sensör yeniden etkinleştirilemez. Yeni cihaz kaydı gerekiyorsa ayrı UUID ve ayrı checkpoint kullanılır.

## Linux CLI ve kurtarma

07E.3A düzeninde `sensor.token` root'a ait 0600, yapılandırma 0640 ve systemd `LoadCredential` ile servis erişimi korunur. Önceki sistem ayarları korunur. Komutu sürüm dizini içinden çalıştırın.

```sh
cd /opt/factoryguard/sensor/current
sudo .venv/bin/python -B -m sensor.cli pair --api-url https://factoryguard.example.invalid
```

Komut kodu gizli istemle alır. Otomasyonda `--code-file` yalnız sahibinin eriştiği korumalı bir dosyayı veya açıkça seçilmiş `--stdin` kaynağını okur. Başarılı JSON, sensör UUID’si, kuruluş/tesis kimliği, tesis adı ve profili içerir. Kod veya anahtar içermez. Profil yerel kaynak tanımıyla eşleşmelidir. Doğrulamalı HTTPS, mevcut özel CA ayarı, yönlendirme ve proxy engeli korunur.

| Durum | Kurtarma |
| --- | --- |
| Kod çağrısı başarısız veya ilk yanıt kayıp | Etkin eski anahtar ve yerel dosyalar korunur. Yönetici yeni kod üretir. İlk kod tüketilmiş olabilir. |
| Aday dosyası yazılamadı | Etkinleştirme gönderilmez. Dosya izinlerini veya disk alanını düzeltin, yeni kod isteyin. |
| Etkinleştirme yanıtı kayıp veya yerel son yazım kesildi | `sensor.token.pairing-pending` dosyasını koruyun. Aynı yerde `sudo .venv/bin/python -B -m sensor.cli pair --resume` çalıştırın. Etkinleştirme yanıtı aynı aday için tekrar verilebilir. |
| Aday süresi doldu ve eski kimlik hâlâ geçerli | Aday kurtarma dosyasını 0600 korumalı bir arşive taşıyıp yeni kod üretin. Eski anahtarın geçerliliğini ve doğru sunucuyu teyit edin. Adayın sunucuda etkinleşmiş olma ihtimalinde önce `--resume` kullanın. |

## Anahtar yenileme ve SQLite kuyruğu

Yenileme aynı yönetici kod akışını kullanır. **Eski anahtar aday etkinleştirilene kadar geçerlidir ve etkinleştirmeyle aynı işlemde geçersiz olur.** Sunucu etkinleştirmeden önce beklenen UUID ve profili yeniden doğrular. Paralel bir eski anahtar çağrısı, ingestion veya heartbeat yazım kilidi altında yeniden kontrol edilir. Önce başarıyla commit edilmiş makbuz ve veriler korunur.

Yenilemeden önce sensör servisini durdurun. CLI mevcut hedefe, kayıtlı UUID'ye ve eski anahtara göre SQLite kimlik bağını doğrular. Sunucunun döndürdüğü önceki parmak izi yerel etkin anahtarla uyuşmalıdır. Aynı hedef ve UUID doğrulanırsa, sunucu adayın etkinleşmesini onayladıktan sonra yerel `delivery_state` içindeki hedef bağı tek işlemde güncellenir. Eski kimlik duraklaması temizlenir. Bekleyen gövdeler, parti/yakalama kimlikleri, tazelik, kaynak kanıtı, ofsetler ve karantina korunur. Sunucu makbuzu aynı sensör UUID'sine bağlı kaldığı için önceki gönderimler tekrar sayılmaz.

Farklı backend, yerel UUID veya farklı sensörün kuyruğu reddedilir. Eski anahtar yoksa aynı kayıt için yönetici yeni eşleştirme açabilir ve boş, ayrı checkpoint ile yeniden kurabilir. Eski kuyruk anahtar olmadan başka hedefe veya yeni dosyaya taşınmaz. Eski serbest takma adla bağlanmış bir checkpoint otomatik taşınmaz. [Kalıcı kuyruk sözleşmesi](TASK_07E2B_DELIVERY_RESILIENCE.md)

## İptal

Yönetici iptali sensör satırını kilitler, bekleyen eşleştirmeleri ve adayları iptal eder, sağlığı `disabled` durumuna getirir. Eski anahtar heartbeat ve yeni ingestion için reddedilir. Upload, streaming ve async analiz aynı devre dışı kontrolüne tabidir. Async yol, sıraya eklemeden önce ve çalışmaya başladığında tekrar kontrol eder. Analiz yazımı öncesinde sensör ve kullanıcı yetkisi yeniden kontrol edilir. İşlem iptalden önce commit edildiyse geçmiş bulgular, gözlemler ve makbuzlar korunur.

## API ve 07E.3C için alanlar

| Uç | Sonuç |
| --- | --- |
| `POST /api/v1/sensors/register` | `site_id`, `name`, `source_profile`, isteğe bağlı `version`. Sonuç sensör kaydıdır ve anahtar içermez. |
| `POST /api/v1/sensors/{id}/pairing` | Yönetici için bir kez `sensor_id`, `pairing_code`, `expires_at`. Aynı işlem yenileme kodu oluşturur. |
| `DELETE /api/v1/sensors/{id}/pairing` | Bekleyen kodu ve etkinleşmemiş adayı iptal eder. Etkin anahtar korunur. |
| `POST /api/v1/sensors/pairing/claim` | `X-Pairing-Code`, isteğe bağlı `X-Expected-Sensor-Id`. Kayıt bağlamı, aday anahtar ve varsa önceki parmak izi. |
| `POST /api/v1/sensors/pairing/activate` | Aday `X-Sensor-Token`, `X-Expected-Sensor-Id` ve `X-Expected-Source-Profile`. Doğrulanmış kayıt bağlamı, sır içermez. |
| `POST /api/v1/sensors/{id}/revoke` | Kalıcı erişim iptali. Eski veri korunur. |
| `GET /api/v1/sensors/{id}`, `GET /api/v1/sensors/{id}/health` | İlgili roller için mevcut sağlık sözleşmesi ve ek `installation` alanı. |

`installation` içinde `pairing_status`, `paired_at`, `connection_status`, `delivery_status`, `last_authenticated_delivery_at`, `observation_status` ve `requires_attention` bulunur. Kayıt ve tesis için eski `id`, `organization_id`, `site_id`, `source_profile`, `created_at` ile yeni `created_by` alanları kullanılır. Son doğrulanmış temas ve operasyonel gözlem mevcut `health` zaman alanlarında kalır. Archive için operasyonel gözlem aşaması `not_applicable`. Eski sensörün kanıtlanamayan ilk teslim zamanı tahmin edilmez. UI kayıt ve kod yönetimiyle sınırlıdır. Doktor çıktısı, ilk bağlantı ve saat bilgisi ilerleme uydurmak için kullanılmaz.

`POST /sensors/enroll` mevcut yönetici istemcileri için çalışır. Eski sensörlerin parmak izleri otomatik değişmez. Eski sensör, yeni Linux sürümüne geçip aynı kimlik ve checkpoint yolunu doğruladıktan sonra yönetici koduyla geçişli yenileme yapabilir.

## Migration ve geri dönüş

`07e3b51c0001`, sensör yaşam döngüsü alanlarını, eşleştirme ve hız sınırı tablolarını ekler. Mevcut sensörler `legacy` olur. Geçmiş saha kaydı üzerinde yeniden yazım yapılmaz. Aktif parmak izi ve revoke durumu mevcut sütunlarda kalır. Downgrade yeni kodları, özetleri ve kurulum ilerleme alanlarını kaldırır. Son etkin parmak izi, profil, kaynak verisi ve audit kaydı korunur. Downgrade sonrası süren eşleştirme yeniden başlatılmalıdır. Yedek ve uyumlu uygulama sürümüyle, yalnız kontrol edilmiş bir ortamda geri dönüş yapın.

## Bilinen sınırlar

- Anahtar ilk yanıtta ulaşmazsa sunucu ham anahtarı yeniden göstermez. Yönetici yeni kod üretir. Etkinleştirme yanıtı kaybında yerel kurtarma dosyası gerekir.
- Rate limit proxy yapılandırması ölçüsünde IP ayırır. Dağıtım katmanında aynı sahte adres başlığını güvenilir kabul eden yanlış proxy yapılandırması ayrıca önlenmelidir.
- Fiziksel yakalama, NIC sağlığı, saha ACL’leri ve gerçek Ubuntu systemd üzerinde kurulum bu görevde doğrulanmadı.

## Doğrulama kapsamı ve değişen dosyalar

| Kontrol | Sonuç |
| --- | --- |
| Tam backend, izole PostgreSQL | **128 geçti.** Boş şemada Alembic zinciri ve geri dönüşü, dolu şemada mevcut parmak izi ve profilin korunması doğrulandı. |
| Tam sensör | **84 geçti.** Kurtarma, kuyruk ve yerel TLS testleri dahil. |
| Tam frontend | **100 geçti.** Typecheck ve üretim derlemesi başarılı. |

Backend Starlette `TestClient`, üretim derlemesi Rolldown `use no memo` bağımlılık uyarısı verdi. İlk uçtan uca koşuda arşiv partisi için Zeek sayacını kontrol eden test beklentisi düzeltildi. Son tam koşu arşiv partisi dahil başarıyla tamamlandı.

- **Backend** · Sensör modelleri ve `07e3b51c0001` migration, `sensors/enrollment.py`, sensör API ve async analiz, kimlik denetimi ve alım telemetrisi. Entegrasyon regresyonu gerçek izole PostgreSQL ile geçici SQLite kuyruğunu birleştirir. Aynı gövde yenilenen kimlikle teslim edilir ve tekrar gönderim ek gözlem üretmez. [Backend testleri](../backend/tests/test_sensor_enrollment.py)
- **Sensör** · Sürüm 0.3.1, `pair` CLI, korumalı kurtarma dosyası ve checkpoint kilidi. Birim testleri bağlantı kaybı, etkinleştirmeden önce ve sonra yerel yazım hatası, güvenli devam ve farklı hedef/kimlik engelini kapsar. [Sensör testleri](../sensor/tests/test_pairing.py)
- **Frontend** · Sensörler sayfasında kayıt ve kod yönetimi, kısa ömürlü kodun yalnız ilgili kuruluşta gösterimi, iptal/yenileme kontrollü işlemleri ve sunucu durumları. TypeScript tipleri sonraki istemciler için hazır.
- **Kurulum** · 07E.3A'nın 0.3.0 manifesti ve dry-run çalıştı. 0.3.1 paketi aynı araçla oluşturuldu ve ağsız Linux konteynerinde manifest, CLI ve dry-run doğrulandı. [Hızlı başlangıç](SENSOR_QUICKSTART.md)

| Alan | Değişen dosyalar |
| --- | --- |
| Backend veri modeli ve ayarlar | `backend/app/{core/config.py,core/deps.py,main.py,models/__init__.py,models/sensor.py}`, `backend/migrations/versions/20261224_07e3b51c0001_sensor_pairing.py` |
| Backend akışları | `backend/app/modules/sensors/{enrollment,jobs,router,telemetry}.py`, `backend/app/modules/ingestion/service.py` |
| Sensör ve paket | `sensor/{__init__,checkpoint,cli,pairing}.py`, `sensor/requirements-runtime.txt`, `deployment/appliance/package.py` |
| Arayüz | `frontend/src/pages/SensorsPage.tsx`, `frontend/src/types/api.ts` |
| Test ve rehber | `backend/tests/test_sensor_enrollment.py`, `sensor/tests/{test_pairing,test_installation}.py`, `docs/{TASK_07E3B_SENSOR_ENROLLMENT,SENSOR_QUICKSTART}.md` |
