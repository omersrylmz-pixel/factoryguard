# TASK 06D.3 + 06D.4 · Graphite cihaz kütüphanesi

Kaynak, kullanıcı tarafından onaylanan `FactoryGuard-Graphite-24.zip` arşividir. Arşivdeki `CODEX.md`, `mapping.csv` ve 24 PNG incelendi. Yeni çizim oluşturulmadı. Tablo 23 cihaz tipini kapsar. PLC’nin `compact` ve `modular` varyantları ayrı çizim anahtarlarıdır ve aynı `plc` tipi altında kalır.

## Dönüştürme ve dağıtım

Pillow 12.0.0 ve libwebp ile, depo kökünden aşağıdaki komut çalıştırılır.

```powershell
python design-assets/devices/build_graphite.py 'C:\Users\mrsar\OneDrive\Masaüstü\FactoryGuard-Graphite-24.zip'
```

[Dönüştürücü](../design-assets/devices/build_graphite.py) ZIP üye adlarını ve eşlemelerin benzersizliğini denetler. Tipleri ve PLC form faktörlerini sunucu taksonomisine karşı doğrular. Kaynakları arşivden belleğe okur. Düşük opaklıktaki kenar gürültüsünü temizledikten sonra çizimi en-boy oranını koruyarak kareye ortalar ve şeffaf boşluk bırakır. Çıkışları tekrar açarak formatı, kare boyutlarını ve alfa kanalını kontrol eder. 24 çizimin dört boyutu `frontend/public/devices/graphite/` altındadır. [Kaynak SHA-256 ve dosya ölçümleri](visual-review/task-06d34/asset-measurements.json)

| Biçim ve boyut | Dosya sayısı | Toplam bayt |
| --- | ---: | ---: |
| Arşivdeki kaynak PNG | 24 | 49.565.858 |
| 128 × 128 WebP | 24 | 68.796 |
| 256 × 256 WebP | 24 | 188.888 |
| 512 × 512 WebP | 24 | 515.468 |
| 1024 × 1024 WebP | 24 | 1.971.606 |
| Dağıtılan WebP toplamı | 96 | 2.744.758 |

Dört çözünürlüğün toplamı kaynak PNG toplamından %94,5 daha küçüktür. Uygulama her görsel yuvası için bir çözünürlük ister. Üretim paketi 96 Graphite WebP içerir. Kaynak PNG’ler ZIP arşivinde kalır.

## Entegrasyon

- [Görsel çözümleyici](../frontend/src/components/dashboard/deviceAssets.ts) önce `device_type` kullanır, bu alan boşsa `asset_type` ile çalışır. Bilinmeyen bir ayrıntılı tip nötr çizime gider. Kodun form faktörü bilgisi yoksa PLC için modüler çizim gösterilir ve erişilebilir adı yalnızca “PLC temsili” olur. Model, açıklama, sektör ve ağ trafiği çizim seçiminde kullanılmaz.
- [Ortak bileşen](../frontend/src/components/dashboard/IndustrialDevice.tsx) envanter ve pano küçük resimlerinde 128 px, pano ve kompakt harita düğümlerinde 256 px, geniş harita düğümleri ve inceleme panelinde 512 px, cihaz ayrıntısında 1024 px WebP kullanır. Şeffaf kare içindeki donanım mevcut görsel yuvasına en-boy oranı korunarak sığar. WebP yükleme hatasında uygun eski SVG veya nötr yerel SVG gösterilir. Ayrıntı görünümünün temsilî görsel açıklaması korunur.
- Genel bakış, Ağ Haritası, cihaz envanteri, cihaz ayrıntıları ve ilgili çekmeceler ortak bileşeni kullanır. [Envanter ve donanım kartı](../frontend/src/components/deviceVisuals.tsx) · [Pano](../frontend/src/components/dashboard/DashboardNetworkPreview.tsx) · [Ağ düğümü](../frontend/src/components/network/PurdueFlowNodes.tsx) · [Ağ incelemesi](../frontend/src/components/network/NetworkInspection.tsx)

