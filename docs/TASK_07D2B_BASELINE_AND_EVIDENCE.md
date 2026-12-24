# TASK 07D.2B — Baseline, gözlem kanıtı ve operasyonel veri kapsamı

## Kök nedenler

- İletişim API’si, kayıtlı baseline bayrağına ek olarak iki envanter onayından veya 003 bulgusunun durumundan onay türetiyordu. Risk motoru ve raporlar kayıtlı bayrağa bakıyordu. Böylece ağ haritası ve politika önizlemesi aynı ilişkiyi farklı değerlendirebiliyordu. [Denetim](TASK_07D1_RISK_ENGINE_AUDIT.md) · [İletişim API’si](../backend/app/modules/communications/router.py)
- Akış özetinin baskın protokolü, sayısı ve son görülme zamanı farklı kaynaklardan gelen katkıları birleştiriyordu. Motor bu özeti kaynakları ayırmadan kullanabiliyor, güncel risk ile geçmiş analiz aynı envanter veya bulgu sayacına yansıyabiliyordu. Port ipucu da bazı bulgu metinlerinde doğrulanmış protokol, yönetim işlemi veya politika ihlali gibi yazılıyordu. [Kaynak katkıları](../backend/app/modules/ingestion/provenance.py) · [Risk motoru](../backend/app/modules/risk_engine/service.py)
- `FG-RULE-006` tesisin en yeni varlık tarihini tüm cihazlar için kapsama referansı olarak kullanıyordu. Bu tarih, bir dosyanın alımı veya başka bir cihazın tarihiyle ileri gidebiliyor ve sensörün erişilebilirliğiyle ilişkilendirilmiyordu. [Duruş ve telemetri](../backend/app/modules/sensors/telemetry.py)

## Önceki ve sonraki davranış

| Alan | Önce | Sonra |
| --- | --- | --- |
| Baseline | API ve önizleme onay türetebiliyordu. | Tek doğruluk kaynağı `AssetCommunication.is_baseline_approved`. Liste, grafik, cihaz ayrıntısı, risk değerlendirmesi, rapor ve önizleme bu kalıcı bayrağı kullanır. |
| Onay işlemleri | Açık onay ile türetilmiş durum aynı görünebiliyordu. | Yalnız yetkili tekil veya toplu onay eylemi bayrağı ve onay zamanını yazar. Audit kayıtları korunur. Açık akış bulguları ancak aynı iletişim kimliğiyle eşleştiğinde kabul edilir. Envanter veya bulgu durumu iletişim bayrağını değiştirmez. |
| Bulgular | Tek birleştirilmiş akışta kaynak, protokol ipucu ve politika kararı karışabiliyordu. | Akış kanıtı kaynak başına hesaplanır ve yönlü ilişki kimliğine bağlanır. Protokol gözlemi, port ipucu, baseline ve değerlendirilmemiş politika ayrı ayrı kaydedilir. Olay kaydı ile alan teyidinin anlamı ayrıdır. |
| Politika önizlemesi | Türetilmiş onay, varsayılan port veya genişletilmiş adres yer tutucusu üretebiliyordu. | Operasyonel sensör kapsamındaki açıkça onaylı ilişki, doğrulanabilir TCP bilgisi, gözlenmiş uygulama protokolü, iki IPv4 ucu ve geçerli hedef port gerektirir. Eksik kanıtta kopyalama ve indirme kapalıdır. Bölge ve servis adlarının hedef üründe gözden geçirilmesi gerekir. Sistem dışına kural uygulanmaz. |
| Sayaçlar | Açık bulgu sayıları, envanter ve grafik farklı kaynak kümelerini kullanabiliyordu. | Genel Bakış, Bulgular ve Raporlar varsayılan olarak operasyonel sensör kapsamını açar. Ağ Haritası ve Cihazlar kaynak seçimini devralabilir. Sensör yükleme sonucu, ilgili tesisin yükleme kaynağına ait açık/incelenen bulgularını gösterir. Envanter ve risk dışa aktarma aynı seçili kapsamı taşır. |
| Duruş | Demo izole ediliyordu, geçmiş ve kaynağı belirsiz girdiler bazı sayaçları etkileyebiliyordu. | Operasyonel duruş yalnız sensör kaynağından üretilen, geçerli kanıtlı açık/incelenen bulguları ve sensör gözlemi bulunan aktif varlıkları kullanır. Duruş puanı için taze gözlem gerekir. Rapor hazırlık puanı da taze operasyonel sensör kapsamı dışında hesaplanmaz. |
| Eski ürün eşleşmeleri | 07D.2A yanlış kayıtları filtreliyor ve bağımsız kimlik teyidi arıyordu. | Katalog ve alan teyidi korumaları sürüyor. Geçersiz katalog bulguları bulgu geçmişinde durur ve güncel sayımlara girmez. Yeni hesaplar mevcut ağırlıkları kullanır. [07D.2A](TASK_07D2A_DATA_INTEGRITY.md) |

