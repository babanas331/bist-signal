import { sendTelegram, summaryText } from "./engine.mjs";

const TR_OFFSET = 3 * 3600 * 1000;
export const trMinutes = (t) => { const d = new Date(t + TR_OFFSET); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const trDate = (t) => new Date(t + TR_OFFSET).toISOString().slice(0, 10);

// Sorun 30 dakikadan uzun sürerse Telegram'a bir kez uyar, düzelince haber ver.
export async function health(problem, { store, send = sendTelegram, now = Date.now() }) {
  const h = (await store.get("health", { type: "json" })) || {};
  if (!problem) {
    if (h.alerted) await send("✅ BIST Sinyal taramaları tekrar normal çalışıyor.");
    if (h.since) await store.delete("health");
    return;
  }
  const since = h.since || now;
  let alerted = h.alerted;
  if (!alerted && now - since >= 30 * 60 * 1000) {
    alerted = await send(`⚠️ BIST Sinyal taramasında sorun var (30 dakikadır sürüyor):\n${problem}`);
  }
  await store.setJSON("health", { since, alerted, problem });
}

// Seans kapanışından sonra (18:40'tan itibaren; öğleden sonra mumu en geç 18:30'da kesinleşir) günde bir kez özet.
// Aynı zamanda "sistem çalışıyor" sinyalidir. Netlify'da DAILY_SUMMARY=0 ile kapatılabilir.
export const SUMMARY_AT = 18 * 60 + 40;
export async function dailySummary({ state, problem, store, siteUrl, send = sendTelegram, now = Date.now() }) {
  if (process.env.DAILY_SUMMARY === "0" || trMinutes(now) < SUMMARY_AT) return false;
  const day = trDate(now);
  if ((await store.get("summaryDay", { type: "json" })) === day) return false;
  // Tarama başarısızsa son kaydedilen durumla özet gönder (sorun satırıyla birlikte)
  const s = state || (await store.get("state", { type: "json" }));
  if (!(await send(summaryText(s, { problem, now, base: siteUrl })))) return false;
  await store.setJSON("summaryDay", day);
  console.log(`Günlük özet gönderildi (${day})`);
  return true;
}
