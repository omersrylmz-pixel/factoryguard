# TASK 07D.2C — Açıklanabilir risk puanlaması ve bulgu yaşam döngüsü

## Kapsam ve sonuç

Bu çalışma [07D.1 denetimini](TASK_07D1_RISK_ENGINE_AUDIT.md), [07D.2A katalog ve kimlik teyidini](TASK_07D2A_DATA_INTEGRITY.md) ve [07D.2B kalıcı baseline ve kaynak ayrımını](TASK_07D2B_BASELINE_AND_EVIDENCE.md) temel alır. Bulgu puanı ve önem eşikleri korunur. Operasyonel duruşta aynı iletişim kaydı tek ağırlıklı katkı verir. Bulgu geçmişi anlamlı değerlendirme veya durum değişiklikleri için, işlemle birlikte mevcut denetim tablosuna yazılır. Uygulama veritabanında bakım ve migration çalıştırılmadı.

## Ölçümlerin ayrımı

| Kavram | Kaynak ve anlam |
| --- | --- |
| Cihaz kritikliği | Envanterde kayıtlı üretim etkisi kategorisi. Belirli kurallar farklı bir kritiklik girdisi kullanır. Ekranda kayıtlı değer ve hesabın girdisi ayrı gösterilir. |
| Bulgu puanı | `0–100` aralığında inceleme önceliği. Durum, kaynak ve kanıtla birlikte okunur. |
| Bulgu önem derecesi | Bulgu puanının eşiklerle `low`, `medium`, `high` veya `critical` sınıfına dönüştürülmesi. Cihaz türü veya cihaz kritikliğiyle eş anlamlı değildir. |
| Kanıt katsayısı | Kuralın kullandığı sezgisel katsayı. Puan ağırlıklarına girmez. Arayüz, PDF ve CEF ifadesi yüzde veya ölçülmüş doğruluk iddiası taşımaz. |
| Operasyonel güvenlik duruşu | Yalnızca uygun sensör kapsamı ve taze gözlem mevcutken gösterilen ayrı `0–100` sağlık göstergesi. Yüksek değer, bulgu puanının tersine, daha düşük hesaplanan ceza anlamına gelir. |

## Bulgu modeli ve bileşen gerekçeleri

Model kayıt kimliği `factoryguard-heuristic-v1`. Kimlik, mevcut modelin belgelenmiş sürüm etiketidir. İncelenen yerel kaynak ve raporlar saha verisiyle veya bilimsel yöntemle kalibrasyon kanıtı içermiyor. Ağırlık ve katsayılar sezgiseldir. [Model](../backend/app/modules/risk_engine/scoring.py) · [Kural girdileri](../backend/app/modules/risk_engine/service.py)

| Bileşen | Tavan | Hesap ve veri kaynağı |
| --- | ---: | --- |
| Üretim kritikliği | 30 | `low=8`, `medium=15`, `high=23`, `critical=30`. Tanınmayan değer için mevcut varsayılan 15. Girdi envanter veya belgelenen kural politikasıdır. Kritik üretim bağlamına öncelik verir. |
| Ağ maruziyeti | 25 | `round(clamp(maruziyet, 0, 1) × 25)`. Kuralın sabit oranı veya kanıt koluna göre değişen oran. Erişilebilirlik taraması, oturum sayısı veya ölçülmüş saldırı yüzeyi anlamına gelmez. |
| Katalog eşleşmesi | 25 | Pozitif `CVSS` için `round(min(CVSS/10, 1) × 25)`, aksi halde 0. 005 için geçerli yerel katalog girdisi ve üç bağımsız teyitli kimlik alanı gerekir. Diğer kurallarda sıfır, bu bileşenin uygulanmadığını gösterir. |
| Gözlem sinyali | 10 | Kural davranış koşulunu işaretlerse 10. Pasif akış veya işlev göstergesi ya da görünürlük aralığı gibi kural koşulu kullanılır. İşlem başarısı veya saldırı kanıtı varsayılmaz. |
| Envanter açığı | 10 | Kural açığı işaretlerse 10. 001/002’de bulgu koşulunun parçasıdır. Diğer ilgili kurallarda envanter onayı, üretici değeri ve bölge bağlamı kullanılır. Alan teyidini kendi başına değiştirmez. |

