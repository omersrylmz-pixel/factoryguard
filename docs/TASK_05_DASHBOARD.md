# TASK 05 — FactoryGuard 2.0 Genel Bakış

16 Aralık 2026 · [Yerel önizleme](http://127.0.0.1:13005/) · [TASK 04 tasarım sistemi](TASK_04_DESIGN_SYSTEM.md) · [Arayüz envanteri](FACTORYGUARD_2_UI_INVENTORY.md)

## Mimari

`DashboardPage` sayfa başlığını, beş metriği, yaklaşık 65/35 oranlı çalışma alanını, son olayları ve ayrıntılı analizi sıralar. `useDashboardOverview` veri sorgularını bir kez başlatır ve sonuçları iki görünümle paylaşır. `DashboardNetworkPreview` mantıksal ağın etkileşimli görünümüdür. `DashboardPanels` metrik, bulgu, protokol ve aktivite bileşenlerini içerir. Sıralama, oranlar, yerleşim ve ilişki seçimi `dashboardData` içindeki saf fonksiyonlarda test edilir.

TASK 04 kabuğu, koyu ve açık tema, TR/EN, Panel, MetricStrip, MetricItem, DataTable ve SlideOverDrawer yeniden kullanılır. [TASK 04’ün 1920×1080 panosunda](visual-review/task-04/1920x1080/dashboard-expanded.jpg) devreye alma ve telemetri grafikleri ilk ekrandaydı. [TASK 05’in 1920×1080 panosunda](visual-review/task-05/dashboard-1920x1080.jpg) harita, öncelikli bulgular, protokoller ve son gözlemler ilk ekranda yer alıyor.

## Veri ve kaynak semantiği

| Görünüm | Mevcut API ve hesap |
| --- | --- |
| Keşfedilen cihazlar | `GET /assets` toplam envanter sayacı. |
| İletişim ilişkileri ve protokol dağılımı | `GET /communications/graph` kapsamındaki ilişki satırları. Yüzdelerin paydası grafikteki tüm ilişkiler. Bilinmeyen ve tahmini protokoller ayrı gösterilir. Küçük gruplar gerektiğinde Diğer altında toplanır. Bağlantı var olan protokol filtresini kullanır. |
| Açık ve yüksek/kritik bulgular | `GET /risks` açık toplamı ve ayrı yüksek/kritik filtrelerinin toplamları. Öncelikli liste önem derecesi, puan, son görülme zamanı ve eşitlikte kayıt kimliğine göre sıralanır. Seçim mevcut bulgu ayrıntısını açar. |
| Sensör erişilebilirliği | `GET /sensors` içindeki bağlantı bilgisi. Veri kaynağı ve bağlantı durumu birbirinden bağımsızdır. |
| Son olaylar | Grafikteki son beş iletişim ilişkisinin `last_seen_at` zamanı. Saat istemcinin yerel saat diliminde görünür. Kaynak ve hedef cihaz ayrıntıları ile sensör, geçmiş, demo, karışık veya bilinmeyen provenans gösterilir. |
| Güvenlik duruşu | Mevcut `GET /risks/posture` ve What-If projeksiyonları. Boş, eski veya yetersiz kanıtta skor boştur. |

İletişim grafiğindeki gerçek cihaz ve ilişki kimlikleri kullanılır. Yakalama kaynağı veya cihaz markası çizimlerden çıkarılmaz. TASK 01 ve TASK 02’nin provenans ve tekrar teslim davranışı backend’de korunur. [TASK 01](TASK_01_DATA_INTEGRITY.md) · [TASK 02](TASK_02_RELIABLE_INGESTION.md)

## Harita ve illüstrasyonlar

Harita yapılandırılmış bölge adlarına göre gruplar. Sınıflandırılmamış cihazlar ve bölge atanmamış cihazlar kendi gruplarında görünür. En fazla dört grup ve grup başına üç cihaz gösterilir. Grup ve cihaz sıralaması kararlıdır. Kullanıcı gösterilen ve toplam cihaz sayılarını görebilir, Tam harita ile bütün grafiğe geçebilir. İşaretçi veya klavye odağı ilişkili yolları vurgular. Enter ile seçim yapılır ve mevcut cihaz çekmecesi açılabilir.

`IndustrialDevice` özgün, ölçeklenebilir SVG ile PLC, HMI, SCADA, endüstriyel anahtar, RTU, mühendislik iş istasyonu ve sınıflandırılmamış ekipmanı çizer. Ortak metal paleti ve ışık yönü kullanılır. Üç boyut 44, 78 ve 132 px genişliktedir. Gradyan kimlikleri her örnekte ayrıdır. RTU çizimi bileşen tarafından desteklenir. Mevcut varlık enum’u ayrı RTU türü göndermediği için gerçek haritada yalnızca API’nin verdiği sınıflar kullanılır. [21 çizimlik SVG paftası](visual-review/task-05/device-contact-sheet.svg)

## Korunan iş akışları

Ayrıntılı analiz altında devreye alma, demo PCAP analizi, cihaz ve üretici/katman grubu doğrulaması, akış ve protokol baseline onayı, oturum ve protokol özeti, duruş ve What-If, hızlı bulgu çözümü, tesis ve bölgeler, yetkiye bağlı denetim kayıtları ve filo konsolu erişilebilir. Envanter CSV ve PCAP yükleme girişleri başlıktadır. Yetkiler ve rotalar mevcut auth ve API sözleşmelerini kullanır.

## Doğrulama

- Vitest dört dosyada 27 test geçti. TASK 05 kapsamındaki 13 yeni test metrik, sıralama, başarısız istek, eksik veri, kaynak, SVG kimlikleri, topoloji ve korunan işlemleri kapsar.
- TypeScript ve Vite üretim derlemesi geçti. Mevcut Rolldown `use no memo` uyarısı görüldü. API veya şema koduna dokunulmadığı için backend paketi bu görevde tekrar çalıştırılmadı.
- İzole PostgreSQL’de demo, boş organizasyon ve geçmiş kaydı olan organizasyonla doğrulandı. 1366×768, 1536×864, 1920×1080 ve 2560×1600 masaüstü ile 390×844 görünümde belge ve ana kapsayıcı taşması görülmedi. Dar ekranda harita ve tablo gerektiğinde kendi bölgelerinde kayar.
- Klavyeyle cihaz seçimi ve ayrıntı çekmecesi, bulgu kanıt ayrıntısı, protokol filtresi, iki dil, iki tema ve dar menü tarayıcıda doğrulandı. Normal gezinmede konsol uyarısı veya hatası gözlenmedi. Görsel kontrolde saptanan dikey cihaz etiketi kırpılması giderildi.

## Görseller

| Görünüm | Dosya |
| --- | --- |
| Koyu pano | [1366×768](visual-review/task-05/dashboard-1366x768.jpg) · [1920×1080](visual-review/task-05/dashboard-1920x1080.jpg) · [2560×1600](visual-review/task-05/dashboard-2560x1600.jpg) |
| Menü ve tema | [Dar menü](visual-review/task-05/sidebar-collapsed.jpg) · [Açık tema](visual-review/task-05/light.jpg) |
| Dil | [İngilizce](visual-review/task-05/english.jpg) |
| Veri durumları | [Boş pano](visual-review/task-05/empty.jpg) · [Geçmiş kayıt](visual-review/task-05/historical.jpg) · [Çevrimdışı sensör](visual-review/task-05/offline-sensor.jpg) |
| Etkileşim | [Seçili cihaz](visual-review/task-05/selected-device.jpg) · [Açık ikincil analiz](visual-review/task-05/secondary-expanded.jpg) |

## Sınırlar ve TASK 06 önerileri

Yoğun mantıksal ilişkiler ortak çizgi bölümleri kullanabilir. Seçim ilgili bağlantıları ayırır. Son olaylar kayıtlı iletişim özetiyle sınırlıdır. Bulgular, gözlemler ve denetim kayıtları için ortak zaman çizelgesi istenirse olay zamanı ve alım zamanı ayrı taşınmalıdır. TASK 06’da tam harita için bu illüstrasyonların uygulanması, bağlantı yoğunluğunun yönetilmesi ve ekran okuyucu denetimi değerlendirilebilir.
