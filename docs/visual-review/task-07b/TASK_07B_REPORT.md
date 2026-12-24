# FactoryGuard · TASK 07B İnceleme Raporu

[Yerel Ağ Haritası önizlemesi](http://127.0.0.1:13011/network) · [Genel Bakış](http://127.0.0.1:13011/)

## Uygulama

- Ağ Haritası dört bölüme ayrıldı. Geniş ekranda inceleme açıkken cihaz listesi, React Flow haritası ve inceleme paneli yaklaşık %18/%57/%25 alan kullanıyor. İnceleme kapanınca harita kalan alanı alıyor. Cihaz listesi ve iletişim geçmişi daraltılabiliyor. 944 px’de liste üstten açılıyor ve inceleme haritayı örtmeden sağa yerleşiyor.
- Mevcut Graphite görselleri çerçevesiz düğümlerde, listede ve inceleme panelinde kullanılıyor. Noktalı teknik zemin, ince ayırıcılar, monospace adresler, açık ve koyu tema ve seçim için turuncu vurgu uygulandı. Görsel kontrolde SCADA altındaki okların uçları ayrıldı. Küçük ağlarda inceleme açılınca kamera tüm düğümleri görünür tutuyor. Büyük ağlarda seçilen kayıt odağa alınıyor.
- Cihaz, bağlantı ve tablo seçimi ortak kayıt kimliğinden çalışıyor. Bağlantı seçiminde tek yönlü ok ile tek tablo satırı vurgulanıyor. Enter seçim yapıyor. Escape önce seçimi, seçim kapalıysa tam ekranı temizliyor. Organizasyon değişikliğinde çalışma alanı yeniden açılıyor ve sorgular organizasyon kimliğine göre ayrılıyor.
- Bağlantı incelemesi kayıtlı uçları, protokolü ve kanıt düzeyini, hedef portu, ilk ve son gözlemi, varsa oturum sayısını, veri kaynağını ve baseline durumunu gösteriyor. İlgili bulgular kayıt kimliği veya aynı kapsamdaki tekil yönlü uç, protokol ve hedef portla eşleştiriliyor. Eksik alanlar — ile gösteriliyor. Cihaz incelemesi envanter ayrıntılarını ve gözlem kaynağını mevcut API’den okuyor.
- Genel Bakış’ta Adsız cihazın yatay bağlantı ucu çizimin gerçek genişliğine göre hesaplanıyor. Sensör özeti “0/1 çevrimiçi” ile çevrimdışı durumunu birlikte gösteriyor. Boş envanter, beklenen sorgu, başarısız sorgu ve bilinmeyen erişilebilirlik ayrı durumlar olarak kalıyor.

## Doğrulama

| Kontrol | Sonuç |
| --- | --- |
| Frontend `npm test` | **74 test geçti** · 8 dosya |
| Frontend `npm run typecheck` | Geçti |
| Frontend `npm run build` | Geçti · Rolldown, mevcut `react-compiler-runtime` paketindeki `use no memo` yönergesi için uyardı |
| Backend pytest | **96 test geçti** · Geçici PostgreSQL · Starlette/httpx `TestClient` kullanımdan kaldırma uyarısı |
| Sensör pytest | **52 test geçti** |
| Tarayıcı boyutları | 2560 × 1600, 1920 × 1080, 1366 × 768 ve 944 × 806. Açık ve koyu temalarda yatay sayfa taşması görülmedi |
| Türkçe ve İngilizce | Başlıklar, yerleşim seçenekleri ve teknik tablo etiketleri doğrulandı |
| Tarayıcı etkileşimleri | PLC seçimi listeden ve haritadan eşleşti. RDP tablodan seçildiğinde Adsız cihaz → Merkezi SCADA yönü, hedef port 3389, Demo verisi ve eşleşen mevcut bulgu görüldü. Escape seçimi temizledi |
| Diğer işlevler | Dört yerleşim, IP arama, boş arama sonucu, RDP filtresi, tesis seçenekleri, tam ekran ve conduit önizlemesi açıldı. JSON ve baseline işlemlerinin yetkili hesapta erişilebilir olduğu doğrulandı |
| Sentetik ağlar | 5, 20, 50 ve 100 cihaz için yerleşim sınırları otomatik test edildi. Tarayıcıda ayrı yerel veri sağlayıcısıyla 100 cihaz ve 99 ilişki görüntülendi. Bu kayıtlar uygulama veritabanına yazılmadı |

Tarayıcı doğrulaması yerel demo ve sentetik önizleme ile yapıldı. Canlı saha trafiği, gerçek PCAP yükleme ve birden fazla gerçek kuruluş arasında geçiş tarayıcıda denenmedi. Kuruluş değişiminde çalışma alanının sıfırlanması ve paralel/ters yönlü ilişkiler otomatik testlerle denetlendi. Baseline onay düğmesine tarayıcıda basılmadı. Yoğun ağ genel görünümünde IP etiketleri yakınlaştırıldığında okunur. Geniş inceleme panelinde ve dar ekranda ayrıntılar kendi bölgelerinde kaydırılabilir.

## Ekran görüntüleri

1. [Varsayılan Ağ Haritası](01-network-default-1920x1080.jpg)
2. [Seçili PLC](02-network-plc-1920x1080.jpg)
3. [Seçili RDP ilişkisi](03-network-rdp-1920x1080.jpg)
4. [Açık tema](04-network-light-1920x1080.jpg)
5. [Dar ekran, 944 × 806](05-network-narrow-944x806.jpg)
6. [100 cihazlı sentetik ağ, 2560 × 1600](06-network-synthetic-100-2560x1600.jpg)
7. [Tam ekran](07-network-fullscreen-1920x1080.jpg)
8. [Düzeltilmiş Genel Bakış](08-overview-corrected-1920x1080.jpg)

## Değişen dosyalar

- `frontend/src/pages/NetworkPage.tsx`, `frontend/src/pages/network-workspace.css`
- `frontend/src/components/network/NetworkCanvas.tsx`, `NetworkInspection.tsx`, `NetworkPanels.tsx`, `PurdueFlowNodes.tsx`, `networkLayout.ts`
- `frontend/src/components/dashboard/DashboardPanels.tsx`, `dashboardLayout.ts`
- `frontend/src/__tests__/networkLayout.test.tsx`
- `docs/visual-review/task-07b/` altında bu rapor ve sekiz ekran görüntüsü

API sözleşmesi, veritabanı, sensör, risk motoru, sınıflandırma, Graphite dosyaları ve mevcut baseline mekanizması korundu. TASK 07C’ye geçilmedi. Commit veya push yapılmadı.
