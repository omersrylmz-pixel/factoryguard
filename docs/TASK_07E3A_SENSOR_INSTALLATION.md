# TASK 07E.3A — Sensör kurulum altyapısı

FactoryGuard mevcut sensör normalizer, SQLite checkpoint/karantina, makbuzlu exporter ve merkezi sağlık sözleşmesini kullanır. Yönetilen kurulum özel bir Linux servis hesabı, doğrulamalı TLS ve bir sürüme bağlı uygulama dizini sağlar. [Hızlı başlangıç](SENSOR_QUICKSTART.md) · [Sorun giderme](SENSOR_TROUBLESHOOTING.md)

Önceki appliance betiği anahtarı konumsal argümanda alıyor ve ağ arayüzünü değiştiriyordu. Yeni kurucu bu adımları kaldırdı, gerçek bir sürüm kuruyor ve başlatma kararını yöneticiye bırakıyor. Canlı paketleme ve sağlık kararları mevcut 07E.2 sözleşmesine dayanıyor. [Sensör denetimi](TASK_07E1_SENSOR_ARCHITECTURE_AUDIT.md) · [Kaynak bütünlüğü](TASK_07E2A_SOURCE_INTEGRITY.md) · [Teslim dayanıklılığı](TASK_07E2B_DELIVERY_RESILIENCE.md) · [Sensör sağlığı](TASK_07E2C_SENSOR_HEALTH.md) · [Güvenlik modeli](SECURITY_MODEL.md) · [Mimari kararlar](DECISIONS.md)

## Mimari ve platformlar

| Bileşen | Sözleşme |
| --- | --- |
| Ubuntu Server 22.04 LTS, 24.04 LTS | Hedeflenen yönetilen platformlar. Python 3.10+, systemd, stdlib TLS, venv ve JSON destekli SQLite gerekir. |
| Windows | Eski normalize, export ve watch geliştirme yolları korunur. Linux servis kurucusu uygulanamaz. |
| Live Zeek | Mevcut yetkili harici Zeek ve okunabilir conn logu gerekir. Backend kaynak yetkisi ayrıdır. |
| Archive | Arşiv PCAP/PCAPNG spool. Zeek kurulumu gerekmez. Yönetilen archive bekleyen canlı parti içeren checkpoint'i açmayı durdurur. |
| Kimlik | Sunucu UUID'si JSON içindedir. Anahtar systemd `LoadCredential` ile ayrı dosyadan okunur. Yönetilen komut ve yeni kayıt görünümündeki kopyalanabilir alan sır içermez. |
| Yönetim bağlantısı | Doğrulamalı HTTPS ve isteğe bağlı ek PEM CA. Açıkça etkinleştirilmiş döngü arayüzü HTTP geliştirme içindir. Yönetilen HTTP hedefi yönlendirme veya ortam proxy'si izlemez. |
| Fiziksel kaynak | Sistem yalnız mevcut dosyaları okur. Kurucu NIC, SPAN, firewall ve ağ cihazlarına dokunmaz. |

Varsayılan yerel bütçe 256 MiB kuyruk, 64 MiB karantina ve 128 MiB boş disk rezervidir. WAL ve ham log saklama alanı ayrı boyutlandırılmalı. `doctor` rezerv altını engel, konfigüre kapasitenin tamamı için yetersiz alanı uyarı olarak gösterir.

## Paket

```sh
python -m deployment.appliance.package build --out lab-output/sensor-releases
python3 -B -m deployment.appliance.package verify --directory <çıkarılan-dizin>
```

Arşiv sabit zaman damgası, dosya sırası, dosya modu ve satır sonu kullanır. `release.json` sensör sürümünü, yapılandırma şemasını ve desteklenen checkpoint biçimini taşır. `SHA256SUMS` paketin izin listesine göre dosya içeriklerini doğrular. Arşiv için ayrıca `.sha256` üretilir. Bu özetler bütünlük denetimidir. Yayıncı kimliği güvenilir yayın kanalı veya imzayla doğrulanmalıdır. Yapılandırma yalnız boş şablon olarak girer. Gerçek anahtar, .env, SQLite, müşteri verisi, PCAP ve önbellek liste dışıdır.

## Yaşam döngüsü

- **İlk kurulum ve tekrar** · `install --dry-run` paketi doğrular ve işlem planını gösterir. `install` sürümü yerleştirir, venv ve manifesti doğrular. Aynı sürümün farklı içeriği reddedilir. Mevcut yapılandırma, token ve durum dizinleri korunur. Yönetilen servis yeni kurulumda ayrıca yapılandırılır ve başlatılır.
- **Doğrulama ve servis** · `verify`, `start`, `stop`, `status`, `version`. Üretim kullanıcısında kurulu profil ve ilk gerçek temas ayrı kontrol edilir.
- **Güncelleme ve geri dönüş** · Yeni pakette `update` kullanılır. Tutarlı SQLite yedeği ve korunan yapılandırma yedeği alınmalı. Venv hazırlanıp kontrol edilir, etkin servis gerekirse durur, sürüm işaretçisi atomik değiştirilir ve önceki çalıştırma durumu geri yüklenir. `rollback` önceki yönetilen sürümü seçer ve checkpoint sürümü uyumlu olmalı. Daha yeni checkpoint biçiminde geri dönüş kesilir. Birim geçersiz veya yeniden başlatma başarısızsa kurucu önceki sürüm ve birimi geri yüklemeyi dener.
- **Kaldırma** · `uninstall` servisi durdurur ve yönetilen uygulama/birim dosyalarını kaldırır. Yapılandırma, anahtar, SQLite kuyruk/karantina, checkpoint, spool ve servis hesabı korunur. Veri veya hesabın ayrıca kaldırılması işletim sahibinin kararıdır.
- **Eski kurulum** · Eski `sensor.env` yeni JSON ve token dosyalarına otomatik taşınmaz. Eski servisi durdurun, tutarlı yedek alın, korunan dosyalardan ayarları yeni şablona elle geçirin ve özgün checkpoint yolu, kimlik ve hedefi koruyun. Yönetilen paket eski kurucu tarafından ayarlanmış ağ öğelerini değiştirmez. Önceden yapılandırılmış NIC/SPAN ayarlarının sahibi eski ağ değişikliklerini ayrı değerlendirmeli.

