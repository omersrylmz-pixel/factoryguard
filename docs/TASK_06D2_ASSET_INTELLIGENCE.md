# TASK 06D.2 · Varlık bilgisi ve sektör bağımsız cihaz taksonomisi

[Yerel envanter önizlemesi](http://127.0.0.1:13006/assets) · [TASK 06D.1 denetimi](TASK_06D1_ASSET_CLASSIFICATION_AUDIT.md)

## Model ve uyumluluk

Önceki dokuz `asset_type` kodu korunur. Bunlar PLC, HMI, SCADA sunucusu, endüstriyel PC, mühendislik istasyonu, ağ cihazı, sunucu, bilgisayar ve bilinmeyen cihazdır. Yeni katalog **23 tip** ve beş kategori tanımlar. `assets.device_type` ve `form_factor` bağımsız, isteğe bağlı kodlardır. `device_category` tip sözlüğünden türetilir. Eski `vendor`, `model`, `firmware_version`, seri numarası, kuruluş, tesis ve bölge alanları kullanılır. Model ailesi, işlevsel rol, üretim hattı, süreç açıklaması ve kurulum konumu isteğe bağlıdır. Sektör bağlamı mevcut `sites.industry` alanında tutulur. Tekstil, su ve atık su, gıda ve içecek, otomotiv, enerji, imalat, lojistik ve diğer seçenekleri vardır. Boş değer belirsizliği ifade eder. Mevcut serbest metin sektör kayıtları geçerlidir. [Sunucu kataloğu](../backend/app/asset_taxonomy.py) · [Varlık modeli](../backend/app/models/asset.py)

Çalışma zamanındaki sınıflandırma `rtu` ve `historian` için ayrı adaylar üretir. `gw` ve `gateway` aynı kategoriye ulaşır. Switch, router ve firewall ayrıntılı alanda ayrılır, eski alana `network_device` yansır. Historian eski API’de `server` olarak yansır. Karşılığı bulunmayan tipler `unknown_device` yansıtabilir. Çelişen veya genel adlar belirsiz kalır. Hostname hiçbir zaman teyit işlemi yapmaz. MAC OUI üretici ipucudur. Operasyonel akış, üretim rolü ya da belirli donanım modeli çıkarmak için kullanılmaz. [Kanıt ve eşleme](../backend/app/modules/assets/intelligence.py) · [Ingestion](../backend/app/modules/ingestion/service.py)

Mevcut filtre `asset_type` geniş uyumluluk kategorisine bakar. Yeni `device_type` filtresi ayrıntılı kodu arar ve ayrıntılı alan boşsa eski kodu kullanır. Grafik düğümleri isteğe bağlı ayrıntılı tip, kategori, form faktörü ve Purdue bilgisi döndürür. Eski API düzeyinde geniş tipe yansıtma tek başına yeni cihaz için Purdue kanıtı sayılmaz. Analitik envanter sayacı yeni endüstriyel kontrol, gözetim ve saha tiplerini de kapsar. Risk ve baseline kuralları mevcut alanlarını kullanmayı sürdürür.

## Tip matrisi

**Aday** sınırlı hostname eşleşmesidir. **Elle** mevcut düzenleme formu veya CSV girişiyle desteklenir. Teyit, tip alanına ilişkindir. Genel `unknown_device` seçilebilir fakat teyit edilemez. Son sütun bir sonraki görsel çalışmaların kapsamını belirtir.

| Kategori / tip | DB | Elle | Aday | Teyit | Mevcut illüstrasyon | Sonraki çizim |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Denetim · `plc` | Evet | Evet | `plc` | Evet | Modüler ve kompakt | 06D.3 · iki varyant |
| Denetim · `rtu` | Evet | Evet | `rtu` | Evet | RTU | 06D.3 · RTU |
| Denetim · `dcs_controller` | Evet | Evet | — | Evet | Nötr | 06D.4 · DCS denetleyicisi |
| Denetim · `robot_controller` | Evet | Evet | — | Evet | Nötr | 06D.4 · Robot denetleyici kasası |
| Denetim · `remote_io` | Evet | Evet | — | Evet | Nötr | 06D.4 · Uzak G/Ç |
| Gözetim · `hmi` | Evet | Evet | `hmi` | Evet | HMI | 06D.3 · HMI |
| Gözetim · `scada_server` | Evet | Evet | `scada` | Evet | SCADA sunucusu | 06D.3 · SCADA sunucusu |
| Gözetim · `engineering_workstation` | Evet | Evet | `ews`, `workstation` | Evet | İş istasyonu | 06D.3 · İş istasyonu |
| Gözetim · `industrial_pc` | Evet | Evet | `ipc` | Evet | Eski ortak iş istasyonu, ayrıntılı tipte nötr | 06D.3 · Endüstriyel PC |
| Gözetim · `historian` | Evet | Evet | `hist`, `historian` | Evet | Historian | 06D.3 · Historian |
| Ağ · `industrial_switch` | Evet | Evet | `sw`, `switch` | Evet | Switch | 06D.3 · Endüstriyel switch |
| Ağ · `router` | Evet | Evet | `router` | Evet | Nötr | 06D.4 · Router |
| Ağ · `firewall` | Evet | Evet | `fw`, `firewall` | Evet | Nötr | 06D.4 · Firewall |
| Ağ · `industrial_gateway` | Evet | Evet | `gw`, `gateway` | Evet | Gateway | 06D.3 · Endüstriyel gateway |
| Ağ · `wireless_access_point` | Evet | Evet | — | Evet | Nötr | 06D.4 · Kablosuz erişim noktası |
| Saha · `vfd` | Evet | Evet | — | Evet | Nötr | 06D.4 · VFD |
| Saha · `networked_sensor` | Evet | Evet | — | Evet | Nötr | 06D.4 · Ağ bağlantılı sensör |
| Saha · `industrial_camera` | Evet | Evet | — | Evet | Nötr | 06D.4 · Endüstriyel kamera |
| Saha · `energy_meter` | Evet | Evet | — | Evet | Nötr | 06D.4 · Enerji sayacı |
| Genel · `computer` | Evet | Evet | — | Evet | Eski ortak iş istasyonu, ayrıntılı tipte nötr | 06D.3 · Genel bilgisayar |
| Genel · `server` | Evet | Evet | `srv`, `server` | Evet | Nötr | 06D.3 · Genel sunucu |
| Genel · `network_device` | Evet | Evet | — | Evet | Nötr | 06D.3 · Genel ağ kasası |
| Genel · `unknown_device` | Evet | Evet | Varsayılan | — | Bilinmeyen ekipman | 06D.3 · Nötr ekipman |

## Kanıt ve manuel doğrulama

Gözlenen adres, hostname, protokol ve zaman bilgisi mevcut gözlem kayıtlarında kalır. Tür tahmininin gözlem anahtarı, zamanı ve veri kaynağı `field_evidence` içinde saklanır. Elle veya CSV ile eklenen alanın kaynağı ayrıdır. `status` alanı `inferred`, `unverified` veya `verified` olabilir. Teyit zamanı ve yetkili kullanıcı yalnız teyit edilen özellik için kaydedilir. Kanıtı bulunmayan eski alanlar `legacy` olarak sunulur. Eski envanter onayı (`is_verified`) korunur ve yeni alan teyidi oluşturmaz. Demo kaynağından gelen alanın demo kökeni, alan sonradan teyit edilse veya kayıt operasyonel gözlem alsa da korunur.

Yetkili kullanıcı **Cihazlar → cihaz ayrıntısı → Bilgileri Düzenle / Doğrula** yolundan ayrıntılı tipi, form faktörünü ve bağlamı seçer. Tipi, form faktörünü, üreticiyi, model ailesini, modeli ve firmware’i ayrı ayrı teyit edebilir veya teyidi geri alabilir. Eksik değerler teyit edilemez. Bir değeri değiştirince o alanın eski teyidi kalkar. Çelişen hostname önerileri kayıtlı değerin üzerine yazılmadan ayrıntıda gösterilir. PATCH güncellemeleri ve CSV’de mevcut kayda yapılan ayrıntılı alan değişiklikleri denetim günlüğüne yazılır. Çelişki geçmişi son 24 benzersiz öneriyle sınırlıdır.

## API, CSV ve göç

- `GET /assets/taxonomy` tip kataloğunu, eski kod karşılıklarını, form faktörlerini ve sektör seçeneklerini verir. `PATCH /assets/{id}` yeni isteğe bağlı alanları, `verify_fields` ve `unverify_fields` listelerini kabul eder. Yetkiler eski envanter düzenleme yetkisini izler. İzleyici kullanıcılar kataloğu ve envanteri okuyabilir.
- `GET /reports/summary` eski `by_type` yanında `by_device_type` verir. `GET /reports/inventory` eski CSV şemasını varsayılan olarak korur. `include_intelligence=true` ayrıntılı sütunları ekler. Envanter ve Raporlar arayüzleri bu yeni seçeneği kullanır. CSV içe aktarma iki başlık biçimini de kabul eder. CSV yeni alanları kendiliğinden teyit etmez ve teyit edilmiş bir alanı farklı bir değerle güncellemez. Demo CSV satırı operasyonel kaydı güncellemez.
- Alembic `06d2a55e7001`, `b723f480cd19` üzerine eklenir. Kurulu ortamlarda yeni uygulama sürümünden önce `alembic upgrade head` gerekir. Bu revizyon eski alanları silmez ve geçmiş kayıtları tahminle yeniden sınıflandırmaz. Boş ve dolu veritabanında denendi. Downgrade yeni alanları, alan teyitlerini ve çelişki geçmişini kaybettirir. Eski sütunlar ve denetim günlüğü kalır. Çalışırken yazılan yeni ayrıntıların eski sütunlara yansıtılmış değerleri downgrade sırasında geri hesaplanmaz. [Alembic revizyonu](../backend/migrations/versions/20261218_06d2a55e7001_asset_intelligence.py) · [Envanter API](../backend/app/modules/assets/router.py) · [Rapor API](../backend/app/modules/reports/router.py)

## Doğrulama ve sınırlar

| Kontrol | Sonuç |
| --- | --- |
| Tam backend pytest | **96 geçti**. İzole PostgreSQL, boş şemada gidiş/dönüş ve dolu eski şemadan yükseltme. Starlette TestClient bağımlılık uyarısı görüldü. |
| Tam sensör pytest | **52 geçti**. |
| Tam frontend Vitest | **8 dosyada 63 geçti**. |
| TypeScript ve üretim derlemesi | Başarılı. Vite mevcut `use no memo` bağımlılık uyarısını verdi. |
| Yerel tarayıcı | Sentetik RTU CSV’den eklendi. İşlevsel rol ve hat kaydedildi. Tip ayrı teyit edildi, boş firmware teyitsiz kaldı. Türkçe ve İngilizce form doğrulandı. |

Sentetik testte aynı `PX-20` PLC modeli tekstilde tezgâh hızı, su tesisinde pompa sıralama rolüyle işlendi. Cihaz kimliği, tesis veya süreçten etkilenmedi. Çoğu özel tip elle girilir. Mevcut risk kuralları ayrıntılı tip ve alan teyidini henüz tüketmez. CSV, ayrı alan teyitlerini tasarım gereği geri yüklemez. Geçmiş, kaynağı kanıtlanamayan alanların doğrulamasını otomatik devralmaz. [Backend regresyonları](../backend/tests/test_asset_intelligence.py) · [Frontend regresyonları](../frontend/src/__tests__/assetIntelligence.test.tsx)

**TASK 06D.3 kapsamı.** Mevcut 10 çizimi Grafit stile taşı. Genel bilgisayar, sunucu, ağ kasası ve endüstriyel PC için dört ilave nötr çizim hazırla. PLC’nin modüler ve kompakt çizimleri aynı tip kodunun form faktörü seçenekleridir.

**TASK 06D.4 kapsamı.** Matriste işaretlenen 10 uzmanlaşmış çizimi ekle. Aynı tip anahtarlarını ve 128/256/512/1024 px şeffaf WebP varyantlarını kullan. Görsellerin temsilî donanımı gösterdiği anlaşılmalı. Marka, model, gerçek port sayısı, aktif bağlantı, güç durumu ve proses bilgisi görselden çıkarılmamalı.
