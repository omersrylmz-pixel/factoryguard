# TASK 07D.3 — Bulgular ve risk inceleme merkezi

Bulgular ekranı Swiss Industrial tasarım değişkenleriyle yeniden düzenlendi. Sonuç tablosu, satır içi hızlı inceleme ve tam genişlikte ayrıntı aynı bulgu kimliği üzerinden çalışıyor. Referans görseller yerleşim için kullanıldı. Ekran görüntüleri izole PostgreSQL ortamında mevcut `seed-demo` komutunun ürettiği kayıtlarla alındı.

## Önceki çalışmalarla uyum

- [07D.1 risk denetimi](TASK_07D1_RISK_ENGINE_AUDIT.md) gözlem, kural değerlendirmesi ve kullanıcı kararının ayrı gösterilmesine temel oluşturdu.
- [07D.2A katalog bütünlüğü](TASK_07D2A_DATA_INTEGRITY.md) kapsamında geçmiş geçersiz katalog eşleşmeleri ve alan teyidi olmayan kayıtlar ayrıntıda kendi kanıt durumlarıyla gösteriliyor.
- [07D.2B baseline ve kanıt](TASK_07D2B_BASELINE_AND_EVIDENCE.md) kapsamında varsayılan kaynak operasyonel sensör. Demo, geçmiş analiz, kaynağı belirsiz ve tüm kaynaklar ayrı filtre seçenekleri. Teknik sekme değerlendirme anındaki baseline kaydını ve politika değerlendirmesini ayrı alanlarda gösteriyor.
- [07D.2C puanlama ve yaşam döngüsü](TASK_07D2C_SCORING_AND_LIFECYCLE.md) kapsamında sayı, bileşen, girdi, model sürümü ve zaman kaydedilen API verisinden geliyor. Karar geçmişi mevcut audit uç noktasından, en yeni olaydan başlayarak sayfalı gösteriliyor.

## Kullanıcı akışı

| Görünüm | Davranış |
| --- | --- |
| Bulgular | Seçili kapsam ve filtrelere uyan bulgu sayısı, durum, önem, kural, cihaz, protokol, arama ve UTC tarih aralığı. Önem, başlık, puan, durum ve gözlem zamanı sıralanabilir. Liste 20 satırlık sayfalara ayrılır. |
| Hızlı inceleme | Aynı anda tek satır açılır. Teknik bilgiler, kayıtlı puan bileşenleri ve son kullanıcı kararı gösterilir. Enter açar, Escape kapatır ve odağı satır düğmesine döndürür. |
| Ayrıntı | Mevcut `/risks?id=…` bağlantısı çalışır. Liste filtresi, sayfası ve açılmış satır URL’de saklanır. Ayrıntıdan dönüşte kaydırma konumu kuruluş bazında geri yüklenir. |
| Graphite | Kayıtlı iletişim kimliği ve yönlü uçlar varsa gerçek uç bilgileri ve bağlantı gösterilir. Tek cihazlı kayıtta tek temsili görsel kullanılır. Ağ Haritası bağlantısı iletişim kimliği ve kaynak kapsamını taşır. |
| Sekmeler | Genel, Teknik kanıt, Puanlama ve Karar geçmişi ayrı ayrı açılabilir. Teknik JSON orijinal kanıt değerlerini korur. Sekmeler ok tuşları, Home ve End ile erişilebilir. |
| İşlemler | Mevcut rol denetimi tekil ve toplu kararlar, not, yerel CVE işlemleri ve risk değerlendirmesinde uygulanır. JSON dışa aktarma süzülmüş bulguları içerir. Kural kataloğu, MITRE eşlemeleri ve CVE kataloğu Gelişmiş işlemler altında bulunur. |

## Doğrulama

