# FactoryGuard · TASK 07A Genel Bakış

Yerel önizleme [127.0.0.1:13009](http://127.0.0.1:13009/). Ekran görüntüleri ayrı bir yerel PostgreSQL örneğine deponun mevcut demo komutu uygulanarak alındı. Uygulamanın mevcut veritabanına işlem yapılmadı.

## Uygulama ve görsel karşılaştırma

- Referanstaki tek sayaç şeridi, yaklaşık %70/%30 harita ve yan panel bölünmesi, tam genişlikte iletişim tablosu ve Grafit renkleri React bileşenlerine uygulandı. 944 px’de bulgular ve protokol dağılımı haritanın altına geçiyor. CSV ve PCAP işlemleri başlığın yanında, mevcut ileri analizler tablonun altında erişilebilir.
- Harita mevcut Graphite kütüphanesinin 256 px WebP görsellerini ve yerel SVG yedeğini kullanıyor. İlk görsel karşılaştırmada iki bağlantının SCADA girişinde üst üste geldiği görüldü. Uçlar ayrıldı ve konumlandırma bilinen komşuları dikkate alacak şekilde düzeltildi. Cihaz adıyla aynı olan IP, “Adsız cihaz” görünümünde ayrı satırda gösterildi.
- Ok yönleri kayıtlı kaynak ve hedeflerden çiziliyor. Önizleme en fazla dokuz cihaz gösteriyor ve yoğun ağda görünür/toplam sayısını bildiriyor. İki ucu da görünür olan ilişkiler çiziliyor. Seçim yapılana kadar bağlantılar nötr renkte.
- Bulgular mevcut önem, puan ve gözlem sırasını izliyor. Bir bulgu, kayıt kimliği veya kapsamda tekil olan yönlü uçlar, protokol ve hedef port üzerinden görünür ilişkiye bağlanır. Eksik veya belirsiz eşleşme mevcut bulgu ayrıntısına gider. Seçilen ilişki haritada ve iletişim tablosunda birlikte vurgulanır. Aynı kapsamda sayaç ve dağılım ilişkileri sayar. Sensör şeridi yok, çevrimdışı, yükleniyor, bilinmiyor ve istek hatası durumlarını ayırır.
- Son gözlenen iletişimler tablosu son gözlem zamanını, kayıtlı kaynak ve hedefi, protokolü, hedef portu ve veri kaynağını gösterir. Demo, yüklenmiş kayıt ve sensör gözlemi ayrı görünür. Referanstaki örnek açıklamalar ve önem düzeyleri kopyalanmadı. Ekran görüntülerinde yerel demo API’sinin döndürdüğü başlıklar, önem düzeyleri, sayılar ve son gözlem zamanları yer alır.

## Doğrulama

| Kontrol | Sonuç |
| --- | --- |
| `npm test` | 8 dosyada **70 test geçti** |
| `npm run typecheck` | Geçti |
| `npm run build` | Geçti. Rolldown, `react-compiler-runtime` paketinin `use no memo` yönergesi için uyarı verdi |
| Tarayıcı | 1920 × 1080, 1366 × 768 ve 944 × 806 boyutlarında açık ve koyu temalar doğrulandı. Sayfa veya ana kaydırma bölgesinde yatay taşma görülmedi. 944 px’de tabloya dikey kaydırmayla erişildi |
| Dil, klavye ve yönlendirme | TR/EN arayüz etiketleri, görünür klavye odağı, bulgu ve SVG ilişkisinde Enter, Escape ile seçim temizleme, filtreli harita ve eşleşmesiz bulgunun ayrıntı rotası doğrulandı |
| RDP demo ilişkisi | 10.10.20.99 → 10.10.5.128, RDP, hedef port 3389 ve Demo verisi. Bulgu seçimi yalnız bu oku ve aynı tablo satırını vurguladı. RDP protokol bağlantısı tam haritada 2 cihaz ve 1 ilişki gösterdi |

Vitest sayaçların grafik kapsamıyla tutarlılığını, oturum ve ilişki ayrımını, yanlış yönlü ve belirsiz eşleşmelerin elenmesini, klavye olayını, veri kaynağı etiketlerini, eksik uçları ve organizasyon değişiminde bileşen anahtarı ile sorgu kapsamını denetledi. Boş, hatalı, yüklenen ve yoğun veri halleri test verileriyle doğrulandı. Tarayıcı testi tek demo organizasyonu ve tek tarayıcı motoruyla yürütüldü. Gerçek yükleme, canlı sensör trafiği ve iki gerçek organizasyon arasında geçiş tarayıcıda denenmedi.

## Ekran görüntüleri

| Görüntü alanı | Koyu | Açık |
| --- | --- | --- |
| 1920 × 1080 | [Genel Bakış](overview-dark-1920x1080.jpg) | [Genel Bakış](overview-light-1920x1080.jpg) |
| 1366 × 768 | [Genel Bakış](overview-dark-1366x768.jpg) | [Genel Bakış](overview-light-1366x768.jpg) |
| 944 × 806 | [Genel Bakış](overview-dark-944x806.jpg) | [Genel Bakış](overview-light-944x806.jpg) |

[Seçili RDP ilişkisi, 1920 × 1080](overview-selected-rdp-1920x1080.jpg)

## Değişen dosyalar

- Genel Bakış · `frontend/src/pages/DashboardPage.tsx` ve `frontend/src/pages/dashboard.css`.
- Paneller ve harita · `frontend/src/components/dashboard/DashboardPanels.tsx`, `DashboardNetworkPreview.tsx`, `dashboardData.ts` ve `dashboardLayout.ts`.
- Regresyonlar · `frontend/src/__tests__/dashboard.test.tsx`.
- Teslim · `docs/visual-review/task-07a/` altındaki bu rapor ve yedi ekran görüntüsü.

Mevcut Graphite dosyaları, Ağ Haritası ve cihaz detay sayfaları, API, veri modeli, sensör ve risk kuralları korundu. TASK 07B’ye geçilmedi. Commit veya push yapılmadı.
