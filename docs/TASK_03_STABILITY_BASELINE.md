# TASK 03 — Kararlılık ve mühendislik temeli

15 Aralık 2026 · Windows · Python 3.13.2 · PowerShell 7.7 · PostgreSQL 16 (Docker). Önceki çalışma [TASK 00](FACTORYGUARD_2_BASELINE_AUDIT.md), [TASK 01](TASK_01_DATA_INTEGRITY.md) ve [TASK 02](TASK_02_RELIABLE_INGESTION.md) belgelerinde kayıtlıdır.

## Git incelemesi

`feature/task-01-data-integrity` dalı, HEAD `b8aaebea108174838b0abb74af711685d4f2cbc2`. Son durumda 52 değişmiş izlenen ve 54 izlenmeyen dosya vardı. Stage alanı boştu. TASK 01 ve TASK 02 uygulama değişiklikleri aynı çalışma ağacında ortak dosyalara dokunuyor. Tam fark ve izlenmeyen metinler incelendi. TASK 03 değişiklikleri yedekleme/geri yükleme betikleri, küçük arayüz doğruluk düzeltmeleri, ölçüm betiği ve bu teslimin belgeleri ile ekran görüntüleridir. Kaldırılacak bağımsız bir kullanıcı değişikliği belirlenmedi. Commit veya push yapılmadı.

Eklenen satırlarda ve izlenmeyen metinlerde özel anahtar başlığı, yaygın sağlayıcı token biçimleri, açık kimlik bilgisi atamaları ve parolalı bağlantı dizesi örüntüleri tarandı. Gerçek kimlik bilgisi veya token adayı saptanmadı. Değişiklik kümesinde yerel ortam dosyası, SQL dump, SQLite durum dosyası, PCAP ya da yeni derleme/bağımlılık çıktısı bulunmadı. `deployment/.env.example` örnek yapılandırmadır. `frontend/tsconfig.tsbuildinfo` daha önce izlemeye alınmış ve değişmemiştir. Önceki raporların yedi JPEG’i ve bu görevin 27 JPEG’i kasıtlı belgelendirme çıktılarıdır. Windows satır sonu bildirimleri dışında `git diff --check` temizdir.

## Sentetik alım deneyi

[Ölçüm betiği](../backend/scripts/task03_stability.py) iki tesis için üç bağımsız sensör çalıştırır. Her döngüde sensör başına bir sentetik Zeek kaydı ekler ve veritabanında her sensörün birikimli oturum sayısını kontrol eder. Sensörler aynı geçici SQLite dosyasında kendi anahtarları ile ayrılır. Boş yeniden okuma, gönderim öncesi bağlantı kesintisi, PostgreSQL işlemi tamamlandıktan sonra yanıt kaybı ve tekrar gönderim sınanır. Arıza enjeksiyonu istemci tarafında kontrollüdür. HTTP sözleşmesi ASGI test istemcisiyle çalışır. Yerel PostgreSQL kullanılır. Zaman penceresi 120 döngüyü kapsar. Geçmiş ve demo örnekleri daha sonra eklenip kaynak ve sensör tazeliği doğrulanır.

| Ölçü | Sonuç |
| --- | ---: |
| Döngü / sensör / tesis | 120 / 3 / 2 |
| Beklenen ve gerçekleşen canlı oturum | 360 / 360 |
| Geçmiş / demo / toplam | 1 / 1 / 362 |
| Döngülerin toplam süresi | 26,982 sn |
| Döngü min. / medyan / maks. | 174,45 / 213,45 / 409,28 ms |
| API’ye ulaşan istek / tekrar yanıtı | 374 / 14 |
| Kasıtlı tekrar / yanıt kaybı sonrası tekrar | 12 / 2 |
| Yeniden başlatma / değişikliksiz yeniden okuma | 10 / 6 |
| Beklenen hata / beklenmeyen hata | 4 / 0 |
| Python süreç RSS, başlangıç / son / örneklenen tepe | 97.017.856 / 104.398.848 / 104.398.848 bayt |
| SQLite ana dosya ve yan dosyalar, başlangıç / son / örneklenen tepe | 53.248 / 53.248 / 53.248 bayt |
| Bekleyen yük, örneklenen tepe / son | 2.073 / 0 bayt |

