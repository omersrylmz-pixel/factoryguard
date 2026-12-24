# TASK 06B · FactoryGuard Ağ Haritası

Yerel önizleme [FactoryGuard Ağ Haritası](http://127.0.0.1:13005/network). Standart demo organizasyonunda harita beş cihaz ve beş kayıtlı iletişim ilişkisi gösteriyor. Küçük ve büyük ağ ekranları, yerel önizleme veritabanındaki ayrı sentetik test organizasyonlarından alındı.

## Mimari

| Dosya | Sorumluluk |
| --- | --- |
| [NetworkPage.tsx](../frontend/src/pages/NetworkPage.tsx) | Sorgular, filtreler, seçim durumu, araç çubuğu ve gelişmiş işlemler |
| [NetworkCanvas.tsx](../frontend/src/components/network/NetworkCanvas.tsx) | React Flow, tuval ölçüleri, kamera, tam ekran ve yakınlaştırma denetimleri |
| [networkLayout.ts](../frontend/src/components/network/networkLayout.ts) | Saf filtreleme, ilişki vurguları, konum hesaplama ve ilk görünüm |
| [PurdueFlowNodes.tsx](../frontend/src/components/network/PurdueFlowNodes.tsx) | Katmanlar, cihaz kartları ve yönlü iletişim çizgileri |
| [NetworkInspection.tsx](../frontend/src/components/network/NetworkInspection.tsx) | Mevcut çekmece yapısında cihaz ve ilişki ayrıntıları |
| [index.css](../frontend/src/index.css) | React Flow kaynak bağlantısını görünür bırakan ortak stil |
| [networkLayout.test.tsx](../frontend/src/__tests__/networkLayout.test.tsx) | Yerleşim, filtreleme, seçim ve çekmece regresyonları |

TASK 04 tasarım değişkenleri lacivert yüzeyi, noktalı ızgarayı, turkuaz seçimi ve açık temayı belirler. Kartlar TASK 06A kütüphanesinin 256 px WebP sürümünü, cihaz çekmecesi 512 px sürümünü kullanır. Görsel eşleşmesi cihaz sınıflandırmasına ve mevcut kanıta dayanır. Dosya yüklenemezse ortak cihaz görseli bileşeni SVG yedeğini gösterir.

## Yerleşim ve kamera

- Purdue görünümü, bilinen varlık tiplerinden L1, L2 veya L3 grubunu çıkarır. Boş gruplar atlanır. Yeterli sınıflandırması olmayan cihazlar ayrı bir grupta kalır. Satırlar 240 × 108 piksel kartlar ve kullanılabilir tuval genişliğiyle hesaplanır. Kısa satırlar kendi grubunda ortalanır.
- Merkez düğüm, en çok yönlü ilişkiye sahip cihazı merkeze alır ve eşitlikte sabit cihaz kimliğini kullanır. Halka ve merkez düğüm görünümü, kartların köşegeninden geniş güvenli aralıklarla eşmerkezli halkalar oluşturur.
- Oluşturulan koordinatlar cihaz kimliğiyle kararlıdır. Normal yenileme, kullanılan yakınlaştırmayı ve kaydırmayı korur. Yerleşim veya veri kapsamı değiştiğinde ilk görünüm yeniden hesaplanır. `ResizeObserver` tuval ölçüsünü izler. Masaüstünde cihaz çekmecesi seçilen kart sağ kenarın arkasında kalacaksa kamerayı yalnızca yatayda kaydırır.
- Yönlü çizgiler kaynak ve hedef uçlarını gösterir. Purdue görünümünde yukarı çıkan veya satır atlayan çizgiler için kartların kenarındaki koridor kullanılır. Protokol etiketi işaret edilen veya seçilen ilişkide görünür. Çok yoğun ağlarda bazı çizgiler aynı koridoru paylaşabilir.
- Küçük ağ, görünüm kutusuna 100% yakınlaştırmaya kadar sığdırılır. Yoğun ağda ilk açılış %62 alt sınırını kullanır. Diğer satırlara kaydırarak ulaşılabilir. **Görünüme sığdır** tüm ağı inceleme ölçeğine çeker, yakınlaştırma ve arama ise tek bir bölgeyi incelemeyi kolaylaştırır. Minimap eklenmedi. Tam ekran uygulama içinde tüm tarayıcı görüntü alanını kaplar.

## Veri, filtreler ve işlemler

Mevcut `/network` rotası, `?protocol=…` bağlantıları, organizasyon ve tesis kapsamı, ilişki tablosu, topoloji JSON çıktısı, conduit güvenlik duvarı kural önizlemesi ve baseline onay akışları kullanılır. Onay eylemleri mevcut düzenleme yetkisine bağlıdır. Sunucu uç noktalarını veya erişim kurallarını değiştiren bir kod değişikliği yapılmadı.

Tesis seçimi sunucu sorgusunu daraltır. Protokol filtresi mevcut protokol varyantlarını korur. Arama, eşleşen cihazlarla bağlı iletişimin karşı uçlarını birlikte gösterebilir. Çizilemeyen bir uç varsa kayıt ilişki listesinde ve sayaçta kalır. Harita pasif olarak gözlenen mantıksal iletişimleri gösterir. Cihaz ve ilişki çekmeceleri mevcut kayıtları kullanır ve eksik alanları `—` ile gösterir. Çekmeceler Escape ile kapanır. Cihaz ve ilişki Enter ile açılabilir.

## Doğrulama

- Tam Vitest çalıştırması 6 dosyada 45 başarılı test verdi. Bu görevin 12 testi; boş ve sınıflandırılmamış grupları, 1/5/20/50/100 cihazda çakışmayı, üç yerleşimi, kararlı koordinatları, filtreleri, eksik uçları, başlangıç kamerasını, seçimleri ve iki dilde eksik metadata gösterimini kapsadı. Ortak görsel testleri korundu.
- `npm run typecheck` ve `npm run build` başarılı. Vite, `react-compiler-runtime` içindeki `use no memo` yönergesi için mevcut paketleme uyarısını gösterdi.
- Tarayıcıda cihaz ve ilişki çekmeceleri, tesis ve protokol filtreleri, IP araması, üç yerleşim, iki dil, iki tema, tam ekran, daraltılmış kenar çubuğu ve organizasyon geçişi kontrol edildi. Normal yenilemede %120 kamera dönüşümü aynı kaldı. Son tarayıcı kontrolünde hata veya uyarı görülmedi.
- Yerleşim ve filtre hesapları veri veya tuval boyutu değiştiğinde çalışır. Cihaz ayrıntıları seçim üzerine sorgulanır. Çizgilerde sürekli animasyon yoktur. 100 cihaz ve 100 ilişki, tarayıcıda sentetik veriyle açıldı. Kare hızı ve 100 cihaz üzerindeki ağların performansı ölçülmedi.

| Tarayıcı penceresi | Grafik alanı | Yatay taşma |
| --- | --- | --- |
| 2560 × 1600 | 1726 × 1326 | Yok |
| 1920 × 1080 | 1614 × 806 | Yok |
| 1536 × 864 | 1233 × 590 | Yok |
| 1366 × 768 | 1069 × 494 | Yok |
| 1366 × 768, daraltılmış kenar çubuğu | 1234 × 494 | Yok |
| 1024 × 768 | 741 × 494 | Yok |
| 944 × 806 | 904 × 532 | Yok |

## Tarayıcı görüntüleri

| Senaryo | Görüntü |
| --- | --- |
| Varsayılan ağ | [default.jpg](visual-review/task-06b/default.jpg) |
| Seçili PLC | [selected-plc.jpg](visual-review/task-06b/selected-plc.jpg) |
| Cihaz ayrıntısı | [device-drawer.jpg](visual-review/task-06b/device-drawer.jpg) |
| Seçili iletişim | [selected-connection.jpg](visual-review/task-06b/selected-connection.jpg) |
| MODBUS filtresi | [protocol-filter.jpg](visual-review/task-06b/protocol-filter.jpg) |
| Tam ekran | [fullscreen.jpg](visual-review/task-06b/fullscreen.jpg) |
| Açık tema | [light.jpg](visual-review/task-06b/light.jpg) |
| 2 cihaz ve 1 ilişki | [small.jpg](visual-review/task-06b/small.jpg) |
| 100 cihaz ve 100 ilişki | [large.jpg](visual-review/task-06b/large.jpg) |
| 944 × 806 pencere | [narrow-944x806.jpg](visual-review/task-06b/narrow-944x806.jpg) |

Görsel karşılaştırma, önceki genel bakış referansı ve TASK 06B’nin yazılı ölçütleri üzerinden yapıldı. Göreve özel ayrı ağ haritası görseli çalışma alanına ulaşmadı.
