// BIST Buy/Sell Pro SON — sunucu tarafı motor
// İndikatörün 4 saatlik varsayılan ayarlarını birebir uygular.

// İlk 5 kullanıcının seçimi. EREGL, AKSEN, KCHOL 1 Ekim 2026'daki 2 yıllık taramayla eklendi:
// hacimde ilk 40, ≥8 işlem, kâr faktörü >1,2, iki yılın ikisinde de kârlı, ortalamanın üstünde
// (büzülmüş) kazanma oranı ve temiz manipülasyon profili (5 yılda tavan/taban günü, hacim patlaması
// ve tavan serisi likit hisselerin medyanından az).
const DEFAULT_SYMBOLS = ["TUPRS", "ASELS", "THYAO", "SAHOL", "ISCTR", "EREGL", "AKSEN", "KCHOL"];

// Manipülasyon soruşturmalarında adı geçen hisseler takibe alınmaz (1 Ekim 2026 itibarıyla).
// Hepsi sayısal manipülasyon profilinde de uç değerde: 5 yılda 47–156 tavan/taban günü (likit hisse medyanı 18).
// Yeni bir vaka çıkarsa buraya kaynağıyla eklenir.
export const EXCLUDED = {
  TRHOL: "SPK 28.09.2026 bülten 2026/66: piyasa dolandırıcılığı tespiti, 37 kişiye suç duyurusu",
  OZATD: "SPK 25.09.2026 bülten 2026/65: piyasa dolandırıcılığı suç duyurusu",
  KTLEV: "SPK bülten 2026/58: piyasa dolandırıcılığı suç duyurusu; savcılık soruşturması",
  GUNDG: "SPK bülten 2026/58: piyasa dolandırıcılığı suç duyurusu",
  DSTKF: "SPK bülten 2026/58: piyasa dolandırıcılığı suç duyurusu; yönetimi TMSF'ye devredildi",
  DERHL: "SPK bülten 2026/37: piyasa dolandırıcılığı suç duyurusu",
  HEDEF: "İstanbul Cumhuriyet Başsavcılığı manipülasyon soruşturması (Eylül 2026)",
  HDFGS: "Hedef grubu şirketi; soruşturma altındaki grup",
  TERA: "Tera grubu şirketi; SPK işlem yasağı ve soruşturma altındaki grup",
  TEHOL: "Tera grubu şirketi; soruşturma altındaki grup",
};

// Takip listesi Netlify'da BIST_SYMBOLS ortam değişkeniyle değiştirilebilir (örn. "TUPRS,ASELS,KCHOL").
// Yahoo'yu zorlamamak ve 30 sn fonksiyon sınırında kalmak için en fazla 10 hisse.
export function parseSymbols(raw) {
  const list = String(raw || "").toUpperCase().split(/[\s,;]+/).filter((x) => /^[A-Z0-9]{2,8}$/.test(x));
  const uniq = [...new Set(list)].filter((x) => !EXCLUDED[x]).slice(0, 10);
  return uniq.length ? uniq : DEFAULT_SYMBOLS;
}
export const SYMBOLS = parseSymbols(process.env.BIST_SYMBOLS);
// BIST_SYMBOLS ile kara listeden hisse eklenmeye çalışıldıysa sitede gösterilir
export const SYMBOL_NOTES = String(process.env.BIST_SYMBOLS || "").toUpperCase().split(/[\s,;]+/)
  .filter((x) => EXCLUDED[x]).map((x) => `${x} takibe alınmadı: ${EXCLUDED[x]}`);

// Hesaplama değiştiğinde artırılır: geçmiş olaylar yeniden hesaplanınca eski sinyaller tekrar bildirilmesin
export const ENGINE_VERSION = 7;
const INDEX = "XU100";

const CFG = {
  hullLen: 16, htfLen: 50, rsLen: 40, nma1: 120, nma2: 12,
  adxLen: 14, adxMin: 20, volLen: 20, idxEmaLen: 50, minScore: 4,
  breakLen: 10, breakWin: 5, gapMult: 1.0,
  slMult: 2.0, trailMult: 3.0, tpR: 2.0, timeBars: 12, timeAtr: 1.0, cost: 0, // komisyon yok
  // Eski manipülasyon dönemleri analizi yanıltmasın: son 10 işlem gününde ±%9,5 hareket görülen hissede
  // açılan işlemler istatistiklere ve ihtimallere katılmaz, bildirimde not düşülür. Sinyaller indikatörle
  // aynı kalır; girişi engellemek için Netlify'da MANIP_GUARD=1 (varsayılan kapalı).
  guardDays: 10, limitMove: 0.095, manipGuard: process.env.MANIP_GUARD === "1",
  // Pine "Bilanço dönemi filtresi" (useEarn, varsayılan açık): bilançodan 5 gün önce ve sonraki 3 mum giriş yok
  earnDaysBefore: 5, earnBarsAfter: 3,
};

const TR_OFFSET = 3 * 3600 * 1000; // Türkiye UTC+3 (yaz saati yok)
const MIN = 60 * 1000;

