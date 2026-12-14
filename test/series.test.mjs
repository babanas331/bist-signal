// Geçmiş önbelleği: bugünden önceki veri günde bir kez tam çekilir, her taramada yalnızca son 5 gün.
// Yahoo yerine sahte yanıtlar; önbellekli sonuç tam veriyle birebir aynı olmalı.
import { test } from "node:test";
import assert from "node:assert/strict";

delete process.env.BIST_SYMBOLS;
const m = await import("../netlify/functions/lib/engine.mjs");

const TR = 3 * 3600e3, D = 864e5, MIN = 60e3;
const dayStart = (iso) => Date.parse(`${iso}T00:00:00Z`) - TR;
// 2026-07-01'den 2026-10-01'e iş günleri
const days = [];
for (let t = dayStart("2026-07-01"); t <= dayStart("2026-10-01"); t += D) { const wd = new Date(t + TR).getUTCDay(); if (wd >= 1 && wd <= 5) days.push(t); }
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const bars30 = [];
let px = 100;
for (const d of days) for (let k = 0; k < 18; k++) { // 09:30 … 18:00
  const t = d + (9 * 60 + 30 + k * 30) * MIN, o = px, c = px * (1 + (rnd() - 0.5) * 0.01);
  bars30.push({ t, o, h: Math.max(o, c) * 1.002, l: Math.min(o, c) * 0.998, c, v: Math.round(1000 + rnd() * 1000) });
  px = c;
}
const agg = (bs, step) => { // 30 dk → 1 saat (09:30, 10:30 …) / 1 gün
  const out = new Map();
  for (const b of bs) {
    const k = step === "1d" ? Math.floor((b.t + TR) / D) : Math.floor((b.t + TR - 30 * MIN) / 3600e3);
    const t = step === "1d" ? Math.floor((b.t + TR) / D) * D - TR + 9.5 * 3600e3 : k * 3600e3 + 30 * MIN - TR;
    const x = out.get(k);
    if (!x) out.set(k, { ...b, t }); else { x.h = Math.max(x.h, b.h); x.l = Math.min(x.l, b.l); x.c = b.c; x.v += b.v; }
  }
  return [...out.values()];
};
const series = { "30m": bars30, "1h": agg(bars30, "1h"), "1d": agg(bars30, "1d") };
const NOW = dayStart("2026-10-01") + 16 * 3600e3; // 1 Ekim 16:00

function yahooStub(log, now) {
  return async (url) => {
    const u = new URL(url), iv = u.searchParams.get("interval"), rg = u.searchParams.get("range");
    log.push(`${iv}/${rg}`);
    const all = series[iv].filter((b) => b.t <= now);
    const cutDays = { "5d": 5, "60d": 60, "2y": 9999 }[rg];
    const firstDay = days.filter((d) => d <= now).slice(-cutDays)[0];
    const bs = all.filter((b) => b.t >= firstDay);
    return Response.json({ chart: { result: [{ meta: { regularMarketTime: Math.floor(bs.at(-1).t / 1000) }, timestamp: bs.map((b) => b.t / 1000), indicators: { quote: [{ open: bs.map((b) => b.o), high: bs.map((b) => b.h), low: bs.map((b) => b.l), close: bs.map((b) => b.c), volume: bs.map((b) => b.v) }] } }] } });
  };
}
const memCache = () => { const db = new Map(); return { db, get: async (s) => db.get(s) ?? null, put: async (s, v) => { db.set(s, structuredClone(v)); } }; };
const strip = (bs) => bs.map(({ t, o, h, l, c, v }) => ({ t, o, h, l, c, v }));

test("önbellek: ilk taramada tam veri, aynı gün sonraki taramada yalnızca son 5 gün ve aynı sonuç", async () => {
  const realFetch = globalThis.fetch;
  try {
    m._resetMemo();
    const cache = memCache(), log = [];
    globalThis.fetch = yahooStub(log, NOW);
    const a = await m._loadSeries("ASELS", NOW, cache);
    assert.deepEqual(log.sort(), ["1d/2y", "1h/2y", "30m/60d"]);
    assert.ok(cache.db.get("ASELS")?.bars.length > 0, "önbelleğe yazıldı");
    log.length = 0;
    m._resetMemo(); // soğuk başlangıç: önbellek depodan okunur
    const b = await m._loadSeries("ASELS", NOW + 2 * MIN, cache);
    assert.deepEqual(log.sort(), ["1d/5d", "30m/5d"], "yalnızca küçük istekler");
    assert.deepEqual(strip(b.bars), strip(a.bars), "4 saatlik mumlar birebir aynı");
    assert.deepEqual(strip(b.daily), strip(a.daily), "günlük barlar birebir aynı");
    log.length = 0;
    await m._loadSeries("ASELS", NOW + 4 * MIN, cache); // sıcak örnek: bellekten
    assert.deepEqual(log.sort(), ["1d/5d", "30m/5d"]);
    // eski motor sürümüyle kurulmuş önbellek: aynı gün de olsa tam yenilenir
    m._resetMemo();
    cache.db.set("ASELS", { ...cache.db.get("ASELS"), v: m.ENGINE_VERSION - 1 });
    log.length = 0;
    await m._loadSeries("ASELS", NOW + 6 * MIN, cache);
    assert.ok(log.includes("1h/2y"), "sürüm değişince tam veri");
    assert.equal(cache.db.get("ASELS").v, m.ENGINE_VERSION);
  } finally { globalThis.fetch = realFetch; }
});

