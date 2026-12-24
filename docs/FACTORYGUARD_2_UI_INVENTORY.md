# FactoryGuard 2.0 — TASK 04 öncesi arayüz envanteri

15 Aralık 2026 · TASK 03 görsel ve işlevsel referansı. Ölçüm, regresyon ve Git planı [mühendislik temelinde](TASK_03_STABILITY_BASELINE.md).

## Mimari ve mevcut görsel sistem

- React, TypeScript, Vite ve React Router. `App.tsx` dokuz ekranı lazy route’lar olarak yükler. `AppLayout.tsx` korumalı rotalar için menü, üst çubuk, hızlı arama, sensör özeti ve açık bulgu bildirimi sunar. Auth modeli `hooks/useAuth.tsx` içinde kalır.
- TanStack Query sorgu, mutasyon, geçersizleştirme ve yenilemeyi yönetir. `services/api.ts` ortak `/api/v1` istemcisi, token yenileme, ağ/HTTP hataları, indirme ve akışlı yükleme katmanıdır. İş verisi ve kaynak türleri `types/api.ts` içinde tiplenir. Yeniden tasarımda sorgu anahtarları, filtreler, durum kodları, roller ve mutasyon sonrası yenileme korunmalı.
- Tailwind 4, Vite eklentisiyle ve `index.css` içindeki `@import "tailwindcss"` / `@custom-variant dark` ile yapılandırılır. Başlıca koyu renkler `#09090B` zemin, `#111113` kart ve `#18181B` ikincil yüzeydir. Açık zeminde `#F4F4F5`, beyaz kart ve zinc renkleri kullanılır. Mavi ile cyan vurgu, emerald/amber/rose durum renkleridir. Renkler, köşe yarıçapları ve kenarlıklar yardımcı sınıf, doğrudan hex ve küresel tema geçersiz kılmaları arasında dağılmıştır.
- Yazı tipleri Plus Jakarta Sans (metin), Space Grotesk (başlık) ve JetBrains Mono (sayı ve teknik değer). `index.html` Google Fonts bağlantıları tanımlar. CSS yerel sistem yazı tipi alternatiflerini içerir. `LangProvider` TR/EN ve açık/koyu tercihlerini `localStorage` üzerinden korur. `html.dark` tema girişidir.
- İkonlarda `lucide-react`, satır içi SVG ve `deviceVisuals` temsilleri birlikte kullanılır. Grafikler ağırlıklı olarak sayfaya gömülü SVG/CSS, `SpanTelemetryOscilloscope` ve `telemetryWaveform` ile üretilir. Ayrı bir genel grafik paketi yoktur. `NetworkPage`, `@xyflow/react` ile Purdue düğümleri ve kenarları, filtreleme, yakınlaştırma, odak ve ayrıntı davranışları kurar. `components/network/PurdueFlowNodes.tsx` haritanın özel düğümlerini içerir.
- `reactBits.tsx`, GSAP tabanlı `CountUp`, `StaggerStage`, `DecryptedText`, `SpotlightCard` ve `InteractiveDotGrid` sunar. Bazı etkileşimler Tailwind geçişleri ve CSS animasyonlarıyla yürür. Uygulama genelinde hareket azaltma tercihi ortak bir katmandan yönetilmiyor.

## Sayfalar ve API bağımlılıkları

Yollar `/api/v1` önekiyle çağrılır. `:id`, ilgili kaydın kimliğidir. İndirmeler GET, akışlı dosya analizi POST kullanır.

