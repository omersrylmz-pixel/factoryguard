# FactoryGuard sensörü sorun giderme

```sh
sudo bash deployment/appliance/install-sensor-appliance.sh verify --json
sudo bash deployment/appliance/install-sensor-appliance.sh status
sudo journalctl -u factoryguard-sensor -n 50 --no-pager
```

`verify`, servis hesabı ve systemd kimlik dosyasıyla `python -m sensor.cli doctor` çalıştırır. `--check-backend` seçeneği sadece yapılandırılmış yönetim adresine bir sağlık isteği ekler. Token doğrulama FactoryGuard'ın kimlikli servis temasıyla anlaşılır.

| Kontrol veya hata | İşlem |
| --- | --- |
| `operating_system`, `python`, `dependencies` | Hedef Ubuntu sürümünü ve Python 3.10+ / venv / SSL / JSON destekli SQLite bileşenlerini doğrulayın. |
| `systemd`, `service_account` | systemd ile başlatılmış ana sunucuda kurucunun oluşturduğu özel hesabı kullanın. `unknown` için kontrolü `verify` ile servis hesabına taşıyın. |
| `configuration`, `credential` | Korunan şablonu, UUID'yi ve profil değerini kontrol edin. Token root'un korumalı ayrı dosyasında bulunmalı. |
| `zeek_version`, `zeek_log_directory`, `zeek_logs_readable` | Mevcut yetkili Zeek ve conn loglarının servis hesabıyla okunabildiğini kontrol edin. Zeek arşiv profili için uygulanamaz. Özel Zeek kurulum yolu gerekiyorsa servis PATH'ini yönetici ayarlar. |
| `archive_spool`, `filesystem_permissions` | Kaynak dizininde okuma ve geçiş hakları, durum dizininde servis hesabı için yazma hakkı ve `0700` koruma olmalı. Geniş izinler vermeyin. |
| `sqlite`, `disk_space`, `queue_limits` | Disk rezervini, SQLite erişimini ve bütçeyi kontrol edin. Bekleyen kuyruk ve karantinayı koruyun. Yeni yazım yalnız uygun alan varsa ilerler. |
| `backend_address`, `backend_unreachable` | Yapılandırılmış yönetim adresinin doğru HTTPS URL'si olduğunu doğrulayın. Sağlık isteği yalnız o hedefe gider. |
| `tls_trust`, `tls_verification_failed` | Beklenen sunucu adını, sertifika zincirini, CA dosyasını ve sunucu saatini kontrol edin. TLS doğrulaması etkin kalır. |
| `clock_sync` | `timedatectl` ile host senkronizasyonunu kontrol edin. Uygulama saat farkını bağımsız ölçmez. |
| `archive_checkpoint_contains_live_batches` | Canlı bekleyen paketleri özgün yetkili canlı profilde tamamlayın veya bağımsız arşiv checkpoint'i kullanın. Mevcut kuyruğu yeniden etiketlemeyin. |
| `checkpoint_incompatible_with_release` | Daha yeni biçim kullanan checkpoint'i destekleyen sürümü kullanın. Geri dönüş gerekiyorsa mevcut durumun ayrı güvenli yedeğini alın. |
| `legacy_environment_requires_manual_migration` | Eski servisi durdurun. Korumalı eski dosyadan kimlik, adres ve kaynak ayarlarını ayrı JSON ve token dosyalarına yetkili yönetici olarak aktarın. Eski checkpoint yolunu ve sunucuyu koruyun. |
| `checkpoint_identity_mismatch` | Özgün kayıt UUID'si, URL ve kimlik bilgilerini doğrulayın. Farklı sensör veya hedef için ayrı checkpoint kullanın. |

`doctor` bir engel bulursa çıkış kodu 2 döndürür. Uyarı ve bilinmeyen sonuçlar engel yoksa 0 döndürür. Eski sağlık raporu son bildirilen değerdir. Heartbeat, teslim başarısından ve fiziksel SPAN yakalamasından ayrı değerlendirilir. [Hızlı başlangıç](SENSOR_QUICKSTART.md) · [Kurulum raporu](TASK_07E3A_SENSOR_INSTALLATION.md)
