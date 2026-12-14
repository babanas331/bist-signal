import { runScan, stateStore } from "./lib/run.mjs";
import { health, dailySummary, trMinutes } from "./lib/monitor.mjs";

// Hafta içi seans boyunca (09:50–18:50, Türkiye saati) 2 dakikada bir; 09:00–09:50 ve 18:50–19:10
// arasında 10 dakikada bir (tatil/yarım gün kontrolü ve günlük özet için). Netlify cron'u UTC ile
// çalışır (06:00–16:58 UTC); bu aralıkların dışındaki çalıştırmalar aşağıda hemen biter.
export default async (req, context) => {
  const m = trMinutes(Date.now());
  if (m > 19 * 60 + 15) return;
  const session = m >= 9 * 60 + 50 && m <= 18 * 60 + 50;
  if (!session && m % 10 >= 2) return;
  const siteUrl = context?.site?.url || process.env.URL;
  const store = stateStore();

  let problem = null, state = null;
  try {
    const r = await runScan({ siteUrl, store });
    state = r.state;
    console.log(`Tarama tamam: ${state.results.length} hisse, ${r.sent} bildirim, ${r.failed} başarısız`, state.errors);
    if (r.failed) problem = `${r.failed} bildirim Telegram'a gönderilemedi (sonraki taramada tekrar denenecek)`;
    else if (state.errors.length) problem = state.errors.join(", ");
  } catch (e) {
    console.error("Tarama başarısız:", e);
    problem = e.message;
  }
  await health(problem, { store });
  await dailySummary({ state, problem, store, siteUrl });
};

export const config = { schedule: "*/2 6-16 * * 1-5" };
