# FactoryGuard · TASK 07C Cihaz Envanteri ve Kanıtlar

[Yerel envanter önizlemesi](http://127.0.0.1:13013/assets) · [Ağ Haritası](http://127.0.0.1:13013/network)

## Uygulama

- Referanstaki tipografi, ince satır ayırıcıları, teknik adresler ve üç sütunlu kimlik düzeni uygulandı. Envanterdeki 58 px Graphite çizimleri, cihaz dosyasındaki 1024 px temsiller ve yerel SVG yedeği mevcut kütüphaneden geliyor. Dar genişlikte cihaz görseli sütuna sığacak şekilde küçülüyor. Teknik tablolar gerektiğinde kendi bölgelerinde kayıyor.
- Envanter tablosu cihaz türünü, alan düzeyinde tür teyidini ve envanter onayını ayrı gösteriyor. Mevcut CSV, JSON, hızlı inceleme, bölge görünümü ve toplu onay erişimi korundu. Model, gözlemlenen protokol ve tür teyidi filtreleri API’nin döndürdüğü aday sayfalar üzerinde, görünüm sayfalamasından önce uygulanıyor. Diğer filtreler mevcut API parametrelerini kullanıyor.
- Cihaz dosyasındaki Genel, Kanıtlar, İletişim, Bulgular ve Geçmiş sekmeleri klavyeden kullanılabiliyor. Kanıtlar ekranında değer, kaynak, durum ve kayıt zamanı ayrı sütunlarda. Eski sınıflandırıcının manuel doğrulama gerekçesi, envanter onayı olarak ayrıştırıldı. MAC üretici ipucu varsa mevcut sınıflandırma gerekçesinden gösteriliyor. Örnek görseldeki onaylar, isimler ve diğer kayıt değerleri uygulamaya yazılmadı.
- İlişkilerin ve oturumların sayıları ayrı tutuluyor. İletişim sekmesindeki bağlantılar haritada tam ilişki kimliğini açıyor. Bulgular mevcut motor sonuçlarını, teknik kanıtı ve bulgu ayrıntı bağlantısını kullanıyor. Geçmişte gözlemler, saklanan alan teyitleri ve yetkili hesap için mevcut denetim kayıtları yer alıyor. Teyit değişiklikleri, kayıtlı önceki ve sonraki durum üzerinden gösteriliyor.
- Ağ haritası incelemesinde envanter onayı ve tür teyidi sade metinle ayrıldı. Eski kırmızı noktalar cihazın `criticality` alanından geliyordu. Noktalar kaldırıldı, cihaz kritikliği erişilebilir düğüm adında ve inceleme panelinde korundu.

## Doğrulama

| Kontrol | Sonuç |
| --- | --- |
| Frontend `npm test` | 9 dosyada **82 test geçti** |
| `npm run typecheck` ve `npm run build` | Geçti. Rolldown mevcut `react-compiler-runtime` bağımlılığındaki `use no memo` yönergesi için uyardı |
| İzole backend pytest | **96 test geçti**. Starlette/httpx `TestClient` kullanımdan kaldırma uyarısı verdi |
| Sensör pytest | **52 test geçti** |
| Tarayıcı | 2560 × 1600, 1920 × 1080, 1366 × 768 ve 944 × 806 kontrol edildi. Belge ve ana kaydırma bölgesinde yatay taşma görülmedi. Dar envanter tablosu kendi bölgesinde yatay kayıyor |
| Dil, tema ve klavye | Türkçe ve İngilizce, açık ve koyu tema, sekmelerde ok tuşları ve Space ile satır seçimi doğrulandı |
| Demo verisi | IP, model, protokol ve tür teyidi birlikte filtrelendi. Eşleşmeyen arama boş durum gösterdi. Demodaki PLC için alan durumu Tahmin ve envanter durumu Onaylı olarak birlikte görüldü. Cihaz dosyasından bağlantı açıldığında harita tek ilişkiyi ve ilgili geçmiş satırını seçti |

Otomatik regresyonlar model/protokol/teyit filtreleri, eski ve demo kayıtları, eksik değerler, bilinmeyen görsel, rol bazlı işlem görünürlüğü, organizasyon ayrımı, sekme hareketi, boş ve başarısız sorgu ile teyit geçmişini kapsar. Mevcut Graphite SVG yedek testi de tam test paketinde çalıştı.

Denetim API’si varlık kimliğiyle filtrelemeyi desteklemediği için yönetici görünümü kuruluşun son 200 envanter düzenlemesi içinden cihazı eşleştiriyor. Daha eski denetim kayıtları, cihaz kimliğine bağlanamayan toplu işlemler ve kayıt altına alınmamış değişiklikler cihaz geçmişinden doğrulanamaz. Tarayıcı doğrulaması tek demo kuruluşu ve tek tarayıcı motoruyla yapıldı. Düzenleme formu açıldı, demo verisine değişiklik kaydedilmedi. CSV yükleme ve toplu onay bu tarayıcı oturumunda çalıştırılmadı.

## Ekran görüntüleri

1. [Koyu envanter](01-inventory-dark.jpg)
2. [Açık envanter](02-inventory-light.jpg)
3. [Filtrelenmiş envanter](03-inventory-filtered.jpg)
4. [Cihaz genel görünümü](04-device-general.jpg)
5. [Kanıtlar](05-device-evidence.jpg)
6. [İletişim](06-device-communications.jpg)
7. [Bulgular](07-device-findings.jpg)
8. [Geçmiş](08-device-history.jpg)
9. [Bilinmeyen cihaz](09-unknown-device.jpg)
10. [Cihaz düzenleme](10-device-edit.jpg)
11. [Dar envanter, 944 × 806](11-inventory-narrow.jpg)
12. [Ağ Haritası doğrulama görünümü](12-network-verification-corrected.jpg)

## Değişen dosyalar

- `frontend/src/pages/AssetsPage.tsx`, `AssetDetailPage.tsx`, `assets-workspace.css`
- `frontend/src/components/AssetDossier.tsx`, `assetRecords.ts`
- `frontend/src/pages/NetworkPage.tsx`, `frontend/src/components/network/NetworkInspection.tsx`, `PurdueFlowNodes.tsx`
- `frontend/src/__tests__/assetDossier.test.tsx`
- `docs/visual-review/task-07c/` içindeki rapor ve 12 ekran görüntüsü

API sözleşmeleri, veritabanı, sensör kodu, risk motoru, sınıflandırma, taksonomi ve Graphite görselleri korundu. TASK 07D’ye geçilmedi. Commit veya push yapılmadı.
