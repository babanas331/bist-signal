# BIST Sinyal

[English](README.md) | **Türkçe**

> Yatırım tavsiyesi değildir. Kişisel bir öğrenme projesidir.

<p align="center"><img src="docs/site-mobile.png" width="300" alt="Telefonda BIST Sinyal"></p>

## Neden ilginç?

- ☁️ **Ücretsiz planda, kendi kendine çalışır.** Netlify zamanlanmış fonksiyonları seans boyunca 2 dakikada bir tarar. Sunucu ya da açık bilgisayar gerekmez.
- 📲 **Anında Telegram bildirimi:** hazırlanma, giriş, hedef, stop ve günlük özet.
- 🧾 **Kendini açıklar.** Her işlemde giriş, stop ve hedefin gerekçesini anlatan "Neden?" bölümü var.
- 🎯 **Aracı kurumla aynı fiyatlar.** Geçmiş mumlar resmi BIST kapanış müzayedesi fiyatlarına oturtulur, sinyaller ertesi sabah değişmez.
- 🧪 **Yazılım gibi test edilir.** Gerçek veriyle çevrimdışı testler; test geçmezse yayına çıkmaz.


BIST hisseleri için 4 saatlik sinyal takibi. "BIST Buy/Sell Pro SON" indikatörünün varsayılan ayarlarını sunucuda hesaplar, sonuçları bir web uygulamasında (PWA) gösterir ve Telegram'a bildirim gönderir.

- Kendi Netlify hesabına kurulur (aşağıdaki "Ortam değişkenleri" bölümüne bak). Canlı sitenin adresi bilerek paylaşılmadı.

## Nasıl çalışır

| Parça | Dosya | Görev |
|---|---|---|
| Zamanlanmış tarama | `netlify/functions/scan.mjs` | Hafta içi seans boyunca (09:50–18:50) 2 dakikada bir, 09:00–09:50 ve 18:50–19:10 arası 10 dakikada bir tarar, bildirim gönderir |
| Durum API'si | `netlify/functions/state.mjs` | `/api/state`: sitenin gösterdiği veri; `?refresh=1` ile yenileme |
| Telegram testi | `netlify/functions/test.mjs` | `/api/test`: bağlantı testi; `/api/test?ornek=1`: her bildirim türünden örnek (dakikada bir kez) |
| Motor | `netlify/functions/lib/engine.mjs` | Yahoo verisi, 4 saatlik mumlar, gösterge ve sinyal hesabı, mesaj metinleri |
| Bildirim akışı | `netlify/functions/lib/run.mjs` | Hangi olayın gönderileceği, tekrar deneme, durum kaydı |
| İzleme | `netlify/functions/lib/monitor.mjs` | Sorun uyarısı ve günlük özet |
| Bilanço tarihleri | `netlify/functions/lib/earnings.mjs` | Yahoo'dan sonraki bilanço tarihi (günde bir kez), açıklananları saklar |
| Site | `public/` | Tek sayfalık uygulama |

**Veri:** Yahoo Finance (yaklaşık 15 dakika gecikmeli). Son 60 gün 30 dakikalık veriden, öncesi saatlik veriden (2 yıl) kurulur. Bugünden önceki veri günde bir kez (ilk taramada) çekilip Netlify Blobs'ta saklanır (`hist-*`); her taramada yalnızca son 5 günün verisi alınır (tarama ~0,3 sn; sonuç tam veriyle birebir aynı, testli). İlk yıl yalnızca göstergelerin ısınması içindir (TradingView tüm geçmişle hesaplar); istatistikler son 1 yılın işlemlerinden. 4 saatlik mumlar BIST seansına göre: sabah 09:55–14:00, öğleden sonra 14:00–18:10.