SQLite sonunda üç dosya imleci ve altı cihaz kaydı vardı. DNS, bekleyen gönderim, yakalama ve yakalama dosyası tabloları boştu. Bu Zeek senaryosu PCAP arşiv büyümesini ölçmez. RSS artışı yaklaşık 7,04 MiB’dir. Ölçüm Python sürecinin örneklenmiş çalışma kümesidir. PostgreSQL ve Docker belleği kapsam dışıdır. Kısa tek koşu bellek sızıntısı, disk kapasitesi veya uzun süreli saha davranışı hakkında sonuç vermez.

| PostgreSQL tablosu | Satır, önce → sonra | Tablo ve indeksler, bayt önce → sonra |
| --- | ---: | ---: |
| `organizations` | 0 → 1 | 8.192 → 24.576 |
| `sites` | 0 → 2 | 32.768 → 73.728 |
| `sensors` | 0 → 3 | 49.152 → 106.496 |
| `assets` | 0 → 4 | 65.536 → 131.072 |
| `asset_communications` | 0 → 3 | 57.344 → 122.880 |
| `asset_observations` | 0 → 721 | 57.344 → 524.288 |
| `risk_findings` | 0 → 10 | 49.152 → 1.556.480 |
| `discovery_runs` | 0 → 361 | 16.384 → 122.880 |
| `communication_contributions` | 0 → 362 | 32.768 → 278.528 |
| `ingest_receipts` | 0 → 362 | 32.768 → 417.792 |

`pg_total_relation_size` tablo, indeks ve ilgili ek depolamayı ölçer. Örnekte bulgu tablosu az sayıda son satıra karşın en fazla yer ayırdı. Tek ölçüm, ölü satır bloat’ı ile indeks veya büyük değerlerin payını ayırmaz. Kapasite tahmini için uzun koşuda canlı/ölü satır, indeks ve WAL ölçümleri ayrı tutulmalıdır.

## Yedekleme ve geri yükleme

Yedek, yalnızca geçici `factoryguard_task03_benchmark` veritabanından alındı ve yeni `factoryguard_task03_restore` hedefinde açıldı. 735.559 baytlık SQL yedeği depo dışındaki geçici dizine yazıldı. Yukarıdaki on tablonun satır sayıları ve birincil anahtar sıralı satır özetleri, Türkçe karakter içeren sentetik adlar dahil eşleşti. Aynı Alembic sürümü ile 30 geçerli yabancı anahtar doğrulandı. Kaydedilmiş geçmiş batch yeniden gönderildiğinde `replayed=true` döndü ve on tablonun içerikleri değişmedi.

Eski restore betiği geçersiz ikinci SQL ifadesine rağmen başarı bildiriyor ve ilk ifadeyi kalıcı bırakıyordu. Düzeltmeden sonra aynı sınıftaki test `psql` çıkış kodu 3 ile sonlandı ve test tablosu oluşmadı. Geçersiz kaynak veritabanıyla `pg_dump` çıkış kodu 1 verdi. Yedekleme artık geçici dosyayı başarıdan sonra yayımlar. Başarısız denemeden geriye sıfır dosya kaldı.

Docker yolunda ölçülen ortam PowerShell 7.7 ve PostgreSQL 16 araçlarıdır. Docker olmadan yerel yol için uyumlu `pg_dump` ve `psql` istemcileri PATH’te, erişilebilir PostgreSQL ve gerekli veritabanı yetkileri gerekir. Host PATH’inde bu istemciler yoktu, yerel alternatif çalıştırılmadı. SQL çıktısı `--clean` içerir. Doğrulamayı yalnızca yeni ve açıkça adlandırılmış geçici bir hedefte çalıştırın.

### Yeniden çalıştırma

PostgreSQL 16 örneğini loopback üzerinde ayrı bir portta başlatın. Örnekte `55432`, konteyner adı `factoryguard-task03-audit` ve test rolü `fg_audit` kullanıldı. Ayrı test rolüyle boş `factoryguard_task03_benchmark` ve `factoryguard_task03_restore` veritabanlarını oluşturun. Kaynakta Alembic’i `head` sürümüne yükseltin. Hedefi boş bırakın. Depo kökünde Python ortamındaki backend/sensor bağımlılıklarını kurduktan sonra şu komutları kullanın. Bağlantı dizelerini ve test konteynerinin adını kendi geçici örneğinize göre ayarlayın.

