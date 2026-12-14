// Bilanço tarihleri (Pine'daki "Bilanço dönemi filtresi" için).
// Yahoo'nun quoteSummary servisi sonraki bilanço tarihini verir (oturum çerezi + crumb gerekir);
// geçmiş açıklama tarihlerini vermez. Bu yüzden: tarihler günde bir kez alınıp saklanır ve
// saklanan "sonraki tarih" geçtiğinde ya da Yahoo bir sonraki çeyreğe geçtiğinde açıklanmış sayılır.

const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36" };
const DAY = 864e5;
const trDate = (t) => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);

// Tüm adımlar tek bir süre sınırını paylaşır: tarama 30 sn'lik fonksiyon sınırına yaklaşmasın.
// Ağ hatasında süre dolmadıysa en fazla 3 kez denenir.
async function get(fetchFn, url, signal, opt = {}) {
  let err;
  for (let a = 0; a < 3 && !signal.aborted; a++) {
    try {
      return await fetchFn(url, { ...opt, headers: { ...UA, ...(opt.headers || {}) }, signal });
    } catch (e) {
      err = e;
      if (signal.aborted) break;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw err || new Error("süre doldu");
}

// sembol → sonraki bilanço zamanı (ms); Yahoo vermediyse yok
export async function fetchNextEarnings(symbols, fetchFn = fetch, budgetMs = 7000) {
  const signal = AbortSignal.timeout(budgetMs);
  const r = await get(fetchFn, "https://fc.yahoo.com", signal, { redirect: "manual" });
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  if (!cookie) throw new Error("Yahoo oturum çerezi alınamadı");
  const crumb = await (await get(fetchFn, "https://query1.finance.yahoo.com/v1/test/getcrumb", signal, { headers: { cookie } })).text();
  if (!crumb || crumb.length > 40 || /\s/.test(crumb)) throw new Error("Yahoo crumb alınamadı");
  const out = {};
  let ok = 0;
  await Promise.all(symbols.map(async (sym) => {
    try {
      const res = await get(fetchFn, `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${sym}.IS?modules=calendarEvents&crumb=${encodeURIComponent(crumb)}`, signal, { headers: { cookie } });
      if (!res.ok) return;
      const dates = (await res.json()).quoteSummary?.result?.[0]?.calendarEvents?.earnings?.earningsDate || [];
      ok++;
      const ts = dates.map((d) => d.raw * 1000).filter((x) => x > 0).sort((a, b) => a - b);
      if (ts.length) out[sym] = ts[0];
    } catch { /* tek hisse alınamazsa diğerleri sürer */ }
  }));
  if (!ok) throw new Error("bilanço tarihleri alınamadı");
  return out;
}

// Saklanan durumu yeni tarihlerle birleştirir: geçen ya da yerini yeni çeyreğe bırakan tarih "açıklandı" sayılır
export function mergeEarnings(saved, fresh, symbols, now) {
  const next = {}, past = { ...(saved.past || {}) };
  const addPast = (sym, t) => { past[sym] = [...new Set([...(past[sym] || []), t])].sort((a, b) => a - b).slice(-8); };
  for (const sym of symbols) {
    const old = saved.next?.[sym], neu = fresh[sym];
    if (old && old <= now) addPast(sym, old);
    else if (old && neu && neu - old > 20 * DAY) addPast(sym, Math.min(old, now)); // tahminden erken açıklandı
    if (neu && neu > now) next[sym] = neu;
    else if (!neu && old && old > now) next[sym] = old; // Yahoo bu sefer vermediyse eski tahmin korunur
  }
  return { next, past };
}

// Günde bir kez yenilenir; başarısızsa son bilinen tarihlerle devam edilir ve 2 saat sonra tekrar denenir
export async function loadEarnings(store, symbols, { now = Date.now(), fetchFn = fetch } = {}) {
  const saved = (await store.get("earnings", { type: "json" })) || { next: {}, past: {} };
  const today = trDate(now);
  if (saved.day === today || (saved.failedAt && now - saved.failedAt < 2 * 3600e3)) return saved;
  try {
    const fresh = await fetchNextEarnings(symbols, fetchFn);
    const out = { day: today, ...mergeEarnings(saved, fresh, symbols, now), ok: true };
    await store.setJSON("earnings", out);
    return out;
  } catch (e) {
    const out = { ...saved, failedAt: now, ok: false, error: e.message };
    await store.setJSON("earnings", out);
    return out;
  }
}
