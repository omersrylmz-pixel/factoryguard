# TASK 04 — FactoryGuard 2.0 Industrial Intelligence

15 Aralık 2026 · [Yerel önizleme](http://127.0.0.1:13001/) · [TASK 03 kararlılık temeli](TASK_03_STABILITY_BASELINE.md) · [Arayüz envanteri](FACTORYGUARD_2_UI_INVENTORY.md) · [TASK 02 veri alımı](TASK_02_RELIABLE_INGESTION.md)

## Başlangıç ve tasarım kararı

`feature/task-01-data-integrity` dalında `b8aaebea108174838b0abb74af711685d4f2cbc2` üzerinden çalışıldı. TASK 03 sonunda kayıtlı 156 yeşil test ve 27 görsel, karşılaştırma temeli olarak kullanıldı. Önceki bekleyen değişiklikler korundu. Backend iş mantığına, şemalara, kimlik doğrulamaya veya alım hatlarına kod değişikliği yapılmadı. Stage, commit ve push yapılmadı.

Görsel referans koyu lacivert, mavi-gri yüzeyler, turkuaz eylemler ve çizgisel ikonlar için kullanıldı. Geometrik kalkan özgün bir SVG olarak çizildi. Sayfalardaki kuruluş, kullanıcı, skor, telemetri ve bulgular mevcut API yanıtlarından geliyor. Dashboard’un mevcut modülleri ve sırası korundu. Ağ topolojisinin veri eşlemesi ve cihaz illüstrasyonları TASK 05 kapsamına bırakıldı.

## Token mimarisi

[`design-tokens.css`](../frontend/src/design-tokens.css) temanın tek kaynağıdır. Tailwind v4 `@theme inline` ile `bg-fg-surface`, `text-fg-secondary` ve benzeri semantik yardımcı sınıfları üretir. Mevcut tema seçici `html.dark` sınıfını yönetir. [`index.css`](../frontend/src/index.css) geçiş sırasında kullanılan bazı eski sayfa sınıflarını aynı token’lara bağlar. Ortak bileşenler token’ları doğrudan kullanır.

| Token | Koyu | Açık |
| --- | --- | --- |
| Uygulama / menü | `#09121E` / `#08111C` | `#EDF2F6` / `#F8FAFC` |
| Yüzey / yükseltilmiş / hover | `#101D2B` / `#142334` / `#192D40` | `#FFFFFF` / `#F4F7FA` / `#E8F0F5` |
| Kenarlık | `#263B50` | `#CFDAE4` |
| Vurgu / hover / vurgu üzeri metin | `#21E4CC` / `#45F0D9` / `#081A1D` | `#006B60` / `#005A51` / `#FFFFFF` |
| Ana / ikincil / soluk metin | `#F1F5F9` / `#A5B4C6` / `#8193A8` | `#14263A` / `#42586D` / `#526B82` |
| Başarı / uyarı | `#34D399` / `#F5B942` | `#16664C` / `#825304` |
| Tehlike / kritik / bilgi | `#F87171` / `#FB4865` / `#60A5FA` | `#AB2836` / `#AB2147` / `#1F5D9B` |

Arayüzde sistemde varsa Inter veya Geist, ardından Segoe UI ve sistem yazı tipi kullanılır. Teknik metin IBM Plex Mono, Cascadia Mono veya Consolas’a düşer. Google Fonts bağlantıları kaldırıldı. Yazı tipi paketi eklenmedi. Türkçe karakterler ve sayısal sütunlardaki tabular haneler tarayıcıda doğrulandı.

| Ölçü | Değer |
| --- | --- |
| Sayfa / bölüm / kart başlığı | 26–30 / 18 / 15 px |
| Gövde / yardımcı ve teknik metin / metrik | 14 / 13 / 28 px |
| Aralık | 4, 8, 12, 16, 20 ve 24 px |
| Sayfa yatay boşluğu | 16–32 px |
| Köşe / ayırıcı / odak | 4, 7, 9 px / 1 px / 2 px |
| Geçiş | 150 ms, azaltılmış hareket tercihinde 0 ms |

Koyu ve açık temanın yükseltilmiş yüzeyinde soluk metin kontrastı sırasıyla 5,06:1 ve 5,16:1 ölçüldü. Ana eylemin metin kontrastı 11,08:1 ve 6,42:1. Bunlar token çiftlerinin ölçümleridir.

## Kabuk ve ortak bileşenler

- Menü 240 px genişliğinde, dar durumda 68 px. Tercih tarayıcıda saklanır. Yedi gerçek rota, aktif rota göstergesi, simgeli dar gezinme ve hesap/çıkış alt bölümde. Mobil menü klavyeyle erişilebilir bir native dialog olarak açılır. Varlık ayrıntısında Cihazlar aktif kalır.
- 56 px üst çubuk mevcut kuruluş seçimini korur. Kaynak etiketi sensörlerin bildirdiği en son gözlem türlerinden türetilir. Kaynaklar farklıysa bunu belirtir. Sensör bağlantı özeti alt menüde ayrı metin olarak gösterilir. Global arama, Ctrl+K, TR/EN, açık/koyu, bildirimler ve bulgu bağlantıları içerir.
- [`ui.tsx`](../frontend/src/components/ui.tsx) mevcut Button, Input, Select, Badge, PageHeader, Field, StatCard ve SlideOverDrawer’ı günceller. Panel, EmptyState ve ErrorState mevcut Card, Empty ve ErrorBox çağrılarıyla uyumludur. Select gerçek HTML seçimine döndü. Açılır liste klavye ve sistem erişilebilirlik davranışlarını kullanır.
- [`foundation.tsx`](../frontend/src/components/foundation.tsx) IconButton, SearchInput, StatusIndicator, MetricItem, MetricStrip, DataTable, Tabs, Tooltip, Dropdown, LoadingSkeleton, Modal ve Toast öğelerini içerir. Envanter tablosu erişilebilir adlı bir yatay kaydırma alanı, envanter görünümleri etiketi olan bir düğme grubu kullanır. Toast, komut paletindeki işlem sonucunu duyurur.
- Komut paleti, mobil menü ve varlık çekmecesi ortak Modal kullanır. Escape diyaloğu kapatır. Klavyeyle açılan çekmece odağı açan düğmeye döndürür. Sol gezinmede ana içeriğe geçiş bağlantısı vardır. Metrik ve teknik değerlerde animasyon metni değiştirmez. Eksik MAC ve seri numarası `—` gösterir.

## Doğrulama ve önceki temelle karşılaştırma

| Kontrol | Sonuç |
| --- | --- |
| Frontend Vitest | 3 dosyada 14 geçti, 0 başarısız, 0 atlandı |
| TypeScript | `tsc --noEmit -p tsconfig.json` başarılı |
| Vite üretim derlemesi | Başarılı, çıktı depo dışı geçici dizinde |
| Backend pytest | Ayrı PostgreSQL 16 test veritabanında 90 geçti, 0 başarısız, 0 atlandı |
| Sensor pytest | 52 geçti, 0 başarısız, 0 atlandı |
| Mevcut performans testi | 1,219 sn iş yükü, 5 sn eşiğin altında. Backend toplamına dahildir. |

156 testin tamamı geçti. TASK 03’teki Starlette `TestClient`/httpx ve Rolldown React Compiler `use no memo` uyarıları sürüyor. Normal demo gezinmesinde tarayıcı konsolunda hata/uyarı görülmedi. Bilerek yapılan API kesintisinde envanter tek HTTP 502 uyarısı gösterdi ve boş sonuç metni çıkmadı. API sonrasında yeniden açıldı.

Giriş/çıkış, tüm menü rotaları, varlık ayrıntısı ve çekmecesi, 68 px menü tercihinin sayfa yenilemesinde korunması, TR/EN, iki tema, Ctrl+K ve Escape, aynı rotada art arda global arama, kuruluş değiştirme ve görüntüleyici rolünde düzenleme eylemlerinin gizlenmesi tarayıcıda kontrol edildi. Kuruluş geçişinde boş sentetik görüntüleyici alanı kullanıldı. Sahip rolündeki demo kuruluşu gerçek demo kayıtlarını gösterdi. Önizlemeyi yeni bir tarayıcı oturumunda açtığınızda dolu veri için `TürkOtomotiv Sanayi A.Ş.` kuruluşunu seçebilirsiniz.

1920×1080, 1366×768 ve 2560×1600’de kaydedilen ekranlarda belge ve ana kaydırma alanı yatay taşmadı. 1536×864’te üst çubuk, kısayol ve pano kontrol edildi. 390×844’te mobil menüden envantere geçiş ve yatay belge taşması kontrol edildi. Geniş tablolar kendi alanında kaydırılabilir. 1366 pikselde taşan uzun Türkçe pano eylemi satır saracak şekilde düzeltildi.

TASK 03’ün [1366×768 panosunda](visual-baseline/1366x768/dashboard.jpg) gruplanmış menü, mavi eylemler, bağımsız renkli metrik kartları ve sahte sinyal çubukları bulunuyordu. TASK 04 [aynı boyutta](visual-review/task-04/1366x768/dashboard-en.jpg) sade yedi öğeli menü, kuruluş/kaynak bağlamı, turkuaz eylem ve mevcut dört metrikten oluşan ortak şerit kullanır. Her iki görselde de kayıtlı oturum, duruş, kurulum ve diğer mevcut pano modülleri görülebilir.

## Değişen dosyalar

| Alan | Dosyalar |
| --- | --- |
| Token ve tema | `frontend/index.html`, `frontend/src/design-tokens.css`, `frontend/src/index.css` |
| Kabuk ve yükleme | `frontend/src/App.tsx`, `frontend/src/layouts/AppLayout.tsx` |
| Ortak bileşen ve etkileşim | `frontend/src/components/foundation.tsx`, `frontend/src/components/ui.tsx`, `frontend/src/components/CommandPalette.tsx`, `frontend/src/components/reactBits.tsx`, `frontend/src/components/deviceVisuals.tsx` |
| Sınırlı sayfa uyarlaması | `frontend/src/pages/AssetsPage.tsx`, `frontend/src/pages/DashboardPage.tsx`, `frontend/src/pages/SensorsPage.tsx` |
| Teslim | `docs/TASK_04_DESIGN_SYSTEM.md` ve `docs/visual-review/task-04/` altında 30 JPEG |

## Görsel inceleme

Görüntüler yerel demo sahibi rolüyle alındı. Her JPEG'in gerçek genişliği ve yüksekliği doğrulandı. Kimlik bilgisi alanı, oturum bilgisi ve kayıt anahtarı içeren bir işlem görüntülenmedi.

| Ekran | 1920×1080 | 1366×768 | 2560×1600 |
| --- | --- | --- | --- |
| Genel Bakış, açık menü, TR | [JPEG](visual-review/task-04/1920x1080/dashboard-expanded.jpg) | [JPEG](visual-review/task-04/1366x768/dashboard-expanded.jpg) | [JPEG](visual-review/task-04/2560x1600/dashboard-expanded.jpg) |
| Genel Bakış, dar menü, TR | [JPEG](visual-review/task-04/1920x1080/dashboard-collapsed.jpg) | [JPEG](visual-review/task-04/1366x768/dashboard-collapsed.jpg) | [JPEG](visual-review/task-04/2560x1600/dashboard-collapsed.jpg) |
| Cihazlar | [JPEG](visual-review/task-04/1920x1080/devices.jpg) | [JPEG](visual-review/task-04/1366x768/devices.jpg) | [JPEG](visual-review/task-04/2560x1600/devices.jpg) |
| Ağ haritası | [JPEG](visual-review/task-04/1920x1080/network.jpg) | [JPEG](visual-review/task-04/1366x768/network.jpg) | [JPEG](visual-review/task-04/2560x1600/network.jpg) |
| Bulgular | [JPEG](visual-review/task-04/1920x1080/findings.jpg) | [JPEG](visual-review/task-04/1366x768/findings.jpg) | [JPEG](visual-review/task-04/2560x1600/findings.jpg) |
| Sensörler | [JPEG](visual-review/task-04/1920x1080/sensors.jpg) | [JPEG](visual-review/task-04/1366x768/sensors.jpg) | [JPEG](visual-review/task-04/2560x1600/sensors.jpg) |
| Raporlar | [JPEG](visual-review/task-04/1920x1080/reports.jpg) | [JPEG](visual-review/task-04/1366x768/reports.jpg) | [JPEG](visual-review/task-04/2560x1600/reports.jpg) |
| Ayarlar | [JPEG](visual-review/task-04/1920x1080/settings.jpg) | [JPEG](visual-review/task-04/1366x768/settings.jpg) | [JPEG](visual-review/task-04/2560x1600/settings.jpg) |
| Genel Bakış, açık tema | [JPEG](visual-review/task-04/1920x1080/dashboard-light.jpg) | [JPEG](visual-review/task-04/1366x768/dashboard-light.jpg) | [JPEG](visual-review/task-04/2560x1600/dashboard-light.jpg) |
| Overview, EN | [JPEG](visual-review/task-04/1920x1080/dashboard-en.jpg) | [JPEG](visual-review/task-04/1366x768/dashboard-en.jpg) | [JPEG](visual-review/task-04/2560x1600/dashboard-en.jpg) |

## Kalan işler ve TASK 05 kapsamı

Pano içeriğinin yeni sırası, öncelikli bulgular ve son olaylar yerleşimi, gerçek kaynak verileriyle topoloji önizlemesi ve cihaz illüstrasyonları TASK 05 kapsamına uygundur. Giriş sayfasının mevcut kompozisyonu, eski sayfalardaki yerel renk ve yoğunluk farkları, uzun teknik grafik başlıkları ve backend metinlerinin kısmi çevirisi bu görevde korunuyor. Tüm sayfaları kapsayan ekran okuyucu ve kontrast denetimi yapılmadı. TASK 05 başlatılmadı.
