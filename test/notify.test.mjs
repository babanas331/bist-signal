// Bildirim akışı testleri: sahte depo, sahte tarama ve sahte Telegram ile, internete bağlanmadan.
import { test } from "node:test";
import assert from "node:assert/strict";

delete process.env.BIST_SYMBOLS;
delete process.env.DAILY_SUMMARY;
const { runScan } = await import("../netlify/functions/lib/run.mjs");
const { health, dailySummary } = await import("../netlify/functions/lib/monitor.mjs");
const { ENGINE_VERSION } = await import("../netlify/functions/lib/engine.mjs");

const H = 3600e3;
const memStore = () => {
  const db = new Map();
  return {
    db,
    get: async (k) => (db.has(k) ? structuredClone(db.get(k)) : null),
    setJSON: async (k, v) => { db.set(k, structuredClone(v)); },
    delete: async (k) => { db.delete(k); },
  };
};

// Telegram yerine: mode "ok" | "down" (gönderemez)
const telegram = () => {
  const t = { mode: "ok", sent: [] };
  t.send = async (text) => { if (t.mode !== "ok") return false; t.sent.push(text); return true; };
  return t;
};

function setup() {
  const store = memStore(), tg = telegram(), now = Date.now();
  const world = { events: [], fail: null };
  const scan = async () => {
    if (world.fail === "all") throw new Error("Veri alınamadı");
    const results = [{ sym: "TUPRS", price: 1, events: world.events }];
    if (world.fail !== "ASELS") results.push({ sym: "ASELS", price: 2, events: [] });
    return { updatedAt: Date.now(), errors: [], results };
  };
  const ev = (type, ago) => ({ id: `TUPRS-${type}-${now - ago}`, sym: "TUPRS", type, t: now - ago, price: 10, stop: 9, tp: 12, entry: 10, score: 5, ret: 3, reason: "Stop", end: now, left: 4 });
  const run = (o = {}) => runScan({ store, scan, send: tg.send, siteUrl: "https://x.app", earnings: async () => null, ...o });
  return { store, tg, world, ev, run, state: () => store.db.get("state") };
}

test("ilk çalıştırma geçmişi bildirmez, yeni olay bir kez bildirilir", async () => {
  const s = setup();
  s.world.events.push(s.ev("entry", 30 * H));
  assert.equal((await s.run()).sent, 0);
  s.world.events.push(s.ev("entry", 1 * H));
  assert.equal((await s.run()).sent, 1);
  assert.match(s.tg.sent.at(-1), /işleme girdi/);
  assert.equal((await s.run()).sent, 0, "aynı olay ikinci kez gitmez");
});

test("Telegram çökükse olay kaybolmaz, düzelince gönderilir; sayaç sitede görünür", async () => {
  const s = setup();
  await s.run();
  s.tg.mode = "down";
  s.world.events.push(s.ev("exit", 0.5 * H));
  assert.equal((await s.run()).failed, 1);
  assert.equal(s.state().unsent, 1);
  await s.run({ notify: false });
  assert.equal(s.state().unsent, 1, "Yenile sayacı sıfırlamaz");
  s.tg.mode = "ok";
  assert.equal((await s.run()).sent, 1);
  assert.equal(s.state().unsent, 0);
});

test("son otomatik tarama zamanı yalnızca zamanlanmış taramada güncellenir", async () => {
  const s = setup();
  await s.run();
  const t1 = s.state().lastScheduled;
  assert.ok(t1 > 0);
  await new Promise((r) => setTimeout(r, 5));
  await s.run({ notify: false });
  assert.equal(s.state().lastScheduled, t1, "Yenile değiştirmez");
  await s.run();
  assert.ok(s.state().lastScheduled > t1);
});

test("Yenile butonu bildirim göndermez, sonraki zamanlanmış tarama gönderir", async () => {
  const s = setup();
  await s.run();
  s.world.events.push(s.ev("pending", 0.1 * H));
  await s.run({ notify: false });
  assert.equal(s.tg.sent.length, 0);
  assert.equal((await s.run()).sent, 1);
});

