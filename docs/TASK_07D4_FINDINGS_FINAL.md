# TASK 07D.4 — Bulgular, analist rehberliği ve veri kapsamı

Çalışma [07D.1 denetimini](TASK_07D1_RISK_ENGINE_AUDIT.md), [07D.2A katalog bütünlüğünü](TASK_07D2A_DATA_INTEGRITY.md), [07D.2B kaynak ve baseline ayrımını](TASK_07D2B_BASELINE_AND_EVIDENCE.md), [07D.2C puan ve yaşam döngüsünü](TASK_07D2C_SCORING_AND_LIFECYCLE.md) ve [07D.3 inceleme ekranını](TASK_07D3_REVIEW.md) temel alır.

## Önceki ve sonraki davranış

| Önce | Sonra |
| --- | --- |
| Uzun başlıklarda IP adresi hem bulgu hem cihaz sütununda görünüyordu. | Kanıt alanlarına göre kısa Türkçe ve İngilizce başlıklar gösteriliyor. Uç adları ve IP’ler Cihaz / İletişim sütununda. Orijinal başlık, açıklama ve kanıt teknik sekmede ve JSON çıktısında korunuyor. |
| Satır eylemi ok simgesiydi ve başlıklar içeriği kaydırırken görünmüyordu. | İncele bağlantısı metinli. Daraltılmış tablo satırları, ayrı kaydırma alanı ve sabit sütun başlıkları var. |
| Ayrıntıda büyük başlık ve ayrı puan alanı vardı. | Masaüstünde en fazla 36 px başlık, kayıtlı son gözlem, kaynak, önem, puan ve yetkiye bağlı karar işlemleri aynı başlık bölümünde. Kritik kırmızı, yüksek amber, orta nötr ve düşük ikincil metin. Turuncu seçim ve gezinmede kullanılıyor. |
| Uçların ortasındaki genişlik ve port/protokol metni görsel olarak dağınıktı. | Mevcut Graphite cihazlar dengeli hizalandı. Ok kayıtlı yönü kullanıyor, protokol etiketi sunumda büyük harfli, port kayıttan okunuyor. Mevcut isimsiz cihaza “Adsız cihaz” etiketi veriliyor. Cihaz API’sinde karşılığı olmayan uçta mevcut kayıt bilgileri gösteriliyor. |
| Genel sekmede kayıtlı açıklama ve öneri birlikte görünüyordu. | Gözlem, önem gerekçesi ve analistin kontrol listesi ayrı bölümlerde. Sentetik demo kaydı açıkça etiketleniyor. |
| Bulgular tüm eşleşen sunucu sayfalarını indirerek filtreliyordu. | İlk istek yalnız 20 bulgu ve filtrelenmiş toplamı alıyor. Ayrı uç nokta protokol ve cihaz filtre seçeneklerini döndürüyor. İndirme, aynı sorgunun tamamını 200 kayıtlık partilerle alıyor. |

## Veri kapsamı

Desteklenen seçenekler `sensor` (operasyonel), `demo`, `historical` (geçmiş analiz), `unknown` ve `all`. İlk açılış sensör kapsamıdır. Geçerli açık URL kapsamı önceliklidir. Ortak kapsam tercihi etkin kuruluş içinde taşınır ve ilgili URL’ye yazılır. Kuruluş değiştirme aksiyonu sayfa seçimini ve kapsamı temizler. İstek ve önbellek anahtarları kuruluşu ve ilgili kapsamı taşır.