**Resmi fiyatlar (2 Ekim 2026):** Yahoo'nun gün içi geçmiş verisinde 18:00–18:10 kapanış müzayedesi yok. Bu yüzden günün son mumu resmi kapanış yerine müzayede öncesi fiyatla kapanır ve canlıda görülen kapanış ertesi gün değişir. İş Yatırım'ın resmi verisiyle karşılaştırma (son 55 iş günü, 8 hisse) şöyle: gün içi verinin kapanışı 456 günün yalnızca 71'inde, Yahoo günlük verisinin kapanışı 456/456, en yüksek/en düşüğü 452/456 tuttu. Bu yüzden geçmiş günlerde (`officialDaily`):
- günün son mumu resmi kapanışla kapanır ve müzayede hacmi bu muma eklenir;
- mumlar günün resmi en yüksek/en düşük aralığına kırpılır, çünkü gün içi veride ara sıra hatalı fiyat olur;
- gün içi veride eksik kalan en yüksek/en düşük günün son mumuna eklenir; Yahoo 17:30 barını vermediğinde gerekir, 4 Ekim 2026'da saatlik verinin %27 gününde eksikti.

Endeks için de günlük veri çekilir. Bugünün mumuna dokunulmaz; canlıda müzayede fiyatı ~18:25'te gelir. Sonuç: fiyatlar aracı kurumlarda görülen resmi fiyatlarla aynı, geçmiş sabit kalır ve bir kararın ertesi sabah geriye dönük değişmesi önlenir.

**Mum kesinleşmesi:** Sabah mumu veride 14:00 sonrası işlem görülünce (~14:15), öğleden sonra mumu veri 18:09'a ulaşınca (kapanış müzayedesi bitmiş, gerçek saatle ~18:25; yedek kural 18:30) kesinleşir. Yahoo takılırsa yarım veriyle sinyal üretilmez; en geç ertesi sabah 09:00 taramasında kesinleşir.

**Site bölümleri:** işlemde, hazırlananlar, son kapananlar, **son 12 ay** (ayda ortalama işlem, kârlı oranı, işlem başı ve aylık getiri, ay ay tablo), takip listesi. Her satırda "Neden?" ile giriş/stop/hedef gerekçesi.

Hisseye tıklanınca şunlar görünür:
- son fiyat ve günlük değişim (aracı kurumlardaki gibi önceki işlem gününün resmi kapanışına göre);
- son ~2 ayın 4 saatlik kapanışlarıyla çizgi grafik: giriş, stop, hedef ve alış seviyesi çizgileri ile geçmiş giriş/çıkış noktaları.

Sayfa açıkken seans saatlerinde 2 dakikada bir kendiliğinden güncellenir; yalnızca kayıtlı veriyi okur, tarama başlatmaz.

**Takip listesi:** TUPRS, ASELS, THYAO, SAHOL, ISCTR (ilk seçim) ve EREGL, AKSEN, KCHOL (1 Ekim 2026 taramasıyla eklendi; yöntem aşağıda).

## Telegram bildirimleri

| Mesaj | Ne zaman |
|---|---|
| 🟡 hazırlanıyor | Kesişim oldu, skor ≥ 4; kurulum başına bir kez (koruma devredeyse belirtilir) |
| 🟢 işleme girdi | Alış seviyesi kırıldığı anda (mum kapanışı beklenmez) |
| 🔵 hedefe ulaştı | Fiyat hedefe değdiği anda |
| ⚠️ stop seviyesinin altında | Seans içinde fiyat stopun altına inince (kapanış mum sonunda kesinleşir) |
| ✅ / 🔴 kapandı | 4 saatlik mum stopun altında kapanınca ya da zaman stopunda |
| ⛔ giriş yapılmadı | Kırılım geldi ama bilanço filtresi devrede (MANIP_GUARD=1 ise tavan/taban koruması da); kurulum başına bir kez |
| 📊 Günlük özet | Her iş günü 18:40'tan sonraki ilk tarama (sitede "son günlük özet" olarak görünür) |
| ⚠️ taramada sorun var | Sorun 30 dakikadan uzun sürerse bir kez; düzelince ✅ |

**Günlük özet gelmediyse sistem çalışmıyor demektir.** Bu durumda sistem kendi uyarısını da gönderemez: Netlify panelinde sitenin durumuna ve krediye bak.

**Gecikme:** Bildirimler Yahoo'nun 15 dakikalık gecikmesi + en fazla 2 dakika tarama aralığıyla, olaydan ~15–17 dk sonra gelir (gerçek zamanlı BIST aboneliği olmayan TradingView uyarıları da ~15 dk gecikmelidir). Kapanış bildirimleri sabah mumu için ~14:17, öğleden sonra mumu için ~18:26.

