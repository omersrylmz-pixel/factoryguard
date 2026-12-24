# TASK 07D.2A — Katalog veri bütünlüğü ve kanıt güvenilirliği

## Kök neden ve sonuç

07D.1 denetiminde, demo oluşturucunun ortak kataloğa gerçek `CVE-2023-28489` kimliğiyle `Siemens SIMATIC S7-1500 / 2.9.2` eklediği görüldü. Eski ön yüz örnek formu da aynı CVE’yi farklı bir hatalı ürün olan `SIMATIC HMI Comfort` ile doldurabiliyordu. Siemens’in SSA-472454 duyurusu etkilenen ürünleri SICAM A8000 CP-8031 ve CP-8050 olarak tanımlar. Bu çalışma duyurunun kapsamını doğrulamakla sınırlı kaldı ve gerçek CVE için yeni katalog kaydı eklemedi. [07D.1 denetimi](TASK_07D1_RISK_ENGINE_AUDIT.md) · [Siemens SSA-472454](https://cert-portal.siemens.com/productcert/html/ssa-472454.html)

Önceki eşleştirici, ürün ve sürüm alanları dolu olduğunda `verified_match` üretebiliyor ve genel envanter onayı üzerinden `0,95` güven atayabiliyordu. Kanıt sisteminde bu bayrak envanter kaydını temsil eder. Ürün ve sürüm teyidi ayrı alan kayıtlarından gelir. Eski sınıflandırma çözümleyicisi de aynı bayrağı hem tür hem üretici için kullanıyordu. [Alan kanıtı](../backend/app/modules/assets/intelligence.py) · [Risk motoru](../backend/app/modules/risk_engine/service.py)

## Önceki ve sonraki davranış

| Alan | Önce | Sonra |
| --- | --- | --- |
| Demo kataloğu | S7-1500 için gerçek CVE kimliğiyle hatalı seed. HMI için aynı CVE ile hatalı form örneği. | Seed ve form `FG-DEMO-001`, `FactoryGuard Demo Lab`, `Synthetic Controller` örneğini kullanıyor. Sentetik katalog örneği bilerek demo PLC ile eşleşmiyor. Operasyonel cihazlara `FG-DEMO-*` uygulanmıyor. Demo cihazlarına gerçek katalog kayıtları uygulanmıyor. |
| Eski yanlış katalog satırı | Ortak katalogdan tüm eşleşen varlıklara yayılabiliyordu. | Veritabanındaki satır okunabilir ve katalogda geçersiz ürün eşleşmesi olarak işaretlenir. Motor zarara yol açan iki eşleşmeyi atlar. Katalog API’si bu iki yanlış ürün eşleşmesinin yeni girişini reddeder. |
| Kimlik kanıtı | Envanter onayı tür/üretici teyidi etkisi yaratabiliyordu. CVE için alan teyidi zorunlu değildi. | `FG-RULE-002` tür ve üreticinin bağımsız teyidine bakar. `FG-RULE-005` üretici, model ve firmware’in her biri için teyit arar. Eksik firmware veya teyitsiz bir alan bulgu üretmez. Tür, model ailesi ve form faktörü de envanter onayıyla teyit alamaz. Alan kökeni ve teyit geçmişi korunur. |
| Bulgu kanıtı | Genel `is_verified`, `0,95` güvene yol açabiliyordu. Eski bulgu, etkin özetlerde kesin bir eşleşme gibi sayılabiliyordu. | Yeni bulgu yerel katalog kimliğini, varlık kökenini ve üç alanın kanıtını saklar. Sayısal güven `0,75` katalog eşleşmesi katsayısıdır ve envanter onayından bağımsızdır. Eski kanıt ve kararlar ayrı tarihsel kayıtlarda erişilebilir. Tarihsel durum risk listesinde, cihaz dosyasında ve rapor çıktısında belirtilir. |
| Güncel Risk | Eski, geçersiz eşleşme açık toplam ve cihaz en yüksek puanına girebiliyordu. | Eski dayanıksız eşleşmeler açık/incelemede ekranından, güncel duruş/rapor/sensör sayaçlarından ve operasyonel CEF akışından çıkarılır. Cihazın güncel puanı mevcut aktif bulguların en yüksek puanıdır. Aktif bulgu yoksa `—` gösterilir. |
| Kural kataloğu | Hata veya yüklemede sabit 6 ve her durumda eski kural aralığı ipucu. | Yanıttaki kural dizisi sayılır. Yükleme, hata ve başarıyla gelen boş katalog ayrı görünür. Bilinmeyen sayı `—`, geçerli boş katalog `0` gösterir. Türkçe/İngilizce etiketler ve mevcut Swiss Industrial yerleşimi korunur. |

### Demo PLC puanı

| Ölçüm | Sonuç | Kaynak |
| --- | --- | --- |
| Önceki demo PLC’nin en yüksek açık bulgusu | **65/100** · hatalı `FG-RULE-005` | 07D.1’de salt okunur demo sorgusu. Üretim 30, maruziyet 12 ve yanlış katalog eşleşmesi 23. |
| Düzeltilmiş yerel demo seed’inde en yüksek açık bulgu | **52/100** · `FG-RULE-003` | Geçici test veritabanındaki gerçek seed ve Risk API yanıtı. Açık iletişim bulgularının mevcut puanı 52. Alan teyidi bekleyen `FG-RULE-002` bulgusu 50. `FG-RULE-005` yok. |

Puanlama ağırlıkları değiştirilmedi. 52, mevcut kuralın geçerli demo akışına uyguladığı 30 üretim kritikliği, 12 ağ maruziyeti ve 10 davranış bileşeninin toplamıdır. Bunlar demo gözlem kayıtlarından hesaplanan bulgu puanlarıdır. Operasyonel tesis duruş notuyla aynı ölçüm değildir.

Risk değerlendirmesi, mevcut bulguları değerlendirme kapsamındaki varlık kimlikleriyle bir sorguda yüklüyor. Aynı çalıştırmada üretilen bulgular mevcut tekilleştirme anahtarıyla takip edilip toplu yazılıyor. Bu değişiklik, süre eşiği testinde görülen satır başına veritabanı gidiş gelişlerini azaltıyor. Kurallar, puan hesapları ve benzersizlik kısıtı korunuyor.

## Bakım ve geri dönüş

Bakım, kuruluş kimliğiyle sınırlı ve varsayılan olarak salt plan modundadır. PostgreSQL işlem kapsamına kuruluş kimliğini bağlar. Ortak katalog kaydını, `AssetVulnerability` bağlantısını, bulgunun orijinal değerlendirme metnini, puanını, durumunu, notunu veya önceki audit girdilerini değiştirmez. Saklanan bulgu kanıtında yanlış ürün çifti açıkça bulunan kayıtlara `catalog_invalidation` açıklaması ekler. Kökeni veya ürün kanıtı belirsiz kayıtları bu işlemde olduğu gibi bırakır. Ortak katalog satırının sahipliğini kanıtlamak mümkün olmadığında satır korunur. Motorun salt okuma filtresi geçersiz katalog bağının yeni değerlendirmeye girmesini engeller. Önceki alan teyitsiz eşleşmelerin güncel özetlerden çıkarılması bakımın uygulanmasına bağlı değildir.

Komutları `backend` dizininde, hedef veritabanı bağlantısı ve kuruluş kimliği doğrulandıktan sonra kullanın. Dağıtımın yedekleme prosedürünü izleyin ve önce izole kopyadaki planı inceleyin. Aşağıdaki uygulama adımları bu görevde yalnızca geçici test veritabanında çalıştırıldı.

```powershell
$catalogReviewOrgId = 'KURULUS_UUID_BURAYA'

# Plan
python -m app.cli review-legacy-catalog --organization-id $catalogReviewOrgId

# Planlanan açıklamaları yaz ve audit kaydı oluştur
python -m app.cli review-legacy-catalog --organization-id $catalogReviewOrgId --apply

# Geri dönüş planı
python -m app.cli review-legacy-catalog --organization-id $catalogReviewOrgId --rollback

# Yalnızca bu bakımın açıklamasını kaldır ve geri dönüşü audit kaydına yaz
python -m app.cli review-legacy-catalog --organization-id $catalogReviewOrgId --rollback --apply
```

Çıktı planlanan ve değişmeden kalan bulgu kimliklerini, varsa global katalog kimliğini ve yazılan açıklama sayısını verir. Aynı uygulama veya geri dönüş yeniden çalıştığında `changed=0` döner. Apply sırasında hedef bulgular satır kilidiyle korunur. Geri dönüş audit geçmişini silmez ve bilinen yanlış ürün eşleşmesini güncel risk hesabına geri sokmaz. Düzeltme, doğru ürüne ait gerçek bir katalog girdisi yaratmaz. Global CVE tekillik kısıtı altında, bir kuruluş yanlış satırın mevcut olduğu kimliği yeni bir kayıtla değiştiremez. Doğru katalog kaydına geçiş ayrı ve sahipliği doğrulanmış bir bakım kararı gerektirir. [Bakım kodu](../backend/app/modules/vulnerabilities/maintenance.py) · [CLI](../backend/app/cli.py) · [Okuma politikası](../backend/app/modules/vulnerabilities/integrity.py)

## Değişen dosyalar

| Alan | Dosyalar |
| --- | --- |
| Ürün bağı ve bakım | `backend/app/cli.py`, `backend/app/modules/vulnerabilities/{integrity,maintenance,router}.py` |
| Varlık teyidi | `backend/app/modules/assets/intelligence.py`, `backend/app/modules/discovery/classifier.py` |
| Risk ve güncel göstergeler | `backend/app/modules/risk_engine/{service,router,posture}.py`, `backend/app/modules/reports/router.py`, `backend/app/modules/sensors/{router,jobs}.py` |
| Arayüz ve tipler | `frontend/src/pages/{RisksPage,AssetDetailPage,AssetsPage}.tsx`, `frontend/src/components/{AssetDossier,CommandPalette}.tsx`, `frontend/src/components/assetRecords.ts`, `frontend/src/components/network/NetworkInspection.tsx`, `frontend/src/types/api.ts` |
| Regresyon | `backend/tests/test_catalog_integrity.py`, `backend/tests/{test_assets,test_classifier,test_hardening,test_phase11_security_and_rules,test_risks_and_communications}.py`, `frontend/src/__tests__/dataIntegrity.test.tsx` |
| Belgelendirme | `docs/DECISIONS.md`, `docs/SECURITY_MODEL.md`, bu rapor |

## Testler ve sınırlar

Backend, `127.0.0.1:55451` üzerindeki ayrı `factoryguard_test` PostgreSQL veritabanına karşı çalıştırıldı. İzole senaryolar yeni demo seed’i, yanlış girişin reddini, firmware eksikliğini, eski teyitsiz kayıtları, envanter onaylı/teyitsiz kimliği, demo kökenini, kuruluş kapsamını, ilk ve yinelenen bakım uygulamasını, geri dönüşü, audit ve güncel özetleri kapsar. Frontend testleri katalog yükleme, hata, boş ve bilinmeyen durumlarını kapsar.

| Komut | Sonuç |
| --- | --- |
| `..\.venv\Scripts\python -m pytest -q -o 'addopts='` · `backend` | Geçici PostgreSQL 16 üzerinde **99 test geçti** (135,71 sn). Starlette `TestClient` için mevcut `httpx` kullanım uyarısı çıktı. |
| Aynı backend komutu, `tests/test_hardening.py::test_bulk_ingestion_and_risk_evaluation_performance` | Toplu yazım değişikliği sonrası **80 varlık / 120 akış** için mevcut beş saniyelik işlem eşiği geçti. İlk koşulardaki eşiği aşan sonuçlar sırasıyla 8,08 sn ve 6,07 sn idi. |
| `npm test` | 9 dosyada **84 test geçti**. |
| `npm run typecheck` | Geçti. |
| `npm run build` | Geçti. Bağımlılık paketindeki `use no memo` üst düzey direktifi için paketleyici uyarısı çıktı. |
| `.\.venv\Scripts\python -m pytest -q sensor/tests` | **52 test geçti**. |

Yerel katalog genel yapısı ve mevcut KEV kayıtları bu adımda değişmedi. Diğer CVE kayıtlarının dış kaynak doğrulaması, baseline onayı ile politika önizlemesi, MITRE ifade kesinliği, tarihsel telemetri tazeliği ve genel ağırlık kalibrasyonu kapsam dışındaydı. `0,75` bir eşleşme katsayısıdır. Bu değer zafiyetin cihazda işlendiğini, sahada sömürülebilir olduğunu veya bağımsız olarak doğrulandığını göstermez. Mevcut uygulama veritabanında bakım çalıştırılmadı ve şema değişikliği gerekmedi.
