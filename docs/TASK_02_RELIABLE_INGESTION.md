# TASK 02 — Güvenilir veri alımı ve kalıcı işleme konumu

15 Aralık 2026 · `feature/task-01-data-integrity` · başlangıç commit’i `b8aaebea108174838b0abb74af711685d4f2cbc2`

TASK 01 commit edilmemişti. Aynı dalda çalışıldı ve önceki değişiklikler korundu. TASK 02’nin eklediği dosyalar ve değişiklikler aşağıda listeleniyor. Commit veya push yapılmadı. Deneyler yerel örnek dosyalar, sentetik fixture’lar ve loopback üzerinden erişilen geçici PostgreSQL 16 ile yürütüldü.

## Kök nedenler ve düzeltme öncesi deney

- Zeek daemon’u değişikliği algılamak için dosyanın tamamını hash’leyip bütün dizini yeniden normalleştiriyordu. Backend, zaman aralığı uzayan bir akış için gönderilen kümülatif oturum sayısını tekrar ekliyordu. Yeni konum henüz denetlenebilir bir oturum kimliğiyle bağlı değildi.
- Zeek özeti ve PCAP haritası process belleğindeydi. Dosya adı PCAP tekrar tanımasının parçasıydı. Yeniden başlatma ve yeniden adlandırma aynı içeriği yeniden gönderiyordu.
- Gözlem ve iletişim çağrıları ayrı commit ediliyordu. Tam kopya gözlem satırı kontrolünden geçmese bile yeni bir keşif çalışması açılabiliyordu. İletişim tarafındaki zaman aralığı testi, eşzamanlı yeniden teslim veya sondan önce gelen geçerli oturum için dayanıklı bir kimlik sağlamıyordu.
- Kaynak türü toplu akışta saklanıyordu. Demo ve tarihsel veri aynı kayda sayım olarak eklenebiliyor, eski çıktıda sadece `mixed` kalıyordu. TASK 01’in tazelik kuralları tarihsel yüklemeyi canlı gözlemden zaten ayırıyordu.

Yerel karşılaştırmada her satır **gözlem / iletişim / oturum / varlık / risk bulgusu / keşif çalışması** sırasını kullanır. Risk sayısı tüm kayıt durumlarını kapsar. Her senaryo temiz bir organizasyonda koşuldu. Zeek girdisi depodaki örnek bir `conn.log` kaydından türetilmiş benzersiz UID’ler kullandı.

| Senaryo | TASK 01 | TASK 02 |
| --- | --- | --- |
| Zeek ilk 100, değişmemiş tekrar | `2/1/100/2/5/1` → `2/1/100/2/5/1` | İki koşuda da `2/1/100/2/5/1` |
| 20 ek kayıt, yeniden başlatma, 5 ek kayıt | `4/1/220/2/5/2` → `4/1/220/2/5/3` → `6/1/345/2/5/4` | `4/1/120/2/5/2` → `4/1/120/2/5/2` → `6/1/125/2/5/3` |
| Son Zeek paketinin doğrudan HTTP tekrarı | `6/1/345/2/5/5` | `6/1/125/2/5/3` |
| Eski iki uç nokta, gözlem başarılı ve iletişim kesildi, ardından tekrar | `2/0/0/2/4/1` → `2/1/125/2/5/2` | `2/0/0/2/4/1` → `2/1/125/2/5/1` |
| Yerel Modbus PCAP ilk alım, aynı ad, yeni ad, yeniden başlatma | `4/3/6/4/12/1` → `4/3/6/4/12/1` → `4/3/6/4/12/2` → `4/3/6/4/12/3` | Dört koşuda da `4/3/6/4/12/1` |
| Tarihsel ve demo aynı uç noktalara alındı | `2/1/125/2/5/1` → `4/1/250/2/5/2`, tek `mixed` akış | `2/1/125/2/5/1` → `4/2/250/2/5/2`, ayrı `historical` ve `demo` akışlarında 125’er oturum |