| Rota / bileşen | İşlev ve API sözleşmesi |
| --- | --- |
| `/login` · `LoginPage` | Giriş, TOTP, oturum ve dil/tema. POST `/auth/login`, `/auth/refresh`, `/auth/logout`; GET `/auth/me`. |
| `/` · `DashboardPage` | Tesis, envanter, duruş, protokol, denetim ve filo özeti. GET `/sites`, `/zones`, `/sensors`, `/assets`, `/assets/:id`, `/risks`, `/risks/posture`, `/communications/graph`, `/audit-logs`, `/organizations/:id/fleet-overview`, `/reports/inventory?format=csv`. POST `/assets/bulk-verify`, `/communications/approve-all-baseline`, `/communications/:id/approve-baseline`, `/risks/bulk-status`, `/sensors/:id/analyze-upload`; PATCH `/risks/:id/status`. |
| `/assets` · `AssetsPage` | Filtrelenebilir envanter, ayrıntı çekmecesi, CSV ve toplu doğrulama. GET `/sites`, `/zones`, `/assets`, `/assets/:id`, `/reports/inventory?format=csv`. POST `/assets/import`, `/assets/bulk-verify`. |
| `/assets/:id` · `AssetDetailPage` | Kimlik, doğrulama kanıtı, risk, gözlemler ve düzenleme. GET `/assets/:id`, `/sites`, `/zones`, `/sensors`; PATCH `/assets/:id`. |
| `/network` · `NetworkPage` | Purdue görünümü, akışlar, tesis ve protokol kapsamı, baseline onayı. GET `/sites`, `/communications/graph`; POST `/communications/:id/approve-baseline`, `/communications/approve-all-baseline`. Toplu onay ve grafik tesis filtresini taşıyabilir. |
| `/risks` · `RisksPage` | Bulgu iş akışı, duruş, kural listesi, CVE kataloğu. GET `/risks`, `/risks/posture`, `/risks/rules`, `/vulnerabilities/catalog`. POST `/risks/evaluate`, `/risks/bulk-status`, `/vulnerabilities/catalog`, `/vulnerabilities/seed-kev`; PATCH `/risks/:id/status`. |
| `/sensors` · `SensorsPage` | Sensör kaydı ve sağlığı, kayıt analizi, geçmiş akışlar ve protokol başvurusu. GET `/sites`, `/sensors`, `/sensors/:id`, `/communications/graph`; POST `/sensors/enroll`, `/sensors/:id/analyze-stream`, `/sensors/:id/analyze-upload`. |
| `/reports` · `ReportsPage` | Filtreli rapor, dosya indirme ve SIEM. GET `/sites`, `/zones`, `/reports/summary`, `/reports/inventory.pdf`, `/reports/inventory.csv`, `/reports/risks.pdf`, `/reports/risks.csv`, `/reports/risks.cef`; POST `/reports/push-siem`. |
| `/settings` · `SettingsPage` | Kuruluş, tesis, bölge, üyelik, SSO, MFA ve saklama. GET `/auth/sso-config`, `/organizations/:id`, `/organizations/:id/members`, `/sites`, `/zones`, `/audit-logs`. PATCH `/organizations/:id`, `/organizations/:id/members/:userId`. POST `/auth/mfa/setup`, `/auth/mfa/enable`, `/auth/mfa/disable`, `/organizations/:id/members`, `/organizations/:id/maintenance/run`, `/sites`, `/zones`. DELETE `/sites/:id`, `/zones/:id`. |

Kabuk ve `CommandPalette` da `/assets`, `/risks` ve `/sensors` sorgularını tüketir. Komut paleti ayrıca `/reports/inventory?format=csv` ile indirir ve `/sensors/:id/analyze-upload` çağırabilir. Ortak telemetri semantiği `utils/telemetryStatus.ts` üzerinden sunulur.

## Bileşen kararları

| Karar | Bileşen veya davranış |
| --- | --- |
| Yeniden kullan | `services/api.ts`, auth, rota sözleşmeleri, TanStack Query katmanı, alan tipleri ve `telemetryStatus` fonksiyonları. React Flow veri eşlemesini, seçim ve onay davranışlarını koru. |
| Ortaklaştır | `ui.tsx` içindeki `Card`, `PageHeader`, `StatCard`, `Badge`, `Button`, `Input`, `Select`, `Field`, `Empty`, `ErrorBox`, `SlideOverDrawer` ve `CopyButton`. Durum, kaynak ve önem etiketlerini ortak varyantlarla yönet. Dashboard, Findings, Reports ve Sensors içindeki yerel metrik/başlık kartları aynı bilgiyi farklı şablonlarla sunuyor. |
| Bileşenlerini çıkar | Paneldeki duruş, dağılım ve akış görünümü. Sensör analizindeki kaynak özeti ve geçmiş akış tablosu. Envanter ve panelin ortak varlık ayrıntı çekmecesi. Rehber içeriği `OnboardingWizard`, `MultiSiteFleetCard` ve `ProtocolReference` sınırlarında tutulabilir. |
| Görsel katmanı değiştir | AppLayout navigasyon ve üst çubuk düzeni, yerel renk geçersiz kılmaları, tekrarlanan kart kabukları ve dekoratif animasyonlar. Veri temsili için ekran okuyucu açıklaması, tablo alternatifi ve azaltılmış hareket desteği ekle. |

TASK 04 için yüzey, metin, kenarlık, vurgu, kritik/uyarı/başarı ile taze/eski/geçmiş/demo gibi alan durumlarının semantik renklerini CSS değişkenlerinde tanımlayın. Aynı ölçekte tipografi, boşluk, odak halkası ve köşe yarıçapı oluşturun. Nümerik birim ve format, kapsamdaki eksik değer ve sıfır için ortak kurallar kullanın. Sorgu hatası, yükleme, boş kapsam, eski gözlem ve normal veri ayrı görsel durumlar olarak tutarlı kalmalı.

## Uygulama kalitesi ve erişilebilirlik