Bulgu puanı `min(100, kritiklik + maruziyet + katalog + gözlem + envanter)`. Python `round` yarım değerde çift tam sayıyı seçer. Önem sınırları `0–24 düşük`, `25–49 orta`, `50–74 yüksek`, `75–100 kritik`. Bir girdinin değerlendirilmemesi ile katkısının sıfır olması farklı anlam taşır. Teknik kayıtta eksik alan ve kullanılan varsayılan veya kural girdisi ayrı görülür. Operasyonel duruşun veri yeterliliği kapısı korunur.

| Kural/kol | Kritikliğin kaynağı ve maruziyet oranı | Gözlem, katalog ve envanter koşulu | Kanıt katsayısı |
| --- | --- | --- | --- |
| 001 | Cihaz, `.20` | Envanter açığı sabit. | `max(cihaz güveni, .80)`, iki basamak |
| 002 | Cihaz, orta ise yüksek kullanılır, `.40` | Gözlenmiş OT protokolü ve eksik tür/üretici teyidi. Envanter katkısı sabit. | `.85` |
| 003 akış | Hedef, bölgeler arası `.50`, diğer kolda `.40` | Gözlem sinyali ve iki uçtan birinde envanter açığı. | Gözlenmiş protokol `.85`, diğer `.65` |
| 003 Modbus gözlemi | Kural kritik girdisi, `.60` | Saklanan işlev etiketi ve cihaz envanter açığı. | `.95` |
| 004 | İlişkilendirilen uç, genel IP `1.00`, uzak yönetim portu `.75` | Gözlem sinyali ve varlığın envanter açığı. | `.90` |
| 005 | Cihaz, `.50` | Yerel katalog CVSS katkısı ve envanter açığı. Üretici/model/firmware ayrı teyitli. | `.75` |
| 006 | Cihaz, `.10` | Yeterli aynı sensör kapsamındaki gözlem aralığı ve envanter açığı. | `.90` |
| 007 | Kural kritik girdisi, `.75` | İletişim göstergesi ve hedefin envanter açığı. | `.90` |
| 008 | Hedef, `.55` | Protokol/port göstergesi ve hedefin envanter açığı. | `.90` |
| 009 | Kural kritik girdisi. Envanter onayı yoksa `.65`, varsa `.45`. | Mevcut kontrol işlevi etiketi ve envanter açığı. | `.95` |

**07D.2A katsayısı.** `.75`, yalnızca 005 yerel katalog eşleşmesinin saklanan kanıt katsayısıdır. Üretici, model ve firmware teyidi olan kayıtla ilgili kural yürütme sonucunu niteler. Envanter onayı bu katsayıyı değiştirmez. API `confidence`, CSV ve CEF ondalık değeri korur. Bulgular ekranı ve PDF bunun sezgisel bir katsayı olduğunu belirtir. [API ve katalog kuralı](../backend/app/modules/risk_engine/router.py) · [Raporlar](../backend/app/modules/reports/router.py)

## Tekilleştirme ve operasyonel duruş

Bulgu tekilliği kuruluş, varlık, kural ve tekilleştirme anahtarıyla korunur. Akış kuralları için anahtar kaynak kapsamını ve yönlü iletişim kayıt kimliğini içerir. Ters yön, ayrı taşıma protokolü veya ayrı kimlik başka kayıttır. Envanter ve 005 bulguları bundan sonra kaynaklı anahtar kullanır. 07D.2B’de kökeni saklanmış aynı kapsamlı eski anahtar, mevcut bulgu kimliğini ve kararını korumak için yeniden kullanılabilir. Kökeni ispatlanmamış veya başka kapsamlı karar yeni bulguya kopyalanmaz. Tekrar teslimi, aynı değerlendirme girdileri ve değişmeyen not, yeni yaşam döngüsü kaydı veya ek ceza üretmez.

Operasyonel duruş `clamp(100 − (kanıt cezaları + envanter cezası), 0, 100)` biçimindedir. Cezalar kritik/yüksek/orta/düşük için **18/9/4/1**. Envanter cezası `int((1 − round(onaylı/toplam, 2)) × 15)`. A/B/C/D/F alt sınırları **90/75/60/40/0**. Yalnız açık ve incelenen, geçerli sensör kapsamı bulguları kullanılır. Aynı iletişim kimliğinde en ağır ceza alınır ve farklı akışlar ayrı kalır. Bağlantı kimliği bulunmayan bulgular birbirine benziyor diye birleştirilmez. Bulgu sayacı tüm farklı kural bulgularını göstermeyi sürdürür. Bir kuralı hariç tutan projeksiyon, kalan bulgularla aynı gruplamayı yeniden hesaplar. Böylece aynı kanıta bağlı ikinci bir açık kuralın etkisi kaybolmaz. `penalty_evidence_count`, puana giren tekil kanıt grubu sayısını bildirir. [Duruş](../backend/app/modules/risk_engine/posture.py)