Tam kopya PCAP ve HTTP tekrarı bu deneyde toplam oturumu değiştirmedi. Gerçek etkileri gereksiz yeniden ayrıştırma, teslim ve keşif çalışmasıydı. Eşzamanlı kopyalar ve notlandırmaya etkileri TASK 01’de bu temel deneyin ölçümü dışındaydı. TASK 02’de eşzamanlı iki tekrar, işlem geri alımı ve demo ayrımı otomatik test edildi.

## SQLite ve teslim döngüsü

Her sensörün SQLite durumunda kaynak dizini, dosya türü, aygıt/inode kimliği, nesil, backend tarafından onaylanmış bayt konumu, Zeek TSV başlık bağlamı, işleme zamanı ve durum tutulur. Varsayılan dosya `~/.factoryguard/sensor-checkpoints.sqlite3`. `--checkpoint` veya `FG_SENSOR_CHECKPOINT_PATH` ile değiştirilebilir. Systemd, `/var/lib/factoryguard-sensor/checkpoints.sqlite3` için ayrı bir `StateDirectory` oluşturur. Kimlik doğrulama anahtarı SQLite’a yazılmaz.

- Zeek okuyucu onaylı ofsetten başlar ve tam satırları işler. Satır sonu yazılmamış veri sonraki tura kalır. Dosya başı ve onaylı kuyruğun kısa imzaları, hem kısalmayı hem aynı inode üzerinde yeniden büyümeyi saptamaya yardımcı olur. Dizin içinde tutulan ve tanınan döndürülmüş dosyanın okunmamış sonu alınabilir.
- Zeek DHCP, DNS ve uygulama kayıtları, IP başına kalıcı cihaz bağlamıyla birleştirilir. Böylece daha sonraki işlem turuna kalan DNS adı veya protokol kanıtı ilk turdaki bağlantı kaydıyla ilişkilendirilebilir. İşleme kaynak başına sınırlı bir pencereyle yürür. Zeek dosyasının tamamı her poll’da okunmaz.
- PCAP/PCAPNG, değişen dosya içeriğinin SHA-256 kimliğiyle tanınır. Değişmeyen dosya için stat parmak izi kullanılır. Aynı baytlar başka adla veya yeniden başladıktan sonra geldiğinde tekrar yüklenmez.
- SQLite WAL işlemi önce gönderilecek gövdeyi ve aday konumu `pending` satırında kalıcılaştırır. Ağ isteği SQLite işleminin dışında yapılır. Başarılı yanıt alındıktan sonra ikinci SQLite işlemi konumları ve cihaz bağlamını günceller. Gönderim veya bu sırada process kesintisi olursa kayıtlı gövde tekrar kullanılabilir.

```mermaid
flowchart TD
    A[Dosyayı onaylı ofsetten oku] --> B[Tam kayıtları ayrıştır ve bağlamı birleştir]
    B --> C[SQLite bekleyen gövde ve aday ofset]
    C --> D[Atomik alım API çağrısı]
    D --> E[PostgreSQL tesis kilidi ve teslim kimliği kontrolü]
    E -->|Önceden işlendi| H[Başarılı tekrar yanıtı]
    E -->|Yeni teslim| F[Kanıt, katkı, risk ve teslim makbuzunu yaz]
    F --> G[İşlemi commit et]
    G --> H
    H --> I[SQLite ofsetini onayla ve bekleyen satırı kapat]
    D -->|Ağ hatası veya yanıt kaybı| C
    F -->|DB hatası ve rollback| C
```

## PostgreSQL kimlikleri, işlemler ve provenans

