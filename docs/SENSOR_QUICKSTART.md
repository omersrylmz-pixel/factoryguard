# FactoryGuard sensörü hızlı başlangıç

Yönetilen servis Ubuntu Server 22.04 LTS ve 24.04 LTS için hedeflenir. Python 3.10 veya üzeri, `venv`, doğrulamalı TLS ve JSON destekli SQLite gerekir. Sensör paketinde üçüncü taraf Python bağımlılığı yoktur. Üretim kurulumundan önce platform doğrulama tablosunu inceleyin. [Kurulum raporu](TASK_07E3A_SENSOR_INSTALLATION.md)

## Profil ve kaynak

- **Live Zeek** için yetkili harici Zeek kurulumunun mevcut log dizinini kullanın. Dizin `conn.log` veya `conn.json` içermeli. Servis hesabının mevcut ve dönen dosyalara okuma ve dizinlere geçiş yetkisini kaynak sahibi sağlamalı. Backend kaydında canlı kaynak yetkisini yönetici ayrı tanımlar.
- **Archive** için tamamlanmış geçmiş PCAP veya PCAPNG dosyalarının okunduğu bir spool seçin. Zeek kurulumu gerekmez. Tamamlanan dosyayı geçici addan spool'a atomik adlandırın. Geçmiş Zeek logları ayrıca mevcut `sensor.cli export` veya web dosya analizi ile geçmiş kapsamda işlenebilir.
- Sensörün yönetim bağlantısı yapılandırılmış FactoryGuard HTTPS sunucusuna gider. Pasif gözlem kaynağı mevcut Zeek dosyalarıdır. NIC, SPAN/TAP, firewall ve yakalama altyapısı ilgili ağ sahibince ayrı yönetilir.

## Paket ve kurulum

Güvenilir bir kanaldan edinilen dış SHA-256 değerini karşılaştırın. Arşivi boş bir çalışma dizinine çıkarın. Dosya manifesti dosya bütünlüğünü doğrular. Yayıncı kimliği için güvenilir dağıtım kanalı gerekir.

```sh
sha256sum -c factoryguard-sensor-0.3.1.tar.gz.sha256
mkdir -p factoryguard-sensor-release
tar -xzf factoryguard-sensor-0.3.1.tar.gz -C factoryguard-sensor-release
cd factoryguard-sensor-release
python3 -B -m deployment.appliance.package verify --directory .
bash deployment/appliance/install-sensor-appliance.sh install --dry-run
sudo bash deployment/appliance/install-sensor-appliance.sh install
```

Kurucu, root tarafından yönetilen sürüm dizinini, pip içermeyen venv'i, özel `factoryguard` hesabını, systemd servisini ve korumalı başlangıç dosyalarını oluşturur. Canlı servis başlatma ayrı adımdır. Kurulumdan önce işletim sistemi Python bileşenlerinin sistem yöneticisi tarafından hazırlanması gerekir.

`sudoedit /etc/factoryguard/sensor.json` ile backend HTTPS adresini ve yerel kaynak profilini hazırlayın. Yönetici FactoryGuard Sensörler sayfasında kaydı açıp kısa ömürlü bir eşleştirme kodu oluşturur. systemd anahtarı korumalı dosyadan `LoadCredential` ile taşır. Token dosyası root'a ait ve `0600` olmalı. Yapılandırma root ve ilgili servis grubuna `0640` erişimi verir. Özel CA gerekiyorsa `ca_file` içine servis hesabının okuyabildiği PEM dosyasının mutlak yolunu girin.

Live Zeek için `profile` değerini `live_zeek`, `logs` yolunu yetkili dizin ve `spool` değerini `null` yapın. Archive için `profile` değerini `archive`, `spool` yolunu arşiv dizini ve `logs` değerini `null` yapın. `checkpoint` varsayılanı eski kurulumun durum yolunu korur.

```sh
cd /opt/factoryguard/sensor/current
sudo .venv/bin/python -B -m sensor.cli pair --api-url https://factoryguard.example.invalid
```

Kodu yalnız gizli isteme girin. CLI kayıt kimliğini doğrular ve yönetilen kimliği yerine koyar. Anahtar yenilemesi sırasında önce servisi durdurun. Kesilen etkinleştirme veya dosya yazımı için `pair --resume` kullanın. Mevcut eski istemciler geçişe kadar kendi etkin anahtarlarıyla çalışabilir. [Eşleştirme ve kurtarma](TASK_07E3B_SENSOR_ENROLLMENT.md)

Çıkarılmış dağıtım paketinin köküne dönüp servis doğrulamasını çalıştırın.

```sh
sudo bash deployment/appliance/install-sensor-appliance.sh verify
sudo bash deployment/appliance/install-sensor-appliance.sh verify --check-backend --json
sudo bash deployment/appliance/install-sensor-appliance.sh start
sudo bash deployment/appliance/install-sensor-appliance.sh status
sudo systemctl enable factoryguard-sensor
```

İlk `verify` ağ isteği göndermez. İkinci örnek sadece seçilen yönetim sunucusuna kimliksiz sağlık isteği yapar. Kurulumun bittiğini değerlendirirken FactoryGuard'da sensörün ilk doğrulanmış temasını, son başarılı teslimini ve live profil için ilk operasyonel gözlemini ayrı kontrol edin. Archive profilinde canlı gözlem beklenmez.

## Servis ve durum yolları

| Yol | Kullanım |
| --- | --- |
| `/opt/factoryguard/sensor/releases/<sürüm>` | Kurulu kod, manifest ve özel venv |
| `/opt/factoryguard/sensor/current` ve `previous` | Etkin ve önceki yönetilen sürüm |
| `/etc/factoryguard/sensor.json` | Profil, kimlik, hedef, kaynak, kapasite ve CA ayarları |
| `/etc/factoryguard/sensor.token` | Korunan sensör anahtarı |
| `/var/lib/factoryguard-sensor/` | SQLite checkpoint, WAL, bekleyen kuyruk ve karantina |
| `/var/spool/factoryguard/pcap/` | Varsayılan arşiv kaynağı |
| `journalctl -u factoryguard-sensor` | Servis tanılama kayıtları |

Yönetilen birimde varsayılan yazılabilir konum systemd durum dizinidir. Başka bir checkpoint yolunda servis hesabı izinleri ve systemd yazma izinleri ayrıca hazırlanmalı. [Sorun giderme](SENSOR_TROUBLESHOOTING.md)