Gönderilemeyen bildirim kaybolmaz: her taramada, 4 güne kadar tekrar denenir. Sayısı sitede kırmızı uyarı olarak görünür.

## Pine Script ile karşılaştırma (1 Ekim 2026)

Motor, "BIST Buy/Sell Pro SON" Pine kodunun 4 saatlik "Otomatik" profiliyle satır satır karşılaştırıldı.

**Birebir aynı:** profil (Hull 16, günlük EMA50, göreceli güç 40), NMA (EMA 120/12, λ/α), Hull ve Hull-3 (`int()` yuvarlamaları), Kalman (gain 10000), kesişim ve kurulum (`armed`, `breakWin` 5), 6 skor filtresi (günlük `close[1]`/`ema[1]`, ADX artıyor, hacim+OBV, endekse göre güç, endeks EMA50), stop emriyle giriş (`max(open, hh)`, `atr[1]`), boşluk filtresi, ilk stop 2 ATR, takip eden stop 3 ATR (seans içinde de güncellenir), hedef 2R, zaman stopu 12 mum / 1 ATR, **bilanço dönemi filtresi** (bilançodan 5 gün önce ve açıklamadan sonraki 3 mum giriş yok).

**Bilerek farklı:**
- İşlem maliyeti 0 (Pine varsayılanı %0,2; yalnızca istatistiği etkiler).
- "Hazırlanıyor" bildirimi kurulum başına bir kez (Pine skor 4'ün altına inip çıkınca tekrar uyarır).
- Tavan/taban sonrası açılan işlemler istatistiklere katılmaz (sinyaller değişmez); kara liste ve veri temizliği (aşağıda) Pine'da yok.

**Bilinen yaklaşıklıklar:**
- Bilanço tarihleri Yahoo'dan gelir (TradingView FactSet kullanır); Yahoo'nun tarihi tahmini olabilir. AKSEN için Yahoo'da tarih yok, filtre uygulanamaz. Geçmiş açıklama tarihleri Yahoo'da olmadığından filtre 1 Ekim 2026'dan önceki istatistiklere uygulanamaz; o tarihten sonra açıklananlar saklanır.
- Göstergeler ilk 1 yıl ısındıktan sonra TradingView'le aynı değere yakınsar; veri kaynağı farkı (Yahoo ↔ TradingView) küçük fiyat/hacim farkları yaratabilir.
- 60 günden eski mumlar saatlik veriden kurulur. Bu mumlarda sabah/öğleden sonra sınırı 14:00 yerine 14:30'dur; açılış, kapanış ve gün içi en yüksek/en düşük ise resmi veriden gelir.

## Eski manipülasyon dönemleri

Amaç, eski manipülasyon dönemlerinin (2020–2025 arası tavan serileri, soruşturmalar) analizleri ve istatistikleri yanıltmaması. **Canlı sinyaller indikatörle aynıdır.**

1. **İstatistik dışı bırakma:** Son 10 işlem gününde ya da gün içinde kırılımdan önce ±%9,5 hareket görülen hissede açılan işlemler kazanma oranı, kâr faktörü ve kârla kapanma ihtimali hesaplarına katılmaz; bildirimde ve sitede "⚠️ not" olarak belirtilir. Takip edilen 8 hissede 2 yılda 125 işlemin yalnızca 2'si bu durumda. İsteğe bağlı olarak Netlify'da `MANIP_GUARD=1` verilirse bu girişler engellenir (varsayılan kapalı).
2. **Kara liste** (`engine.mjs` → `EXCLUDED`): manipülasyon soruşturmalarında adı geçen hisseler takibe alınmaz, `BIST_SYMBOLS` ile eklenmeye çalışılsa da: TRHOL, OZATD, KTLEV, GUNDG, DSTKF, DERHL (SPK 2026/37, 58, 65, 66 bültenleri), HEDEF (savcılık soruşturması), HDFGS, TERA, TEHOL (soruşturma altındaki grupların şirketleri). Hepsi sayısal profilde de uç değerde: 5 yılda 47–156 tavan/taban günü (likit hisse medyanı 18).
3. **Veri temizliği:** Yahoo'nun düzeltmediği bedelsiz/bölünmeler (açılışta %25'ten büyük kalıcı sıçrama) oranla düzeltilir, hatalı fiyat barları atılır, temettü günü düşüşleri tavan/taban sayılmaz. Yapılan düzeltmeler sitede hissenin "Neden?" panelinde görünür.
4. **Hisse seçimi** manipülasyon profili temiz hisselerden yapıldı (aşağıda); seçilen hisseler tavan/taban işlemleri hariç tutulsa da tutulmasa da seçim kurallarını geçiyor.