test("önbellek: ertesi gün tam yenilenir; çok eskiyse (boşluk) tam veriye döner", async () => {
  const realFetch = globalThis.fetch;
  try {
    m._resetMemo();
    const cache = memCache(), log = [];
    const old = dayStart("2026-09-14") + 16 * 3600e3;
    globalThis.fetch = yahooStub(log, old);
    await m._loadSeries("ASELS", old, cache); // 14 Eylül'de önbellek
    m._resetMemo();
    log.length = 0;
    // 1 Ekim: gün değişti → tam yenileme
    globalThis.fetch = yahooStub(log, NOW);
    const r = await m._loadSeries("ASELS", NOW, cache);
    assert.deepEqual(log.sort(), ["1d/2y", "1h/2y", "30m/60d"]);
    assert.equal(cache.db.get("ASELS").day, dayStart("2026-10-01"));
    assert.ok(r.bars.at(-1).t >= dayStart("2026-10-01"));
    // yenileme başarısız ve önbellek 2 hafta eski → son 5 gün boşluğu kapatamaz → tam veri denenir
    m._resetMemo();
    const stale = memCache();
    stale.db.set("ASELS", { ...cache.db.get("ASELS"), day: dayStart("2026-09-14"), bars: cache.db.get("ASELS").bars.filter((b) => b[0] < dayStart("2026-09-15")) });
    log.length = 0;
    const r2 = await m._loadSeries("ASELS", NOW, stale);
    assert.ok(log.includes("1h/2y"), "tam veri çekildi");
    assert.deepEqual(strip(r2.bars), strip(r.bars));
  } finally { globalThis.fetch = realFetch; }
});

test("endeks için de günlük veri alınır; eski biçimdeki (günlük verisiz) önbellek tam veriyle yenilenir", async () => {
  const realFetch = globalThis.fetch;
  try {
    m._resetMemo();
    const cache = memCache(), log = [];
    globalThis.fetch = yahooStub(log, NOW);
    const a = await m._loadSeries("XU100", NOW, cache);
    assert.deepEqual(log.sort(), ["1d/2y", "1h/2y", "30m/60d"]);
    assert.ok(a.daily.length > 0 && cache.db.get("XU100").daily.length > 0);
    // 2 Ekim öncesi biçim: endeks önbelleğinde günlük veri yok
    m._resetMemo();
    cache.db.set("XU100", { ...cache.db.get("XU100"), daily: null });
    log.length = 0;
    const b = await m._loadSeries("XU100", NOW + 2 * MIN, cache);
    assert.ok(log.includes("1h/2y"), "tam veri çekildi");
    assert.ok(b.daily.length > 0);
  } finally { globalThis.fetch = realFetch; }
});

test("saatlik veride 17:30 barları eksikse diğer sunucudan bir kez daha denenir", async () => {
  const realFetch = globalThis.fetch;
  try {
    m._resetMemo();
    const log = [], base = yahooStub(log, NOW);
    // query1 saatlik veriyi 17:30 barları olmadan verir (2 Ekim 2026 gecesi görülen durum)
    globalThis.fetch = async (url) => {
      const res = await base(url);
      const u = new URL(url);
      if (u.searchParams.get("interval") !== "1h" || u.hostname.startsWith("query2")) return res;
      const j = await res.json(), r = j.chart.result[0], q = r.indicators.quote[0];
      const keep = r.timestamp.map((t) => new Date(t * 1000 + TR).getUTCHours() < 17);
      const f = (a) => a.filter((_, i) => keep[i]);
      r.timestamp = f(r.timestamp);
      for (const k of Object.keys(q)) q[k] = f(q[k]);
      return Response.json(j);
    };
    const a = await m._loadSeries("ASELS", NOW, memCache());
    assert.equal(log.filter((x) => x === "1h/2y").length, 2, "saatlik veri ikinci kez istendi");
    m._resetMemo();
    globalThis.fetch = yahooStub([], NOW);
    const b = await m._loadSeries("ASELS", NOW, memCache());
    assert.deepEqual(strip(a.bars), strip(b.bars), "tam veriyle kurulan mumlarla aynı");
  } finally { globalThis.fetch = realFetch; }
});

test("mergeSeries: önbellek son gününe kadar, sonrası taze; boşlukta null", () => {
  const b = (iso, h) => ({ t: dayStart(iso) + h * 3600e3, o: 1, h: 1, l: 1, c: 1, v: 1 });
  const cached = [b("2026-09-28", 10), b("2026-09-29", 10), b("2026-09-30", 14)];
  const fresh = [{ ...b("2026-09-30", 14), c: 9 }, b("2026-10-01", 10)];
  const r = m.mergeSeries(cached, fresh);
  assert.equal(r.length, 4);
  assert.equal(r[2].c, 1, "önbellekteki gün korunur");
  assert.equal(r[3].t, dayStart("2026-10-01") + 10 * 3600e3);
  assert.equal(m.mergeSeries([b("2026-09-10", 10)], [b("2026-09-25", 10)]), null, "boşluk");
});
