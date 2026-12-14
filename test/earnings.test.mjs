// Bilanço tarihlerinin saklanması ve yenilenmesi (Yahoo yerine sahte yanıtlar)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeEarnings, loadEarnings } from "../netlify/functions/lib/earnings.mjs";

const D = 864e5, now = Date.parse("2026-10-01T09:00:00Z");
const memStore = () => { const db = new Map(); return { db, get: async (k) => (db.has(k) ? structuredClone(db.get(k)) : null), setJSON: async (k, v) => { db.set(k, structuredClone(v)); } }; };

test("geçen tarih açıklandı sayılır, erken açıklama yakalanır, eksik yanıtta eski tahmin korunur", () => {
  const saved = { next: { A: now - D, B: now + 5 * D, C: now + 3 * D }, past: {} };
  const fresh = { A: now + 90 * D, B: now + 95 * D }; // C için Yahoo bu sefer tarih vermedi
  const r = mergeEarnings(saved, fresh, ["A", "B", "C"], now);
  assert.deepEqual(r.past.A, [now - D], "A: tarihi geçti");
  assert.deepEqual(r.past.B, [now], "B: tahminden erken açıklandı (yeni çeyreğe geçildi)");
  assert.equal(r.next.C, now + 3 * D, "C: eski tahmin korunur");
  assert.equal(r.next.A, now + 90 * D);
});

test("günde bir kez yenilenir; hata olursa son bilinenle devam eder ve 2 saat sonra tekrar dener", async () => {
  const store = memStore();
  let calls = 0, fail = false;
  const fetchFn = async (url) => {
    calls++;
    if (fail) throw new Error("ağ hatası");
    if (url.includes("fc.yahoo.com")) return new Response("", { status: 404, headers: { "set-cookie": "A3=x; Path=/" } });
    if (url.includes("getcrumb")) return new Response("abc123");
    return Response.json({ quoteSummary: { result: [{ calendarEvents: { earnings: { earningsDate: [{ raw: (now + 10 * D) / 1000 }] } } }] } });
  };
  let e = await loadEarnings(store, ["ASELS"], { now, fetchFn });
  assert.equal(e.next.ASELS, now + 10 * D);
  const c1 = calls;
  e = await loadEarnings(store, ["ASELS"], { now: now + 3600e3, fetchFn });
  assert.equal(calls, c1, "aynı gün tekrar istek yok");
  fail = true;
  e = await loadEarnings(store, ["ASELS"], { now: now + D, fetchFn });
  assert.equal(e.ok, false);
  assert.equal(e.next.ASELS, now + 10 * D, "hata: son bilinen tarih korunur");
  const c2 = calls;
  await loadEarnings(store, ["ASELS"], { now: now + D + 3600e3, fetchFn });
  assert.equal(calls, c2, "hatadan sonra 2 saat beklenir");
  fail = false;
  e = await loadEarnings(store, ["ASELS"], { now: now + D + 3 * 3600e3, fetchFn });
  assert.equal(e.ok, true);
});
