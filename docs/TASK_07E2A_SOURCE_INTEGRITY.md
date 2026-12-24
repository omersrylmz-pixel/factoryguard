# TASK 07E.2A — Operasyonel veri kaynağı ve kanıt güvenilirliği

[07E.1 denetimindeki](TASK_07E1_SENSOR_ARCHITECTURE_AUDIT.md#8-önceliklendirilmiş-tespitler) kaynak güven sınırı ele alındı. Katalog kanıtı, kalıcı baseline, puan ağırlıkları, önem eşikleri ve ortak kapsam seçimi bu değişikliğe temel oluşturdu. [07D.2A](TASK_07D2A_DATA_INTEGRITY.md) · [07D.2B](TASK_07D2B_BASELINE_AND_EVIDENCE.md) · [07D.4](TASK_07D4_FINDINGS_FINAL.md) · [Güvenlik modeli](SECURITY_MODEL.md) · [Mimari kararlar](DECISIONS.md)

## Önce ve sonra

| Önce | Sonra |
| --- | --- |
| Kimliği doğrulanan istemcinin `capture_source=sensor` beyanı operasyonel kabul için yeterliydi. | Sunucu, sensörün kuruluş ve tesis bağlamıyla birlikte kayıtlı profili, giriş yöntemini, Zeek veri biçimini, parti/yakalama kimliklerini ve zamanı denetler. |
| Eski operasyonel etiket ve sensör saati, yeni kanıtla aynı kapsamdaydı. | Eski satır ve özgün kapsam beyanı korunur. Yeni kabul kaydı bulunmayan eski `sensor` kayıtları okumada `unknown` olur. Eski sağlık saati yeni operasyonel saati doldurmaz. |
| Kaynak ve zaman kontrolü, bazı sorgularda toplama sonrasında uygulanıyordu. | Varlık gözlemleri ve akış katkıları ayrı değerlendirilir. Gelecekteki bir katkı, aynı ilişkinin geçerli katkısının operasyonel sayısını, protokolünü veya son olayını değiştirmez. |
| Tarihsel ilişki onayı aynı ilişki daha sonra operasyonel olduğunda etkili olabilirdi. | Geçmiş onay ve audit korunur. Operasyonel kural ve sayaç için ilişki, doğrulanmış operasyonel katkı mevcutken açık kullanıcı kararıyla onaylanmış olmalıdır. |
| Sensör listesinde genel gözlem saati, operasyonel tazelik etiketiyle yan yana gösteriliyordu. | Son başarılı alım ve son operasyonel gözlem ayrı sütunlarda. Son alımın kabul kararı, kaynak profili ve gecikmiş kayıt bilgisi listede gösterilir. |

## Kaynak kabul matrisi

| Kimlik ve sunucu profili | Giriş ve kayıt kanıtı | Etkin kapsam | Operasyonel etkisi |
| --- | --- | --- | --- |
| Kayıtlı ve etkin sensör, `live_zeek` | Birleşik batch API, `zeek_watch`, `sensor` beyanı, Zeek biçimi, parti/yakalama kimlikleri ve saat dilimli olay zamanı. | `sensor` | Geçerli olay işlenir. Olay son 900 saniye içinde ise varsayılan politikayla taze olabilir. |
| Aynı profil ve yöntem, gecikmiş olay | Olay saati tazelik penceresinden eski. | `sensor`, `delayed` | Orijinal olay saati ve köken korunur. Taze trafik veya yeni olay zamanı üretilmez. |
| Aynı profil ve yöntem, gelecek olay veya saat dilimi eksik | Gelecek olay işaretlenir. Saat dilimsiz operasyonel beyan kabul edilmez. | `unknown` | Duruşa ve operasyonel baseline’a giremez. Gelecek olay anahtarı korunur. Saat ilerleyince kendiliğinden operasyonel kabul almaz. |
| Varsayılan `archive` profil veya çelişkili yöntem | Sensör beyanı kayıtlı profil/yöntemle uyuşmaz. | `unknown` | Beyan ve ret gerekçesi saklanır. Operasyonel kimlik ve zaman özeti güncellenmez. |
| Her iki profil, geçmiş CLI veya spool | `archive_export` veya `pcap_spool` ve geçmiş beyanı. Eski geçmiş istemci isteği de kabul edilir. | `historical` | Kimliği doğrulanan aktarım temas kanıtı olabilir. Operasyonel gözlem oluşturmaz. |
| Analyst veya daha yüksek yetki | Kullanıcının PCAP/Zeek dosyası analizi. | `historical` | Sensörün son operasyonel gözlem veya doğrulanmış temas saatini ilerletmez. |
| Sunucu demo analizi | Yerleşik sentetik örnek. | `demo` | Operasyonel hesap dışında. |
| Eski istemci veya belirsiz köken | Yalnızca sensör beyanı, giriş yöntemi yok. | `unknown` | İstek biçimi çalışır. Kaynak kanıtı eksik olarak korunur. |
| Aynı parti ve aynı içerik | İlk işleme makbuzu yeniden kullanılır. Farklı içerikle aynı kimlik çatışmadır. | İlk karar | Profil değişikliği, saatin ilerlemesi veya tekrar teslim önceki partiyi yeniden sınıflandırmaz. |

`all` birleşik inceleme kapsamıdır. Kaynak kabul durumu, protokol ayrıştırıcısının “gözlendi/port ipucu” güven düzeyiyle birleştirilmez. Profil değişikliği admin rolü ve kuruluş kapsamı gerektirir, audit kaydı oluşturur. Önceden kabul edilmiş kanıtın kararı profil değişikliğiyle yeniden yazılmaz. [Politika](../backend/app/modules/ingestion/source_policy.py) · [Profil API](../backend/app/modules/sensors/router.py) · [İşlem ve makbuz](../backend/app/modules/ingestion/service.py)

## Zaman alanları ve kararlar

| Alan | Anlam |
| --- | --- |
| Orijinal olay zamanı | Zeek, PCAP veya gönderilen olay kaydından gelen gözlem ve akış ilk/son zamanları. Ham beyan kabul metadata’sında korunur. Tazelik için istemci gönderim saati kullanılmaz. |
| Sensör gözlem ve işleme zamanı | Normalizer’ın `observed_at` değeri kaynak kayıt etiketidir. İstemci `sensor_processed_at` ile yerel watch hazırlık zamanını bildirebilir. Bu saat sunucu tarafından ölçülmüş saat farkı veya fiziksel yakalama anı değildir. |
| Backend alım zamanı | `received_at` server UTC saatidir. Ingestion için doğrulanmış işleyici girişinde, dosya yollarında analiz başlamadan, async iş için kuyruğa alırken yakalanır. TCP paketinin varış saati bu alanda ölçülmez. |
| Persist edilen zaman | Kanıt metadata’sındaki `persisted_at` sunucu yazım girişimi zamanıdır. Satır ve makbuz yalnız işlem commit olursa görünür. Makbuz ve katkının veritabanı oluşturma saati de mevcut alanlarda saklanır. Kesin commit saati ayrıca ölçülmez. |
| Son doğrulanmış temas | Kimlikli heartbeat veya yeni veri yazan kimlikli alımın sunucu zamanı. Salt yeniden teslim, geçmiş web analizi ve demo işlemi bu zamanı ilerletmez. |
| Son heartbeat | Mevcut yönetim anlamı korunur. Heartbeat uç noktası ve sensör anahtarıyla sağlık yoklaması sunucu saatini ilerletir. Trafik gözlemi oluşturmaz. |
| Son başarılı ingestion | Yeni veri veya kanıt güncellemesinin yazıldığı işlemin sunucu zamanı. En son partinin kaynak kararları ayrı gösterilir. |
| Son operasyonel gözlem | Kabul edilmiş operasyonel kayıtların en yeni **olay** zamanı. Eski uyumluluk alanı `last_sensor_observation_at` API’de bu değeri yansıtır. Ham legacy sütun korunur. |

## Entegrasyon

- Genel Bakış ve Envanter, kaynak filtreli varlık ve bulgu projeksiyonlarını kullanır. Ağ Haritası, akış kaynak kabulünü toplamdan önce uygular. Bulgular, risk değerlendirmesi ve raporlar aynı etkin kaynak ayrımını kullanır. CSV/PDF ve CEF kaynak alanları etkin kapsamı yansıtır. Operasyonel CEF ve SIEM seçimi kabul edilmemiş kanıtı kullanmaz.
- Kaynak kabulü yeni bulgu kanıtında işaretlenir. Bir zamanlar `sensor` etiketini taşıyan eski bulgular ve kullanıcı kararları tarihçede kalır. Yeni doğrulanmış bulgu, eski doğrulanmamış kararın kimliğini devralmaz. Risk ağırlıkları ve eşik değerleri değişmedi.
- Operasyonel baseline, mevcut açık onaya ek olarak onay anında uygun operasyonel akış kanıtı gerektirir. Geçmiş ve demo incelemesindeki kararlar kendi kapsamlarında korunur. Yeni ağ kuralları uygulanmadı.
- Sensör sayfasında yeniden tasarım yapılmadı. Son alım kararı, kayıtlı profil, son operasyonel gözlem ve gecikme etiketi eklendi. Karma akış bölümü ve indirme adı “Tüm kaynaklar” kapsamını açıkça gösteriyor. 07D.4’teki kapsam seçimi korunuyor.

## Uyumluluk, migration ve geri dönüş

`07e2a51c0001` migration’ı yeni alanları ekler, mevcut satırları silmez veya yeniden etiketlemez. Eski sensörler `archive` profili alır. Eski gözlem, katkı ve makbuzların kabul metadata’sı boştur. Eski operasyonel zaman ve baseline alanı fiziksel kayıtta korunur fakat yeni kaynak yetkisi veya operasyonel baseline oluşturmaz.

Kontrollü geçişte önce yedek doğrulanır. Ardından sunucu ve istemci sürümü izole ortamda birlikte denenir. Her canlı Zeek kurulumunun hangi dizini okuduğu ve tesis eşleşmesi yönetici tarafından teyit edilir. Yalnız bu kayıtlar için `live_zeek` açılır, ilk temas ile ilk kabul edilmiş olay ayrı kontrol edilir ve gerekiyorsa geçerli operasyonel ilişki yeniden gözden geçirilip onaylanır. Eski SQLite pending paketleri yöntem eklenerek yeniden yazılmaz. Kaynak koşulu sağlanmayan eski istemciler arşive veri almaya devam eder. Yeterli yeni olay gelene kadar operasyonel sayaçlar düşebilir veya duruş “yetersiz kanıt” gösterebilir.

Downgrade eski uygulamanın veri sözleşmesine döner ve yeni kabul metadata’sını kaldırır. Eski uygulama yeni ayrımların güvenli yorumunu sağlayamaz. Geri dönüş, doğrulanmış önceki yedeği veya izole bir kopyayı kullanmalı. Geçiş sonrası alınan kanıt ve audit ayrı yedeklenmeden downgrade uygulanmamalı. Üretim uygulama veritabanında migration çalıştırılmadı.

## Değişen dosyalar

| Alan | Dosyalar |
| --- | --- |
| Kalıcılık | `backend/app/models/{asset,ingestion,sensor}.py`, `backend/migrations/versions/20261222_07e2a51c0001_source_integrity.py` |
| Kaynak kabulü ve kapsam | `backend/app/modules/ingestion/{source_policy,provenance,router,schemas,service}.py`, `backend/app/modules/sensors/{jobs,router,telemetry}.py` |
| Okuma, puan ve raporlar | `backend/app/modules/{assets,communications,reports}/router.py`, `backend/app/modules/risk_engine/{router,posture,service}.py` |
| Sensör | `sensor/{cli,checkpoint}.py`, `sensor/exporter/http_exporter.py` |
| Arayüz | `frontend/src/pages/{NetworkPage,RisksPage,SensorsPage}.tsx`, `frontend/src/types/api.ts` |
| Regresyonlar | `backend/tests/{conftest,test_source_integrity,test_baseline_evidence,test_task01_data_integrity,test_task02_reliable_ingestion,test_asset_intelligence,test_findings_workspace,test_hardening,test_phase11_security_and_rules}.py`, `sensor/tests/test_persistent_checkpoint.py`, `frontend/src/__tests__/dataIntegrity.test.tsx` |

## Test sonuçları

| Kontrol | Sonuç |
| --- | --- |
| Backend, izole PostgreSQL | **111 geçti**, 102,69 saniye. Starlette `TestClient` bir bağımlılık kullanım uyarısı verdi. |
| Sensör | **52 geçti**, 1,28 saniye. |
| Frontend, `npm test` | **98 geçti**, 10 test dosyası. |
| Frontend, `npm run typecheck` | Geçti. |
| Frontend, `npm run build` | Geçti. Rolldown, bir bağımlılığın `use no memo` direktifi için uyarı verdi. |
| Boş şema migration | Alembic `head → base → head` başarılı. |
| Dolu şema migration | Önceki revision’da sentetik sensör zamanı, gözlem ve karara bağlanmış bulgu eklendi. Yükseltme, ham kaynak etiketini ve bulgu kararını korudu. Eski kapsam operasyonel kabul edilmedi. Yeni uygun kanıt bağımsız bulgu üretti. |

Kaynak regresyonları, canlı kayıtlı profil, PCAP ve demo, profil uyuşmazlığı, bilinmeyen kaynak, gelecek ve gecikmiş olay, yeniden teslim, trafiksiz heartbeat, geçmiş analizin sağlık etkisi, kuruluş izolasyonu, eski istemci, eski veritabanı, risk ve rapor sayıları ile yetkisiz profil değişikliğini kapsar. Aynı ilişki için geçmiş onayın operasyonel onay oluşturmadığı ve yeni açık operasyonel onayın geçerli olduğu da doğrulandı. [Backend kaynak regresyonları](../backend/tests/test_source_integrity.py) · [Sensör tekrar teslim testleri](../sensor/tests/test_persistent_checkpoint.py) · [Frontend veri bütünlüğü](../frontend/src/__tests__/dataIntegrity.test.tsx)

## Bağımsız doğrulama sınırı

FactoryGuard, sunucunun tanıdığı ve geri alınmamış sensör kimliğine, kuruluş ve tesis eşleşmesine, yönetici tarafından kayıtlı `live_zeek` profiline, bu profilin izin verdiği `zeek_watch` beyanına, Zeek biçimine, parti/yakalama kimliklerine ve zaman dilimli olay zamanının sunucu UTC alım saatiyle uyumuna dayanır. Karar öğe düzeyinde saklanır. Geçerli ama gecikmiş olayın kendi zamanı korunur. Kalıcı baseline onayı ayrıca açık kullanıcı kararı gerektirir.

Sunucu fiziksel TAP/SPAN bağlantısını, NIC üzerinde gerçekten paket yakalandığını, istemcinin her kaydı Zeek'ten aldığını, aynalamanın eksiksizliğini, paket kaybını veya istemci saatinin gerçek sapmasını bağımsız ölçemez. Kimlikli istemcinin gönderdiği yöntem, kimlikler ve olay zamanı istemci beyanı olarak kalır. Son ulaşılabilirlik, son başarılı alım ve olay tazeliği ayrı anlam taşır. Geçmiş satırlar yeni yöntem kanıtı olmadan tekrar doğrulanmaz. Canlı fabrika ağı ve uygulama veritabanı bu doğrulamaya dahil edilmedi.
