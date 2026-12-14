# BIST Sinyal: 4-hour signal tracker for Borsa Istanbul

**English** | [Türkçe](README.tr.md) (the Turkish README is more detailed)

> Not investment advice. This is a personal learning project.

<p align="center"><img src="docs/site-mobile.png" width="300" alt="BIST Sinyal web app on a phone"></p>

## Why it's interesting

- ☁️ **Runs on a free plan, by itself.** Scheduled Netlify Functions scan the market every 2 minutes during the session. No server and no PC left on.
- 📲 **Instant Telegram alerts** for setups, entries, targets, stops and a daily summary.
- 🧾 **Explains itself.** Every trade has a "Why?" with entry, stop and target reasoning.
- 🎯 **Prices that match your broker.** Past candles are snapped to official BIST closing-auction prices, so signals do not change the next morning.
- 🧪 **Tested like software.** Offline unit tests against real data, and a deploy is blocked if a test fails.

A serverless system that recalculates a TradingView breakout indicator ("BIST Buy/Sell Pro", default settings) for a watch list of Borsa Istanbul stocks. It shows the results in a small web app (PWA) and sends **Telegram** alerts. It runs entirely on Netlify's free plan.

## How it works

| Part | File | Job |
|---|---|---|
| Scheduled scan | `netlify/functions/scan.mjs` | Every 2 min during the session (09:50–18:50), every 10 min around open and close |
| State API | `netlify/functions/state.mjs` | `/api/state`: data for the site. `?refresh=1` triggers a refresh, limited to one every 5 min |
| Telegram test | `netlify/functions/test.mjs` | `/api/test`: connection test, rate-limited to once per minute |
| Engine | `netlify/functions/lib/engine.mjs` | Yahoo data, 4-hour candles, indicator and signal maths, message texts |
| Notification flow | `netlify/functions/lib/run.mjs` | Which event to send, retries for up to 4 days, saved state |
| Monitoring | `netlify/functions/lib/monitor.mjs` | Problem alerts and a daily summary at 18:40 |
| Earnings dates | `netlify/functions/lib/earnings.mjs` | Earnings filter (no entries around results) |
| Site | `public/` | Single-page app with a service worker |

- **Data**: Yahoo Finance, about 15 minutes delayed. History is cached in **Netlify Blobs**, so each scan fetches only the last 5 days and takes about 0.3 s.
- **Official prices**: Yahoo's intraday history misses the 18:00–18:10 closing auction. The engine therefore snaps each past day's last candle to the official daily close and clamps candles to the official daily high/low. Past signals then match broker prices and never change the next morning.
- **Alerts**: setup forming 🟡, entry 🟢, target hit 🔵, below stop ⚠️, closed ✅/🔴, entry blocked ⛔, daily summary 📊.
- **Tests**: `npm test` runs offline against a real data fixture. Netlify runs the tests on every build and refuses to deploy if one fails.

## Research summary

72 rule variants were tested on 17–86 liquid stocks and 2 years of data, with acceptance rules fixed in advance: trailing stops, breakeven, partial exits, regime and volatility filters, time-of-day filters, and more. **None improved results robustly, so the indicator defaults were kept.** The biggest real-world cost is alert delay (about 0.3–0.4% per trade). Placing a stop-buy order at the "forming" level removes it. Details and numbers are in the Turkish README.

The Pine Script source of the indicator itself is not included. The engine reimplements it in JavaScript and was checked against TradingView signal for signal.

## Setup

1. Fork this repo and create a Netlify site from it.
2. Set the environment variables `TELEGRAM_TOKEN` and `TELEGRAM_CHAT_ID`. Optional: `BIST_SYMBOLS`, `DAILY_SUMMARY`, `MANIP_GUARD`. Never put tokens in code.
3. Watch the free plan's credits: every production deploy costs 15 of the 300 monthly credits, while scans cost only about 5–10 per month.

## License

MIT, see [LICENSE](LICENSE).