`POST /api/v1/ingest/batches` gözlem ve iletişim parçalarını tek veritabanı işleminde alır. Başarılı işlem, keşif çalışması, varlık ve kimlik değişiklikleri, oturum katkıları, risk değerlendirmesi ve teslim makbuzunu birlikte commit eder. Aynı tesis içindeki eşzamanlı alımlar satır kilidiyle sıralanır. Makbuz `(sensor_id, kind, batch_id)`, katkı `(sensor_id, provenance, event_key)` tekilliğiyle korunur. Aynı anahtar ve farklı gövde `409` döndürür. Aynı anahtar ve gövde yeniden gönderildiğinde yeni çalışma veya sayım oluşmaz. Eski iki uç nokta korunur ve her parça ayrı kalıcı makbuz alır. Yeni exporter, API sınırını aşan bir yakalamayı kararlı alt kimliklere böler. Alt paket başına atomiklik vardır. Sensör ofseti tüm alt paketler onaylandıktan sonra ilerler.

- **Gözlem**, varlığın zaman damgalı normalize kanıt kaydıdır. Kaynak ve açık olay kimliği varsa bu kimlikle, aksi durumda normalize içerik anahtarıyla saklanır. Başarıyla tekrarlanan gövde yeni keşif çalışması üretmez.
- **Oturum**, Zeek için kaynak kimliği, bağlantı UID’si, başlangıç zamanı ve uç noktalarıyla tanınan `conn` kaydıdır. PCAP için mevcut pasif ayrıştırıcının tekil çift yönü normalleştirilmiş beşli anahtar sayımı, dosya kimliğine bağlı katkı olarak alınır. Paket sayısı ayrı bir kavramdır. UID bulunmayan watch kayıtlarında dosya nesli ve satır konumu da kimliğe girer.
- **İletişim**, tesis, yönlü kaynak/hedef varlığı, taşıma ve hedef porta göre toplanmış satırdır. Demo ve operasyonel gruplar ayrı tutulur. Yeni olaylar zaman sırasından bağımsız eklenebilir. İlk ve son zaman katkıların min/max değeridir. Aynı oturumun daha güçlü protokol kanıtı sayıyı artırmaz. Eşit güçte çelişen protokol kanıtları tek bir kesin protokol olarak sunulmaz.
- Katkı satırı sensör, biçim, kaynak, olay kimliği, varsa yakalama kimliği, kanıt düzeyi, oturum sayısı ve olay zamanını saklar. PostgreSQL oluşturulma zamanı teslim zamanıdır. Grafik ve varlık ayrıntısı biçim ve kaynak bazında katkı toplamlarını gösterir. Birden çok sensör varsa toplu satır tek sensöre atfedilmez. Eski bir kayıtta katkı dağılımı bulunmuyorsa API boş liste verir.
- Demo gözlemleri operasyonel varlığın güncel kimliğini veya tazeliğini güncellemez. Demo akışının onayı operasyonel bulguyu kabul edilmiş saymaz. Duruş hesabı açıkça demo olduğu bilinen varlıkları ve bunların bulgularını dışarıda tutar. Yalnızca demo kanıtı olduğu mevcut provenanstan anlaşılabilen eski varlıklar da dışarıda kalır. Kaynağı bilinmeyen geçmiş satırlara yeni sınıf atanmaz. Tarihsel dosya yüklemesi son canlı sensör gözlemini ileri taşımaz.

## Göç ve geçmiş sayaçlarla çalışma

Önce TASK 01 başı `a421db2e910f` doğrulandı. Yeni baş `b723f480cd19`. Backend ve yeni sensör sürümünü birlikte devreye alın. Tasarlanan geçiş sırası DB yedeği, eski yazıcıları durdurma, doğru hedefte `alembic upgrade head`, backend’i başlatma ve kalıcı dizinle sensörü başlatmadır. Önceki akış satırları, zamanlar ve sayaçlar yerinde durur. Yeni katkılar ayrı kimlikli yönetilen akışlara gider. Geçmişte eşleşen anahtarlar, güvenilir olay kanıtı olmadan yeni kayıtlara birleştirilmez.

Otomatik rollback, önceki iletişim tekillik kısıtını geri yükler. Yeni ayrı satırlar eski kısıtla çakışırsa PostgreSQL downgrade’i durdurur. Canlı yazımlar başladıktan sonra geri dönüşte doğrulanmış snapshot/restore planı gerekir. Gelecekte geçmiş sayaçların düzeltilmesi için salt okunur fark raporu, izinli orijinal dosyalarla yan yana yeniden hesap, kapsam bazında idempotent eşleştirme, operatör onayı ve uygulama öncesi/sonrası denetim kaydı önerilir.