## 07E.3B ve 07E.3C için CLI sözleşmesi

`python -m sensor.cli version`, `python -m sensor.cli doctor --config <yol> [--credential-file <yol>] [--check-backend] [--json]`, `python -m sensor.cli serve --config <yol>` ve kurucu `verify [--json] [--check-backend]`.

Doctor JSON sözleşmesi `schema_version=1`, `sensor_version`, `operating_system`, `profile`, UTC `generated_at`, `overall_status`, `checks`, `warnings` ve `blocking_errors` alanlarını içerir. Her kontrolde sabit `id`, `status`, güvenli `message` ve isteğe bağlı `remediation` bulunur. Durumlar `pass`, `warning`, `fail`, `unknown`, `not_applicable`. Bloker varsa çıkış kodu 2. Uyarı/bilinmeyen kontroller bloker yoksa çıkış kodu 0. Çıktı ham yapılandırma, anahtar, hata gövdesi veya gizli yol bilgisi taşımaz. `verify` systemd sağlayıcısı çalışırsa aynı sözleşmeyi döndürür.

Kontrol kimlikleri `operating_system`, `python`, `dependencies`, `systemd`, `service_account`, `configuration`, `credential`, `queue_limits`, `filesystem_permissions`, `sqlite`, `disk_space`, `zeek_version`, `zeek_log_directory`, `zeek_logs_readable`, `archive_spool`, `clock_sync`, `backend_address`, `backend_connectivity`, `tls_trust`, `tls_certificate`. SQLite çalışma denemesi ayrı geçici dosyada, mevcut checkpoint incelemesi salt okunur yapılır. Çalışan servis kimliği ve fiziksel yakalama ayrı doğrulanır.

## Doğrulama

| Ortam veya kontrol | Sonuç |
| --- | --- |
| Windows, Python 3.13.2 | **78 sensör testi geçti.** Geçici dosyalarla temiz kurulum/tekrar, güncelleme, uyumsuz yapılandırma ve checkpoint, geri dönüş, kaldırma, kuyruk/karantina ve sır koruması simüle edildi. |
| Yerel TLS | Geçici sertifika ile güvenilmeyen CA ve yanlış hostname reddedildi. Ek CA doğru hostname için çalıştı. Sağlık isteği kimlik bilgisi taşımadı. Ulaşılamaz backend ve TLS hata sınıfları ayrı test edildi. |
| Debian 13 konteyneri, Python 3.13.5 | Ağ kapalıyken arşiv çıkarma, manifest, dry-run, gerçek Linux hesabı, venv, dosya izinleri, servis hesabıyla archive ön kontrolü, temiz ve tekrarlı kurulum, kaldırma ve SQLite koruması geçti. systemd işlemleri simüle edildi. |
| Python 3.10 | Paket kaynakları Python 3.10 grameriyle ayrıştırıldı. Bu sürümde çalışma zamanı ve gerçek Ubuntu 22.04/24.04 systemd servisi bu ortamda sınanmadı. |
| İzole PostgreSQL | **122 backend testi geçti.** |
| Frontend | **100 test geçti.** Typecheck ve üretim derlemesi başarılı. Rolldown mevcut bağımlılık direktifi uyarısını verdi. |

Ön kontrol testleri eksik Python bileşeni ve eski Python sürümünü, iki profil için Zeek ayrımını, log dizini/izin/disk/SQLite hatalarını, eksik ya da gizli bilgi içeren yapılandırmayı, geçersiz adresi, JSON şemasını ve eski normalize çağrısını ayrıca kapsadı. [Kurulum ve TLS testleri](../sensor/tests/test_installation.py)

## Değişen dosyalar

- **Kurulum ve paket** · `deployment/appliance/{install-sensor-appliance.sh,install.py,package.py,sensor.example.json}`, `deployment/systemd/factoryguard-sensor.service`.
- **Sensör** · `sensor/{__init__,cli,config,doctor,checkpoint,daemon,delivery}.py`, `sensor/exporter/http_exporter.py`, `sensor/parsers/pcap_binary.py`, `sensor/requirements-runtime.txt`.
- **Arayüz** · `frontend/src/pages/SensorsPage.tsx` kayıt sonucundaki kimlik ve anahtar yönlendirmesi.
- **Test ve belgeler** · `sensor/tests/test_installation.py`, bu rapor, hızlı başlangıç ve sorun giderme belgeleri.

## Bilinen sınırlar

- Preflight ağ ayarı, NIC sağlığı, paket kaybı, sensör saat sapması veya fiziksel SPAN doğrulaması yapmaz. Backend sağlık isteği kaynağı doğrulamaz ve anahtar göndermez.
- Ubuntu hedefleri gerçek kurulum sonucundan ayrı raporlanır. Debian tabanlı konteyner testi, systemd/PID 1 üzerinde Ubuntu servis testi yerine geçmez.
- Hedef veya anahtar değişikliği mevcut kuyrukla otomatik yeniden eşleştirilmez. Sihirbaz, paket dağıtım arayüzü ve anahtar yenileme bu aşamanın kapsamı dışındadır.
