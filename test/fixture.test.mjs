// Gerçek veriyle (THYAO, 1 Ekim 2026'da kaydedildi) motorun tutarlılık testleri.
// Sinyallerin kendisini değil, her koşulda doğru olması gereken kuralları sınar; bu yüzden
// strateji bilerek değiştirilse de geçerli kalır.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

delete process.env.BIST_SYMBOLS;
const m = await import("../netlify/functions/lib/engine.mjs");
const fx = JSON.parse(fs.readFileSync(new URL("./fixtures/thyao.json", import.meta.url), "utf8"));
const unpack = (a) => a.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
const dayOf = (t) => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);

// cut: o ana kadarki veri; live: son mum henüz kapanmamış gibi
function run(cut = Infinity, live = false) {
  const bars = unpack(fx.bars).filter((b) => b.t <= cut).map((b) => ({ ...b, end: m.barEnd(b.t) }));
  const daily = unpack(fx.daily).filter((d) => d.t <= cut);
  daily.divs = fx.divs;
  m.confirmBars(bars, fx.capturedAt, fx.dataTime);
  if (live) bars[bars.length - 1].confirmed = false;
  return { r: m.runSystem(fx.sym, bars, unpack(fx.idx), daily), bars, daily };
}

test("işlemler tutarlı: giriş mum aralığında, çıkış kapanışta, hedef 2R, üst üste binme yok", () => {
  const { r, bars } = run();
  const at = new Map(bars.map((b, i) => [b.t, i]));
  assert.ok(r.allTrades.length >= 3, "test verisinde yeterli işlem olmalı");
  let prevExit = -Infinity;
  for (const t of r.allTrades) {
    const ei = at.get(t.entryT), xi = at.get(t.exitT);
    assert.ok(ei != null && xi != null && xi > ei);
    assert.ok(t.entry >= bars[ei].l - 1e-9 && t.entry <= bars[ei].h + 1e-9, "giriş fiyatı mumun içinde");
    assert.equal(t.exit, bars[xi].c, "çıkış mum kapanışında");
    assert.ok(t.initStop < t.entry && t.tp > t.entry);
    assert.ok(Math.abs(t.tp - t.entry - 2 * (t.entry - t.initStop)) < 1e-6, "hedef = giriş + 2 × risk");
    assert.ok(t.stop >= t.initStop - 1e-9, "stop yalnızca yukarı taşınır");
    if (t.reason === "Stop") assert.ok(t.exit < t.stop + 1e-9, "stop kapanışın üstünde olmalı");
    assert.ok(t.entryT > prevExit, "işlemler üst üste binmez");
    assert.ok(Number.isFinite(t.ret));
    prevExit = t.exitT;
  }
});

// Tavan/taban sonrası 10 işlem günü içinde (ya da gün içinde kırılımdan önce) açılan girişler — bağımsız hesap
function limitHits(r, bars, daily) {
  const divOn = new Map(fx.divs.map((d) => [dayOf(d.t), d.amount]));
  const limit = daily.map((d, k) => k > 0 && Math.abs(d.c / (daily[k - 1].c - (divOn.get(dayOf(d.t)) || 0)) - 1) >= 0.095);
  return r.allTrades.map((t) => {
    const e = daily.findIndex((d) => dayOf(d.t) === dayOf(t.entryT));
    let hit = false;
    for (let k = e - 10; k < e; k++) if (limit[k]) hit = true;
    const pc = daily[e - 1].c, ei = bars.findIndex((b) => b.t === t.entryT);
    for (let k = ei; k >= 0 && dayOf(bars[k].t) === dayOf(t.entryT); k--) {
      for (const p of k === ei ? [bars[k].o] : [bars[k].h, bars[k].l]) if (Math.abs(p / pc - 1) >= 0.095) hit = true;
    }
    return { t, hit };
  });
}

test("eski manipülasyon koşulu: tavan/taban sonrası girişler engellenmez, işaretlenir (sinyal indikatördeki gibi)", () => {
  const { r, bars, daily } = run();
  const hits = limitHits(r, bars, daily);
  for (const { t, hit } of hits) assert.equal(!!t.caution, hit, `${dayOf(t.entryT)} işareti`);
  assert.ok(hits.some((x) => x.hit), "test verisinde en az bir işaretli giriş olmalı");
  assert.ok(!r.events.some((e) => e.type === "guard" && e.kind === "manip"), "varsayılan: manipülasyon nedeniyle engelleme yok");
});