```powershell
$env:PYTHONPATH = "$PWD;$PWD/backend"
$env:FG_ENV = 'test'
$env:FG_DATABASE_URL = 'postgresql+psycopg://fg_audit@127.0.0.1:55432/factoryguard_task03_benchmark'
$env:FG_TASK03_RESTORE_URL = 'postgresql+psycopg://fg_audit@127.0.0.1:55432/factoryguard_task03_restore'
Push-Location backend
..\.venv\Scripts\python.exe -m alembic upgrade head
..\.venv\Scripts\python.exe scripts/task03_stability.py --cycles 120
Pop-Location
$backupDir = Join-Path $env:TEMP ('factoryguard-task03-' + [guid]::NewGuid())
.\deployment\scripts\backup_db.ps1 -OutputDir $backupDir -ContainerName factoryguard-task03-audit -DbUser fg_audit -DbName factoryguard_task03_benchmark
$dump = Get-ChildItem -LiteralPath $backupDir -Filter '*.sql' | Select-Object -First 1
.\deployment\scripts\restore_db.ps1 -BackupFile $dump.FullName -ContainerName factoryguard-task03-audit -DbUser fg_audit -DbName factoryguard_task03_restore
.\.venv\Scripts\python.exe backend/scripts/task03_stability.py --verify-restore
```

## Depolama ve saklama önerisi

| Kayıt | Önerilen başlangıç politikası |
| --- | --- |
| SQLite `files`, `devices`, `dns` | Aktif kaynakların imleç ve eşleşmelerini saklayın. Kapanmış kaynakları 90 gün sonra aday gösterin. İlgili dosya artık yeniden okunamayacak ve bekleyen yük olmayacaksa elle onaylayın. |
| SQLite `pending` | Teslim onayı ve imleç işlemi tamamlanana kadar saklayın. Yaş, bayt ve tekrar denemesini izleyin. Uzun kesintide silmek yerine alarm ve kapasite eşiği uygulayın. |
| SQLite `captures`, `capture_files` | Taramadaki dosyaları kapsayan parmak izi eşlemesini koruyun. Ham dosya ve yerel eşleme arşive taşınacaksa merkezi tekrar korumasını önce doğrulayın. |
| PostgreSQL `ingest_receipts` ve `communication_contributions` | Kabul edilen en eski replay’den ve arşiv geri yükleme penceresinden daha uzun tutun. İlk pilotta en az 180 gün izleyin ve otomatik silmeyi kapalı tutun. Gerekirse sayaçtan bağımsız küçük bir kalıcı kimlik defteri tasarlayıp geri yükleme testiyle doğrulayın. |
| `asset_observations` ve araştırma örnekleri | Sıcak veri için 90 gün başlangıç hedefi. Saklama süresi kuruluşun araştırma onayıyla belirlenir. Arşive veri özeti, kaynak/fixture kimliği, zaman dilimi, şema ve kural sürümleri ile yeniden üretim komutunu ekleyin. |

Mevcut kuruluş bakımı gözlem ve denetim kaydı siler. Bu görevde bakım işlemi çalıştırılmadı. Checkpoint imlecinin erken kaldırılması dosyayı baştan okutabilir. Batch makbuzu ve olay kimliği erken kaldırılırsa eski teslimimler tekrar kabul edilebilir. Katkıların kaybı kaynak bazında sayım, akış kanıtı ve çalışmanın yeniden üretimini etkileyebilir. Retention uygulamaya alınmadan önce geri yükleme sonrası eski batch, aynı olayın yeni batch’e paketlenmesi, kaynaklara göre toplamlar ve örnek gözlemle yeniden üretim sınanmalıdır.

## Kalite ve regresyon

Giriş formu ilk açılışta boş, demo doldurma seçeneği açık bir kullanıcı eylemi. Oturum ve rota yükleme durumları TR/EN dilini ve `role="status"` kullanıyor. Kaydedilmiş dil ilk render sonrası belge diline de yansıyor. Duruş kartı demo envanterinde boş operasyonel kapsamı doğru adlandırıyor. Envanter sorgusunun boş sonucu yalnızca başarılı istekte gösteriliyor. API varsayılan hata metni TR/EN ve HTTP kodu bir kez gösteriliyor. Ayarlar sayfası saklama süresini mevcut API’nin beklediği JSON gövdesinde gönderiyor. Bu son düzeltme kaynak ve derleme düzeyinde doğrulandı, silme işlemi tetiklenmedi.