## Veri kapsamı matrisi

| Kapsam | Niteliği | Güncel operasyonel duruş | İnceleme |
| --- | --- | --- | --- |
| `sensor` | Sensör kaynaklı olay zamanı ve kayda ait kaynak katkısı. Yeni teslim veya son temas tek başına gözlem sayılmaz. | Aktif varlıklar ve geçerli kaynak etiketli bulgular dahil. Tazelik ayrıca hesaplanır. | Genel Bakış, Ağ Haritası, Bulgular, Cihazlar, Raporlar ve CEF aktarımı. |
| `historical` | PCAP/Zeek yükleme veya geçmiş analiz katkısı. | Hariç. Operasyonel saat ve mevcut cihaz kimliği geçmiş yüklemeyle ileri alınmaz. | Geçmiş kapsamı, cihaz gözlemleri, akış katkıları ve rapor dışa aktarma. |
| `demo` | Yerel örnek ve demo kökenli kayıt. | Hariç. | Demo kapsamı ve kaynağı etiketli cihaz geçmişi. |
| `unknown` | Kaynağı kanıtlanmamış giriş veya önceki kayıt. Katkısı bulunmayan `mixed` akışta güvenli varsayım. | Hariç. | Kaynağı belirsiz kapsam ve önceki teknik kayıt. |
| `all` | Kayıtları bir arada görmeye yarayan envanter ve inceleme kapsamı. | Operasyonel puanın girdisi olmaz. | Mevcut API istemcileri bu varsayılanı kullanmaya devam edebilir. |

Bir akış birden çok kaynak içerdiğinde aynı iletişim kimliği ve açık baseline kararı korunur. Olay sayısı, protokol kanıtı ve zamanlar ilgili kaynağın katkılarından hesaplanır. Kaynak başına kanıt ayrıştırılamıyorsa sensör kanıtı varsayılmaz. Geçmiş gözlemin gönderdiği IP, MAC ve hostname değerleri gözlem kanıtında kalır. Dosya yüklemesi mevcut varlığın IP veya kimliğini yeniden atamaz. Aynı cihaz farklı kapsamların her birinde görülebilir. Kapsamların cihaz adetleri toplanarak tekil varlık toplamı çıkarılamaz. [Akış projeksiyonu](../backend/app/modules/ingestion/provenance.py) · [Alım](../backend/app/modules/ingestion/service.py)

## Gözlem ve tazelik kararları

- **Gözlem zamanı**, sensör veya yakalama kaydının UTC olay zamanıdır. **Alım zamanı**, işlenen teslimin zamanıdır. **Erişilebilirlik**, kimliği doğrulanmış sensör teması ve heartbeat zamanından hesaplanır. Elle yüklenen geçmiş dosya sensör temasına dönüşmez. Bir sensörün güncel geçmiş-kayıt teslimindeki kimlik doğrulanmış isteği temas olabilir, içerik yine geçmiş kaynaklı kalır. [Telemetri](../backend/app/modules/sensors/telemetry.py)
- `FG-RULE-006` için cihazı daha önce pasif olarak gözlemiş **aynı tesisteki bir sensör** gerekir. Bu sensör değerlendirme anında erişilebilir olmalı ve en son operasyonel gözlemi taze olmalıdır. Cihazın kaydedilmiş en son sensör gözlemiyle referans arasındaki yedi günlük eşik korunur. Sonuç, kayıtlar arasındaki aralığı bildirir. Cihazın arızalı veya çevrimdışı olduğu ve sensörün kesintisiz kapsama sağladığı sonucuna varılmaz. Koşul kaybolunca mevcut açık 006 kaydı kapanabilir. Bu durum cihazın çalıştığının kanıtı sayılmaz. [Kural](../backend/app/modules/risk_engine/service.py)
- 003/004/007/008’de gözlenen protokol ve port ipucu metinde ayrıdır. Baseline yokluğu politika ihlali olarak yorumlanmaz. 003/009’un varlık bazlı işlev etiketleri pasif ayrıştırıcı çıktısı olarak saklanır. İşlemin başarı veya yetki durumu bilinmiyor olarak anlatılır. Bir akış kimliğine bağlanamayan işlev gözlemi, akış onayından türetilen bir karar almaz. MITRE eşlemeleri bağlamsal başvuru olarak etiketlenir. [Risk ayrıntısı](../frontend/src/pages/RisksPage.tsx)

## Değişen dosyalar