**Hisse seçim yöntemi (1 Ekim 2026):** 89 BIST hissesi 2 yıllık veriyle, korumalı motorla test edildi. Kurallar sonuçlara bakmadan belirlendi: günlük hacimde ilk 40, en az 8 işlem, kâr faktörü > 1,2, iki yılın ikisinde de kârlı, ortalamanın üstünde (büzülmüş) kazanma oranı ve likit hisselerin medyanından temiz manipülasyon profili. Not: ilk yılın en iyileri ikinci yılda ortalamanın üstüne çıkamadı (sıra korelasyonu 0,25); geçmiş isabet geleceği zayıf tahmin eder.

## Strateji testi ve kâr (1 Ekim 2026)

38 likit hissede 2 yıllık veriyle 15 değişiklik denendi: takip stopu (2,5/3,5/4 ATR), ilk stop (1,5/2,5 ATR), zaman stopu (6–20 mum, yok), en az skor 5, hedefte çıkış (2R/3R), zorunlu XU100/günlük trend, kısa kırılım penceresi. Kabul kuralı önceden belirlendi: iki yılda da toplam getiri artmalı ve iki yılda da hisselerin çoğunda iyileşme olmalı; ayrıca komşu değerler ve 4 yarıyıl ayrı ayrı tutarlı olmalı.