**Demo PLC örneği.** 07D.1’deki hatalı 005 sonucu 65/100 idi ve 07D.2A ile devreden çıkarıldı. Düzeltilmiş demo seed’inde en yüksek aktif bulgu 003 için **52/100** olarak kalır. Üretim kritikliği 30, bölgeler arası kural oranı `.50` için `round(.50 × 25) = 12`, gözlem sinyali 10, CVSS ve envanter açığı katkıları 0. Demo puanı operasyonel duruşa girmez.

## Yaşam döngüsü ve geçmiş

| Olay | Önce | Bu aşamada |
| --- | --- | --- |
| Oluşturma ve yeni kanıt | İlk kayıt ve son kanıt saklanıyordu. Yeniden çalıştırma değerlendirme zamanını değiştirebiliyordu. | Oluşum ve anlamlı kanıt, puan, önem veya katsayı değişikliği ayrı denetim olayları. Değişiklik yoksa bulgu ve geçmiş yazılmaz. Saklanan değerlendirme zamanı, son anlamlı hesabın UTC zamanıdır. |
| Kullanıcı kararı | Tekil durumda eski/yeni statü vardı. Toplu işlemde yalnız özet kayıt bulunuyordu. | Tekil ve toplu kararda her bulgu için eski/yeni durum, puan, UTC zaman, aktör ve gerekçe saklanır. Aynı durumdaki yeni not da ayrı karardır. Son not güncel bulguda kalır, önceki not karar geçmişinde kalır. |
| Baseline onayı | İlişki audit kaydı vardı, bağlı bulgunun eski durumu kendi geçmişinde yoktu. | Açık onay aynı kayıt kimliğindeki bulguyu kabul eder ve ayrı kullanıcı kararı ekler. Açık baseline bayrağı yine tek doğruluk kaynağıdır. |
| Otomatik çözüm | Kural artık değerlendirilemeyince açık bulgu kapanabiliyordu. | Pozitif karşı kanıt gerekir. Envanter onayı, alan teyidi, eşleşmenin kimlik dayanağındaki değişiklik, açık baseline onayı veya cihazın yeni sensör gözlemi kuralına göre kaydedilir. Veri kaybı, sensör kesintisi, eksik kapsama veya başarısız işlem karar gerekçesi olmaz. Saklama süresi dolduğunda önceki kaynaklı envanter bulgusu kaynağı belirsiz ikinci bir bulgu olarak yeniden yaratılmaz. |
| Yeniden açılma | Aynı kayıt yeniden işlenince eski `resolved` bulgu açılabiliyordu. | Manuel olarak açılabilir. Otomatik açılma çözümden sonraki ilgili, daha yeni olay zamanına bağlıdır. 002’de yeni pasif OT protokol kanıtı aranır. 005 için yeni ilgili kimlik alanı teyidi gerekir. `accepted` ve `false_positive` kararları otomatik açılmaz. |
| Eski kayıtlar | Yalnız mevcut satır ve varsa denetim geçmişi okunabiliyordu. | Yeni hesap için sürüm, bileşenler, fiili girdiler, değerlendirilemeyen alanlar ve kayıt referansları API’de sunulur. Geçmişte kaydedilmemiş model sürümü, katkı veya geçmiş olay doldurulmaz. |

`GET /risks/{finding_id}/history` sayfalı ve kuruluş kapsamlıdır. Bulguyu okuyabilen kullanıcı ilgili zaman çizelgesini görebilir. Değişiklik yetkileri mevcut rol denetimindedir. Sistem olayları ve varsa kullanıcı kimliği ayrıdır. Olay metadatası mevcut `audit_logs` tablosunda, önceki/yeni skor, kanıt değerleri ve referansları, açık karar gerekçesi ve kullanıcı notu ile saklanır. Bazı eski toplu audit satırları tek bir bulgu kimliğine bağlanmadığından zaman çizelgesine tahminî dağıtılmaz. [Yaşam döngüsü](../backend/app/modules/risk_engine/lifecycle.py) · [API](../backend/app/modules/risk_engine/router.py)

## Şema, geriye uyumluluk ve geri dönüş