API, veritabanı, sensör, sınıflandırma ve kanıt mekanizmaları korunur. Yerleşim ve filtreler mevcut bileşenlerinde çalışır. Çizimler temsilî donanım gösterir. Görsel ayrıntılardan cihaz modeli, port sayısı, bağlantı, güç, risk ya da teyit bilgisi türetilmez.

## Görsel inceleme

[24 çizimin küçük kart boyutundaki paftası](visual-review/task-06d34/graphite-contact-sheet.jpg)

| Tarayıcı boyutu | Ağ haritası | Cihaz ayrıntısı |
| --- | --- | --- |
| 1920 × 1080 | [Koyu](visual-review/task-06d34/network-dark-1920x1080.jpg) · [Açık](visual-review/task-06d34/network-light-1920x1080.jpg) | [Koyu](visual-review/task-06d34/device-dark-1920x1080.jpg) · [Açık](visual-review/task-06d34/device-light-1920x1080.jpg) |
| 944 × 806 | [Koyu](visual-review/task-06d34/network-dark-944x806.jpg) · [Açık](visual-review/task-06d34/network-light-944x806.jpg) | [Koyu](visual-review/task-06d34/device-dark-944x806.jpg) · [Açık](visual-review/task-06d34/device-light-944x806.jpg) |

Yerel demo verisiyle her iki genişlikte belge seviyesinde yatay taşma görülmedi. Serbest görünümdeki beş düğüm 512 px WebP yükledi. PLC ayrıntısı 1024 px çizimini, temsilî görsel açıklamasını ve kayıtlı port bilgisini gösterdi. Harita incelemesinden tam cihaz ayrıntısına klavyeyle başlayan gezinme doğrulandı. Dil değişiminde çizim ve sınıflandırma kanıtı etiketleri İngilizceye geçti. Genel Bakış ve Envanter ayrıca yerel önizlemede açıldı.

Tarayıcı matrisi mevcut demo kayıtlarıyla sınırlıdır. 24 çizimin tamamı küçük boyutlu paftada incelendi. Tüm taksonomi eşlemeleri, eksik form faktörü, eski kayıt, bilinmeyen tip, sektör bağımsızlığı ve dosya yükleme hatası otomatik testlerde denetlendi. Başka tarayıcı motorları ve gerçek saha verisi bu incelemenin kapsamı dışındaydı.

## Otomatik doğrulama

| Kontrol | Sonuç |
| --- | --- |
| Frontend · `npm test` | 8 dosyada 66 test geçti |
| Frontend · `npm run typecheck` | Geçti |
| Frontend · `npm run build` | Geçti. Üretim dizininde 96 Graphite WebP doğrulandı |
| Backend · tam pytest paketi | Yalıtılmış PostgreSQL ile 96 test geçti |
| Sensör · tam pytest paketi | 52 test geçti |
| Görsel dosyalar | 24 kaynak PNG, 96 şeffaf kare WebP ve 8 tarayıcı ekran görüntüsünün boyutları doğrulandı |

Üretim derlemesi `react-compiler-runtime` içindeki `use no memo` yönergesi hakkında Rolldown uyarısı verdi. Backend testleri Starlette/httpx `TestClient` kullanımdan kaldırma uyarısı verdi.

## Değişen dosyalar

- Dönüşüm ve paketleme · [build_graphite.py](../design-assets/devices/build_graphite.py), [görsel manifesti](../frontend/src/components/dashboard/graphiteDeviceAssets.json), `frontend/public/devices/graphite/` altındaki 96 WebP.
- Frontend · [deviceAssets.ts](../frontend/src/components/dashboard/deviceAssets.ts), [IndustrialDevice.tsx](../frontend/src/components/dashboard/IndustrialDevice.tsx), [deviceVisuals.tsx](../frontend/src/components/deviceVisuals.tsx), [DashboardNetworkPreview.tsx](../frontend/src/components/dashboard/DashboardNetworkPreview.tsx).
- Regresyon testleri · [deviceAssets.test.tsx](../frontend/src/__tests__/deviceAssets.test.tsx), [assetIntelligence.test.tsx](../frontend/src/__tests__/assetIntelligence.test.tsx).
- Teslim · bu rapor ve [görsel inceleme dosyaları](visual-review/task-06d34/).
