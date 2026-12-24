# TASK 06C · FactoryGuard grafit tasarımı

[Yerel Ağ Haritası önizlemesi](http://127.0.0.1:13005/network). Standart demo organizasyonunda beş cihaz ve beş kayıtlı iletişim ilişkisi var. Yüz cihazlı senaryo, aynı izole önizleme veritabanındaki ayrı sentetik test organizasyonundan alınmıştır.

## Referans ve görsel kararlar

Son iletide eklenen referans görseli açıldı ve canlı uygulamayla karşılaştırıldı. Görselde koyu grafit çalışma alanı, turuncu köşeli F, ince simge şeridi, noktalı tuval, karttan bağımsız donanım çizimleri ve seçili Modbus akışını gösteren sağ panel bulunuyor. Uygulama bu öğeleri, yönlü çizgileri ve sol alttaki yakınlaştırma denetimlerini kullanıyor. Düğümlerin konumu, etiketler ve sayaçlar sunucudan gelen kayıtlara bağlı. Örneğin kayıtlı protokol adı `MODBUS` olarak gösteriliyor. Port bilgisi mevcut, taşıma protokolü ayrı bir alan olarak gelmiyor. Donanım çizimleri TASK 06A kütüphanesinden seçiliyor. Çizimlerin silüetleri ve donanım üzerindeki renkler bu kütüphanenin özgün görsellerine ait.

İlk görsel incelemenin ardından donanım çerçevesi büyütüldü, hat uçları cihazlara yaklaştırıldı, 944 pikselde etiket boyutunu korumak için yerleşimin sütun hesabı ayarlandı ve seçili protokol etiketi çizginin üst katmanına alındı.

## Tasarım sistemi ve uygulama kabuğu

- Koyu tema `#101112` zemin, `#111213` gezinme, `#191A1B` panel ve `#FF6028` vurgu kullanıyor. Açık temada kırık beyaz yüzeyler ve metin kontrastı için `#AC3812` etkileşim rengi kullanılıyor. Yeşil, amber ve risk renklerinin anlamı seçim renginden ayrı. IBM Plex ailesi kurulu olduğunda kullanılabiliyor. Windows’ta Segoe UI ve Cascadia Mono veya Consolas yerel yedeklerdir.
- Aynı ölçeklenebilir F monogramı üst çubukta, giriş ekranında ve favicon’da kullanılıyor. 56 piksel üst çubuk organizasyonu, kayıt kaynağını, aramayı, bildirimleri, temayı, dili ve hesabı içeriyor. 68 piksel gezinme şeridi varsayılan olarak simgeleri gösteriyor. Erişilebilir adlar, odak ipuçları ve mevcut rotalar korunuyor. Geniş menü tercihi tarayıcıda saklanıyor. Dar ekranda menü klavyeyle açılıp kapanabilen bir panelde, sensör durumu ise menünün altında.
- Pano, envanter, cihaz ayrıntıları, bulgular, sensörler, raporlar ve ayarlar ortak paleti kullanıyor. Giriş ekranı aynı marka ve renkleri kullanıyor. Bu sayfaların form ve iş akışları korunuyor.

## Harita ve bağlantılar

- Serbest görünüm, tercih kaydı bulunmayan tarayıcılarda başlangıç yerleşimidir. Yerleşim cihaz kimlikleri ve gerçek ilişki dereceleriyle sıralanan bağlantılı grupları gezer. Düğümleri tuval oranına göre aralıklı hücrelere yerleştirir. Küçük ağlarda cihaz çiftlerinin yerini değiştirerek bağlantı mesafesini azaltır. Bilinmeyen cihazlara Purdue katmanı atanmaz. Purdue, Merkez Düğüm ve Halka seçenekleri kullanılabilir.
- Serbest düğüm, cihazın görseli ile aşağıdaki isim ve IP için tek bir çakışmasız alan ayırır. Standart ve yoğun ağlar farklı boyutlar kullanır. Görünüm yüzde 50’nin altına indiğinde IP satırı görsel olarak sadeleşir. IP, erişilebilir düğüm adı ve inceleme paneli üzerinden kullanılabilir. Görseller mevcut WebP kayıt bileşeninden geldiği için varlık kütüphanesi ağ yerleşiminden bağımsız değiştirilebilir.
- React Flow, yönü koruyarak cihazların konumuna göre dört kenardan uygun uçları seçer. Hizalı ilişkiler doğrudan çizilir, diğerlerinde kısa eğriler kullanılır. Paralel ilişkiler ve kendi kendine dönen akışlar ayrı yollar alır. Pasif çizgiler sıcak gri, seçili ilişki ve etiketi turuncudur. Bir defada tek protokol etiketi gösterilir.
- Serbest görünümde düğümler sürüklenebilir. Konumlar mevcut sayfa oturumunda organizasyon ve tesis kapsamına göre saklanır. **Yenile** komutu sürüklenen noktaları ve kullanıcı kamerasını korur. **Yerleşimi sıfırla** geçerli kapsamı otomatik düzene döndürür. İlk yoğun görünümde %65 alt sınırı, pan ve **Haritayı sığdır** eylemi birlikte kullanılır.

## İnceleme paneli ve veri davranışı

1200 piksel ve üzerinde panel 340–390 piksel genişliğinde yana sabitlenir ve grafik alanını daraltır. Daha dar ekranlarda hafif arka planlı sağ panel açılır. Panel Escape ile kapanır ve seçim korunur. Cihaz kartı ve ilişki klavyeyle açılabilir. Bağlantı paneli kaynak ve hedefi dikey akışla gösterir. **Akışı incele** mevcut Sensörler sayfasında seçilen kayıtlı akışı açar. Cihaz paneli mevcut envanter ayrıntılarına ve bulgulara bağlanır. Eksik alanlar `—` olarak kalır.

API sözleşmeleri, oturum ve yetki denetimleri, veritabanı şeması, sensör alımı ve veri kaynağı kuralları korunuyor. Mevcut URL protokol filtresi, tesis filtresi, ilişki listesi, JSON çıktısı, conduit kural önizlemesi ve yetkiye bağlı baseline onayları kullanılıyor. Önizlemedeki 100 cihaz ve 100 ilişki üretim verisine eklenmedi.

## Değişen dosyalar

| Alan | Dosyalar |
| --- | --- |
| Merkezi görünüm ve favicon | [design-tokens.css](../frontend/src/design-tokens.css), [index.css](../frontend/src/index.css), [index.html](../frontend/index.html), [factoryguard.svg](../frontend/public/factoryguard.svg) |
| Uygulama kabuğu ve giriş | [AppLayout.tsx](../frontend/src/layouts/AppLayout.tsx), [FactoryGuardBrand.tsx](../frontend/src/components/FactoryGuardBrand.tsx), [LoginPage.tsx](../frontend/src/pages/LoginPage.tsx) |
| Ağ Haritası | [NetworkPage.tsx](../frontend/src/pages/NetworkPage.tsx), [NetworkCanvas.tsx](../frontend/src/components/network/NetworkCanvas.tsx), [networkLayout.ts](../frontend/src/components/network/networkLayout.ts), [PurdueFlowNodes.tsx](../frontend/src/components/network/PurdueFlowNodes.tsx), [NetworkInspection.tsx](../frontend/src/components/network/NetworkInspection.tsx) |
| Pano ve donanım | [IndustrialDevice.tsx](../frontend/src/components/dashboard/IndustrialDevice.tsx), [DashboardNetworkPreview.tsx](../frontend/src/components/dashboard/DashboardNetworkPreview.tsx), [DashboardSecondaryAnalysis.tsx](../frontend/src/components/dashboard/DashboardSecondaryAnalysis.tsx), [OnboardingWizard.tsx](../frontend/src/components/dashboard/OnboardingWizard.tsx), [SpanTelemetryOscilloscope.tsx](../frontend/src/components/dashboard/SpanTelemetryOscilloscope.tsx) |
| Ortak paleti kullanan sayfalar | [AssetsPage.tsx](../frontend/src/pages/AssetsPage.tsx), [AssetDetailPage.tsx](../frontend/src/pages/AssetDetailPage.tsx), [RisksPage.tsx](../frontend/src/pages/RisksPage.tsx), [SensorsPage.tsx](../frontend/src/pages/SensorsPage.tsx), [ReportsPage.tsx](../frontend/src/pages/ReportsPage.tsx), [SettingsPage.tsx](../frontend/src/pages/SettingsPage.tsx) |
| Regresyonlar | [networkLayout.test.tsx](../frontend/src/__tests__/networkLayout.test.tsx), [graphiteShell.test.tsx](../frontend/src/__tests__/graphiteShell.test.tsx), [vite.config.ts](../frontend/vite.config.ts) |

## Doğrulama

- `npm run test` 7 dosyada **59 başarılı test** verdi. 45 önceki teste 14 regresyon eklendi. Bunlar 1, 5, 20, 50 ve 100 cihazda yerleşimi, düğüm ve etiket alanlarını, kararlılığı, bağlantı uçlarını, doğrudan yolları, kamera kararını, boş grafiği, panel seçimini ve Escape davranışını, gezinme erişilebilirliğini ve tema kontrastını kapsar.
- `npm run typecheck` ve `npm run build` başarılı. Vite, mevcut `react-compiler-runtime` bağımlılığındaki `use no memo` yönergesi için paketleme uyarısı verdi.
- Tarayıcıda dört yerleşim, açık ve koyu tema, TR ve EN, filtreler, boş arama sonucu, tam ekran, masaüstü ve dar ekran incelemesi, kayıtlı akış bağlantısı ve dar menü kontrol edildi. Sürüklenen PLC düğümünün konumu ve %132 kamera dönüşümü veri yenilemesinde korundu. Sıfırlama ilk konumu geri getirdi. Son görsel turunda yeni konsol hatası veya uyarısı görülmedi.

| Tarayıcı penceresi | Panel kapalıyken grafik alanı | Yatay sayfa taşması |
| --- | --- | --- |
| 2560 × 1600 | 2492 × 1431 | Yok |
| 1920 × 1080 | 1852 × 912 | Yok |
| 1536 × 864 | 1468 × 697 | Yok |
| 1366 × 768 | 1298 × 602 | Yok |
| 1024 × 768 | 956 × 560 | Yok |
| 944 × 806 | 944 × 598 | Yok |

## Tarayıcı görüntüleri

| Senaryo | Görüntü |
| --- | --- |
| Varsayılan serbest ağ | [freeform-default.jpg](visual-review/task-06c/freeform-default.jpg) |
| Seçili Modbus | [selected-modbus.jpg](visual-review/task-06c/selected-modbus.jpg) |
| Seçili PLC | [selected-plc.jpg](visual-review/task-06c/selected-plc.jpg) |
| Bağlantı paneli | [connection-inspector.jpg](visual-review/task-06c/connection-inspector.jpg) |
| Cihaz paneli | [device-inspector.jpg](visual-review/task-06c/device-inspector.jpg) |
| Purdue | [purdue.jpg](visual-review/task-06c/purdue.jpg) |
| 100 cihaz ve 100 ilişki | [network-100-devices.jpg](visual-review/task-06c/network-100-devices.jpg) |
| Geniş gezinme | [expanded-navigation.jpg](visual-review/task-06c/expanded-navigation.jpg) |
| Açık tema | [light-theme.jpg](visual-review/task-06c/light-theme.jpg) |
| Grafit pano | [dashboard-graphite.jpg](visual-review/task-06c/dashboard-graphite.jpg) |
| Grafit envanter | [inventory-graphite.jpg](visual-review/task-06c/inventory-graphite.jpg) |
| Grafit giriş | [login-graphite.jpg](visual-review/task-06c/login-graphite.jpg) |
| 1366 × 768 ağ | [network-1366x768.jpg](visual-review/task-06c/network-1366x768.jpg) |
| 944 × 806 ağ | [network-944x806.jpg](visual-review/task-06c/network-944x806.jpg) |

Yoğun ağlarda bazı çizgiler kesişebilir. Tarayıcı performans doğrulaması 100 cihazla sınırlı. Manuel konumlar sayfa oturumuna ait ve veritabanına kaydedilmiyor. Çalışma `feature/task-01-data-integrity` dalındaki mevcut değişikliklerle birlikte çalışma ağacında duruyor.
