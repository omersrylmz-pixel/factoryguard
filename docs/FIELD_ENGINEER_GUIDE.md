# FactoryGuard Lite — Saha Mühendisi Donanım, SPAN & Devreye Alma Kılavuzu

Bu kılavuz, üretim tesislerinde **%100 pasif (`0 Tx`)** saha sensörünün fiziksel SPAN / TAP portuna bağlanması, donanım boyutlandırması, TLS 1.3 sunucu kurulumu ve hava boşluklu (air-gapped) bakım prosedürlerini içerir.

---

## 1. Sensör Cihazı Donanım Boyutlandırma Tablosu (Appliance Sizing)

| Tesis Ölçeği | SPAN / TAP Bant Genişliği | Tahmini OT Cihaz Sayısı | Önerilen Sensör Donanımı (Endüstriyel IPC / Sunucu) | Disk (Log + Spool) |
|---|---|---|---|---|
| **Küçük Hücre / Tek Hat** | `≤ 100 Mbps` | `50 – 250` PLC/HMI | 4 vCPU (Intel Atom / Core i3 / ARM64), 8 GB RAM, 2× GbE NIC | 128 GB NVMe SSD |
| **Orta Ölçekli Fabrika** | `100 Mbps – 1 Gbps` | `250 – 2.500` Cihaz | 8 vCPU (Xeon E / Core i5 Endüstriyel DIN-Ray IPC), 16 GB RAM, 2× Intel i210/i350 NIC | 512 GB NVMe SSD |
| **Büyük Kampüs / Rafineri** | `1 Gbps – 10 Gbps` | `2.500 – 15.000+` Cihaz | 16+ vCPU, 32–64 GB ECC RAM, 1× 10G SFP+ Pasif Yakalama NIC (Intel X710) + 1× 1G Yönetim NIC | 1–2 TB Enterprise NVMe |

> **Kritik Fiziksel Kural:** Pasif sensör cihazında **en az iki ayrı ağ arayüzü (Dual-NIC)** bulunmalıdır:
> 1. **`eth0` (Yönetim Ağı):** IP adresli; yalnızca FactoryGuard Core API'ye (`HTTPS :443`) normalize JSON telemetrisi gönderir.
> 2. **`eth1` (Pasif SPAN / Optik TAP):** **IP adresi atanmaz (`0-IP`), ARP kapalıdır (`-arp`), IPv6 kapalıdır, yalnızca `PROMISC` dinleme modundadır.**

---

## 2. Tek Komutla Sensör Cihazı Kurulumu (Ubuntu Server 24.04 LTS)

1. FactoryGuard Web Konsolunda **Sensörler & PCAP → Yeni Pasif Sensör Kaydet** bölümünden fabrika sensörünü oluşturun ve üretilen `fg_snr_...` anahtarını kopyalayın.
2. Ubuntu Server 24.04 LTS yüklü saha cihazında kurulum betiğini çalıştırın:

```bash
sudo ./deployment/appliance/install-sensor-appliance.sh \
  eth1 \
  "<SENSOR_UUID>" \
  "https://fg-core.fabrika.local" \
  "fg_snr_..."

sudo systemctl start factoryguard-sensor
sudo systemctl status factoryguard-sensor
```

3. Fiziksel `0-Tx` doğrulaması:
```bash
ip -s link show dev eth1
# PROMISC bayrağı açık, NOARP aktif, inet/inet6 satırı YOK olmalıdır.
```

---

## 3. Üretim Ortamı HTTPS / TLS 1.3 Kurulumu

Kurumsal iç CA sertifikanızı `deployment/certs/factoryguard.crt` ve `deployment/certs/factoryguard.key` konumuna yerleştirdikten sonra:

```bash
export FG_JWT_SECRET="$(openssl rand -hex 32)"
docker compose -f deployment/compose.yaml -f deployment/compose.tls.yaml up -d
```

- HTTP (`:80`) istekleri otomatik olarak `HTTPS (:443, TLS 1.3)` adresine yönlendirilir.
- `FG_COOKIE_SECURE=true`, `HSTS`, `CSP` ve `55 MB` akışlı PCAP sınırı otomatik devreye girer.

---

## 4. Hava Boşluklu (Air-Gapped) Operasyon & Acil Durum Kurtarma

- **Acil Parola / Kilit / MFA Sıfırlama (Break-Glass):**
  ```powershell
  python -m app.cli reset-password --email admin@fabrika.com --clear-mfa
  ```
- **PostgreSQL Yedekleme ve Geri Yükleme:**
  ```powershell
  .\deployment\scripts\backup_db.ps1
  .\deployment\scripts\restore_db.ps1 -BackupFile .\backups\factoryguard_YYYYMMDD.sql
  ```
- **Veri Saklama & Zamanlanmış Risk Değerlendirmesi:**
  Varsayılan olarak `FG_RETENTION_DAYS=90` günden eski ham gözlem ve denetim kayıtları arka plan zamanlayıcısı tarafından otomatik temizlenir; **Ayarlar → Veri Saklama Politikası** kartından istenildiği an elle de tetiklenebilir.