- Dokuz rotaya menü ve envanter ayrıntı bağlantısı üzerinden erişildi. Demo sensöründe bağlantı çevrimdışı kalırken demo gözlemleri ve akışları ayrı etiketlendi. Demo kapsamındaki duruş skoru `—` gösterdi ve düzeltme sonrası operasyonel varlık olmadığını belirtti.
- Normal demo gezinmesinde tarayıcı konsolunda hata veya uyarı gözlenmedi. Envanterde eşleşmesiz başarılı filtre sorgusu boş durum gösterdi. İzole API kapatıldığında aynı formdan yapılan yeni sorgu bir `Request failed (HTTP 502)` uyarısı gösterdi ve boş sonuç metni çıkmadı. Boş kapsam, taze ve geçmiş durumlar için TASK 01 kanıtları ve mevcut Vitest kontrolleri de incelendi. Farklı sorgu ve mutasyonlar için `ErrorBox` kullanımı değişiyor. Vite geliştirme sunucusu `i18n.tsx` güncellemesinde Fast Refresh yerine sayfayı yeniden yükledi. Planlı API kesintisinde proxy logunda bağlantı reddi kaydedildi.
- TR/EN geçişi Ayarlar başlığı, menü ve kaydedilmiş belge dilinde doğrulandı. İngilizce Findings tablosu Türkçe backend bulgu başlıkları içerebiliyor. Sabit Türkçe Ayarlar bildirimleri de var. Alan metinleri için standart yerelleştirme, API’nin metin/anahtar sözleşmesiyle birlikte ele alınmalı.
- 1920×1080, 1366×768 ve 2560×1600 masaüstü örneklerinde sayfa kökü yatay taşmadı. 1366×768’de uzun panel ve tabloların devamı dikey kaydırma gerektiriyor. 390×844 Findings örneğinde menü düğmesi görünür, kök genişliği 390 piksel ve bir tablo bölgesi yatay kaydırmalıydı. Bu tek dar ekran örneği tüm rotalarda mobil kullanım doğrulaması sağlamaz.
- Form etiketlerinin denetimlerle programatik ilişkisini, ikon düğmelerinin erişilebilir adlarını, çekmecede odak dönüşünü ve haritanın klavye ile dolaşılmasını kontrol edin. Grafik/harita açıklamaları, azaltılmış hareket, kontrast ve tam ekran okuyucu testi TASK 04 kabul ölçütlerine eklenmeli. Bu görevde tam WCAG denetimi yürütülmedi.

## Güvenli yeniden tasarım sırası

1. Rota, sorgu anahtarı, mutasyon, rol ve durum sözleşmelerini mevcut testler ile referans alın. Boş, eski, demo, hatalı API ve dolu veri örneklerini yeni bileşenlere taşıyın.
2. Tema ve semantik token’ları kurup kabuk, erişilebilir form alanları, ortak durum görünümleri, kart ve tabloları geliştirin.
3. İlk dikey kesitte Dashboard ve Assets’i mevcut API üzerinden tamamlayın. Düzenleme, filtre, CSV ve ayrıntı rotasını tekrar doğrulayın.
4. Network ve Findings’e geçin. React Flow davranışını, site filtresini, akış onayını ve nullable duruşu koruyun.
5. Sensors, Reports, Settings ve Login akışlarını geçirin. Yetki, yükleme, dışa aktarma ve güvenlik formlarını kapsayan regresyonları ve masaüstü görsel karşılaştırmasını çalıştırın.

## Görsel kayıt

İzole yerel demo, koyu tema ve EN seçimiyle 27 JPEG alındı. Dosyaların gerçek piksel boyutları doğrulandı. Giriş yakalandığında e-posta, parola ve TOTP alanları boştu. Analiz ve ayarlarda kimlik bilgisi üreten eylemler çalıştırılmadı.

| Ekran | 1920×1080 | 1366×768 | 2560×1600 |
| --- | --- | --- | --- |
| Giriş | [JPEG](visual-baseline/1920x1080/login.jpg) | [JPEG](visual-baseline/1366x768/login.jpg) | [JPEG](visual-baseline/2560x1600/login.jpg) |
| Dashboard | [JPEG](visual-baseline/1920x1080/dashboard.jpg) | [JPEG](visual-baseline/1366x768/dashboard.jpg) | [JPEG](visual-baseline/2560x1600/dashboard.jpg) |
| Envanter | [JPEG](visual-baseline/1920x1080/assets.jpg) | [JPEG](visual-baseline/1366x768/assets.jpg) | [JPEG](visual-baseline/2560x1600/assets.jpg) |
| Varlık ayrıntısı | [JPEG](visual-baseline/1920x1080/asset-detail.jpg) | [JPEG](visual-baseline/1366x768/asset-detail.jpg) | [JPEG](visual-baseline/2560x1600/asset-detail.jpg) |
| Topoloji | [JPEG](visual-baseline/1920x1080/network.jpg) | [JPEG](visual-baseline/1366x768/network.jpg) | [JPEG](visual-baseline/2560x1600/network.jpg) |
| Findings | [JPEG](visual-baseline/1920x1080/risks.jpg) | [JPEG](visual-baseline/1366x768/risks.jpg) | [JPEG](visual-baseline/2560x1600/risks.jpg) |
| Sensörler | [JPEG](visual-baseline/1920x1080/sensors.jpg) | [JPEG](visual-baseline/1366x768/sensors.jpg) | [JPEG](visual-baseline/2560x1600/sensors.jpg) |
| Raporlar | [JPEG](visual-baseline/1920x1080/reports.jpg) | [JPEG](visual-baseline/1366x768/reports.jpg) | [JPEG](visual-baseline/2560x1600/reports.jpg) |
| Ayarlar | [JPEG](visual-baseline/1920x1080/settings.jpg) | [JPEG](visual-baseline/1366x768/settings.jpg) | [JPEG](visual-baseline/2560x1600/settings.jpg) |
