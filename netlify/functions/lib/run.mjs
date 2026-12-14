import { getStore } from "@netlify/blobs";
import { scanAll, eventText, sendTelegram, ENGINE_VERSION, SYMBOLS } from "./engine.mjs";
import { loadEarnings } from "./earnings.mjs";

// Hafta sonunu kapsasın: Cuma akşamı kaçan bir olay Pazartesi sabahı hâlâ gönderilir.
const MAX_AGE = 4 * 24 * 3600 * 1000;

// Netlify fonksiyonları 30 sn'de kesilir: süre bu sınıra yaklaşırsa kalan bildirimler
// işaretlenmeden bırakılır ve bir sonraki taramada (seans içinde 2 dk sonra) gönderilir.
const SEND_BUDGET = 22 * 1000;

// Güçlü tutarlılık: art arda taramalar bir öncekinin yazdığını kesin görsün (çift bildirim olmasın).
export const stateStore = () => getStore({ name: "bist-sinyal", consistency: "strong" });

// notify=false: uygulamadaki "Yenile" butonu. Veriyi günceller, bildirimleri zamanlanmış taramaya bırakır.
// store/scan/send/now/earnings testlerde sahteleriyle değiştirilir.
export async function runScan({
  notify = true, siteUrl, store = stateStore(), scan = scanAll, send = sendTelegram, now = Date.now,
  earnings = (st) => loadEarnings(st, SYMBOLS),
} = {}) {
  const started = now();
  const prev = await store.get("state", { type: "json" });
  // Bilanço tarihleri (günde bir kez yenilenir); alınamazsa filtre son bilinen tarihlerle çalışır
  const earn = await earnings(store).catch(() => null);
  // Geçmiş önbelleği: bugünden önceki veri günde bir kez çekilir, her taramada yalnızca son 5 gün
  const histCache = { get: (sym) => store.get(`hist-${sym}`, { type: "json" }), put: (sym, v) => store.setJSON(`hist-${sym}`, v) };
  const data = await scan(earn, histCache);

  // Bu taramada alınamayan hisse ekrandan kaybolmasın: önceki sonucu "eski veri" olarak koru.
  // Olayları zaten işlendiği için boşaltılır; hisse sonraki taramada tekrar denenir.
  const have = new Set(data.results.map((r) => r.sym));
  for (const old of prev?.results || []) {
    if (!have.has(old.sym) && SYMBOLS.includes(old.sym)) data.results.push({ ...old, stale: true, events: [] });
  }
  data.results.sort((a, b) => SYMBOLS.indexOf(a.sym) - SYMBOLS.indexOf(b.sym));

  const notified = new Set(prev?.notified || []);
  const firstRun = !prev;
  // Takip listesine yeni eklenen hissenin geçmiş olayları bildirilmez: eski sinyaller "yeni" gibi gelmesin
  const known = new Set(prev?.symbols || (prev?.results || []).map((r) => r.sym));
  // Motor güncellendiyse eski olaylar farklı hesaplanmış olabilir: son 6 saatten eskileri sessizce kaydet
  const reseedBefore = prev && prev.version !== ENGINE_VERSION ? started - 6 * 3600 * 1000 : 0;
  const events = data.results.flatMap((r) => r.events).sort((a, b) => a.t - b.t);

  let sent = 0, failed = 0;
  for (const e of events) {
    if (notified.has(e.id)) continue;
    // İlk çalıştırmada geçmiş olayları ve çok eski olayları bildirme, sadece kaydet
    if (firstRun || !known.has(e.sym) || e.t < reseedBefore || started - e.t > MAX_AGE) { notified.add(e.id); continue; }
    if (!notify) continue;
    if (now() - started > SEND_BUDGET) { failed++; continue; }
    if (await send(eventText(e, siteUrl))) { notified.add(e.id); sent++; }
    else failed++; // işaretlenmez: bir sonraki taramada tekrar denenir
  }

  // Bu tarama sürerken başka bir tarama yazmış olabilir: onun bildirdiklerini kaybetme
  const latest = await store.get("state", { type: "json" });
  for (const id of latest?.notified || []) notified.add(id);

  // Gönderilemeyen bildirim sayısı sitede gösterilir (Telegram bozuksa uyarı Telegram'dan gelemez).
  // "Yenile" bildirim göndermediği için bu sayıyı yalnızca zamanlanmış tarama günceller.
  const unsent = notify ? failed : prev?.unsent || 0;
  // Son otomatik (zamanlanmış) tarama: sitede gösterilir; "Yenile" bunu değiştirmez
  const lastScheduled = notify ? started : prev?.lastScheduled ?? null;
  const symbols = data.results.map((r) => r.sym);
  const state = { ...data, symbols, unsent, lastScheduled, version: ENGINE_VERSION, notified: [...notified].slice(-1000) };
  await store.setJSON("state", state);
  return { state, sent, failed };
}