| Sayfa | Kapsama bağlanan veriler | Ayrı kapsamı olan alan |
| --- | --- | --- |
| Genel Bakış | Envanter, ilişkiler, protokol dağılımı, güncel hareket, aktif/öncelikli bulgular ve CSV. | Güvenlik duruşu operasyonel sensör verisinden hesaplanır. Sensör erişilebilirliği kuruluş sensör kaydından gelir. |
| Cihazlar | Envanter sorgusu, kapsamlı toplam, CSV ve cihaz dosyası bağlantıları. | Envanter sahipliği ve alan teyidi cihaz kaydının özellikleridir. Cihaz kaynak filtresi sunucunun gözlem ve envanter kapsamını kullanır. |
| Ağ Haritası | Harita, ilişkiler, ilişkili bulgular ve kapsamlı baseline işlemleri. | Mevcut politika önizlemesi operasyonel kapsamı kullanır. |
| Bulgular | Durum, arama, protokol, cihaz, kural, önem, UTC tarih aralığı, sıralama, toplam, sayfa ve JSON. | Kimliğe göre açılan tekil bulgu kaynak etiketini kendi kaydından okur. Geri dönüş liste kapsamını korur. |
| Raporlar | Özet, envanter çıktısı, risk çıktısı ve CEF dışa aktarma. | Tesis/kuruluş sensör sayacı erişilebilirliği gösterir. Kaynak seçimi sensörün çevrimiçi durumunu değiştirmez. |
| Uygulama çubuğu | Kuruluşun kaynak özeti ayrı etiketli. | Operasyonel bildirimler yalnız sensör kapsamındaki ilk altı kaydı ve toplamı alır. |

Demo geçişi yalnız ilgili demo sorgusu başarıyla sonuçlanıp veri olduğunu gösterdiğinde sunulur. Bulgular için aktif demo bulgusu, Ağ Haritası için demo ilişkisi, envanter ve rapor geçişi için demo cihazı aranır. API hatası, boş operasyonel kapsam, yükleme ve sensör bağlantı durumu ayrı gösterilir.

## Kural bazlı analist rehberliği

| Kural | Gözlem dayanağı | Analistin inceleyeceği veri |
| --- | --- | --- |
| 001 | Envanter onayı bekleyen kayıtlı cihaz kimliği. | Sorumlu ekip ve yetkili envanter kaynağı. |
| 002 | Gözlenen protokoller ve tür/üretici teyidi alanları. | Tür, üretici, model ve firmware için ayrı kaynaklar. |
| 003 | Kalıcı iletişim kaydındaki baseline durumu veya kayıtlı Modbus işlev etiketi. | Akışın işletme amacı, baseline kararı ve bakım kayıtları. |
| 004 | Yönetim portu etiketi, genel IP göstergesi ve varsa kayıtlı uçlar, port ve oturum sayısı. | Kaynak sorumlusu, planlı erişim ve erişim politikası. |
| 005 | Yerel katalog girdisi ve saklanan ürün/sürüm teyitleri. | Katalog kapsamı, alan teyitleri ve ilgili bakım kaydı. |
| 006 | Cihaz ve pasif sensör gözlem zamanları ile kayıtlı gün farkı. | Sensör kapsaması, erişilebilirlik ve beklenen çalışma aralığı. |
| 007 | Kayıtlı uçlar ve akış kanıtı. | Purdue katmanı, kayıtlı bölgeler ve segment tasarımı. |
| 008 | Gerçek gözlemden ayrı port ipucu ve kayıtlı servis etiketi. | Gerçek servis ve mevcut iletişim koruması. |
| 009 | Pasif ayrıştırıcının sakladığı kontrol işlev etiketi. | Kayıtlı yön, zaman ve operatör/bakım kaydı. |

Şablonlar iki dilde deterministiktir. Eksik alanlar doldurulmaz. Port ipucu doğrulanmış protokole, baseline eksikliği yetkisiz erişime, katalog eşleşmesi sömürüye çevrilmez. Otomatik müdahale önerisi veya harici yapay zekâ çağrısı kullanılmadı.

## API ve performans

`GET /risks` önceki parametreleri ve sıralama önceliğini korur. İsteğe bağlı protokol, cihaz/iletişim ucu, metin, üst tarih sınırı, sıralama yönü ve başlık dili eklendi. `before` hariç üst sınırdır. Arayüz seçilen son UTC gününü dahil etmek için sonraki gece yarısını gönderir. Sıralama eşitliklerinde gözlem zamanı ve benzersiz bulgu kimliği kullanılır. Geriye uyumlu `asset_id` yalnız bulgunun bağlı cihazını süzmeye devam eder. `device` iki ucu da kapsayabilir.

