# SECURITY MODEL (Aşama 1–5)

## OT güvenlik sınırları (tüm sürümler)
- Yalnızca pasif gözlem (izinli SPAN/TAP veya PCAP dosyası). Aktif tarama, probe, PLC komutu YOK.
- Otomatik müdahale YOK. HMI/SCADA yapılandırması değiştirilmez.
- Pilot öncesi fabrika yetkilisinden yazılı izin.

## Sensör
- Dinleme arayüzü (IP'siz, promiscuous) ile yönetim arayüzü ayrı.
- Backend'e yalnızca normalize metadata gönderilir; payload gönderilmez. Lab script'i `zeek -r` ve `--network none` ile sadece dosya okur.
- Ham PCAP/log saklama süresi sınırlı olacak.
- Kimlik doğrulama: Sensör başına tek seferlik `fg_snr_...` anahtarı + SHA-256 `credential_fingerprint`.

## Kimlik doğrulama (Aşama 1 — uygulandı)
- Açık kayıt (self-signup) endpoint'i **yoktur**; ilk sahip kullanıcı `python -m app.cli create-owner` ile oluşturulur.
- Parolalar **Argon2id** ile hash'lenir; en az 12 karakter zorunludur.
- Var olmayan e-posta ile yapılan giriş denemelerinde de sahte bir Argon2 doğrulaması çalıştırılarak zamanlama farkı azaltılır ve aynı hata mesajı döndürülür.
- E-posta ve kaynak IP başına ardışık başarısız girişlerde geçici kilitleme (429) hem bellekte hem de PostgreSQL `users` tablosunda (`failed_login_attempts`, `locked_until`) kalıcı olarak tutulur; süreç yeniden başlatmalarına ve çoklu worker mimarisine dayanıklıdır.
- Çevrimdışı OT ortamlarıyla tam uyumlu **RFC 6238 TOTP İki Aşamalı Doğrulama (MFA)** (`POST /api/v1/auth/mfa/setup`, `/enable`, `/disable`) desteklenir.
- Access token (15 dk JWT) yalnızca bellekte tutulur; refresh token (7 gün) veritabanında SHA-256 hash olarak saklanır, `HttpOnly; SameSite=Strict; Path=/api/v1/auth` cookie ile taşınır, her kullanımda döndürülür ve tekrar kullanımda (çalınma şüphesi) tüm oturumlar iptal edilir.
- `FG_ENV=production` olduğunda varsayılan/kısa `FG_JWT_SECRET` veya `FG_COOKIE_SECURE=false` ile uygulama başlamayı reddeder.

## Yetkilendirme ve Tenant İzolasyonu (Aşama 1–5 & Faz 11 — uygulandı)
- Roller: `owner > admin > analyst > viewer`.
- Yazma işlemleri (`sites`, `zones`, `organizations`, `vulnerabilities/catalog`, `reports/push-siem`, `maintenance/run`) en az `admin`; cihaz ve risk durumu güncelleme (`PATCH /assets/{id}`, `PATCH /risks/{id}`) en az `analyst` rolü gerektirir.
- Her tenant isteği `get_tenant` bağımlılığından geçer; kullanıcının üyesi olmadığı organizasyon için `403`/`404` döner ve aynı transaction içinde `set_config('app.current_org_id', ..., true)` bağlanır.
- Tüm sorgular `organization_id` ile filtrelenir; bileşik foreign key'lere ek olarak **`sites`, `zones`, `sensors`, `assets`, `asset_observations`, `asset_communications`, `risk_findings` ve `audit_logs`** tablolarında **PostgreSQL Row-Level Security (`ENABLE / FORCE ROW LEVEL SECURITY`)** politikaları ikinci savunma hattı olarak etkindir.
- **Sıfır-Güven (Zero-Trust) Güvenlik Duvarı Kural Kilidi:** Topoloji güvenlik duvarı üreticisi (`firewallPolicy.ts`), mühendis tarafından onaylanmış (`is_baseline_approved=true`) hiçbir akış yoksa kural üretimini kilitler; onaysız veya zararlı trafiği asla beyaz listeye almaz.
- Frontend'de aktif organizasyon değiştiğinde tüm sorgu önbelleği (`queryClient.clear()`) temizlenir.

## Denetim Kaydı, Veri Saklama ve Yedekleme (Aşama 1–5 & Faz 11 — uygulandı)
- Giriş başarılı/başarısız/kilitli, MFA etkinleştirme/kapatma, çıkış, refresh token tekrar kullanım tespiti, organizasyon/fabrika/bölge işlemleri, sensör kayıt/akışlı analiz, cihaz düzenleme, risk bulgusu durum değişiklikleri ve rapor/SIEM dışa aktarma işlemleri ana veritabanı işlemiyle aynı transaction içinde `audit_logs` tablosuna yazılır.
- Yapılandırılabilir veri saklama süresi (`FG_RETENTION_DAYS`, varsayılan 90 gün) ve arka plan bakım zamanlayıcısı (`app/modules/maintenance.py`) süresi dolan gözlem ve denetim kayıtlarını otomatik temizler ve periyodik risk değerlendirmesini çalıştırır.
- PostgreSQL yedekleme ve geri yükleme betikleri `deployment/scripts/backup_db.ps1` ve `restore_db.ps1` altında sunulur.

## Kanıta Dayalı Risk ve Zafiyet Değerlendirmesi (Aşama 4–5 & Faz 11 — uygulandı)
- Risk motoru yalnızca pasif gözlemlere ve doğrulanmış envanter kayıtlarına dayanır; aktif zafiyet taraması yapmaz.
- 9 deterministik kural (`NEW_ASSET`, `UNKNOWN_OT_ASSET`, `UNEXPECTED_COMMUNICATION`, `UNAPPROVED_REMOTE_PATH`, `KNOWN_VULNERABILITY`, `ASSET_NOT_SEEN`, `PURDUE_VIOLATION`, `CLEARTEXT_OT_ADMIN`, `DANGEROUS_OT_COMMAND`) her bulguyu backend üzerindeki MITRE ATT&CK® for ICS taktik/teknik eşleşmesiyle zenginleştirir.
- CVE eşleşmesi (`KNOWN_VULNERABILITY`) üretici, model ve firmware alanlarının ayrı teyidini gerektirir. Yerel katalog eşleşmesi ürün ve sürüm koşulunu kaydeder. Katalogdaki `FG-DEMO-*` örnekleri demo kökenli cihazlarla sınırlıdır. `POST /api/v1/vulnerabilities/seed-kev` yerleşik katalog girdilerini ekler. [TASK 07D.2A](TASK_07D2A_DATA_INTEGRITY.md)
