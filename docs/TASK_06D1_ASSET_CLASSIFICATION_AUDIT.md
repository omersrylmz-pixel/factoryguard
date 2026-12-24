# TASK 06D.1 · Varlık sınıflandırması ve cihaz taksonomisi denetimi

Denetim, `feature/task-01-data-integrity` dalındaki mevcut çalışma ağacını esas alır. Sınıflandırıcı ve görsel kayıt fonksiyonları sentetik girdilerle doğrudan çalıştırıldı. Yerel örnekler ve mevcut testler incelendi. Uygulama kaynak kodu, test dosyaları, çizimler ve mevcut uygulama verisi değiştirilmedi.

## Mevcut sınıflandırma matrisi

Veritabanı `assets.asset_type` için dokuz değer kabul ediyor. `AssetUpdate` bu listeyi doğruluyor. Yetkili kullanıcılar dokuz değerin tümünü cihaz ayrıntısı formundan seçebiliyor ve CSV’de dokuz kanonik kodun tümü kullanılabiliyor. `seed-demo` sütunu, mevcut uygulama veritabanındaki kayıtların sayımını değil, temiz bir `seed-demo` senaryosundaki kod yolunu gösterir. [Model](../backend/app/models/asset.py#L24) · [İlk veritabanı kısıtı](../backend/migrations/versions/20261110_8f4c19a0b312_sensors_assets_observations_communications.py#L95) · [Güncelleme şeması](../backend/app/modules/assets/schemas.py#L134) · [Düzenleme formu](../frontend/src/pages/AssetDetailPage.tsx#L810) · [Demo](../backend/app/cli.py#L305)

| Mevcut tür | DB / elle / CSV | Otomatik kayıt | `seed-demo` | Normal görsel ve yedek | Mevcut test kapsamı |
| --- | --- | --- | --- | --- | --- |
| `plc` — PLC | Evet / evet / evet | `plc`, `rtu` hostname deseni | İki. Biri seed’de doğrulanıyor, diğeri hostname ile tahmin | Modüler PLC. Kompakt metniyle kompakt PLC. Yükleme hatasında ortak PLC SVG | Hostname, Purdue, elle doğrulama, filtre, CSV ve görsel |
| `hmi` — HMI | Evet / evet / evet | `hmi`, `panel`, `op` + rakam | Bir. Seed’de doğrulanıyor | HMI WebP, HMI SVG | Hostname, ingestion/API, Purdue ve görsel |
| `scada_server` — SCADA sunucusu | Evet / evet / evet | `scada`, `hist`, `historian` | Bir. Seed’de doğrulanıyor | SCADA WebP ve raf sunucusu SVG | `scada-hist-01` hostname beklentisi ve görsel. Yalın `historian` için ayrı test yok |
| `industrial_pc` — Endüstriyel PC | Evet / evet / evet | `ipc` | Yok | İş istasyonu ortak görseli ve SVG. Model metni `historian` ile historian görseli mümkün | `ipc-vision-03` hostname testi. Bu satırın özel form faktörü/görsel testi yok |
| `network_device` — Ağ cihazı | Evet / evet / evet | `sw`, `switch`, `fw`, `firewall`, `gw`, `router` | Yok | Normalde bilinmeyen kutu. Metinli switch/gateway eşleşmesi koşullu. Gateway hatasında nötr SVG, switch hatasında switch SVG | `sw-core-plant`, Purdue, switch/gateway görsel eşlemeleri ve router fallback. `gw` ile `gateway` farkı mevcut pakette ayrı test edilmiyor |
| `engineering_workstation` — Mühendislik iş istasyonu | Evet / evet / evet | `ew`, `eng`, `ews`, `workstation` | Yok | İş istasyonu WebP ve SVG | `ews-eng-01` hostname ve görsel |
| `server` — Sunucu | Evet / evet / evet | `srv`, `server`, `dc` + isteğe bağlı rakamlar | Yok | Nötr bilinmeyen WebP/SVG. Historian metni varsa özel görsel mümkün | Dış IP/Purdue, elle `server` atanmış kural fixturesı ve nötr görsel. `srv/server/dc` hostname beklentisi için ayrı test yok |
| `computer` — Bilgisayar | Evet / evet / evet | Tür üreten kural yok | Yok | İş istasyonu ortak WebP/SVG | Envanter sayaç fixture’ında saklanıyor. Otomatik tür veya kategoriye özel görsel testi yok |
| `unknown_device` — Bilinmeyen cihaz | Evet / evet / evet | Yeni gözlem ve akış uçlarında varsayılan. OT protokolü tek başına türü değiştirmez | Bir. Doğrulanmamış | Bilinmeyen WebP/SVG. Uygun model metni RTU/historian/gateway görseline sapabilir | Çıplak gözlem, protokol/port farkı, Purdue, tenant/API, provenance ve görsel |

Hostname kuralları **yedi adlandırılmış türe** ulaşabiliyor. `unknown_device` otomatik başlangıç ve geri dönüş değeridir. `computer` form, PATCH veya CSV yoluyla atanabilir. Switch/router/firewall CSV takma adları `network_device` olarak saklanır. RTU, historian ve gateway için CSV takma adı yoktur. Mevcut `test_classifier.py`, beklenen birleşik sınıfları sınar. Mevcut testler bütün türleri her veri girişinden uçtan uca kapsamaz. [Sınıflandırıcı](../backend/app/modules/discovery/classifier.py#L154) · [CSV eş adları](../backend/app/modules/assets/router.py#L51) · [Frontend türleri](../frontend/src/types/api.ts#L166) · [Backend testleri](../backend/tests/test_classifier.py) · [Görsel testleri](../frontend/src/__tests__/deviceAssets.test.tsx)

## Kanıtın bugünkü akışı

| Bilgi | Bugünkü anlamı ve saklanması |
| --- | --- |
| Gözlenen | Normalizer IP, yakalanmış L2 MAC, DHCP/DNS hostname, zaman ve kayıt kaynağını taşır. Zeek servis kaydı veya parser kanıtı `observed`, port eşleşmesi `port_hint` üretir. Akış katılımı iki uçta da görülebilir, cihaz tipini veya işlevsel rolü kanıtlamaz. Paylaşılan MAC bir ağ aracına ait olabilir. `DeviceInfo` tür, üretici veya model alanı almaz. |
| Çıkarılan | Ingestion uç noktayı `unknown_device` olarak oluşturur ve doğrulanmamış bilinmeyen cihazda ilk hostname desenini saklayabilir. Tür bir kez bilinmeyenden ayrılınca normal hostname değerlendirmesi onu yeniden sınıflandırmaz. Uygun OT protokolü bilinmeyen cihaz için yalnızca muhtemel OT etiketi/güven tabanı sağlar. Olasılık etiketi okuma sırasında tekrar üretilir. API `asset_type` olarak saklanan değeri, `classification_label` olarak türetilen metni döndürür. Örneğin `unknown_device` olarak elle bırakılan, doğrulanmamış `hmi-*` adı okunurken HMI etiketi alabilir. |
| Üretici ipucu | Yerel MAC OUI sözlüğü doğrulanmamış cihazda bir gerekçe üretir. Sınıflandırıcıdan `vendor` veya `model` alanına otomatik yazılmaz. OUI üreticisi tek başına model, PLC veya robota dair kanıt değildir. Üretici alanının görüntülenen durumu, kayıtlı üretici değeri ve genel doğrulama bayrağına bağlıdır. |
| Elle girilen | Yetkili PATCH veya CSV ile ad, kimlik, tip, üretici, model, seri, firmware ve bölge girilebilir. PATCH değişiklik farkını denetime yazar. CSV satırı tesis kapsamındaki IP’ye, yoksa MAC’e göre eşler. CSV güncellemesinde kanonik `unknown_device` mevcut tipi korur, `unknown` takma adı ise `unknown_device` yazar. Bu iki girişin semantiği farklıdır. |
| Doğrulanmış | Ayrıntı formu, hızlı doğrulama, toplu doğrulama ve CSV aynı `is_verified` bayrağını kullanır. Tekli/toplu onay, eksik model veya firmware ile de yapılabilir ve sayısal puanı `1.0` yapar. Genel bayrak sınıf etiketini ve mevcut üretici metnini etkiler, otomatik tip değişimini durdurur ve bazı risk/akış kararlarına girer. Bağımsız özellik onayı ya da ürün kanıtı sağlamaz. |
| Demo ve geçmiş kaynak | `seed-demo` senaryosu açıkça `demo` kaynağıyla girer, ardından üç cihaz için kimlik ve doğrulama alanları seed tarafından doldurulur. Hazır sentetik analizler `demo`, tarihsel dosya yüklemeleri `historical` olarak alınır. Kaynak gözlem ve akışlarda ayrı tutulur. Operasyonel veriye geçişte eski demo varlığı yeniden kullanılabilir. `_promote_asset` doğrulanmamış demo tür ve kimlik alanlarını sıfırlar, genel bayrağı true olan demo envanter alanlarını koruyabilir. Bundan dolayı kayıt düzeyindeki kaynak, her alanın kaynağını tek başına kanıtlamaz. |

[Normalizer](../sensor/normalizer/normalize.py#L157) · [Ingestion şeması](../backend/app/modules/ingestion/schemas.py#L39) · [Çıkarım ve yazma](../backend/app/modules/ingestion/service.py#L267) · [API görünümü](../backend/app/modules/assets/router.py#L141) · [Demo geçişi](../backend/app/modules/ingestion/service.py#L132) · [Kayıt örneği](../sample-data/zeek/lab-basic.normalized.json)

## Bağımsız olarak doğrulanan bulgular

| Bulgu | Sonuç ve yeniden üretilebilir sentetik girdi |
| --- | --- |
| RTU → PLC | Doğrulandı. `rtu-pump-01`, tek başına `plc` ve `0.65` üretti. `plc` görsel dalı önce çalıştığı için model metninde `RTU` olsa bile modüler PLC çizildi. |
| Historian → SCADA | Doğrulandı. `historian-core-01` ve `hist-core-01` ayrı ayrı `scada_server` ve `0.65` üretti. Model `Historian` olsa bile `scada_server` için SCADA görseli seçildi. |
| Switch, router ve firewall birleşiyor | Doğrulandı. `switch-cell-01`, `router-line-01`, `firewall-line-01` aynı `network_device` değerini üretti. CSV’de de aynı tek koda gidiyorlar. Üç ayrı donanım veya güvenlik rolü elde edilemiyor. |
| Gateway farklı davranıyor | Doğrulandı. `gw-cell-01` `network_device`; `gateway-cell-01` `unknown_device`. Görsel kayıt, uygun tür ve `Gateway` model metni varsa iki değeri de gateway olarak çizebiliyor. Yalnız hostname ve harita etiketinden bu görsele erişilemiyor. |
| Yalnız hostname ile fazla özgül tür | Doğrulandı. `panel-office-01` ek kanıt olmadan `hmi`, `dc-plant-01` `server` oldu. İlk eşleşme seçiliyor. Sonraki `hmi-line-01` gözlemi, mevcut tipi `plc` olan varlığı kendiliğinden düzeltmedi. |
| Tek bayrağa yüklenen doğrulamalar | Doğrulandı. Sentetik `unknown_device` + `is_verified=true`, “Bilinmeyen Cihaz (Doğrulandı)” ve `1.0` üretti. API alan bazında teyit aramıyor. CSV `is_verified` boşsa `true` varsayıyor. `false` ile tekrar içe aktarma, önceki `1.0` puanını `max` kullanıldığı için bırakabiliyor. |
| Güven puanının görünürdeki kesinliği | Doğrulandı. Ingestion IP `0.40`, MAC `+0.20`, hostname `+0.15`, herhangi bir dolu gözlenen protokol listesi `+0.15`, DHCP `+0.10` toplar ve `0.95` ile sınırlar. `printer-office-01` + IP/MAC/HTTP/DHCP `0.95` gözlem puanı verdi. Bu, tür doğruluk olasılığı değildir. Sınıflandırıcı hostname için `0.65`, bilinmeyen fakat gözlenmiş OT protokolü için `0.55` tabanı kullanır. Envanter ve paneller saklanan değeri yüzde olarak gösterir. |
| Türkçe ağ anahtarı görseli | Ek bulgu. `deviceAssetFor('network_device', 'Industrial Switch')` → `switch`; `Ağ Anahtarı` → `unknown`. Normalizasyon `ı` harfini `i` yaparken desen `anahtarı` yazımını koruyor. |

Kaynak ve kontrol noktaları. [Hostname ve puan kuralları](../backend/app/modules/discovery/classifier.py#L154) · [Gözlem puanı](../backend/app/modules/ingestion/service.py#L61) · [PATCH ve CSV](../backend/app/modules/assets/router.py#L425) · [Harita güven alanı](../frontend/src/components/network/NetworkInspection.tsx#L99) · [Görsel eşleme](../frontend/src/components/dashboard/deviceAssets.ts#L27)

## Görsellerin erişilebilirliği

Kütüphane 10 özgün PNG ve her biri için 128, 256, 512 ve 1024 piksel seçenekli toplam 40 WebP içeriyor. Varsayılan harita düğümü yalnızca `asset_type` ve `classification_label` geçirir. Envanter küçük görseli, pano önizlemesi ve ayrıntı panelleri uygun olduğunda kayıtlı `model` metnini de geçirir. `GraphNode` ayrı model, form faktörü veya uzmanlaşmış tip taşımaz. [Görsel pafta](visual-review/task-06a/contact-dark.jpg) · [Varyant envanteri](visual-review/task-06a/asset-measurements.json) · [Harita düğümü](../frontend/src/components/network/PurdueFlowNodes.tsx#L45) · [Envanter çağrısı](../frontend/src/pages/AssetsPage.tsx#L672)

| Varlık | Harita düğümü | Model alanı bulunan yüzeylerde erişim ve sınırlama |
| --- | --- | --- |
| `plc-modular` | Evet, `plc` | Varsayılan. Modüler kasanın doğrulandığı anlamını taşımamalı. `SIMATIC S7-1200` örneği de form faktörü metni olmadan modüler çıktı. |
| `plc-compact` | Varsayılan sınıflandırma etiketleriyle erişilemez | `plc` + metinde `compact`/`kompakt`. Hata durumunda aynı genel PLC SVG. |
| `hmi` | Evet | `hmi` için doğrudan. Ekrandaki proses çizimi sabit. |
| `scada-server` | Evet | `scada_server` için doğrudan. Historian hostname hatası bu görseli de tetikliyor. |
| `switch` | Varsayılan sınıflandırma etiketleriyle erişilemez | `network_device` + `switch` anahtar sözcüğü. Türkçe `Ağ Anahtarı` varyantı mevcut normalizasyonda eşleşmiyor. |
| `rtu` | `rtu` türü şema dışında, bilinmeyen etiketleri RTU metni üretmiyor | `unknown_device` + `RTU` / `uzak terminal birimi` / `remote terminal unit` metniyle koşullu. `plc` olarak sınıflandırıldıysa bu yol kapalı. |
| `workstation` | Evet | `engineering_workstation`, `industrial_pc` ve `computer` ortak bir iş istasyonu silüeti alır. Genel PC ve endüstriyel PC için ayırt edici çizim yok. |
| `historian` | Varsayılan sınıflandırma etiketleriyle erişilemez | `server`, `industrial_pc` veya `unknown_device` + historian metni. `scada_server` dalı önce çalışır. Eksik dosyada nötr SVG. |
| `gateway` | Varsayılan sınıflandırma etiketleriyle erişilemez | `network_device` veya `unknown_device` + `gateway` / `ağ geçidi`. Eksik dosyada nötr SVG. |
| `unknown` | Evet | Bilinmeyenlerin, genel sunucunun ve alt tipi belirsiz ağ cihazının nötr kutusu. Genel sunucu ve ağ cihazı için ayrı nötr kategori görseli yok. |

Sonuç olarak arşivde bütünüyle erişilemez bir WebP bulunmadı. Kompakt PLC, switch, RTU, historian ve gateway normal ağ düğümünde erişilemez, model metni taşıyan yüzeylerde koşullu erişilebilir. `vendorAccentColor` üretici adından sabit seri isimleri döndürüyor, örneğin Schneider → Modicon M580. Kaynak taramasında fonksiyonun çağrıldığı bir yer bulunmadı. Etkin donanım kartı kayıtlı model/firmware kullanıyor. Demo veya form yer tutucularındaki marka ve model örnekleri sınıflandırma kuralı değildir. [Görsel bileşeni ve yedekler](../frontend/src/components/dashboard/IndustrialDevice.tsx#L24) · [Eski marka yardımcısı ve etkin kart](../frontend/src/components/deviceVisuals.tsx)

Çizimlerdeki RJ45/seri portlar, raf/slot sayısı, RTU anteni, HMI proses şeması ve turkuaz durum ışıkları model ya da anlık durum kanıtı değildir. Ekranda etkileşimli port ögeleri için yalnızca kayıtlı hedef portlar kullanılıyor. Harita kartındaki ayrı renkli nokta cihazın kayıtlı kritikliğini temsil ediyor. Yeni çizimlerin ışıkları güç/bağlantı durumu gibi görünmemeli ve ortak yüzeylerde kategori illüstrasyonu olarak tanımlanmalı. [Kayıtlı portlar](../frontend/src/components/deviceVisuals.tsx#L97) · [Kategori görseli](../frontend/src/components/deviceVisuals.tsx#L141)

## Önerilen taksonomi

Aşağıdaki her satır gelecekteki sabit `device_type` kodudur. Kategori altında geniş bir türle başlamak mümkündür. İlk ek kapsamda bütün türleri otomatik çıkarmaya çalışmak yerine, bilinmeyen değerleri kabul eden elle onay akışı kurulmalıdır. Önerilen kaynaklar mevcut otomatik ayrıştırıcıların yeni kabiliyetleri olarak yorumlanmamalı.

| Kategori | Önerilen türler | Alt tipi doğrulamak için kullanılabilecek kanıt |
| --- | --- | --- |
| Denetim | `plc`, `rtu`, `dcs_controller`, `robot_controller`, `remote_io` | Onaylı envanter, kontrol projesinin cihaz listesi, model kimliği. RTU’nun saha uygulaması, DCS ve robot rolü mühendis tarafından teyit edilir. |
| Operatör/izleme | `hmi`, `scada_server`, `historian` | Uygulama hizmeti ve dağıtım envanteri, cihaz modeli veya operatör doğrulaması. SCADA ve historian aynı sunucuda birlikte bulunabilir. |
| Bilişim | `engineering_workstation`, `industrial_pc`, `computer`, `server` | Varlık yazılımı/donanım kaydı, model veya rol onayı. Endüstriyel PC ve mühendislik iş istasyonu aynı kayıt üzerinde donanım ve rol açısından bir arada olabilir. |
| Ağ | `network_device`, `industrial_switch`, `router`, `firewall`, `industrial_gateway`, `wireless_access_point` | Ekipman envanteri, onaylı yönetim kayıtları, LLDP veya cihaz tanımı varsa aday kanıt. MAC, hostname ya da tek akış üzerinden kesin tür verilmez. |
| Saha donanımı | `vfd`, `networked_sensor`, `industrial_camera`, `energy_meter` | Ürün kimliği, cihaz envanteri veya doğrulanmış saha belgesi. Yalnızca ağda görünür olduğu doğrulanan uç bağımsız ağ varlığı olur. |
| Bilinmeyen | `unknown_device` | Herhangi bir kapsama atanabilir. Kanıt eksikliği, çelişki veya sınıflandırma bekleme ayrı durum olarak gösterilir. |

### Önerilen alanlar ve doğrulama modeli

- **Kategori ve tip.** `device_category` ve `device_type` sabit, dilden bağımsız kodlar. Tip katalogda tek bir ana kategoriye bağlanır. Birden fazla işlev, tip kopyalayarak değil, ayrı rol atamalarıyla temsil edilir. API eski `asset_type` alanını da sunar. Eski kodlar verinin geçmişini korumak için saklanır.
- **Donanım ve yazılım.** `form_factor` için `modular`, `compact`, `rack`, `panel`, `din_rail`, `virtual`, `unknown` gibi kontrollü değerler. `manufacturer`, `model_family`, `model`, `firmware_version` ayrı ve eksik olabilir. Sözlük eşleştirmesi özgün üretici/model metnini silmez. Aynı hostta çalışan historian/SCADA gibi yazılım rolleri fiziksel cihaz tipini değiştirmez.
- **Bağlam.** `functional_role` birden fazla atanabilir, örneğin kontrol, operatör arayüzü, arşivleme, bağlantı geçidi. `production_process` yönetilen ayrı katalog/ilişki, `site_id` ve `zone_id` var olan kapsamı taşır. Bir varlık birden çok süreci destekleyebilir. Atama ağ protokolü veya eş cihaz listesinden kesinleştirilmez.
- **Kanıt ve karar.** Tespit edilen her alan için ayrı aday/iddia kaydı. Alan anahtarı, önerilen değer, kaynak türü, gözlem/CSV satırı/denetim kaydı referansı, zaman, kural sürümü ve gerekçe saklanır. Kaynak örnekleri `observed_sensor`, `historical_capture`, `hostname_hint`, `oui_hint`, `manual`, `csv`, `demo`, `legacy_unknown`. Çelişen iddialar korunur. Alan düzeyi karar durumu `unreviewed`, `inferred`, `confirmed`, `rejected` veya `conflicting` olabilir. Onaylayan kişi, zaman ve teyit kaynağı denetlenebilir olmalıdır.
- **Gösterim ve risk.** “Gözlendi”, “Tahmin”, “Elle girildi”, “Doğrulandı” gibi semantik durumlar önceliklidir. Kanıt yeterliliği düşük/orta/yüksek gibi ayrık bantlarla gösterilebilir. Mevcut skor geriye dönük API uyumu için taşınabilir. Alan onayı, envantere kabul, ağ zonu onayı ve iletişim baseline onayı ayrı eylemlerdir. Geçmiş bayrak yeni alanları otomatik olarak teyit etmez.
- **Görsel anahtarı.** Sıra, teyit edilmiş veya açıkça etiketlenmiş aday tip ve form faktörü → nötr kategori → genel bilinmeyen. Model ailesine özel çizim ancak yeterli kanıt ve açık lisans varsa. Serbest metin, yerelleştirilmiş etiket ve renkli gövde ayrıntıları tip kararının girdisi değildir.

## Sektörden bağımsız akademik örnekler

| Tesis | Ağda gözlenebilir varlıklar | Ayrı süreç veya fiziksel ekipman kaydı |
| --- | --- | --- |
| Tekstil | PLC, iş istasyonu, endüstriyel switch ve ağ bağlantısı doğrulanmış VFD | Dokuma tezgâhı, iplik besleme, motor ve boyama banyosu. VFD’nin sarım hattına ait rolü süreç envanterinden gelir. |
| Su dolum | HMI, PLC, endüstriyel gateway ve ağdaki enerji sayacı | Tank, vana, pompa ve dolum makinesi. Seri sayaç gateway arkasındaysa gözlemlenen ağ ucu gateway’dir. Sayaç ayrı proses/bağlı ekipman olarak tutulabilir. |
| Otomotiv | Robot kontrolörü, PLC, ağda ayrı kimliği olan endüstriyel kamera ve mühendislik iş istasyonu | Robot kolu, fikstür, kaynak tabancası ve pres. Kaynak hücresi veya kalite kontrol görevi mühendislik atamasıyla belirlenir. |
| Gıda | SCADA barındıran sunucu, historian rolü, ağ bağlantılı sıcaklık sensörü ve endüstriyel switch | Pastörizatör, karıştırıcı, soğuk oda ve pasif prob. Sıcaklık probu bağımsız ağ kimliği taşımıyorsa süreç ekipmanı olarak tutulur. |

Örneğin iki cihaz arasında Modbus gözlenmesi, hangi fiziksel pompayı çalıştırdıklarını veya hangi üretim hattından sorumlu olduklarını açıklamaz. Fiziksel ekipmanla ağ varlığı arasında doğrulanmış ilişki kurulabilir ve bağlantılı olmayan ekipman ağ haritasına düğüm olarak eklenmez.

## `asset_type` bağımlılıkları ve göç etkisi

| Yüzey | Bugünkü bağımlılık ve ilk değişiklikte korunacak sözleşme |
| --- | --- |
| PostgreSQL ve tarihî kayıtlar | `ck_assets_asset_type_valid`, NULL olmayan eski tip alanı ve `unknown_device` varsayılanı. İlk migration yeni alanları ve kanıt tablolarını eklemeli, eski kısıt ve değerleri olduğu gibi bırakmalı. Kuruluş/tesis ilişkisi ve tenant kapsamı yeni kayıtlara taşınmalı. |
| API ve ingestion | `AssetOut`, `AssetUpdate`, liste filtresi ve `GraphNodeOut`; akışta `source_type`/`target_type`. Dokuz eski değer her eski alan için korunmalı. Yeni alanlar eklemeli ve boş olabilir. Normalizer/collector sözleşmesi değişmeden backend aday önerisi üretebilmeli. |
| Topoloji ve Purdue | Backend, global IP için önce L4/L5, sonra türden L1/L2/L3, bilinmeyen ama gözlenmiş OT protokolü için olası L1/L2 üretir. Haritanın [Purdue gruplaması](../frontend/src/components/network/networkLayout.ts#L11) yalnızca `asset_type` kullanıyor. Dış IP ve olası L1/L2 ayrımları yok. Pano [gruplaması](../frontend/src/components/dashboard/dashboardData.ts#L44), `unknown_device` ayrımı dışında zone ile çalışır. Sabit kuralı genişletmeden önce tek paylaşılan, kanıt ve belirsizlik içeren Purdue çıktısı tanımlanmalı. Purdue ve fiziksel konum ayrı alanlar olmalı. |
| Risk ve baseline | `UNKNOWN_OT_ASSET` bilinmeyen tip, üretici eksikliği veya doğrulanmamışlığı gözlenen OT protokolüyle birleştirir. `PURDUE_VIOLATION` hedefte tam `plc`, kaynakta `server/computer/network_device` veya global IP arıyor. `CLEARTEXT_OT_ADMIN` sabit OT hedef listesi veya gözlenen OT protokolü kullanıyor. Yeni RTU/robot türleri kural semantiği değiştirilmeden bu listelere doğrudan taşınmamalı. `NEW_ASSET`, diğer doğrulamaya bağlı kurallar/puanlar ve akış çıktısındaki örtük baseline durumu genel bayrağa bağlı. CVE eşleştirmesi ayrı üretici/model/firmware alanlarını kullanır, genel bayrak güven puanını etkiler. Göç sonuçları mevcut veri üzerinde yan yana çalıştırılmalı. [Risk motoru](../backend/app/modules/risk_engine/service.py#L385) · [Akış ve baseline](../backend/app/modules/communications/router.py#L133) |
| Raporlar, sayaçlar ve CSV | Endüstriyel cihaz sayacı beş sabit türden hesaplanır. Rapor özeti tipe göre gruplanır, PDF kendi TR etiket haritasını kullanır, CSV `asset_type` ve `is_verified` yazar. Önce aynı sayaçlar ve çıktılar korunmalı. Yeni CSV sütunları sürüm/başlık tabanlı eklenmeli, açıkça boş tür ile hiç verilmemiş tür ayrılmalı. [Sayaçlar](../backend/app/modules/assets/metrics.py) · [Raporlar](../backend/app/modules/reports/router.py) |
| Frontend ve yönetim | `AssetType` union ve etiketler, envanter filtresi/PATCH formu, komut paleti, cihaz kartları, ağ seçimi, pano analizi ve rapor kontrolleri. Yeni alanlar opsiyonel okunmalı. Etiket, filtre ve görsel katalog aynı kod kaynağını tüketmeli. Eski doğrulama akışının yeni alanlar üzerinde hangi etkisi olduğu açıkça sınırlandırılmalı. [Etiket kayıtları](../frontend/src/components/ui.tsx#L369) · [Envanter](../frontend/src/pages/AssetsPage.tsx) · [Pano analizi](../frontend/src/components/dashboard/DashboardSecondaryAnalysis.tsx#L222) |
| Testler | Eski `scada-hist-01` eşleşmesi gibi mevcut beklentiler, eski alan davranışı olarak korunmalı. Yeni alan için RTU/historian/gateway ayrımı, olumsuz hostname örnekleri, Türkçe eşleme, alan teyidi, RLS, CSV eski/yeni uyumu ve risk karşılaştırması ayrı test edilmeli. Mevcut testlerdeki kapsam farkları yukarıdaki matriste kayıtlı. |

**Geriye uyumlu sıra.** İlk adımda sözlük ve ilişkili kanıt şeması eklenir. Mevcut kayıtlar salt `legacy` iddiası olarak aktarılır, doğrulanmış tür/model/firmware olarak yeniden etiketlenmez. PLC veya SCADA değeriyle çelişen RTU/historian adayları elle incelemeye alınır. Ardından yeni özellikler isteğe bağlı API alanlarıyla yanında sunulur. Eski yazma yolu ve sayaç/rapor/risk mantığı mevcut dokuz değeri kullanmayı sürdürür. Yeni kayıtlar için eskiye yansıtma kuralı açık bir uyumluluk tablosuyla tanımlanır. Örneğin endüstriyel switch eski tüketiciye `network_device` olarak aktarılabilir, doğrulanmamış RTU yeni bir `plc` türetmez. Envanter ve görseller yeni alanı kullanmaya başladığında yalnızca yeni alanları gören tüketiciler için uzmanlaşmış tip gösterilir. Risk mantığı, ayrı bir geçiş değerlendirmesinde yanlış pozitif, yanlış negatif ve dedup/baseline sürekliliği ölçüldükten sonra değiştirilir. İlk dağıtım eski okuyuculara geri dönebilir ve çalışma sırasında iki tür kaydın çelişkisi izlenebilir olmalıdır.

## Doğrulama sonuçları ve TASK 06D.2 kapsamı

| Çalıştırılan mevcut paketler | Sonuç |
| --- | --- |
| Backend `test_classifier`, `test_assets`, `test_sensors_ingestion`, `test_risks_and_communications`, `test_reports`, `test_task01_data_integrity`, `test_task02_reliable_ingestion` | **40 geçti**. Fixture’ların şema sıfırlaması yalnızca bellekte veri alanı olan geçici, izole `factoryguard_test_taxonomy` PostgreSQL konteynerinde çalıştı. Paket bir Starlette TestClient `httpx` deprecation uyarısı verdi. |
| Sensör `sensor/tests/test_normalizer.py` | **21 geçti**. Yerel Zeek kayıtları ve mevcut sentetik paket fixture’ları kullanıldı. |
| Frontend `npm run test` | **7 dosya, 59 test geçti**. Görsel kayıt, envanter veri bütünlüğü, pano ve ağ regresyonları dahil. |
| Doğrudan sentetik çağrılar | Yukarıdaki hostname, OUI, doğrulama, güven puanı, Türkçe eşleme ve model önceliği sonuçları tekrar üretildi. `lab-basic.normalized.json` 7 gözlem ve 4 ilişki içeriyor. Bunlar test dosyalarına eklenmedi. |

**TASK 06D.2 için öneri.** İlk artımda uyumlu tip sözlüğü ve alan bazlı kanıt/teyit sözleşmesini ekle. İlk ayrımları RTU, historian, endüstriyel switch ve gateway ile sınırla. Router ve firewall için elle seçim ve genel kategoride güvenli geri dönüş tasarla. Hostname/OUI sonuçlarını aday olarak göster. Sonraki adımda tip ve form faktörü üzerinden erişilen Graphite görsel eşleyicisini, belirsiz sunucu/ağ cihazı/denetleyici için nötr görsellerle devreye al. Risk kuralı değişiklikleri ve otomatik toplu tarihî yeniden sınıflandırma, yan yana sonuç karşılaştırmasından sonra ayrı görevler olarak ele alınmalı.