test("MANIP_GUARD=1 verilirse işaretli girişler engellenir", async () => {
  process.env.MANIP_GUARD = "1";
  const g = await import("../netlify/functions/lib/engine.mjs?koruma");
  delete process.env.MANIP_GUARD;
  const bars = unpack(fx.bars).map((b) => ({ ...b, end: g.barEnd(b.t) }));
  const daily = unpack(fx.daily); daily.divs = fx.divs;
  g.confirmBars(bars, fx.capturedAt, fx.dataTime);
  const guarded = g.runSystem(fx.sym, bars, unpack(fx.idx), daily);
  const flagged = run().r.allTrades.filter((t) => t.caution).map((t) => t.entryT);
  assert.ok(flagged.length >= 1);
  for (const t of flagged) assert.ok(!guarded.allTrades.some((x) => x.entryT === t), "işaretli giriş engellenir");
  assert.ok(guarded.events.some((e) => e.type === "guard" && e.kind === "manip"));
});

test("seans içi hesap, mum kapanışındakiyle aynı kararı verir (çelişen bildirim yok)", () => {
  const full = run().r;
  for (const t of full.allTrades) {
    const { r } = run(t.entryT, true);
    assert.equal(r.position?.since, t.entryT, `${dayOf(t.entryT)} girişi seans içinde de görülmeli`);
    assert.ok(Math.abs(r.position.entry - t.entry) < 1e-9, "aynı giriş fiyatı");
    assert.equal(r.position.live, true);
    assert.equal(r.position.caution || null, t.caution || null, "seans içinde de aynı işaret");
  }
  for (const g of full.events.filter((e) => e.type === "guard")) {
    const { r } = run(g.t, true);
    assert.equal(r.position, null, "engellenen giriş seans içinde de açılmaz");
    assert.ok(r.events.some((e) => e.id === g.id), "seans içinde aynı engelleme bildirimi");
  }
});

test("aynı veriyle her çalıştırmada aynı sonuç", () => {
  assert.equal(JSON.stringify(run().r), JSON.stringify(run().r));
});

test("bilanço filtresi (Pine useEarn): açıklama günü ve sonraki 2 mum ile 5 gün öncesi giriş yok", () => {
  const base = run().r;
  const t = base.allTrades.at(-1);
  const runE = (earn) => {
    const bars = unpack(fx.bars).map((b) => ({ ...b, end: m.barEnd(b.t) }));
    const daily = unpack(fx.daily); daily.divs = fx.divs;
    m.confirmBars(bars, fx.capturedAt, fx.dataTime);
    return m.runSystem(fx.sym, bars, unpack(fx.idx), daily, earn);
  };
  const dayStart = (ms) => { const d = new Date(ms + 3 * 3600e3); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 3 * 3600e3; };
  // açıklama girişin olduğu gün 08:00'de: o günün mumları engellenir
  let r = runE({ next: null, past: [dayStart(t.entryT) + 8 * 3600e3] });
  assert.ok(!r.allTrades.some((x) => x.entryT === t.entryT), "açıklama günü giriş yok");
  assert.ok(r.events.some((e) => e.type === "guard" && e.kind === "earn"), "bilanço engelleme olayı");
  // sonraki bilanço girişten 2 gün sonra: giriş "yaklaşıyor" penceresinde
  r = runE({ next: t.entryT + 2 * 864e5, past: [] });
  assert.ok(!r.allTrades.some((x) => x.entryT === t.entryT), "bilançodan 5 gün önce giriş yok");
  // çok uzak bilanço tarihi işlemleri değiştirmez
  r = runE({ next: fx.capturedAt + 60 * 864e5, past: [] });
  assert.deepEqual(r.allTrades.map((x) => x.entryT), base.allTrades.map((x) => x.entryT));
});

test("seans içi takip eden stop, mum kapanışında kullanılan stopla aynı (Pine ile tutarlı)", () => {
  const full = run().r;
  const exits = full.allTrades.filter((t) => t.reason === "Stop");
  assert.ok(exits.length >= 1);
  for (const t of exits) {
    const { r } = run(t.exitT, true);
    assert.ok(r.position, "çıkış mumu kapanmadan pozisyon açık görünür");
    assert.ok(Math.abs(r.position.stop - t.stop) < 1e-9, `seans içi stop ${r.position.stop} = kapanıştaki stop ${t.stop}`);
    assert.equal(r.position.stopWarn, true, "fiyat stopun altında: uyarı");
  }
});