- **Hiçbiri kuralı sağlam biçimde geçmedi; indikatörün varsayılan ayarları korundu** (sinyaller TradingView ile aynı kalır). Takip stopunu 3,5–4 ATR'ye genişletmek toplamı artırıyor gibi görünse de 4 yarıyılın dördünde hisselerin çoğunda sonucu kötüleştiriyor (kazanç birkaç büyük trendden geliyor). Zaman stopu 8 mum basit kuralı geçti ama komşu değerlerde ve yarıyıllarda tutarsız (şans).
- **Yeni yöntemler (2 Ekim 2026):** Pine'da olmayan 21 yöntem aynı kurallarla, 17 temiz ve 37 likit hissede denendi: başa baş stop (0,75/1/1,5R), hedeften sonra sıkı takip (1,5/2/2,5 ATR), hedefte kısmi satış (1/3, 1/2, 2/3), kapanışa göre takip stopu (2,5/3/3,5 ATR), başarısız kırılımda çıkış (0/0,5/1 ATR), NMA'dan aşırı uzaklıkta girmeme (3/4/5 ATR), seviyenin üstünde açılışta girmeme (0/0,25/0,5 ATR). Hiçbiri iki grupta birden tutarlı iyileşme sağlamadı (en iyisi başa baş 0,75R: 17 hissede +15 puan, 37 hissede −45). Kısmi satış ve sıkı takip toplam kârı düşürüyor, çünkü kazancın büyük kısmı birkaç uzun trendden geliyor. İndikatör değiştirilmedi.
- **Kâr artırma çalışması (4 Ekim 2026; 2 Ekim'e kadar en güncel veri, resmi fiyatlar, en likit 86 hisse):** 72 yöntem denendi: önceki 57 değişiklik ile piyasa rejimi filtresi (XU100 günlük EMA100/150/200), oynaklık filtreleri, yalnız sabah ya da yalnız öğleden sonra girişi, stop sonrası yeniden kurulum ve skor düşünce çıkış. Kuralları 86 hissede yalnızca "Minimum skor 3" ve "Giriş: Mum kapanışı" geçti. İkisi de takip edilen 8 hissede son 12 ayda fark yaratmıyor (sermaye 8'e bölünmüş, yıllık +%26,1'e karşı +%26,1 ve +%26,2). Minimum skor 3 son 6 ayda yarı yarıya kötü (+%6,2'ye karşı +%12,7). Mum kapanışında giriş, akşam sinyalini ertesi sabaha bırakıyor. Diğer denemeler:
  - "Günlük" profil son 2–3 yılda 4 saatlikten zayıf (8 hissede yıllık +%9,7'ye karşı +%19,0).
  - Her ay son 12 ayın en iyi hisselerini seçmek yalnızca yıllık +%5–10 verdi.
  - Bilanço filtresinin geçmiş etkisi ölçülemedi: KAP verisi üyelik istiyor, Yahoo'nun geçmiş tarihleri Nisan 2025'te bitiyor.

  Sonuç: indikatör değiştirilmedi. En etkili iyileştirme, "hazırlanıyor" seviyesine aracı kurumda stop alış emri girmek; bildirim gecikmesinin işlem başı ~%0,3–0,4 maliyetini ortadan kaldırır. Not: takip listesinin son 12 ay sonucu kısmen seçim etkisi taşır (3 hisse geçmiş başarısına bakılarak eklendi); 17 temiz hissede son 12 ay yıllık +%15.
- **Resmi kapanışla yeniden ölçüm (2 Ekim 2026):** Yukarıdaki rakamlar müzayede öncesi gün içi fiyatlarla hesaplanmıştı. Resmi fiyatlarla 17 temiz hissede 2 yılın sonucu: 263 işlem, %48 kârlı, işlem başı +%1,15, PF 1,67 (önceki ölçüm: 267 işlem, %51, +%1,28, PF 1,78). 57 değişikliğin tamamı yeniden denendi. Yalnızca "Minimum skor 3" 37 likit hissede kuralı geçti; temiz 17 hissede son yıl kötüleşti. Takip edilen 8 hissede 2 yılda toplamı artırdı (+%304 → +%400), son 12 ayda artırmadı (+%210 → +%207), en büyük düşüşü 19 puandan 43 puana çıkardı. Varsayılan 4 korundu.
- **Tavan/taban sonrası girişler** (kara liste hariç 37 hisse, 2 yıl): bu girişler çıkarıldığında toplam +%587 → +%674, işlem başı %0,94 → %1,18, kâr faktörü 1,47 → 1,62, en büyük düşüş 157 → 133 puan. Bu fark büyük ölçüde eski manipülasyon dönemlerinden (orta/küçük hisselerdeki tavan serileri) geldiği için girişler engellenmez, yalnızca istatistik dışı bırakılır; takip edilen büyük hisselerde etkisi çok küçük (2 yılda 2 işlem).
- **Gerçekleşen kârı en çok bildirim gecikmesi etkiler:** "işleme girdi" bildirimi kırılımdan ~15–17 dk sonra gelir (2 dakikalık taramayla; önceden ~15–25 dk); son 60 günde 36 girişte fiyat 20 dk sonra ortalama %0,44 (30 dk sonra %0,67) yukarıdaydı. 2 yıllık işlem başı ortalama %1,51 olduğundan bu, kârın üçte biri kadardır. "Hazırlanıyor" bildirimindeki seviyeye aracı kurumda şartlı (stop) alış emri girmek bu kaybı ortadan kaldırır (sistem açılışta 1 ATR'den büyük boşlukta ve koruma devredeyken girmez; o durumda emir iptal edilmeli).
- Rakamlar eşit ağırlıklı işlem getirilerinin toplamıdır, komisyon ve kayma hariçtir; geçmiş performans geleceği garanti etmez.

## Ortam değişkenleri (Netlify → Project configuration → Environment variables)

| Değişken | Zorunlu | Açıklama |
|---|---|---|
| `TELEGRAM_TOKEN` | Evet | @BotFather'dan alınan bot token'ı |
| `TELEGRAM_CHAT_ID` | Evet | Mesajların gideceği sohbet (@userinfobot ile öğrenilir) |
| `BIST_SYMBOLS` | Hayır | Takip listesi, örn. `TUPRS,ASELS,THYAO,SAHOL,ISCTR,EREGL,AKSEN,KCHOL` (en fazla 10; kara listedekiler alınmaz) |
| `DAILY_SUMMARY` | Hayır | `0` yapılırsa günlük özet gönderilmez |
| `MANIP_GUARD` | Hayır | `1` yapılırsa tavan/taban sonrası 10 işlem günü yeni giriş engellenir (varsayılan kapalı: sinyaller indikatörle aynı) |

Değişiklikten sonra **Deploys → Trigger deploy** gerekir (15 kredi, aşağıya bak).

## Netlify kredisi (ücretsiz plan: ayda 300)

Kredi biterse site ay sonuna kadar **kapanır** ("Site not available").

| Kalem | Maliyet |
|---|---|
| Her canlı dağıtım (GitHub'a push, Trigger deploy) | **15 kredi** |
| Zamanlanmış taramalar (ayda ~6000, önbellekle her biri ~0,3 sn) | ~5–10 kredi/ay |
| Site ziyaretleri | ihmal edilebilir |

Yani sistem kendi başına ayda ~15 kredi harcar; asıl risk sık dağıtım. Değişiklikleri biriktirip tek seferde gönder. Kullanım: Netlify → Team → Usage & billing.

`main` dalına yapılan **her push** (başka dallara push dahil, GitHub webhook dal ayırt etmez) bir canlı dağıtım başlatır.

## Değişiklik yaparken

- Netlify ücretsiz planı, commit yazarının e-postası Netlify hesabındakiyle eşleşmezse derleme yapmaz; yerel git ayarını buna göre yap.
- `npm test` internete bağlanmadan motoru ve bildirim akışını test eder (gerçek THYAO verisiyle tutarlılık testleri dahil: `test/fixtures/thyao.json`). Netlify her derlemede testleri çalıştırır; biri başarısız olursa dağıtım yapılmaz ve yayındaki sürüm çalışmaya devam eder.
- Hesaplama mantığı değişirse `engine.mjs` içindeki `ENGINE_VERSION` artırılmalı: eski olaylar yeniden hesaplanınca tekrar bildirilmez.
- Taslak dağıtım (ücretsiz) ile önce dene: `netlify deploy --build`, sonra çıkan önizleme adresinde `/api/state?refresh=1`.

## Sorun giderme

| Belirti | Kontrol |
|---|---|
| Hiç bildirim gelmiyor | `/api/test` aç. `ok:false` ise token/chat ID yanlış ya da bot engellenmiş. `/api/test?ornek=1` tüm mesaj türlerinin örneğini gönderir |
| Sitede "bildirim gönderilemedi" uyarısı | Aynı; düzelince bekleyen bildirimler kendiliğinden gönderilir |
| Sitede "veriler güncellenmedi" uyarısı | Yahoo'ya erişilemiyor olabilir; 30 dk sürerse Telegram'a uyarı da gelir |
| Bir hissede "eski veri" etiketi | O hisse son taramada alınamadı, sonraki taramada tekrar denenir |
| Günlük özet gelmedi | Netlify panelinde site durumu, kredi ve Functions → scan kayıtları |

Bot token'ı açığa çıktıysa: @BotFather → `/revoke` → yeni token'ı `TELEGRAM_TOKEN`'a gir → Trigger deploy.

## Bilinen sınırlar

- Yahoo verisi ~15 dk gecikmeli; ücretsiz ve güvenilir bir yedek BIST veri kaynağı yok.
- Yarım günlerde (bayram arifeleri, 28 Ekim) sabah mumu 15:30'da kesinleşir; o mumun kapanış bildirimleri bu saatte gelir. Erken kapanış gecikme uyarısı üretmez. 12:30 civarında başlayan gerçek bir Yahoo arızası yarım günden ayırt edilemediği için mum bilerek erken kesinleştirilmez.
- Yahoo, saatlik verinin 17:30 barlarını bazen boş verir; 2 Ekim 2026 gecesi bu Kasım–Mart arası tüm günler için oldu. Bu durumda tam yenilemede diğer sunucudan bir kez daha denenir. Kapanış zaten resmi veriden düzeltilir; kaybolan yalnızca o saatin gün içi en yüksek/en düşüğüdür.
- Yahoo, Netlify sunucularından gelen istekleri bir gün engelleyebilir; olursa 30 dk içinde uyarı gelir.
- Kârla kapanma ihtimalleri son 1 yılın birkaç düzine işlemine dayanır; kabaca okunmalı. Yatırım tavsiyesi değildir.