test("alınamayan hisse eski veriyle kalır; hiç veri yoksa kayıt silinmez", async () => {
  const s = setup();
  await s.run();
  s.world.fail = "ASELS";
  await s.run();
  const asels = s.state().results.find((r) => r.sym === "ASELS");
  assert.equal(asels.stale, true);
  s.world.fail = null;
  await s.run();
  assert.equal(s.state().results.find((r) => r.sym === "ASELS").stale, undefined);
  const before = JSON.stringify(s.state());
  s.world.fail = "all";
  await assert.rejects(s.run());
  assert.equal(JSON.stringify(s.state()), before);
});

test("takip listesine yeni eklenen hissenin geçmiş olayları bildirilmez", async () => {
  const s = setup();
  await s.run();
  const st = s.store.db.get("state");
  delete st.symbols;
  st.results = st.results.filter((r) => r.sym === "TUPRS"); // eski durum: yalnızca TUPRS biliniyordu
  const old = { id: "ASELS-entry-x", sym: "ASELS", type: "entry", t: Date.now() - 2 * H, price: 1, stop: 1, tp: 1, score: 4 };
  s.world.events.push(s.ev("entry", 0.5 * H));
  const scan = async () => ({ updatedAt: Date.now(), errors: [], results: [{ sym: "TUPRS", events: s.world.events }, { sym: "ASELS", events: [old] }] });
  const r = await runScan({ store: s.store, scan, send: s.tg.send, earnings: async () => null });
  assert.equal(r.sent, 1, "yalnızca bilinen hissenin yeni olayı gider");
  assert.ok(!s.tg.sent.some((x) => x.includes("ASELS")));
  assert.deepEqual(s.state().symbols, ["TUPRS", "ASELS"]);
});

test("motor sürümü değişince eski olaylar susturulur, yeni olay gönderilir", async () => {
  const s = setup();
  await s.run();
  s.store.db.get("state").version = ENGINE_VERSION - 1;
  s.world.events.push(s.ev("stopwarn", 20 * H), s.ev("exit", 2 * H));
  const r = await s.run();
  assert.equal(r.sent, 1);
  assert.match(s.tg.sent.at(-1), /kapandı/);
});

test("süre bütçesi aşılırsa kalan bildirimler sonraki taramaya kalır", async () => {
  const s = setup();
  await s.run();
  s.world.events.push(s.ev("entry", 0.3 * H), s.ev("tp", 0.2 * H));
  let clock = Date.now();
  const r = await s.run({ now: () => (clock += 15e3) }); // her çağrıda 15 sn ilerleyen saat
  assert.ok(r.failed >= 1);
  const r2 = await s.run();
  assert.equal(r.sent + r2.sent, 2, "toplamda ikisi de gider, hiçbiri iki kez gitmez");
});

test("sağlık uyarısı: 30 dk sonra bir kez, düzelince haber", async () => {
  const store = memStore(), tg = telegram();
  let now = Date.parse("2026-10-01T10:00:00Z");
  const step = (p) => health(p, { store, send: tg.send, now: (now += 10 * 60e3) });
  await step("hata"); await step("hata");
  assert.equal(tg.sent.length, 0);
  await step("hata"); await step("hata");
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0], /30 dakikadır/);
  await step("hata");
  assert.equal(tg.sent.length, 1, "tekrar etmez");
  await step(null);
  assert.match(tg.sent.at(-1), /tekrar normal/);
  await step("hata"); await step(null);
  assert.equal(tg.sent.length, 2, "kısa hata uyarı üretmez");
});

test("günlük özet: 18:40'tan önce yok, sonra günde bir kez; gönderilemezse tekrar denenir", async () => {
  const store = memStore(), tg = telegram();
  const state = { results: [], errors: [], dataTime: Date.parse("2026-10-01T15:09:00Z") };
  const at = (hhmm) => Date.parse(`2026-10-01T${hhmm}:00Z`) - 3 * H; // TR saati
  const go = (hhmm) => dailySummary({ state, store, send: tg.send, siteUrl: "https://x.app", now: at(hhmm) });
  assert.equal(await go("18:30"), false);
  tg.mode = "down";
  assert.equal(await go("18:40"), false);
  tg.mode = "ok";
  assert.equal(await go("18:50"), true);
  assert.equal(await go("19:00"), false, "aynı gün ikinci kez yok");
  assert.match(tg.sent[0], /Günlük özet/);
});