| Alan | Dosyalar |
| --- | --- |
| Baseline ve veri modeli sunumu | `backend/app/modules/communications/router.py`, `backend/app/modules/assets/{router,schemas}.py`, `backend/app/modules/ingestion/{provenance,service}.py` |
| Risk, tazelik ve raporlar | `backend/app/modules/risk_engine/{service,router,posture}.py`, `backend/app/modules/reports/router.py`, `backend/app/modules/sensors/{router,jobs}.py`, `backend/app/modules/organizations/router.py` |
| Arayüz | `frontend/src/pages/{DashboardPage,NetworkPage,RisksPage,SensorsPage,AssetsPage,AssetDetailPage,ReportsPage}.tsx`, `frontend/src/components/AssetDossier.tsx`, `frontend/src/components/assetRecords.ts`, `frontend/src/components/CommandPalette.tsx`, `frontend/src/layouts/AppLayout.tsx` |
| Arayüz veri akışı ve yardımcıları | `frontend/src/components/dashboard/{DashboardPanels,DashboardSecondaryAnalysis,MultiSiteFleetCard}.tsx`, `frontend/src/components/dashboard/useDashboardOverview.ts`, `frontend/src/components/network/NetworkInspection.tsx`, `frontend/src/types/api.ts`, `frontend/src/utils/{firewallPolicy,telemetryStatus}.ts` |
| Test | `backend/tests/{test_asset_intelligence,test_baseline_evidence,test_hardening,test_task01_data_integrity,test_phase11_security_and_rules}.py`, `frontend/src/__tests__/{dashboard.test.tsx,firewall_and_download.test.ts}` |

## Geriye dönük uyumluluk ve kalan teknik riskler

- Veritabanı şeması değişmedi. API `scope` filtresi ve ayrıntı alanları eklemeli değişikliklerdir. İş akışı durumları, kural anahtarları, puan ağırlıkları, kullanıcı rolleri ve audit olay adları korunur. Açık durum filtresi `open` eskisi gibi sadece açık kayıtları döndürür. `active`, açık ve incelemedeki kayıtları birlikte döndürür. Cihazın `last_sensor_id` alanı bir dosyayı analiz eden sensör yerine gerçek sensör gözlemine bağlanır. Kullanıcı isteğiyle çalışan SIEM gönderimi operasyonel kaynakla sınırlıdır. CEF dosya dışa aktarımı seçilen kaynağı kullanır.
- Eski bulgularda kaynak ve iletişim kimliği eksik olabilir. Bu kayıtlar kaynağı belirsiz geçmişte okunabilir. Yeni kaynak ayrımlı bulgu, eski kaydın durumunu veya kararını kendiliğinden devralmaz. Eşleşmeyen eski kanıt mevcut değerlendirme kapsamına girdiğinde kapanabilir ve saklanan teknik kanıtı korunur. Operasyonel özet, kaynak ayrımlı yeni değerlendirme kaydı oluşabilen bulguları sayar.
- TCP/UDP bilgisi yalnız yönetilen akış kimliğiyle doğrulanabildiğinde sunulur. Eski kayıtta bu doğrulama mümkün olmayabilir. Mevcut TCP/IPv4 önizleme biçimleri UDP, IPv6 ve eksik uç bilgisi için izin kuralı üretmez. Kayıtlı onay politika uygulaması anlamına gelmez.
- Kaynak ayrımı sensör aktarımındaki `capture_source` sözleşmesine dayanır. Pasif gözlem mevcut fiziksel kapsamanın tamlığını kanıtlamaz. 006 bu yüzden görünürlük aralığı olarak kalır. Standart göstergeleri otomatik belgelendirme veya sahada doğrulanmış politika iddiası içermez.

## Test sonuçları

Backend testleri ayrı PostgreSQL 16 `factoryguard_test` veritabanında, loopback `127.0.0.1:55453` üzerinde çalıştırıldı. Sentetik senaryolar rol ve kuruluş izolasyonu, açık baseline onayı, envanter/bulgu durumundan onay türetilmemesi, geçmiş PCAP yükleme, karma katkılar, çevrimdışı veya güncel olmayan sensör kapsamı ve ortak API/rapor sayaçlarını doğrular. Önizleme testleri eksik uç veya port kanıtı ve geçmiş kaynağın dışarıda kalmasını doğrular. Uygulama veritabanında bakım veya veri değişikliği yapılmadı.

| Komut | Sonuç |
| --- | --- |
| `..\.venv\Scripts\python -m pytest -q -o 'addopts='` · `backend` | **102 test geçti** (62,66 sn). 07D.2A katalog ve alan teyidi regresyonları ile mevcut beş saniyelik toplu alım eşiği geçti. Starlette `TestClient` için bir `httpx` kullanımdan kaldırma uyarısı. |
| `npm test` · `frontend` | **85 test geçti**, 9 test dosyası. |
| `.\.venv\Scripts\python -m pytest -q sensor/tests` · depo kökü | **52 test geçti**. |
| `npm run typecheck` ve `npm run build` · `frontend` | Geçti. Üretim derlemesinde bağımlılıktaki `use no memo` direktifi için paketleyici uyarısı. |