İzole PostgreSQL 16 üzerinde tek kuruluşta 1.000 operasyonel sentetik bulgu, başka kaynaklardan ek kayıtlar ve ikinci kuruluş verisi kullanıldı. Ölçüm test istemcisi, yetki denetimi, SQL ve yanıt serileştirmesini içerir. Tam test paketindeki her senaryoda 12 sıcak istek, sayfa boyutu 20. Eşzamanlı derleme ve tarayıcı çalışmasına denk gelen ayrı koşuda medyanlar 103,1 ve 172,1 ms idi.

| Senaryo | Eşleşen toplam | Medyan | En yüksek |
| --- | ---: | ---: | ---: |
| Operasyonel liste | 1.000 | 47,6 ms | 57,1 ms |
| Kapsam, protokol, cihaz, tarih, metin ve başlık sıralaması | 500 | 99,4 ms | 122,7 ms |

## Doğrulama

- Backend 108, frontend 97 ve sensör 52 test geçti. Typecheck ve üretim derlemesi başarılı. Mevcut Starlette/TestClient ve Rolldown modül direktifi uyarıları sürdü.
- Edge tarayıcı oturumu izole demoda çalıştırıldı. Liste ve ayrıntı 2560×1600, 1920×1080, 1536×864, 1366×768 ve 944×806 boyutlarında kontrol edildi. Türkçe koyu tema ve İngilizce açık tema, RDP ve Modbus ayrıntısı, tek cihaz görünümü, puanlama, kayıtlı geçmiş, boş durum, sayfalar arası kapsam ve filtreli JSON doğrulandı.
- 16 JPEG [görsel inceleme dizininde](visual-review/task-07d4/). Akış tek [MP4 ekran kaydında](visual-review/task-07d4/07d4-inceleme.mp4). [Yerel önizleme](http://127.0.0.1:3119/risks?scope=demo) izole demo verisine bağlıdır.

## Dosyalar

- Backend sunumu ve sorgu katmanı `backend/app/modules/risk_engine/{presentation,router}.py`. 1.000 bulguluk regresyon `backend/tests/test_findings_workspace.py`.
- Ortak kapsam, boş durum ve istek iptali `frontend/src/hooks/useEvidenceScope.tsx`, `frontend/src/components/OperationalEmpty.tsx`, `frontend/src/layouts/AppLayout.tsx`, `frontend/src/services/api.ts`.
- Bulgular arayüzü `frontend/src/pages/{RisksPage,FindingTools}.tsx`, `frontend/src/pages/findingGuidance.ts`, `frontend/src/pages/findings-workspace.css`, `frontend/src/types/api.ts`.
- Kapsam entegrasyonu `frontend/src/pages/{DashboardPage,AssetsPage,NetworkPage,ReportsPage}.tsx` ve `frontend/src/components/dashboard/DashboardSecondaryAnalysis.tsx`.
- Ön yüz regresyonları `frontend/src/__tests__/{findingsWorkspace,assetDossier,dashboard}.test.tsx`.

## Bilinen sınırlar

- Metin araması mevcut PostgreSQL alanlarında çalışır. Bu aşamada arama dizini veya şema değişikliği eklenmedi. 1.000 kayıt ölçümü saha yükü, eşzamanlılık veya ağ gecikmesi garantisi vermez.
- JSON dışa aktarma mevcut sorgunun tüm sayfalarını tarar ve tarama sırasında değişen kayıtlar için anlık görüntü garantisi vermez. Kullanıcı kuruluş değiştirirse devam eden istemci isteği iptal edilir.
- Kanal yönü için kayıtlı ilişki kimliği ve uç kanıtı gerekir. Cihaz kaydı artık yoksa grafik kimlik tahmini yapılmaz. Backend’den gelen orijinal açıklama ve audit notları kaynak dilinde kalır.
- Kural ağırlıkları, eşikler, sınıflandırma ve kanıt politikaları korunmuştur. Uygulama veritabanında test, seed veya bakım çalıştırılmadı. Commit veya push yapılmadı.