Bağımsız dolu fixture, TASK 01 şemasında iki varlık, bir akış, bir keşif çalışması ve `unknown` kökenli **345** oturumla hazırlandı. `a421db2e910f → b723f480cd19 → a421db2e910f → b723f480cd19` boyunca satır kimlikleri, olay zamanları, kaynak ve sayılar aynı kaldı. Göç geçmiş akışa `flow_key` veya yapay katkı üretmedi. Tam pytest oturumunun Alembic fixture’ı ayrıca boş veritabanında `base → head → base → head` yolunu çalıştırdı.

## Performans ve doğrulama

`test_bulk_ingestion_and_risk_evaluation_performance` için 80 varlık, 120 iletişim ve **5 saniye** eşiği aynı kaldı. Windows ve loopback PostgreSQL 16 üzerinde her seri üç ayrı pytest süreciyle çalıştırıldı. SQL sayaçları yalnızca alım işlevleri içindeki cursor çağrılarını, commit ölçümü flush dahil uygulama düzeyindeki `Session.commit()` çağrısını kapsar. İç içe zamanlar toplam oluşturmaz.

| Ölçüm | TASK 01 kodu, uygulama öncesi üç tekrar | TASK 02 üç tekrar |
| --- | --- | --- |
| İki alım işlevinin toplamı, min / medyan / maks | 2,431 / 2,471 / 2,706 sn | 1,189 / 1,392 / 1,516 sn |
| Testin ölçtüğü iki HTTP çağrısı, min / medyan / maks | Bu profil setinde ayrı zamanlanmadı | **1,211 / 1,421 / 1,545 sn** |
| Alım içindeki SQL çağrısı | 2.150 | **900** |
| Risk değerlendirmesi, medyan ve SQL çağrısı | 0,823 sn, 640 | 0,794 sn, 640 |
| Varlık çözümleme, medyan | 279 ms, iletişim uç noktaları ayrıca 264 ms | 297 ms, toplu uç nokta ön okuması 8 ms, bellekten uç nokta çözme yaklaşık 0,65 ms |
| Tanımlayıcı işleme, medyan | 502 ms, 480 SQL çağrısı | 47 ms, 1 toplu SQL çağrısı |
| SQL’de geçen toplam süre, medyan | 1,665 sn | 0,916 sn |
| Gözlem alımı ve yazımı, medyan | Eski iç içe alım ölçümünde 1,377 sn, risk ve commit dahil | 373 ms, toplu yazım ve tanımlayıcılar dahil, risk ve commit ayrı |
| İletişim işleme, medyan | Eski iç içe alım ölçümünde 1,109 sn, risk ve commit dahil | 100 ms, bunun yaklaşık 9 ms’si katkı özetleme |
| Gözlem kimliği üretimi ve commit, medyan | Hash 3,9 ms, commit ayrı örneklenmedi | Hash 0,63 ms, flush dahil commit 5,6 ms |

TASK 01 raporundaki **5,84 sn** tam koşu ve **7,31 sn** tekil koşu, başka bir çalışma oturumuna aittir. TASK 02 öncesi yukarıdaki üç profilli tekrar da geçti. Sorgu azalması, varlıkları toplu okuma ve tanımlayıcıları tek upsert ile işleme değişiklikleriyle doğrudan gözlendi. Kalan en büyük süre risk değerlendirmesinde. Ayrı giriş şeması profili **1,277 sn** sürdü ve Pydantic normalizasyonu **1,90 ms** ölçüldü. Bu ek koşu üçlü seriye dahil edilmedi. İlk yeniden başlatma denemesi Docker durduğu için veritabanına erişemedi ve iş yükünü ölçmedi. Docker başlatıldıktan sonra profil tamamlandı.