| Kontrol | Sonuç |
| --- | --- |
| Backend | 107 geçti. İzole PostgreSQL 16. Mevcut Starlette/TestClient kullanımdan kaldırma uyarısı. |
| Sensör | 52 geçti. |
| Frontend | 94 geçti. Sekiz yeni Bulgular regresyonu eklendi ve önceki puan/denetim testi ilgili ayrıntı sekmelerine taşındı. |
| Typecheck | `npm run typecheck` başarılı. |
| Production build | `npm run build` başarılı. React Compiler Runtime modül direktifi için Rolldown uyarısı. |
| Microsoft Edge | Liste ve ayrıntı 2560×1600, 1920×1080, 1536×864, 1366×768 ve 944×806 boyutlarında test edildi. Sayfa ve çalışma alanı yatay taşma göstermedi. Koyu ve açık tema, Türkçe ve İngilizce, arama, Enter/Escape, sekme klavyesi, listeye dönüş, akış kimliği, tek cihaz, kullanıcı notunun denetim geçmişine yazılması ve JSON indirme kontrol edildi. |

İzole demo listesinde 12 aktif kayıt vardı. Görsel incelemedeki HMI → PLC bulgusu API’den 52/100, hedef port 502 ve 264 oturum olarak geldi.

Yerel önizleme [http://127.0.0.1:3118/risks?scope=demo](http://127.0.0.1:3118/risks?scope=demo). Bu adres izole inceleme sunucusuna bağlıdır. Belirli bir kuruluşun operasyonel verilerinin yer aldığı bir sunucu kullanılmadı.

## Bilinen sınırlar

- API protokol ve serbest metin araması, bitiş tarihi veya isteğe bağlı sıralama sunmuyor. Bu işlemler mevcut sunucu sayfaları birleştirilerek istemcide uygulanıyor. Her istek en fazla 200 kayıt alıyor. Büyük kapsamlar daha fazla sayfa isteği gerektiriyor. Sunucudaki veriler okuma sırasında değişirse offset sayfaları anlık bir görüntü garantisi vermez.
- Cihaz seçenekleri mevcut kapsam ve sunucu filtreleriyle dönen bulgulara dayanır. Akış kanıtı bir uç için isim saklamamışsa kayıtlı IP gösterilir. Ayrıntı görünümünde varsa cihaz adı ve temsili görsel aynı kuruluşun cihaz API’sinden okunur.
- Geçmiş kayıt model girdilerini, katkıları veya karar olaylarını saklamadıysa ilgili alan `—` ile görünür. Teknik JSON saklanan kaydı içerir. İngilizce arayüz etiketleri çevrilidir. Backend’den gelen bulgu başlığı, kanıt ve not metinleri kaynak dilinde kalır.
- Ağ Haritası bağlantısı kayıt kimliğini kullanır. Akış kapsam dışına çıkmış veya artık bulunamıyorsa benzer bir bağlantı seçilmez.

## Dosyalar

| Dosya | Değişiklik |
| --- | --- |
| `frontend/src/pages/RisksPage.tsx` | Liste, ayrıntı, URL durumu, kanıt, Graphite ve karar işlemleri. |
| `frontend/src/pages/findings-workspace.css` | Swiss Industrial çalışma alanı ve responsive yerleşim. |
| `frontend/src/pages/FindingTools.tsx` | Kural, MITRE, CVE ve değerlendirme araçlarının ikincil konumu. |
| `frontend/src/pages/riskLabels.ts` | Mevcut durum ve kural etiketleri, katalog yükleme durumu. |
| `frontend/src/__tests__/findingsWorkspace.test.tsx` | Sekiz regresyon. |
| `frontend/src/__tests__/dataIntegrity.test.tsx` | 07D.2A ve 07D.2C sunum kontrollerinin yeni giriş noktalarına uyarlanması. |
| `docs/visual-review/task-07d3/` | Gerçek tarayıcıdan alınan 12 JPEG. |

Backend, şema, risk ağırlıkları, eşikler, baseline ve sensör kodu bu görevde değiştirilmedi. Mevcut uygulama veritabanına bakım veya test çalıştırılmadı. Commit ve push yapılmadı.