// ---------------- Veri ----------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Yahoo ara sıra 429/5xx döner ya da takılır: iki sunucu arasında dönerek 3 kez dene.
// Toplam süre en kötü ~16 sn: Netlify'ın 30 sn fonksiyon sınırının altında kalır.
// first: ilk denenecek sunucu (0: query1, 1: query2)
async function yahoo(sym, interval, range, extra = "", first = 0) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(400 * attempt);
    const host = (attempt + first) % 2 ? "query2" : "query1";
    const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${sym}.IS?interval=${interval}&range=${range}${extra}`;
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`${sym} verisi alınamadı (${res.status})`);
      const j = await res.json();
      const r = j.chart?.result?.[0];
      if (!r?.timestamp?.length) throw new Error(`${sym} için veri boş geldi`);
      return parseChart(r);
    } catch (e) {
      lastErr = e.name === "TimeoutError" ? new Error(`${sym} verisi zaman aşımına uğradı`) : e;
    }
  }
  throw lastErr;
}

function parseChart(r) {
  const q = r.indicators.quote[0];
  const out = [];
  for (let i = 0; i < r.timestamp.length; i++) {
    if (q.close[i] == null || q.high[i] == null) continue;
    out.push({ t: r.timestamp[i] * 1000, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] || 0 });
  }
  out.dataTime = (r.meta?.regularMarketTime || 0) * 1000; // verideki son işlemin zamanı
  // Temettü (yalnızca events=div istendiğinde gelir): hak kullanım günü düşüşü "taban" sanılmasın
  out.divs = Object.values(r.events?.dividends || {}).map((d) => ({ t: d.date * 1000, amount: d.amount }));
  return out;
}

// Yahoo bazen bedelsiz sermaye artırımını (bölünmeyi) düzeltmez ya da tek bir hatalı fiyat basar.
// Gerçek bir hareket olamaz: BIST'te fiyat sınırı ±%10, açılış önceki kapanıştan %25 sapamaz.
// - Yeni seviye kalıcıysa (bölünme): önceki tüm barlar bu oranla düzeltilir (TradingView de böyle gösterir)
// - Sonraki bar eski seviyeye dönüyorsa (hatalı veri): o bar atılır
// - Bar içinde imkânsız uzunlukta fitil (hatalı tik): açılış/kapanış seviyesine kırpılır
// - Açılıştan kapanışa %25'ten fazla hareket (tavandan tabana en fazla ~%22 olabilir): hatalı bar, atılır.
//   Bu kontrol önce yapılır; yoksa hatalı bir kapanış sonraki barda "bölünme" sanılıp tüm geçmişi bozardı.
export function cleanBars(bars, limit = 0.25) {
  const out = bars.map((b) => ({ ...b }));
  const notes = [];
  for (let i = 0; i < out.length; i++) {
    const b = out[i];
    if (!(b.o > 0 && b.c > 0) || Math.abs(b.c / b.o - 1) > limit) {
      notes.push({ t: b.t, type: "bad" });
      out.splice(i, 1); i--;
      continue;
    }
    const top = Math.max(b.o, b.c), bot = Math.min(b.o, b.c);
    if (b.h > top * (1 + limit)) b.h = top;
    if (b.l < bot * (1 - limit)) b.l = bot;
    if (i === 0) continue;
    const prev = out[i - 1], r = b.o / prev.c;
    if (!(r > 0) || Math.abs(r - 1) <= limit) continue;
    const next = out[i + 1];
    if (next && Math.abs(next.o / prev.c - 1) <= limit) {
      notes.push({ t: b.t, type: "bad" });
      out.splice(i, 1); i--;
      continue;
    }
    for (let k = 0; k < i; k++) { const x = out[k]; x.o *= r; x.h *= r; x.l *= r; x.c *= r; x.v /= r; }
    notes.push({ t: b.t, type: "split", ratio: r });
  }
  for (const key of ["dataTime", "divs"]) if (bars[key] !== undefined) out[key] = bars[key];
  out.notes = notes;
  return out;
}

const trHour = (t) => new Date(t + TR_OFFSET).getUTCHours();
const trDay = (t) => { const d = new Date(t + TR_OFFSET); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - TR_OFFSET; };

// Saatlik/30 dakikalık barları BIST seansına göre iki 4 saatlik mumda topla:
// sabah 09:55 açılış–14:00, öğleden sonra 14:00–18:10 kapanış.
// Yahoo'nun "09:30" etiketli barı 09:55 açılışını içerir, sabah mumuna dahildir.
export function toFourHour(bars) {
  const map = new Map();
  for (const b of bars) {
    const h = trHour(b.t);
    if (h < 9 || h > 18) continue;
    const start = trDay(b.t) + (h < 14 ? 10 : 14) * 3600 * 1000;
    const cur = map.get(start);
    if (!cur) map.set(start, { t: start, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; }
  }
  const out = [...map.values()].sort((a, b) => a.t - b.t);
  for (const b of out) b.end = barEnd(b.t);
  return out;
}

// Yahoo'nun gün içi geçmiş verisinde kapanış müzayedesi (18:00–18:10) yok: günün son mumu resmi kapanış
// yerine müzayede öncesi fiyatla kapanır ve canlıda görülen müzayede fiyatı ertesi gün kaybolur. Yahoo'nun
// günlük verisi ise resmi değerlerle aynı (2 Ekim 2026, İş Yatırım'la son 55 iş günü, 8 hisse: kapanış
// 456/456, en yüksek/en düşük 452/456; gün içi verinin kapanışı yalnızca 71/456). Bu yüzden geçmiş günlerde:
// - günün son mumu resmi kapanışla kapanır, müzayede hacmi (günlük − gün içi toplam) bu muma eklenir
// - mumlar günün resmi en yüksek/en düşük aralığına kırpılır (gün içi veride ara sıra hatalı fiyat olur)
// Bugünün mumlarına dokunulmaz: canlıda müzayede fiyatı 30 dk verisine ~18:25'te gelir (bkz. confirmBars).
// Günlük veri gün içiyle tutarsızsa (kapanışlar %5'ten fazla farklı, örn. düzeltilmemiş bölünme) o gün atlanır.
export function officialDaily(bars, daily, now) {
  if (!daily?.length) return bars;
  const today = trDay(now);
  const dm = new Map(daily.map((d) => [trDay(d.t), d]));
  const byDay = new Map();
  bars.forEach((b, i) => {
    const k = trDay(b.t);
    if (k >= today) return;
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(i);
  });
  const out = bars.slice();
  for (const [k, idx] of byDay) {
    const d = dm.get(k), lastI = idx.at(-1);
    if (!d || !(d.l > 0 && d.l <= d.c && d.c <= d.h) || !(Math.abs(d.c / bars[lastI].c - 1) < 0.05)) continue;
    const clamp = (x) => Math.min(d.h, Math.max(d.l, x));
    const vol = idx.reduce((s, i) => s + (bars[i].v || 0), 0);
    for (const i of idx) {
      const b = bars[i], o = clamp(b.o), c = i === lastI ? d.c : clamp(b.c);
      out[i] = {
        ...b, o, c,
        h: Math.max(Math.min(b.h, d.h), o, c),
        l: Math.min(Math.max(b.l, d.l), o, c),
        v: i === lastI ? (b.v || 0) + Math.max(0, (d.v || 0) - vol) : b.v,
      };
    }
    // Yahoo bazen günün son saatini (17:30) vermez: gün içi en yüksek/en düşük resmi değere ulaşmıyorsa
    // eksik kalan uç değer günün son mumuna eklenir (4 Ekim 2026: saatlik verinin %27 gününde eksikti)
    const hi = Math.max(...idx.map((i) => out[i].h)), lo = Math.min(...idx.map((i) => out[i].l));
    if (d.h > hi || d.l < lo) out[lastI] = { ...out[lastI], h: Math.max(out[lastI].h, d.h), l: Math.min(out[lastI].l, d.l) };
  }
  for (const key of ["dataTime", "divs"]) if (bars[key] !== undefined) out[key] = bars[key];
  return out;
}

// Sitedeki çizgi grafik: son ~2 ayın 4 saatlik kapanışları ve son işlem gününden önceki resmi kapanış
// (günlük değişim için; hafta sonu cuma ile perşembe karşılaştırılır, aracı kurumlardaki gibi)
export function chartData(bars, daily, n = 120) {
  const last = bars.at(-1);
  if (!last) return null;
  const prev = [...daily].reverse().find((d) => trDay(d.t) < trDay(last.t));
  return { pts: bars.slice(-n).map((b) => [b.t, +b.c.toFixed(4)]), prevClose: prev ? prev.c : null };
}

// Mum kesinleşti mi? Saat tek başına yetmez: Yahoo takılırsa yarım veriyle sinyal üretilmesin.
// dataTime = hisse ve endeks verisinden geride kalanın son işlem zamanı.
// - Sabah mumu: veride 14:00 sonrası işlem görülünce (gecikmeyle ~14:15–14:20)
// - Öğleden sonra mumu: veri 18:09'a ulaştıysa (kapanış müzayedesi bitmiş, fiyat kesin; gerçek saatle
//   ~18:25) ya da yedek olarak veri ≥ 18:05 ve saat 18:30. Müzayede öncesi fiyatla kesinleşirse stop
//   kararı yanlış olabilir (1 Ekim 2026 gözlemi: müzayede fiyatı 18:05 damgasıyla ~18:21'de düştü,
//   18:09–18:10 damgalı veri ~18:26'da geldi, fiyat değişmedi)
// - Veri hiç ilerlemezse (yarım gün, kesinti): bitişten 90 dk sonra (öğleden sonra mumu için ertesi sabah)
export function confirmBars(bars, now, dataTime) {
  for (const b of bars) {
    const pm = trHour(b.t) >= 14;
    const done = pm
      ? dataTime >= b.end - 1 * MIN || (dataTime >= b.end - 5 * MIN && now >= b.end + 20 * MIN)
      : dataTime >= b.end;
    b.confirmed = done || now > b.end + 90 * MIN;
  }
}

// Seans içinde bugünün verisi 45 dakikadan eskiyse Yahoo takılmış demektir.
// (Tatil günü veri dünden kalır: o durumda uyarı verilmez.)
// Yarım günlerde (bayram arifeleri, 28 Ekim) işlem 12:30'da, kapanış seansıyla ~12:40'ta biter ve
// Yahoo'nun seans takvimi bunu bilmez: veri 12:20–12:55 arasında durduysa erken kapanış sayılır.
export function staleWarning(sym, dataTime, now) {
  const d = new Date(now + TR_OFFSET), mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const session = d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && mins >= 10 * 60 + 15 && mins <= 18 * 60;
  if (!session || trDay(dataTime) !== trDay(now) || now - dataTime <= 45 * MIN) return null;
  const dt = new Date(dataTime + TR_OFFSET), dMins = dt.getUTCHours() * 60 + dt.getUTCMinutes();
  if (dMins >= 12 * 60 + 20 && dMins <= 12 * 60 + 55) return null;
  return `${sym}: veri ${Math.round((now - dataTime) / MIN)} dakika gecikmeli`;
}

// Sabah mumu 14:00'te, öğleden sonra mumu kapanış seansıyla 18:10'da biter
export function barEnd(start) {
  return start + 4 * 3600 * 1000 + (trHour(start) < 14 ? 0 : 10 * MIN);
}

const DAY = 24 * 3600 * 1000;
const packBars = (a) => a.map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]);
const unpackBars = (a) => (a || []).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));

// Önbellekteki seriyle (bugünden önceki günler) taze veriyi birleştirir: önbelleğin son gününe kadar
// önbellek, sonrası taze veri. Taze veri önbelleğin bittiği yerden başlamıyorsa (boşluk) null döner.
export function mergeSeries(cached, fresh) {
  if (!cached.length) return null;
  if (!fresh.length) return cached;
  const cut = trDay(cached.at(-1).t) + DAY;
  if (trDay(fresh[0].t) > cut) return null;
  return [...cached.filter((b) => b.t < cut), ...fresh.filter((b) => b.t >= cut)];
}

// Saatlik veride (kesimden önceki günler) son barı 17:00'den önce biten günlerin oranı.
// Yarım günler de sayılır ama yılda birkaç gündür (%1'in altında).
export function missingLastHour(h1, cut) {
  const last = new Map();
  for (const b of h1) if (b.t < cut) last.set(trDay(b.t), Math.max(last.get(trDay(b.t)) ?? 0, trHour(b.t)));
  if (!last.size) return 0;
  let miss = 0;
  for (const h of last.values()) if (h < 17) miss++;
  return miss / last.size;
}

// Bir sembolün 4 saatlik ve günlük serisi.
// - Bugünden önceki kısım günde bir kez tam alınır ve önbelleğe konur: 2 yıl saatlik (ilk yıl göstergelerin
//   ısınması için; TradingView tüm geçmişle hesaplar), son 60 gün 30 dakikalık (14:00 sınırı tam ayrılır;
//   saatlik veride 13:30 barı sınırı aşar), 2 yıl günlük + temettüler (endeks dahil: resmi kapanış için).
// - Her taramada yalnızca son 5 günün 30 dk ve günlük verisi çekilir: tarama hafifler, 2 dakikada bir çalışabilir.
// - 30 dk verisi alınamazsa saatlik veriyle yaklaşık mum kurulmaz (farklı sinyal riski); hisse o tarama atlanır.
const memo = new Map(); // sıcak fonksiyon örneğinde önbellek bellekte kalır
async function loadSeries(sym, now, cache) {
  const today = trDay(now);
  let c = memo.get(sym);
  if ((!c || c.day !== today) && cache) c = (await cache.get(sym).catch(() => null)) || c;
  const full = async () => {
    let [h1, m30, d1] = await Promise.all([yahoo(sym, "1h", "2y"), yahoo(sym, "30m", "60d"), yahoo(sym, "1d", "2y", "&events=div")]);
    const cut = trDay(m30[0].t) + DAY; // ilk günü atla: yarım gün olabilir
    // Yahoo bazen (2 Ekim 2026 gecesi görüldü) saatlik verinin 17:30 barlarını aylarca boş verir: kapanış
    // resmi veriden düzeltilse de o saatin en yüksek/en düşüğü kaybolur. Eksikse diğer sunucudan bir kez daha
    // denenir, daha tam olan kullanılır.
    if (missingLastHour(h1, cut) > 0.05) {
      const again = await yahoo(sym, "1h", "2y", "", 1).catch(() => null);
      if (again && missingLastHour(again, cut) < missingLastHour(h1, cut)) h1 = again;
    }
    const bars = [...toFourHour(h1.filter((b) => b.t < cut)), ...toFourHour(m30.filter((b) => b.t >= cut))];
    const entry = { day: today, v: ENGINE_VERSION, bars: packBars(bars.filter((b) => b.t < today)), daily: packBars(d1.filter((d) => d.t < today)), divs: d1.divs || [] };
    memo.set(sym, entry);
    if (cache) await cache.put(sym, entry).catch(() => {});
    return { bars, dataTime: Math.max(h1.dataTime, m30.dataTime), daily: [...d1], divs: d1.divs || [] };
  };
  // Günde bir kez (ve motor sürümü değişince) tam yenileme; başarısızsa eski önbellekle devam edilir ve
  // 30 dk tekrar denenmez
  if (!c || ((c.day !== today || c.v !== ENGINE_VERSION) && !(c.failedAt > now - 30 * MIN))) {
    try { return await full(); } catch (e) { if (!c) throw e; c.failedAt = now; memo.set(sym, c); }
  }
  const [m5, d5] = await Promise.all([yahoo(sym, "30m", "5d"), yahoo(sym, "1d", "5d", "&events=div")]);
  const bars = mergeSeries(unpackBars(c.bars), toFourHour(m5));
  const daily = mergeSeries(unpackBars(c.daily), [...d5]);
  if (!bars || !daily) return full(); // önbellek çok eski ya da eski biçimde (endeks günlük verisiz): tam veriyle yeniden kur
  for (const b of bars) b.end = barEnd(b.t);
  const divs = [...(c.divs || []), ...(d5?.divs || [])].filter((d, i, a) => a.findIndex((x) => x.t === d.t) === i);
  return { bars, dataTime: m5.dataTime, daily, divs };
}

// Önbelleği ve sıcak bellek kopyasını temizler (testler için)
export function _resetMemo() { memo.clear(); }
export { loadSeries as _loadSeries };

// ---------------- Göstergeler ----------------
const nz = (x, d = 0) => (x == null || Number.isNaN(x) ? d : x);

function sma(src, len) {
  const out = Array(src.length).fill(null);
  let sum = 0, n = 0;
  for (let i = 0; i < src.length; i++) {
    if (src[i] == null) { sum = 0; n = 0; continue; }
    sum += src[i]; n++;
    if (n > len) { sum -= src[i - len]; n = len; }
    if (n === len) out[i] = sum / len;
  }
  return out;
}

function ema(src, len) {
  const out = Array(src.length).fill(null);
  const a = 2 / (len + 1);
  let prev = null, seed = [];
  for (let i = 0; i < src.length; i++) {
    const x = src[i];
    if (x == null) continue;
    if (prev == null) {
      seed.push(x);
      if (seed.length === len) { prev = seed.reduce((s, v) => s + v, 0) / len; out[i] = prev; }
      continue;
    }
    prev = a * x + (1 - a) * prev;
    out[i] = prev;
  }
  return out;
}

function rma(src, len) {
  const out = Array(src.length).fill(null);
  let prev = null, seed = [];
  for (let i = 0; i < src.length; i++) {
    const x = src[i];
    if (x == null) continue;
    if (prev == null) {
      seed.push(x);
      if (seed.length === len) { prev = seed.reduce((s, v) => s + v, 0) / len; out[i] = prev; }
      continue;
    }
    prev = (x + (len - 1) * prev) / len;
    out[i] = prev;
  }
  return out;
}

function wma(src, len) {
  const out = Array(src.length).fill(null);
  const den = (len * (len + 1)) / 2;
  for (let i = len - 1; i < src.length; i++) {
    let s = 0, ok = true;
    for (let k = 0; k < len; k++) {
      const x = src[i - k];
      if (x == null) { ok = false; break; }
      s += x * (len - k);
    }
    if (ok) out[i] = s / den;
  }
  return out;
}

const sub = (a, b) => a.map((x, i) => (x == null || b[i] == null ? null : x - b[i]));
const mul = (a, k) => a.map((x) => (x == null ? null : x * k));

function hma(src, len) {
  return wma(sub(mul(wma(src, Math.floor(len / 2)), 2), wma(src, len)), Math.round(Math.sqrt(len)));
}

function hma3(src, len) {
  const p = Math.floor(len / 2);
  const inner = sub(sub(mul(wma(src, Math.floor(p / 3)), 3), wma(src, Math.floor(p / 2))), wma(src, p));
  return wma(inner, p);
}

function kalman(x) {
  const out = Array(x.length).fill(null);
  let kf = null, velo = null;
  for (let i = 0; i < x.length; i++) {
    if (x[i] == null) { kf = null; velo = null; continue; }
    const base = kf == null ? x[i] : kf;
    const dk = x[i] - base;
    const smooth = base + dk * Math.SQRT2;
    velo = nz(velo) + dk;
    kf = smooth + velo;
    out[i] = kf;
  }
  return out;
}

function atrDmi(bars, len) {
  const tr = [], pdm = [], mdm = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1];
    if (!p) { tr.push(b.h - b.l); pdm.push(0); mdm.push(0); continue; }
    tr.push(Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c)));
    const up = b.h - p.h, down = p.l - b.l;
    pdm.push(up > down && up > 0 ? up : 0);
    mdm.push(down > up && down > 0 ? down : 0);
  }
  const atr = rma(tr, len);
  const trur = atr;
  const pr = rma(pdm, len), mr = rma(mdm, len);
  const dx = tr.map((_, i) => {
    if (trur[i] == null || pr[i] == null) return null;
    const plus = (100 * pr[i]) / trur[i], minus = (100 * mr[i]) / trur[i];
    const s = plus + minus;
    return Math.abs(plus - minus) / (s === 0 ? 1 : s);
  });
  const adx = mul(rma(dx, len), 100);
  return { atr, adx };
}

function obv(bars) {
  const out = [];
  let acc = 0;
  for (let i = 0; i < bars.length; i++) {
    if (i > 0) acc += Math.sign(bars[i].c - bars[i - 1].c) * bars[i].v;
    out.push(acc);
  }
  return out;
}

// ---------------- Sistem ----------------
// earn: { next: sonraki bilanço (ms), past: [açıklanmış bilançolar (ms)] } — yoksa bilanço filtresi uygulanmaz
export function runSystem(sym, bars, idxBars, daily, earn = null) {
  const n = bars.length;
  const close = bars.map((b) => b.c);
  const hl2 = bars.map((b) => (b.h + b.l) / 2);
  const vol = bars.map((b) => b.v);

  // NMA
  const ma1 = ema(hl2, CFG.nma1);
  const ma2 = ema(ma1, CFG.nma2);
  const lambda = CFG.nma1 / CFG.nma2;
  const alpha = (lambda * (CFG.nma1 - 1)) / (CFG.nma1 - lambda);
  const nma = ma1.map((x, i) => (x == null || ma2[i] == null ? null : (1 + alpha) * x - alpha * ma2[i]));

  // Hull + Kalman
  const a = kalman(hma(hl2, CFG.hullLen));
  const b = kalman(hma3(hl2, CFG.hullLen));

  const { atr, adx } = atrDmi(bars, CFG.adxLen);
  const volSma = sma(vol, CFG.volLen);
  const ob = obv(bars);
  const obEma = ema(ob, 20);

  // Endeks: zamanla eşleştir
  const idxMap = new Map(idxBars.map((x) => [x.t, x.c]));
  const idxC = bars.map((x) => idxMap.get(x.t) ?? null);
  for (let i = 1; i < n; i++) if (idxC[i] == null) idxC[i] = idxC[i - 1];
  const idxE = ema(idxC, CFG.idxEmaLen);

  // Üst zaman dilimi: bir önceki günlük kapanış ve günlük EMA50
  const dClose = daily.map((d) => d.c);
  const dEma = ema(dClose, CFG.htfLen);
  const dayKey = (t) => { const d = new Date(t + TR_OFFSET); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
  const dKeys = daily.map((d) => dayKey(d.t));
  const htfC = [], htfE = [], prevDay = [];
  let j = -1;
  for (let i = 0; i < n; i++) {
    const k = dayKey(bars[i].t);
    while (j + 1 < daily.length && dKeys[j + 1] < k) j++;
    htfC.push(j >= 0 ? dClose[j] : null);
    htfE.push(j >= 0 ? dEma[j] : null);
    prevDay.push(j);
  }

  // Tavan/taban notu: son 10 işlem gününde ya da o gün kırılımdan önce tavan/taban (±%9,5) görülen
  // hissede açılan işlem işaretlenir ve istatistiklere katılmaz; sinyal değişmez (MANIP_GUARD=1 ise
  // giriş engellenir). 2 yıllık testte (38 likit hisse) bu girişler avantajsızdı (PF 1,06); fark büyük
  // ölçüde eski manipülasyon dönemlerinden geliyor.
  // Yalnızca kırılımdan önce bilinen bilgi kullanılır (önceki günler, bugünün önceki mumları, mumun
  // açılışı): böylece seans içi hesap ile mum kapanışındaki hesap hep aynı sonucu verir.
  const divOn = new Map((daily.divs || []).map((d) => [dayKey(d.t), d.amount]));
  const dChg = daily.map((d, k) => (k ? d.c / Math.max(1e-9, daily[k - 1].c - (divOn.get(dKeys[k]) || 0)) - 1 : 0));
  const dayHiBefore = [], dayLoBefore = [];
  for (let i = 0; i < n; i++) {
    const same = i > 0 && dayKey(bars[i - 1].t) === dayKey(bars[i].t);
    dayHiBefore.push(same ? Math.max(dayHiBefore[i - 1], bars[i - 1].h) : -Infinity);
    dayLoBefore.push(same ? Math.min(dayLoBefore[i - 1], bars[i - 1].l) : Infinity);
  }
  const dateStr = (t) => new Date(t).toLocaleDateString("tr-TR", { day: "numeric", month: "long", timeZone: "Europe/Istanbul" });
  const pctStr = (x) => `${x >= 0 ? "+" : "−"}%${Math.abs(x * 100).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`;
  const guard = (i) => {
    const pd = prevDay[i];
    if (pd == null || pd < 1) return null;
    for (let k = pd; k > pd - CFG.guardDays && k >= 1; k--) {
      if (Math.abs(dChg[k]) >= CFG.limitMove) return `${dateStr(daily[k].t)} ${pctStr(dChg[k])} (${dChg[k] > 0 ? "tavan" : "taban"})`;
    }
    const pc = dClose[pd], hi = Math.max(dayHiBefore[i], bars[i].o), lo = Math.min(dayLoBefore[i], bars[i].o);
    if (hi >= pc * (1 + CFG.limitMove)) return `bugün ${pctStr(hi / pc - 1)} (tavana dayandı)`;
    if (lo <= pc * (1 - CFG.limitMove)) return `bugün ${pctStr(lo / pc - 1)} (tabana dayandı)`;
    return null;
  };
  // Bilanço dönemi filtresi (Pine: earnBlock = recentEarn or upcoming)
  // - upcoming: sonraki bilanço zamanı mumun açılışından sonra ve 5 günden yakın
  // - recentEarn: açıklama gününün ilk mumu ve sonraki 2 mum (Pine: barssince < 3)
  const earnFirst = (earn?.past || []).map((p) => {
    const k = dayKey(p);
    if (!n || k < dayKey(bars[0].t)) return -1;
    return bars.findIndex((x) => dayKey(x.t) >= k);
  }).filter((fb) => fb >= 0);
  const earnBlockAt = (i, t) => {
    const nx = earn?.next;
    if (nx && nx > t && nx - t < CFG.earnDaysBefore * 86400000) return `bilanço yaklaşıyor (${dateStr(nx)})`;
    for (const fb of earnFirst) if (i >= fb && i - fb < CFG.earnBarsAfter) return `bilanço yeni açıklandı (${dateStr(bars[fb].t)})`;
    return null;
  };
  const earnBlock = (i) => earnBlockAt(i, bars[i].t);
  // Son mumdan sonraki (henüz oluşmamış) mumun açılışı: aynı gün 14:00 ya da ertesi gün 10:00
  const nextBarT = () => { const lt = bars[n - 1].t; return trHour(lt) < 14 ? lt + 4 * 3600e3 : lt + 20 * 3600e3; };
  // Son mumdan sonraki (henüz oluşmamış, örn. yarın sabahki) mum için tavan/taban notu: guard() ile aynı
  // kural, son mumun günü artık "önceki gün" sayılır
  const guardAfter = () => {
    let k0 = dKeys.lastIndexOf(dayKey(bars[n - 1].t));
    if (k0 < 0) k0 = daily.length - 1;
    for (let k = k0; k > k0 - CFG.guardDays && k >= 1; k--) {
      if (Math.abs(dChg[k]) >= CFG.limitMove) return `${dateStr(daily[k].t)} ${pctStr(dChg[k])} (${dChg[k] > 0 ? "tavan" : "taban"})`;
    }
    return null;
  };

  const score = [], parts = [];
  for (let i = 0; i < n; i++) {
    const rs = CFG.rsLen;
    const fTrend = nma[i] != null && close[i] > nma[i];
    const fHtf = htfC[i] != null && htfE[i] != null && htfC[i] > htfE[i];
    const fAdx = adx[i] != null && adx[i] > CFG.adxMin && i >= 3 && adx[i - 3] != null && adx[i] > adx[i - 3];
    const fVol = !(vol[i] > 0) || (volSma[i] != null && vol[i] > volSma[i] && obEma[i] != null && ob[i] > obEma[i]);
    const fRs = i >= rs && idxC[i] != null && idxC[i - rs] != null && close[i] / close[i - rs] - 1 > idxC[i] / idxC[i - rs] - 1;
    const fIdx = idxC[i] != null && idxE[i] != null && idxC[i] > idxE[i];
    const p = { fTrend, fHtf, fAdx, fVol, fRs, fIdx };
    parts.push(p);
    score.push(Object.values(p).filter(Boolean).length);
  }

  // Skor filtrelerinin arkasındaki sayılar: sitede "neden" açıklaması için
  const detail = (i) => {
    const rs = CFG.rsLen;
    return {
      close: close[i], nma: nma[i], htfC: htfC[i], htfE: htfE[i],
      adx: adx[i], adxPrev: i >= 3 ? adx[i - 3] : null,
      vol: vol[i], volSma: volSma[i], obvUp: obEma[i] != null && ob[i] > obEma[i],
      rsStock: i >= rs ? (close[i] / close[i - rs] - 1) * 100 : null,
      rsIdx: i >= rs && idxC[i] != null && idxC[i - rs] != null ? (idxC[i] / idxC[i - rs] - 1) * 100 : null,
      idxC: idxC[i], idxE: idxE[i], atr: atr[i],
    };
  };

  const highest = (end, len) => { let m = -Infinity; for (let k = end - len + 1; k <= end; k++) if (k >= 0) m = Math.max(m, bars[k].h); return m; };

  const events = [];
  const trades = [];
  let armed = false, armedBar = null, inPos = false;
  let pos = null, lastPending = null, pendingFor = null, guardFor = null;
  // Koruma girişi engellediyse kurulum başına bir kez bildirilir
  // kind: "earn" (bilanço filtresi, Pine'da var) ya da "manip" (manipülasyon koruması, sonradan eklendi)
  const blocked = (i, setupBar, level, reason, kind) => {
    if (guardFor === setupBar) return;
    guardFor = setupBar;
    events.push({ id: `${sym}-guard-${bars[setupBar].t}`, sym, type: "guard", kind, t: bars[i].t, price: level, reason });
  };

  const lastConf = bars.map((x) => x.confirmed).lastIndexOf(true);

  const newPos = (i, t, entry, a1, sc, why) => {
    const stop = entry - a1 * CFG.slMult;
    return { bar: i, t, entry, atr: a1, stop, initStop: stop, tp: entry + (entry - stop) * CFG.tpR, hi: bars[i].h, tpHit: false, score: sc, why };
  };

  for (let i = 1; i <= lastConf; i++) {
    const bar = bars[i];
    const prevArmed = armed;
    const prevArmedBar = armedBar;
    const crossUp = a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null && b[i] > a[i] && b[i - 1] <= a[i - 1];
    const crossDn = a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null && b[i] < a[i] && b[i - 1] >= a[i - 1];
    if (crossUp) { armed = true; armedBar = i; }
    if (crossDn || (armed && i - armedBar > CFG.breakWin)) armed = false;

    let exited = false;
    if (inPos) {
      pos.hi = Math.max(pos.hi, bar.h);
      pos.stop = Math.max(pos.stop, pos.hi - atr[i] * CFG.trailMult);
      if (!pos.tpHit && bar.h >= pos.tp) {
        pos.tpHit = true;
        events.push({ id: `${sym}-tp-${bar.t}`, sym, type: "tp", t: bar.t, price: pos.tp, entry: pos.entry, stop: pos.stop });
      }
      let reason = null;
      if (bar.c < pos.stop) reason = "Stop";
      else if (i - pos.bar >= CFG.timeBars && bar.c < pos.entry + pos.atr * CFG.timeAtr) reason = "Zaman stopu";
      if (reason) {
        const ret = ((bar.c - pos.entry) / pos.entry) * 100;
        trades.push({
          sym, entryT: pos.t, exitT: bar.t, entry: pos.entry, exit: bar.c, ret: ret - CFG.cost,
          initStop: pos.initStop, stop: pos.stop, tp: pos.tp, atr: pos.atr, tpHit: pos.tpHit, score: pos.score, reason, bars: i - pos.bar, why: pos.why,
          caution: pos.caution || null,
        });
        events.push({ id: `${sym}-exit-${bar.t}`, sym, type: "exit", t: bar.t, price: bar.c, entry: pos.entry, ret, reason, tpHit: pos.tpHit });
        inPos = false; pos = null; exited = true;
      }
    }

    const hh = highest(i - 1, CFG.breakLen);
    const gap = atr[i - 1] != null && Math.abs(bar.o - bars[i - 1].c) > atr[i - 1] * CFG.gapMult;
    if (!inPos && !exited && !gap && prevArmed && score[i - 1] >= CFG.minScore && bar.h >= hh && atr[i - 1] != null) {
      const eb = earnBlock(i);
      const g = guard(i); // her zaman hesaplanır: istatistik dışı bırakma ve bilgi notu için
      if (eb || (g && CFG.manipGuard)) blocked(i, prevArmedBar, hh, eb || g, eb ? "earn" : "manip");
      else {
        const why = { crossT: bars[prevArmedBar].t, level: hh, parts: parts[i - 1], d: detail(i - 1) };
        pos = newPos(i, bar.t, Math.max(bar.o, hh), atr[i - 1], score[i - 1], why);
        pos.caution = g;
        inPos = true; armed = false;
        events.push({ id: `${sym}-entry-${bar.t}`, sym, type: "entry", t: bar.t, price: pos.entry, stop: pos.stop, tp: pos.tp, score: pos.score, caution: g });
      }
    }

    const pending = armed && score[i] >= CFG.minScore && !inPos;
    // Skor 4'ün altına inip tekrar çıkarsa aynı kurulum için tekrar bildirim yok
    // Koruma durumu bir sonraki mum için: o günün tavan/taban bilgisi ve önceki 10 gün
    const nextGuard = !pending ? null : i + 1 < n ? guard(i + 1) : guardAfter();
    const nextEarn = !pending ? null : i + 1 < n ? earnBlock(i + 1) : earnBlockAt(n, nextBarT());
    if (pending && pendingFor !== armedBar) {
      pendingFor = armedBar;
      events.push({ id: `${sym}-pending-${bars[armedBar].t}`, sym, type: "pending", t: bar.t, price: highest(i, CFG.breakLen), score: score[i], left: CFG.breakWin + 1 - (i - armedBar), guard: nextGuard, earn: nextEarn });
    }
    lastPending = pending ? {
      level: highest(i, CFG.breakLen), score: score[i], t: bar.t, crossT: bars[armedBar].t, setupBar: armedBar, guard: nextGuard, earn: nextEarn,
      // Kesişimden sonra kırılım için kalan mum sayısı (indikatör kesişim + 5 mum tanır)
      left: CFG.breakWin + 1 - (i - armedBar),
      atr: atr[i], parts: parts[i], d: detail(i),
      // Bu seviyeden girilirse kurulacak stop ve hedef (yaklaşık; kesin değerler giriş mumunda hesaplanır)
      stop: highest(i, CFG.breakLen) - atr[i] * CFG.slMult,
      tp: highest(i, CFG.breakLen) + atr[i] * CFG.slMult * CFG.tpR,
    } : null;
  }

  // Henüz kapanmamış 4 saatlik mum: seans içinde olanları hemen yakala
  const last = bars[n - 1];
  let live = false, stopWarn = false, liveStop = null;
  if (!last.confirmed && lastPending && !inPos && last.h >= lastPending.level) {
    const a1 = atr[lastConf];
    const gap = a1 != null && Math.abs(last.o - bars[lastConf].c) > a1 * CFG.gapMult;
    const eb = !gap && a1 != null ? earnBlock(n - 1) : null;
    const g = !gap && a1 != null ? guard(n - 1) : null;
    if (eb || (g && CFG.manipGuard)) {
      blocked(n - 1, lastPending.setupBar, lastPending.level, eb || g, eb ? "earn" : "manip");
      lastPending.guard = g;
      lastPending.earn = eb;
    } else if (!gap && a1 != null) {
      const why = { crossT: lastPending.crossT, level: lastPending.level, parts: lastPending.parts, d: lastPending.d };
      pos = newPos(n - 1, last.t, Math.max(last.o, lastPending.level), a1, lastPending.score, why);
      pos.caution = g;
      inPos = true; live = true;
      events.push({ id: `${sym}-entry-${last.t}`, sym, type: "entry", t: last.t, price: pos.entry, stop: pos.stop, tp: pos.tp, score: pos.score, caution: g });
      lastPending = null;
    }
  } else if (!last.confirmed && inPos) {
    // Pine'da takip eden stop seans içinde de güncellenir (mumun o anki en yüksek fiyatı ve ATR'si ile):
    // mum kapanışında karşılaştırılacak stop budur
    liveStop = Math.max(pos.stop, Math.max(pos.hi, last.h) - atr[n - 1] * CFG.trailMult);
    // Hedefe seans içinde değdiyse hemen haber ver (mum kapanışını bekleme)
    if (!pos.tpHit && last.h >= pos.tp) {
      pos.tpHit = true;
      events.push({ id: `${sym}-tp-${last.t}`, sym, type: "tp", t: last.t, price: pos.tp, entry: pos.entry, stop: liveStop });
    }
    // Fiyat stopun altında: indikatör mum kapanışında kapatır, şimdiden uyar
    if (last.c < liveStop) {
      stopWarn = true;
      events.push({ id: `${sym}-stopwarn-${last.t}`, sym, type: "stopwarn", t: last.t, price: last.c, stop: liveStop, entry: pos.entry, end: last.end });
    }
  }

  const lastPrice = last.c;
  // Bildirim kırılımdan ~15–17 dk sonra gelir (Yahoo gecikmesi): o an fiyatın giriş seviyesinden ne kadar uzaklaştığı mesajda gösterilir
  for (const e of events) if (e.type === "entry") e.cur = lastPrice;
  return {
    sym,
    price: lastPrice,
    time: last.t,
    status: inPos ? "position" : lastPending ? "pending" : "idle",
    position: inPos ? {
      entry: pos.entry, stop: liveStop ?? pos.stop, initStop: pos.initStop, tp: pos.tp, atr: pos.atr, since: pos.t, score: pos.score,
      tpHit: pos.tpHit, bars: lastConf - pos.bar, pnl: ((lastPrice - pos.entry) / pos.entry) * 100, live, stopWarn, why: pos.why,
      caution: pos.caution || null,
    } : null,
    pending: !inPos && lastPending ? lastPending : null,
    score: score[lastConf],
    parts: parts[lastConf],
    d: detail(lastConf),
    allTrades: trades,
    events: events.slice(-15),
  };
}

function tradeStats(list) {
  const n = list.length;
  const wins = list.filter((t) => t.ret > 0);
  const sumW = wins.reduce((s, t) => s + t.ret, 0);
  const sumL = -list.filter((t) => t.ret <= 0).reduce((s, t) => s + t.ret, 0);
  return {
    trades: n, wins: wins.length,
    winRate: n ? (wins.length / n) * 100 : 0,
    tpRate: n ? (list.filter((t) => t.tpHit).length / n) * 100 : 0,
    pf: sumL > 0 ? sumW / sumL : null,
    avgWin: wins.length ? sumW / wins.length : null,
    avgLoss: n - wins.length ? -sumL / (n - wins.length) : null,
  };
}

// Kârla kapanma ihtimali: hissenin kendi geçmişi, takip edilen tüm hisselerin ortak geçmişiyle harmanlanır.
// Tek hissede işlem sayısı az olduğundan ortak havuz "ön bilgi" olarak 10 işlem ağırlığıyla eklenir.
const PRIOR = 10;
function probability(all, sym, score, tpHit) {
  const pool = tpHit ? all.filter((t) => t.tpHit) : all;
  const sameScore = pool.filter((t) => t.score === score);
  const base = sameScore.length >= 8 ? sameScore : pool;
  const baseRate = base.length ? base.filter((t) => t.ret > 0).length / base.length : 0.5;
  const own = pool.filter((t) => t.sym === sym);
  const ownWins = own.filter((t) => t.ret > 0).length;
  return {
    pct: ((ownWins + PRIOR * baseRate) / (own.length + PRIOR)) * 100,
    own: { n: own.length, pct: own.length ? (ownWins / own.length) * 100 : null },
    base: { n: base.length, pct: baseRate * 100, sameScore: base === sameScore },
    tpHit,
  };
}

// earn: loadEarnings çıktısı ({ next: {SYM: ms}, past: {SYM: [ms]}, ok }) — yoksa bilanço filtresi uygulanmaz
// cache: { get(sym), put(sym, veri) } — geçmiş önbelleği (Netlify Blobs); yoksa her seferinde tam veri çekilir
export async function scanAll(earn = null, cache = null) {
  const now = Date.now();
  // Endeks ve hisseler aynı anda çekilir (sırayla çekmek 30 sn sınırını zorlar)
  // Geçmiş günlerin mumları resmi günlük veriye oturtulur (kapanış müzayedesi; bkz. officialDaily)
  const idxP = loadSeries(INDEX, now, cache).then((s) => { const b = cleanBars(officialDaily(s.bars, s.daily, now)); b.dataTime = s.dataTime; return b; });
  const errors = [];
  const settled = await Promise.all(SYMBOLS.map(async (sym) => {
    try {
      const [s, idx4] = await Promise.all([loadSeries(sym, now, cache), idxP]);
      const bars = cleanBars(officialDaily(s.bars, s.daily, now));
      bars.dataTime = s.dataTime;
      confirmBars(bars, now, Math.min(bars.dataTime, idx4.dataTime));
      const d1 = cleanBars(s.daily.filter((d) => d.t < now));
      d1.divs = s.divs;
      const symEarn = earn ? { next: earn.next?.[sym] || null, past: earn.past?.[sym] || [] } : null;
      const r = runSystem(sym, bars, idx4, d1, symEarn);
      r.earnings = { next: symEarn?.next || null, last: symEarn?.past?.at(-1) || null };
      r.chart = chartData(bars, d1);
      r.priceTime = bars.dataTime || null;
      // Veride yapılan düzeltmeler sitede gösterilir (bölünme düzeltmesi, hatalı fiyat)
      r.dataNotes = [...bars.notes, ...d1.notes].map((x) => {
        const day = new Date(x.t).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Istanbul" });
        return x.type === "split"
          ? `${day}: Yahoo verisindeki düzeltilmemiş bölünme/bedelsiz (×${x.ratio.toLocaleString("tr-TR", { maximumFractionDigits: 3 })}) düzeltildi`
          : `${day}: hatalı fiyat verisi hesaba katılmadı`;
      });
      return r;
    } catch (e) {
      errors.push(`${sym}: ${e.message}`);
      return null;
    }
  }));
  const results = settled.filter(Boolean);
  // Yahoo akışı takıldı mı? Endekse bakılır: tek bir hissede işlem durdurma (devre kesici) yanlış alarm üretmez.
  const idx4 = await idxP.catch(() => null);
  const stale = idx4 && staleWarning(INDEX, idx4.dataTime, now);
  if (stale) errors.push(stale);
  // Hiçbir hisse alınamadıysa boş sonuç kaydetme: önceki veri ekranda kalsın, tarama hata versin
  if (!results.length) throw new Error(`Veri alınamadı: ${errors.join(", ")}`);

  // İstatistik ve ihtimaller son 1 yılın işlemlerinden (önceki yıl göstergelerin ısınması için)
  const yearAgo = now - 365 * 864e5;
  // Tavan/taban sonrası (eski manipülasyon dönemlerine özgü) açılan işlemler istatistiği yanıltmasın diye dışarıda kalır
  const lastYear = (r) => r.allTrades.filter((t) => t.entryT >= yearAgo && !t.caution);
  const all = results.flatMap(lastYear);
  for (const r of results) {
    r.stats = tradeStats(lastYear(r));
    r.stats.excluded = r.allTrades.filter((t) => t.entryT >= yearAgo && t.caution).length;
    r.trades = r.allTrades.slice(-10);
    // Aylık performans tablosu için son 1 yılın kapanan işlemleri (kısa biçim: giriş, çıkış, getiri %, not)
    r.history = r.allTrades.filter((t) => t.entryT >= yearAgo).map((t) => [t.entryT, t.exitT, +t.ret.toFixed(4), t.caution ? 1 : 0]);
    delete r.allTrades;
    if (r.position) r.position.prob = probability(all, r.sym, r.position.score, r.position.tpHit);
    if (r.pending) r.pending.prob = probability(all, r.sym, r.pending.score, false);
    for (const e of r.events) if (e.type === "entry") e.prob = probability(all, e.sym, e.score, false).pct;
  }
  const earnings = earn ? { ok: earn.ok !== false, day: earn.day || null, error: earn.ok === false ? earn.error : null } : { ok: false, day: null, error: "bilanço tarihleri yüklenmedi" };
  return { updatedAt: now, dataTime: idx4?.dataTime || null, results, errors, notes: SYMBOL_NOTES, earnings, manipGuard: CFG.manipGuard, pooled: tradeStats(all) };
}

// ---------------- Telegram ----------------
const fmt = (x) => (x == null ? "-" : x.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

const pctOf = (x, base) => { const p = ((x - base) / base) * 100; return `${p >= 0 ? "+" : "−"}${fmt(Math.abs(p))}%`; };
const clock = (t) => new Date(t).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Istanbul" });

// Her iş günü seans sonunda gönderilen özet. Aynı zamanda "sistem çalışıyor" sinyalidir:
// gelmediği gün tarama hiç çalışmamış demektir (o durumda sistem kendi uyarısını da gönderemez).
export function summaryText(state, { problem = null, now = Date.now(), base = process.env.URL } = {}) {
  const today = trDay(now);
  const day = new Date(now).toLocaleDateString("tr-TR", { day: "numeric", month: "long", weekday: "long", timeZone: "Europe/Istanbul" });
  const lines = [`📊 <b>Günlük özet</b> · ${day}`];
  const results = state?.results || [];
  const hold = results.filter((r) => r.position);
  const wait = results.filter((r) => r.pending);
  lines.push(hold.length
    ? `\n<b>İşlemde (${hold.length})</b>\n` + hold.map((r) => `• ${r.sym} ${r.position.pnl >= 0 ? "+" : "−"}${fmt(Math.abs(r.position.pnl))}% · stop ${fmt(r.position.stop)} · hedef ${fmt(r.position.tp)}`).join("\n")
    : "\nAçık işlem yok.");
  if (wait.length) lines.push(`\n<b>Hazırlanan (${wait.length})</b>\n` + wait.map((r) => `• ${r.sym} ${fmt(r.pending.level)} üstü (skor ${r.pending.score}/6, ${r.pending.left} mum süre)${r.pending.earn ? " ⛔ bilanço filtresi" : r.pending.guard ? (CFG.manipGuard ? " ⛔ koruma devrede" : " ⚠️ son 10 günde tavan/taban") : ""}`).join("\n"));
  const ev = results.flatMap((r) => r.events || []).filter((e) => e.t >= today);
  const n = (type) => ev.filter((e) => e.type === type).length;
  lines.push(`\nBugün: ${n("entry")} giriş, ${n("exit")} kapanış, ${n("tp")} hedef` +
    (n("guard") ? `, ${n("guard")} giriş filtre nedeniyle yapılmadı (bilanço/manipülasyon).` : "."));
  if (state?.dataTime && trDay(state.dataTime) !== today) lines.push("Bugün BIST'te işlem görülmedi (tatil olabilir).");
  const issues = [problem, ...(state?.errors || [])].filter(Boolean);
  if (state?.unsent) issues.push(`${state.unsent} bildirim gönderilemedi`);
  lines.push(issues.length ? `⚠️ Sorun: ${[...new Set(issues)].join("; ")}` : "✅ Sistem normal çalışıyor.");
  if (base) lines.push(`<a href="${base}">Siteyi aç</a>`);
  return lines.join("\n");
}

// /api/test?ornek=1: her bildirim türünden bir örnek; biçimin gerçek Telegram botunda doğru göründüğünü sınamak için
export function sampleText(base = process.env.URL, now = Date.now()) {
  const e = { sym: "ORNEK", price: 100, stop: 94, tp: 112, entry: 100, score: 5, prob: 55, left: 4, end: trDay(now) + (18 * 60 + 10) * MIN };
  const parts = [
    eventText({ ...e, type: "pending" }, base),
    eventText({ ...e, type: "entry", cur: 100.4 }, base),
    eventText({ ...e, type: "tp", price: 112, stop: 103 }, base),
    eventText({ ...e, type: "stopwarn", price: 93.5 }, base),
    eventText({ ...e, type: "exit", price: 108, ret: 8, reason: "Stop" }, base),
    eventText({ ...e, type: "guard", kind: "earn", reason: "bilanço yaklaşıyor (30 Ekim)" }, base),
  ];
  return "🧪 <b>ÖRNEK BİLDİRİMLER</b> (gerçek sinyal değil, biçim testi)\n\n" + parts.join("\n\n— — —\n\n");
}

export function eventText(e, base = process.env.URL) {
  const link = base ? `\n<a href="${base}/#${e.sym}">Detayı sitede gör</a>` : "";
  if (e.type === "pending")
    return `🟡 <b>${e.sym}</b> hazırlanıyor\nAlış seviyesi: ${fmt(e.price)} üstü (skor ${e.score}/6)` +
      (e.left ? `\nKırılım için ${e.left} mum (~${Math.ceil(e.left / 2)} işlem günü) süre var.` : "") +
      (e.earn
        ? `\n⛔ Bilanço filtresi devrede (${e.earn}): kırılım gelse de giriş yapılmayacak.`
        : e.guard && CFG.manipGuard
          ? `\n⛔ Manipülasyon koruması devrede (${e.guard}): kırılım gelse de giriş yapılmayacak.`
          : (e.guard ? `\n⚠️ Not: son 10 işlem gününde tavan/taban görüldü (${e.guard}); bu koşulda açılan işlemler istatistiklere katılmaz.` : "") +
            `\nBu seviyeye şartlı (stop) alış emri, giriş bildiriminin ~15 dk gecikmesini (ort. %0,3–0,4 daha pahalı alım) ortadan kaldırır.`) + link;
  if (e.type === "guard")
    return `⛔ <b>${e.sym}</b> kırılım geldi ama giriş yapılmadı\n` +
      (e.kind === "earn"
        ? `Bilanço filtresi: ${e.reason}. İndikatör bilançodan önceki 5 gün ve açıklamadan sonraki 3 mum yeni işlem açmaz.`
        : `Manipülasyon koruması: ${e.guard || e.reason}. Son 10 işlem gününde tavan/taban görülen hissede yeni işlem açılmaz.`) + link;
  if (e.type === "entry")
    return `🟢 <b>${e.sym}</b> işleme girdi @ ${fmt(e.price)}\n` +
      `Stop: ${fmt(e.stop)} (${pctOf(e.stop, e.price)}) · Hedef: ${fmt(e.tp)} (${pctOf(e.tp, e.price)})\n` +
      (e.cur != null && Math.abs(e.cur / e.price - 1) >= 0.0005 ? `Şu anki fiyat: ${fmt(e.cur)} (giriş seviyesine göre ${pctOf(e.cur, e.price)})\n` : "") +
      `Skor ${e.score}/6${e.prob != null ? ` · Geçmişe göre kârla kapanma ihtimali ~%${Math.round(e.prob)}` : ""}` +
      (e.caution ? `\n⚠️ Not: son 10 işlem gününde tavan/taban görüldü (${e.caution}); geçmişte bu koşulda açılan işlemlerin avantajı düşüktü.` : "") + link;
  if (e.type === "tp")
    return `🔵 <b>${e.sym}</b> hedefe ulaştı (${fmt(e.price)}, girişe göre ${pctOf(e.price, e.entry)})\n` +
      `İşlem açık kalıyor, stop fiyatı takip ediyor (şu an ${fmt(e.stop)}).${link}`;
  if (e.type === "stopwarn")
    return `⚠️ <b>${e.sym}</b> stop seviyesinin altında: ${fmt(e.price)} (stop ${fmt(e.stop)})\n` +
      `4 saatlik mum kapanışında (saat ${clock(e.end)}) bunun altında kalırsa işlem kapanacak.${link}`;
  if (e.type === "exit")
    return `${e.ret >= 0 ? "✅" : "🔴"} <b>${e.sym}</b> kapandı @ ${fmt(e.price)}\n` +
      `Sonuç: ${e.ret >= 0 ? "+" : ""}${fmt(e.ret)}% (${e.reason !== "Stop" ? "zaman stopu: fiyat ilerlemedi" : e.ret >= 0 ? "takip eden stop, kâr korundu" : "stop"})${link}`;
  return `${e.sym}: ${e.type}`;
}

export async function sendTelegram(text) {
  const token = process.env.TELEGRAM_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return false;
  let html = true;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(1000 * attempt);
    try {
      const body = html
        ? { chat_id: chat, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } }
        : { chat_id: chat, text: text.replace(/<[^>]+>/g, ""), link_preview_options: { is_disabled: true } };
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) return true;
      // 400: mesaj biçimi reddedildi, düz metin olarak tekrar dene (bildirim kaybolmasın)
      if (res.status === 400 && html) { html = false; continue; }
      // Diğer 4xx (yanlış token/chat id) tekrar denemekle düzelmez; 429 ve 5xx düzelebilir
      if (res.status !== 429 && res.status < 500) return false;
    } catch {
      // ağ hatası ya da zaman aşımı: tekrar dene
    }
  }
  return false;
}
