import { runScan, stateStore } from "./lib/run.mjs";

const FIVE_MIN = 5 * 60 * 1000;
const LOCK = 60 * 1000;

export default async (req) => {
  const url = new URL(req.url);
  const store = stateStore();
  let state = await store.get("state", { type: "json" });

  const wantsRefresh = url.searchParams.get("refresh") === "1";
  const stale = !state || Date.now() - state.updatedAt > FIVE_MIN;

  if (!state || (wantsRefresh && stale)) {
    // Aynı anda gelen yenileme istekleri Yahoo'ya yığılmasın: biri sürerken diğerleri kayıtlı veriyi alır
    const lockedAt = await store.get("refreshLock", { type: "json" });
    if (!state || !lockedAt || Date.now() - lockedAt > LOCK) {
      await store.setJSON("refreshLock", Date.now());
      try {
        state = (await runScan({ notify: false, store })).state;
      } catch (e) {
        if (!state) return Response.json({ error: `Veri alınamadı: ${e.message}` }, { status: 502 });
      }
    }
  }

  const { notified, version, ...pub } = state;
  // Günlük özetin gönderildiği son gün: sistemin çalıştığı sitede de doğrulanabilsin
  pub.lastSummary = await store.get("summaryDay", { type: "json" });
  return Response.json(pub, { headers: { "Cache-Control": "no-store" } });
};

export const config = { path: "/api/state" };