| Kontrol | Sonuç |
| --- | --- |
| Sensör pytest | **52 geçti**, 0 başarısız, 0 atlandı. TASK 01’de 47 geçti. |
| Backend pytest, izole PostgreSQL 16 | **90 geçti**, 0 başarısız, 0 atlandı. 21,53 sn ve bir Starlette uyarısı. TASK 01’de 83 geçti ve performans testi başarısızdı. |
| Mevcut performans testi, ayrı tekrar | **3/3 geçti**. İş yükü 1,545 sn, 1,421 sn ve 1,211 sn. |
| Frontend Vitest | **14 geçti**, 0 başarısız, 0 atlandı, 3 dosya. |
| TypeScript ve Vite üretim derlemesi | Başarılı. `tsc --noEmit -p tsconfig.json` ve geçici `outDir` ile `vite build`. Mevcut derleme önbelleği ve çıktı dizini korundu. Rolldown mevcut `use no memo` uyarısını verdi. |
| Lint | Repo ve CI’da çalıştırılabilir lint adımı bulunmadı. |

TASK 01 kapsamındaki tazelik, `null` skor, harf notu ve envanter filtreleri regresyonları tam paketle geçti. TASK 02 testleri, eski ayrı isteklerle kısmi teslimi, yeni atomik uçta rollback’i, commit sonrası yanıt kaybını, eşzamanlı tekrarları, sıra dışı olayları, yeni adla PCAP’i ve **100 → 100 → 120 → 120 → 125** akışını kapsadı.

## TASK 02 dosya kapsamı

- Sensör `sensor/checkpoint.py`, `daemon.py`, `cli.py`, `exporter/http_exporter.py`, `normalizer/normalize.py`, `parsers/{zeek,pcap_binary}.py` ve `deployment/systemd/factoryguard-sensor.service`.
- Backend `backend/app/models/{asset,ingestion,__init__}.py`, `modules/ingestion/{schemas,router,service,provenance}.py`, `modules/sensors/{router,jobs}.py`, `modules/assets/{router,schemas}.py`, `modules/communications/router.py`, `modules/risk_engine/{service,posture}.py` ve demo CLI. Göç `backend/migrations/versions/20261215_b723f480cd19_reliable_ingestion.py`.
- Arayüz `frontend/src/types/api.ts`, `utils/telemetryStatus.ts`, `pages/{AssetDetailPage,DashboardPage,SensorsPage}.tsx`. Görsel sistem korundu.
- Regresyonlar `backend/tests/test_task02_reliable_ingestion.py`, `sensor/tests/test_persistent_checkpoint.py` ve kalıcı durum dizini kullanan mevcut daemon fixture’ı.

## Sınırlar ve önerilen TASK 03

Kimliksiz eski müşterilerin birbiriyle örtüşen kümülatif snapshot’ları, tam gövde veya normalleştirilmiş kayıt tekrarı dışında güvenli biçimde oturumlara ayrılamaz. Aynı fiziksel oturumu içeren farklı PCAP’ler ve farklı sensörler, ayrı kaynak katkılarıdır. Yakalamaların örtüşmesini fiziksel oturum düzeyinde azaltmak için ek veri gerekir. Silinen, sıkıştırılan veya izlenen dizinden taşınan dosyanın henüz okunmamış baytları kurtarılamaz. Kısa dosya imzaları ve stat önbelleği, kontrollü dosya üreticisi varsayımına dayanır. PCAP spool üreticisi tamamlanmamış dosyaları geçici adla yazıp tamamlanınca adlandırmalı. PCAP ayrıştırması değişen yakalama için hâlâ belleğe okur. SQLite bağlamı, dosya bilgileri ve PostgreSQL teslim kimlikleri için otomatik ömür sınırı tanımlanmadı.

Önerilen TASK 03, kontrollü geçmiş sayaç mutabakatı, saklama ve geri yükleme politikası, uzun süreli SQLite/PostgreSQL yük ölçümü ve gerçek Zeek döndürme koşullarının izole laboratuvar doğrulamasını kapsamalı. TASK 03 başlatılmadı.