| Kontrol | Sonuç |
| --- | --- |
| Sensör pytest | 52 geçti, 0 başarısız, 0 atlandı |
| Backend pytest | 90 geçti, 0 başarısız, 0 atlandı |
| Frontend Vitest | 3 dosya, 14 geçti, 0 başarısız, 0 atlandı |
| TypeScript | `tsc --noEmit -p tsconfig.json` başarılı |
| Üretim derlemesi | Vite build başarılı, çıktı yeni geçici dizinde |
| Mevcut performans testi | 1 geçti (90 backend testinin içinde). İzole tekrar iç iş yükü **1,059 sn**, değişmeyen eşik **5,0 sn** |

Toplam 156 test geçti. Backend’de Starlette `TestClient` / `httpx` deprecation uyarısı, Vite’ta React Compiler Runtime `use no memo` paketleme uyarısı görüldü. İlk sınırlı ortam bağlantı denemesinde PostgreSQL soket zaman aşımı oluştu. Aynı performans testi izole veritabanına erişimle başarıyla tekrarlandı. Tarayıcı rotaları ve kalan arayüz sorunları [UI envanterinde](FACTORYGUARD_2_UI_INVENTORY.md) kayıtlıdır.

## Kalan riskler

Uzun süreli saha çalışması, yüksek eşzamanlılık ve büyük PCAP arşivi kapasitesi ölçülmedi. Bir dış SIEM’e gönderim, KEV ağ güncellemesi, rol değiştirme ve toplu silme görsel denemede tetiklenmedi. Eldeki sonuçlar TASK 04’ün yerel yeniden tasarım çalışması için temel sağlar. TASK 04 başlatılmadı.

## Önerilen commit planı ve kesin dosyalar

İlk commit TASK 00–02 uygulama değişikliklerini, migration’ları, testleri ve önceki belgeleri kapsar. İkinci commit TASK 03 doğruluk düzeltmelerini, ölçüm betiğini ve iki envanter belgesini kapsar. Üçüncü commit TASK 03 görsel kayıtlarını kapsar. Her iki grupta listelenen dosyalarda TASK 03 hunk’larını ikinci grupta stage edin. Bunlar boş giriş alanları ve demo etiketi (`LoginPage.tsx`), boş envanter/hata durumu (`AssetsPage.tsx`), `ErrorBox` (`ui.tsx`) ve operasyonel varlık etiketi (`telemetryStatus.ts`). Geçmişin tam ayrımı gerekmiyorsa ortak dosyaları ilk committe son halleriyle stage edin.

### 1. TASK 00–02 uygulama temeli ve önceki kanıtlar