Yeni tablo veya Alembic migration gerekmedi. Mevcut JSON kanıtı, bulgu tekillik kısıtı ve audit şeması kullanılıyor. API açıklama alanları ve geçmiş uç noktası eklemelidir. Eski bulgunun kaydedilmiş puanı ve teknik verisi korunur. Ham gözlemler ve genel audit kayıtları mevcut saklama sürecini izler. Oluşum, değerlendirme, kullanıcı kararı ve katalog düzeltmesi geçmişi rutin zaman bazlı silmeden ayrıdır. Şema geri alma adımı yoktur. Önceki yazılım sürümüne dönüldüğünde yeni alanların sunumu kaybolabilir, eski saklama kodu yeni geçmiş satırlarını süre dolunca silebilir. Geri dönüş öncesi audit yedeği bu riski karşılar. [Saklama](../backend/app/modules/maintenance.py)

## Kalibrasyon ve kalan teknik sınırlar

- Kural oranları, güven katsayıları, kritik/eşik sınırları ve duruş notları saha etiketli örneklem, yanlış pozitif oranı veya operasyonel etki verisiyle kalibrasyon gerektirir. Bu aşamada ağırlık değiştirilmedi.
- Farklı kurallar aynı olayın ayrı etkilerini ifade edebilir. Açık ilişki kimliği olan kayıtlar duruşta birlikte sayılır. Ayrı kaydedilen varlık gözleminde aynı pakete ait olabileceğini gösteren ortak kayıt kimliği yoksa olaylar tahmine dayanarak birleştirilmez. Envanter cezası ve varlık bulguları farklı ürün göstergeleri olarak kalır.
- Kaynak kaybı çözüm kanıtı üretmez. Bu nedenle karşı kanıt gelene veya kullanıcı karar verene kadar daha önce açık işaretlenmiş bir kayıt açık kalabilir. Son kanıt ve değerlendirme zamanına bakılabilir. Pasif gözlem ve geçmiş kararlar gerçek saldırı, sertifika veya sahada tam standart uyumu kanıtı değildir.
- Denetim satırları kurum kapsamına ve genel audit yetkilerine tabi mevcut depoda tutulur. Uzun süreli saklama büyümesini izlemek gerekir. Eski sürümlerde daha önce silinmiş geçmiş olaylar yeniden oluşturulamaz.

## Değişen dosya grupları

| Alan | Dosyalar |
| --- | --- |
| Puan ve kanıt | `backend/app/modules/risk_engine/{scoring,service,posture,router}.py`, `backend/app/modules/ingestion/provenance.py` |
| Geçmiş ve saklama | `backend/app/modules/risk_engine/lifecycle.py`, `backend/app/modules/communications/router.py`, `backend/app/modules/maintenance.py` |
| Açıklamalar ve çıktı | `backend/app/modules/reports/router.py`, `frontend/src/pages/{RisksPage,ReportsPage}.tsx`, `frontend/src/components/{RiskFindingHistory,AssetDossier}.tsx`, `frontend/src/components/dashboard/DashboardSecondaryAnalysis.tsx`, `frontend/src/types/api.ts` |
| Regresyon | `backend/tests/{test_risk_lifecycle,test_baseline_evidence,test_catalog_integrity}.py`, `frontend/src/__tests__/dataIntegrity.test.tsx` |

## Test sonuçları

Testler gerçek uygulama veritabanına bağlanmadan, loopback `127.0.0.1:55455` üzerindeki geçici PostgreSQL 16 ve yerel fixture’larla çalıştırıldı. Yeni regresyonlar mükerrer teslim, değişmeyen değerlendirme, paralel ve ters yön, tekil duruş cezası, eski kayıt, kullanıcı notu, manuel çözüm, yeni gözlemle yeniden açılma, puan değişikliği, eksik telemetri ve kuruluş/kaynak izolasyonunu kapsar. 07D.2A ve 07D.2B’nin kapsam korumaları ve 80 varlık / 120 akış için mevcut performans eşiği de doğrulama kapsamındadır.

| Komut | Sonuç |
| --- | --- |
| `..\.venv\Scripts\python -m pytest -q -o 'addopts='` · backend | **107 test geçti** (49,45 sn). Mevcut beş saniyelik toplu alım eşiği geçti. Starlette `TestClient` için bir `httpx` kullanım uyarısı. |
| `npm test` · frontend | **86 test geçti**, 9 dosya. |
| `.\.venv\Scripts\python -m pytest -q sensor/tests` · depo kökü | **52 test geçti**. |
| `npm run typecheck` ve `npm run build` · frontend | Geçti. Üretim derlemesinde bağımlılığın `use no memo` direktifi için paketleyici uyarısı. |
