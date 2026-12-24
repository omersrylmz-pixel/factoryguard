# TASK 06A — Endüstriyel cihaz görsel kütüphanesi

16 Aralık 2026 · [Yerel önizleme](http://127.0.0.1:13005/) · [TASK 04 tasarım sistemi](TASK_04_DESIGN_SYSTEM.md) · [TASK 05 pano çalışması](TASK_05_DASHBOARD.md)

## Kaynak ve optimizasyon

`FactoryGuard-B.zip` kullanıcının paylaştığı konumda korundu. Arşivin on beklenen PNG dosya adı ve PNG imzaları doğrulandı. Kaynak dosyalar bire bir [üretim dışı dizine](../design-assets/devices/originals) çıkarıldı. Arşiv SHA-256 değeri `18b84d3a443fc1fc57f5271a64e47b5a7a6a427d707915b9f7862ffca3ec7c40`.

FFmpeg ile sıfır alfa içeren dış boşluk, kaynak kenarı izin verdiği ölçüde 12 px pay bırakılarak kısaltıldı. Sıfırdan farklı alfa içeren pikseller kırpma alanına dahil edildi. Lanczos ile oran korunarak küçültülen görseller WebP kalite 90 ile kodlandı. Her çıktı tekrar çözümlenerek boyut ve alfa kanalı kontrol edildi. Kaynakların boyutu hiçbir varyantta büyütülmedi.

| Görsel | Kaynak PNG | 256 px WebP | 1024 px WebP |
| --- | --- | --- | --- |
| PLC, modüler | 1536×1024 · 1.741.708 B | 256×172 · 9.686 B | 1024×688 · 59.248 B |
| PLC, kompakt | 1670×941 · 1.467.711 B | 256×152 · 9.118 B | 1024×606 · 63.654 B |
| HMI | 1671×941 · 1.258.254 B | 256×149 · 7.460 B | 1024×594 · 44.972 B |
| SCADA sunucusu | 1670×941 · 1.702.212 B | 256×140 · 11.566 B | 1024×561 · 103.868 B |
| Ağ anahtarı | 1774×887 · 1.475.988 B | 256×128 · 8.612 B | 1024×514 · 61.922 B |
| RTU | 1024×1536 · 1.695.532 B | 171×256 · 9.342 B | 685×1024 · 57.016 B |
| İş istasyonu | 1536×1024 · 1.652.687 B | 256×171 · 11.058 B | 1024×684 · 76.496 B |
| Historian | 1336×1177 · 1.714.642 B | 256×233 · 16.640 B | 1024×933 · 116.384 B |
| Ağ geçidi | 1670×941 · 1.610.547 B | 256×144 · 9.890 B | 1024×577 · 67.994 B |
| Bilinmeyen | 1312×1199 · 1.640.828 B | 256×234 · 11.220 B | 1024×937 · 82.900 B |

On kaynak PNG toplam **15.960.109 bayt**. 128, 256, 512 ve 1024 px setleri sırasıyla **40.068**, **104.592**, **271.732** ve **734.454 bayt**. Kırk WebP toplam **1.150.846 bayt**, kaynaklara göre yaklaşık **%92,8 daha küçük**. Tüm ölçümler makine okunabilir olarak kayıtlıdır. [Dosya başına dört varyantın ölçümleri](visual-review/task-06a/asset-measurements.json)

## Kayıt ve sınıflandırma

[`deviceAssets.ts`](../frontend/src/components/dashboard/deviceAssets.ts) dosya adlarını, iki dilde erişilebilir açıklamaları, eşleme kurallarını ve boyutları tanımlar. [Üretim dizini](../frontend/public/devices) yalnızca WebP dosyalarını içerir.

| API sınıfı veya kayıtlı kanıt | Görsel |
| --- | --- |
| `plc` | Modüler PLC. Açık kompakt PLC ürün/sınıf metni varsa kompakt PLC. |
| `hmi`, `scada_server` | Sırasıyla HMI ve SCADA sunucusu. |
| `network_device` + açık switch tanımı | Endüstriyel ağ anahtarı. |
| `network_device` veya `unknown_device` + açık gateway tanımı | Endüstriyel ağ geçidi. |
| `server`, `industrial_pc` veya `unknown_device` + açık historian tanımı | Historian. |
| `unknown_device` + açık RTU tanımı | RTU. Görsel bileşeni `rtu` türünü de doğrudan kabul eder. |
| `engineering_workstation`, `industrial_pc`, `computer` | İş istasyonu. |
| Belirsiz sınıf, genel sunucu veya alt türü belirsiz ağ cihazı | Bilinmeyen ekipman. |

Backend enum’u kompakt PLC, RTU, historian, gateway ve switch için ayrı değerler içermiyor. Pano sınıf etiketini ve envanterde bulunuyorsa kayıtlı model alanını kullanır. Envanter ile ayrıntı görünümleri kendi kayıtlı alanlarını kullanır. Protokol veya port tek başına bir donanım türü belirlemez.

## Bileşenler ve doğrulama

- [IndustrialDevice](../frontend/src/components/dashboard/IndustrialDevice.tsx) 58, 108, 164 ve 320 px görsel yuvasına sırasıyla 128, 256, 512 ve 1024 px WebP seçer. Görsel yüklenirken yuva boyutu sabittir. Hata durumunda aynı yuvada TASK 05 SVG çizimi görünür. Bağımsız görsellere erişilebilir açıklama eklenir. Cihaz metninin yanındaki görseller dekoratiftir. Tekrarlanan örnekler aynı URL’yi kullanır.
- [Pano haritası](../frontend/src/components/dashboard/DashboardNetworkPreview.tsx) 108×75 px görsel yuvası, ölçülmüş etiket aralığı ve seçili durumda hafif turkuaz arka plan kullanır. Envanter, cihaz ayrıntısı, iki ayrıntı çekmecesi ve ağ haritasının mevcut küçük cihaz görseli [ortak cihaz bileşenini](../frontend/src/components/deviceVisuals.tsx) kullanır.
- Detay kartında yalnızca kayıtlı üretici, model, firmware, seri, adres, kritik seviye, doğrulama ve protokol/port alanları gösterilir. Tahmini protokol soru işaretini korur. Sabit çalışma ışıkları, uydurma firmware, varsayılan portlar ve sinyal göstergeleri çıkarıldı. Çizim üzerindeki renkli donanım ayrıntıları sabittir.
- Vitest beş dosyada **33 test** geçti. Altı yeni test sınıflandırma, bilinmeyen ekipman, eksik görsel durumu, varyant seçimi, erişilebilir açıklama ve kayıtlı portları kapsar. TypeScript ve Vite üretim derlemesi başarılı. Paket içindeki 40 WebP doğrulandı. Mevcut Rolldown `use no memo` uyarısı görüldü.
- Tarayıcıda pano seçimi, ayrıntı çekmecesi ve 1024 px varyant isteği, envanter ve iki tema doğrulandı. 1366×768 masaüstünde ana içerikte yatay taşma görülmedi. Pano görseliyle cihaz etiketi arasında önce gözlenen örtüşme giderildi. Her iki paftada 30 görsel yüklendi.

## Görsel kayıt

| Görünüm | Dosyalar |
| --- | --- |
| Pano | [Koyu tema](visual-review/task-06a/dashboard-dark.jpg) · [Açık tema](visual-review/task-06a/dashboard-light.jpg) · [Seçili cihaz](visual-review/task-06a/dashboard-selected.jpg) |
| Envanter | [Cihaz envanteri](visual-review/task-06a/inventory.jpg) |
| Ayrıntı | [PLC](visual-review/task-06a/detail-plc.jpg) · [HMI](visual-review/task-06a/detail-hmi.jpg) · [SCADA](visual-review/task-06a/detail-scada.jpg) · [Bilinmeyen cihaz](visual-review/task-06a/unknown-device.jpg) |
| Pafta | [Koyu zemin](visual-review/task-06a/contact-dark.jpg) · [Açık zemin](visual-review/task-06a/contact-light.jpg) |

## Görsel sınırlar ve TASK 06B

RTU gibi dikey silüetler, en-boy oranı korunduğu için aynı yuvada yatay cihazlardan daha dar görünür. Ayrıntı görseli kategori düzeyinde temsil sunar. TASK 06B’de tam ağ haritasında daha yoğun düğüm kümeleri, bağlantı çizgileri ve farklı ekran yoğunluklarıyla görsel boyutların dengesi değerlendirilebilir.