```text
backend/app/cli.py
backend/app/core/config.py
backend/app/models/__init__.py
backend/app/models/asset.py
backend/app/models/ingestion.py
backend/app/models/sensor.py
backend/app/modules/assets/metrics.py
backend/app/modules/assets/router.py
backend/app/modules/assets/schemas.py
backend/app/modules/communications/router.py
backend/app/modules/ingestion/provenance.py
backend/app/modules/ingestion/router.py
backend/app/modules/ingestion/schemas.py
backend/app/modules/ingestion/service.py
backend/app/modules/organizations/router.py
backend/app/modules/reports/router.py
backend/app/modules/risk_engine/posture.py
backend/app/modules/risk_engine/router.py
backend/app/modules/risk_engine/service.py
backend/app/modules/sensors/jobs.py
backend/app/modules/sensors/router.py
backend/app/modules/sensors/telemetry.py
backend/migrations/versions/20261215_a421db2e910f_telemetry_provenance.py
backend/migrations/versions/20261215_b723f480cd19_reliable_ingestion.py
backend/tests/test_hardening.py
backend/tests/test_phase12_fleet_async_and_sso.py
backend/tests/test_sensors_ingestion.py
backend/tests/test_task01_data_integrity.py
backend/tests/test_task02_reliable_ingestion.py
deployment/.env.example
deployment/compose.yaml
deployment/systemd/factoryguard-sensor.service
docs/FACTORYGUARD_2_BASELINE_AUDIT.md
docs/FACTORYGUARD_2_BASELINE_DASHBOARD.jpg
docs/FACTORYGUARD_2_BASELINE_SENSORS.jpg
docs/TASK_01_API_ERROR.jpg
docs/TASK_01_DATA_INTEGRITY.md
docs/TASK_01_EMPTY.jpg
docs/TASK_01_FRESH.jpg
docs/TASK_01_HISTORICAL.jpg
docs/TASK_01_INVENTORY.jpg
docs/TASK_02_RELIABLE_INGESTION.md
frontend/src/__tests__/dataIntegrity.test.tsx
frontend/src/components/CommandPalette.tsx
frontend/src/components/dashboard/MultiSiteFleetCard.tsx
frontend/src/components/dashboard/OnboardingWizard.tsx
frontend/src/components/dashboard/SpanTelemetryOscilloscope.tsx
frontend/src/components/sensors/ProtocolReference.tsx
frontend/src/components/ui.tsx
frontend/src/layouts/AppLayout.tsx
frontend/src/pages/AssetDetailPage.tsx
frontend/src/pages/AssetsPage.tsx
frontend/src/pages/DashboardPage.tsx
frontend/src/pages/LoginPage.tsx
frontend/src/pages/NetworkPage.tsx
frontend/src/pages/ReportsPage.tsx
frontend/src/pages/RisksPage.tsx
frontend/src/pages/SensorsPage.tsx
frontend/src/types/api.ts
frontend/src/utils/telemetryStatus.ts
sensor/checkpoint.py
sensor/cli.py
sensor/daemon.py
sensor/exporter/http_exporter.py
sensor/normalizer/normalize.py
sensor/parsers/pcap_binary.py
sensor/parsers/zeek.py
sensor/tests/test_daemon_and_deep_dpi.py
sensor/tests/test_persistent_checkpoint.py
```
### 2. TASK 03 doğruluk, ölçüm ve envanter

```text
.gitignore
backend/scripts/task03_stability.py
deployment/scripts/backup_db.ps1
deployment/scripts/restore_db.ps1
docs/FACTORYGUARD_2_UI_INVENTORY.md
docs/TASK_03_STABILITY_BASELINE.md
frontend/src/App.tsx
frontend/src/components/ui.tsx
frontend/src/i18n.tsx
frontend/src/pages/AssetsPage.tsx
frontend/src/pages/LoginPage.tsx
frontend/src/pages/SettingsPage.tsx
frontend/src/services/api.ts
frontend/src/utils/telemetryStatus.ts
```
### 3. TASK 03 görsel kayıtları

```text
docs/visual-baseline/1366x768/asset-detail.jpg
docs/visual-baseline/1366x768/assets.jpg
docs/visual-baseline/1366x768/dashboard.jpg
docs/visual-baseline/1366x768/login.jpg
docs/visual-baseline/1366x768/network.jpg
docs/visual-baseline/1366x768/reports.jpg
docs/visual-baseline/1366x768/risks.jpg
docs/visual-baseline/1366x768/sensors.jpg
docs/visual-baseline/1366x768/settings.jpg
docs/visual-baseline/1920x1080/asset-detail.jpg
docs/visual-baseline/1920x1080/assets.jpg
docs/visual-baseline/1920x1080/dashboard.jpg
docs/visual-baseline/1920x1080/login.jpg
docs/visual-baseline/1920x1080/network.jpg
docs/visual-baseline/1920x1080/reports.jpg
docs/visual-baseline/1920x1080/risks.jpg
docs/visual-baseline/1920x1080/sensors.jpg
docs/visual-baseline/1920x1080/settings.jpg
docs/visual-baseline/2560x1600/asset-detail.jpg
docs/visual-baseline/2560x1600/assets.jpg
docs/visual-baseline/2560x1600/dashboard.jpg
docs/visual-baseline/2560x1600/login.jpg
docs/visual-baseline/2560x1600/network.jpg
docs/visual-baseline/2560x1600/reports.jpg
docs/visual-baseline/2560x1600/risks.jpg
docs/visual-baseline/2560x1600/sensors.jpg
docs/visual-baseline/2560x1600/settings.jpg
```
