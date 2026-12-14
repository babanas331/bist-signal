// İnternete bağlanmadan çalışan motor testleri. Netlify her derlemede çalıştırır:
// biri başarısız olursa dağıtım yapılmaz, yayındaki sürüm çalışmaya devam eder.
import { test } from "node:test";
import assert from "node:assert/strict";

delete process.env.BIST_SYMBOLS;
const m = await import("../netlify/functions/lib/engine.mjs");

const TR = 3 * 3600e3, MIN = 60e3;
const at = (h, mi, day = "2026-10-01") => Date.parse(`${day}T00:00:00Z`) - TR + (h * 60 + mi) * MIN;

test("hisse listesi: varsayılan, özel, geçersizler elenir, en fazla 10", () => {
  assert.deepEqual(m.parseSymbols(""), ["TUPRS", "ASELS", "THYAO", "SAHOL", "ISCTR", "EREGL", "AKSEN", "KCHOL"]);
  assert.deepEqual(m.parseSymbols("kchol, ASELS;ASELS  x <b>"), ["KCHOL", "ASELS"]);
  assert.equal(m.parseSymbols("A1,B1,C1,D1,E1,F1,G1,H1,I1,J1,K1,L1").length, 10);
});

test("manipülasyon soruşturmasındaki hisseler takibe alınmaz", () => {
  assert.deepEqual(m.parseSymbols("TRHOL, ASELS, HEDEF, DSTKF"), ["ASELS"]);
  assert.deepEqual(m.parseSymbols("TRHOL,KTLEV"), m.parseSymbols(""), "hepsi elenirse varsayılan liste");
  for (const s of ["TRHOL", "OZATD", "KTLEV", "GUNDG", "DSTKF", "DERHL", "HEDEF", "TERA", "TEHOL"]) assert.ok(m.EXCLUDED[s], s);
  for (const s of m.parseSymbols("")) assert.equal(m.EXCLUDED[s], undefined, s + " varsayılan listede olmamalı");
});

test("veri temizliği: düzeltilmemiş bölünme, hatalı bar, imkânsız fitil; temettü boşluğuna dokunulmaz", () => {
  const mk = (cs) => cs.map((c, i) => ({ t: i, o: c, h: c * 1.01, l: c * 0.99, c, v: 100 }));
  let r = m.cleanBars(mk([100, 101, 102, 51, 52, 53]));
  assert.equal(r.notes[0].type, "split");
  assert.ok(Math.abs(r[0].c - 50) < 1e-9, "bölünme öncesi fiyatlar oranla düzeltilir");
  assert.equal(r[0].v, 200, "hacim ters oranla düzeltilir");
  r = m.cleanBars(mk([100, 101, 10, 102, 103]));
  assert.equal(r.length, 4);
  assert.equal(r.notes[0].type, "bad");
  r = m.cleanBars(mk([100, 101, 89, 90]));
  assert.equal(r.notes.length, 0);
  assert.equal(r[0].c, 100);
  r = m.cleanBars([{ t: 0, o: 100, h: 500, l: 99, c: 101, v: 1 }]);
  assert.equal(r[0].h, 101);
  // yalnızca kapanışı hatalı bar: sonraki bar bölünme sanılıp geçmiş bozulmamalı
  const bad = mk([100, 101, 102, 103, 104]);
  bad[2].c = 1020; bad[2].h = 1020;
  r = m.cleanBars(bad);
  assert.equal(r.length, 4);
  assert.equal(r.notes.filter((n) => n.type === "split").length, 0);
  assert.equal(r[0].c, 100, "geçmiş fiyatlar değişmemeli");
});

test("4 saatlik mum: 09:30 barı sabaha dahil, 14:00'te tam bölünür", () => {
  const bars = [];
  for (let k = 0; k < 17; k++) { // 09:30 ... 17:30, 30 dakikalık
    const t = at(9, 30) + k * 30 * MIN;
    bars.push({ t, o: 100 + k, h: 101 + k, l: 99 + k, c: 100.5 + k, v: 10 });
  }
  const out = m.toFourHour(bars);
  assert.equal(out.length, 2);
  const [am, pm] = out;
  assert.equal(am.t, at(10, 0));
  assert.equal(am.o, 100);          // 09:30 barının açılışı
  assert.equal(am.c, 100.5 + 8);    // 13:30 barının kapanışı
  assert.equal(am.v, 9 * 10);       // 09:30–13:30 arası 9 bar
  assert.equal(am.end, at(14, 0));
  assert.equal(pm.t, at(14, 0));
  assert.equal(pm.o, 109);          // 14:00 barının açılışı
  assert.equal(pm.v, 8 * 10);
  assert.equal(pm.end, at(18, 10));
});

test("resmi günlük veri: geçmiş günün son mumu resmi kapanış (müzayede), mumlar günün aralığında; bugün değişmez", () => {
  const mk = (day, h, o, hi, lo, c, v) => ({ t: at(h, 0, day), o, h: hi, l: lo, c, v, end: m.barEnd(at(h, 0, day)) });
  const bars = [
    mk("2026-09-29", 10, 100, 103, 99, 102, 1000), mk("2026-09-29", 14, 102, 104, 101, 103, 800), // 103: müzayede öncesi fiyat
    mk("2026-09-30", 10, 103, 120, 102, 104, 900), mk("2026-09-30", 14, 104, 105, 103, 104.5, 700), // 120: hatalı fiyat
    mk("2026-10-01", 10, 104, 106, 103, 105, 900), // yarım gün: tek mum
    mk("2026-10-02", 10, 105, 107, 104, 106, 500), // bugün
  ];
  const daily = [
    { t: at(9, 55, "2026-09-29"), o: 100, h: 104, l: 99, c: 103.4, v: 1900 },
    { t: at(9, 55, "2026-09-30"), o: 103, h: 106, l: 102, c: 104.2, v: 1700 },
    { t: at(9, 55, "2026-10-01"), o: 104, h: 106, l: 103, c: 105.3, v: 950 },
    { t: at(9, 55, "2026-10-02"), o: 105, h: 108, l: 104, c: 107, v: 600 },
  ];
  const now = at(16, 0, "2026-10-02");
  const r = m.officialDaily(bars, daily, now);
  assert.equal(r[1].c, 103.4, "son mum resmi kapanışla kapanır");
  assert.equal(r[1].v, 900, "müzayede hacmi eklenir (1900 − 1800)");
  assert.deepEqual([r[1].h, r[1].l, r[1].end], [104, 101, bars[1].end]);
  assert.equal(r[0].c, 102, "günün ara mumlarının kapanışı değişmez");
  assert.equal(r[2].h, 106, "hatalı fiyat günün resmi en yükseğine kırpılır");
  assert.equal(r[3].c, 104.2);
  assert.deepEqual([r[4].c, r[4].v], [105.3, 950], "yarım gün: tek mum resmi kapanışı alır");
  assert.equal(r[5], bars[5], "bugünün mumu değişmez (canlıda müzayede fiyatı 30 dk verisinden gelir)");
  assert.equal(bars[1].c, 103, "girdi değiştirilmez");
  // Günlük veri gün içiyle tutarsız (%5'ten fazla fark, örn. düzeltilmemiş bölünme): o güne dokunulmaz
  const r2 = m.officialDaily(bars, [{ ...daily[0], o: 50, h: 52, l: 49.5, c: 51.7 }], now);
  assert.equal(r2[1], bars[1]);
  assert.equal(m.officialDaily(bars, null, now), bars, "günlük veri yoksa olduğu gibi");
});

test("resmi günlük veri: gün içinde eksik kalan en yüksek/en düşük (17:30 barı yok) günün son mumuna eklenir", () => {
  const mk = (h, o, hi, lo, c) => ({ t: at(h, 0, "2026-09-28"), o, h: hi, l: lo, c, v: 100 });
  const bars = [mk(10, 100, 102, 99, 101), mk(14, 101, 102.5, 100.5, 102)]; // 17:30 saati eksik
  const daily = [{ t: at(9, 55, "2026-09-28"), o: 100, h: 104, l: 98.5, c: 103, v: 300 }];
  const r = m.officialDaily(bars, daily, at(12, 0, "2026-10-02"));
  assert.deepEqual([r[1].h, r[1].l, r[1].c], [104, 98.5, 103], "son mum günün resmi aralığını kapsar");
  assert.deepEqual([r[0].h, r[0].l], [102, 99], "sabah mumu değişmez");
});

test("grafik verisi: son mumların kapanışı ve son işlem gününden önceki resmi kapanış", () => {
  const bars = [10, 14, 10, 14].map((h, i) => ({ t: at(h, 0, i < 2 ? "2026-10-01" : "2026-10-02"), c: 100 + i + 0.123456 }));
  const daily = [{ t: at(9, 55, "2026-09-30"), c: 95 }, { t: at(9, 55, "2026-10-01"), c: 101.5 }, { t: at(9, 55, "2026-10-02"), c: 103 }];
  const ch = m.chartData(bars, daily, 3);
  assert.equal(ch.pts.length, 3);
  assert.deepEqual(ch.pts.at(-1), [bars[3].t, 103.1235]);
  assert.equal(ch.prevClose, 101.5, "günlük değişim bir önceki işlem gününe göre");
  assert.equal(m.chartData([], daily), null);
});

test("mum kesinleşmesi veri ilerlemesine bağlı", () => {
  const mk = () => [{ t: at(10, 0) }, { t: at(14, 0) }].map((b) => ({ ...b, end: m.barEnd(b.t) }));
  const run = (now, dataTime) => { const b = mk(); m.confirmBars(b, now, dataTime); return b.map((x) => x.confirmed); };
  assert.deepEqual(run(at(14, 16), at(14, 1)), [true, false], "sabah: veri 14:00'ü geçince");
  assert.deepEqual(run(at(14, 25), at(13, 50)), [false, false], "sabah: veri takılıysa bekle");
  assert.deepEqual(run(at(15, 31), at(12, 30)), [true, false], "yarım gün: 90 dk sonra");
  assert.deepEqual(run(at(18, 31), at(18, 9)), [true, true], "öğleden sonra: 18:30");
  assert.deepEqual(run(at(18, 25), at(18, 9)), [true, true], "öğleden sonra: veri 18:09'a ulaşınca (kapanış kesin)");
  assert.deepEqual(run(at(18, 25), at(18, 6)), [true, false], "öğleden sonra: müzayede bitmeden, 18:30 öncesi bekle");
  assert.deepEqual(run(at(18, 31), at(18, 6)), [true, true], "öğleden sonra: yedek kural (veri ≥ 18:05 ve 18:30)");
  assert.deepEqual(run(at(18, 35), at(17, 20)), [true, false], "öğleden sonra: veri takılıysa bekle");
  assert.deepEqual(run(at(18, 31), at(17, 59)), [true, false], "öğleden sonra: kapanış müzayedesi fiyatı gelmeden kesinleşmez");
  assert.deepEqual(run(at(18, 31), at(18, 5)), [true, true], "öğleden sonra: müzayede fiyatı (18:05) gelince");
  assert.deepEqual(run(at(9, 0, "2026-10-02"), at(17, 20)), [true, true], "en geç ertesi sabah");
});

test("gecikme uyarısı: seans içinde, bugünün verisi 45 dk'dan eskiyse", () => {
  assert.ok(m.staleWarning("XU100", at(15, 0), at(15, 50)));
  assert.equal(m.staleWarning("XU100", at(15, 35), at(15, 50)), null, "normal 15 dk gecikme");
  assert.equal(m.staleWarning("XU100", at(17, 55, "2026-09-30"), at(15, 0)), null, "tatil: veri dünden");
  assert.equal(m.staleWarning("XU100", at(12, 0), at(19, 0)), null, "seans dışı");
  assert.equal(m.staleWarning("XU100", at(12, 0, "2026-10-03"), at(13, 0, "2026-10-03")), null, "cumartesi");
  assert.equal(m.staleWarning("XU100", at(12, 40, "2026-10-28"), at(14, 30, "2026-10-28")), null, "yarım gün (28 Ekim): 12:40'ta biten veri");
  assert.ok(m.staleWarning("XU100", at(11, 30, "2026-10-28"), at(14, 30, "2026-10-28")), "yarım günde de 11:30'da takılan veri uyarı verir");
});

test("bildirim metinleri", () => {
  const base = "https://ornek.netlify.app";
  const e = { sym: "ASELS", price: 100, stop: 95, tp: 110, entry: 100, score: 5, prob: 55.4, ret: 4.2, reason: "Stop", end: at(18, 10), left: 4 };
  const entry = m.eventText({ ...e, type: "entry" }, base);
  assert.match(entry, /ASELS<\/b> işleme girdi/);
  assert.match(entry, /−5,00%/);
  assert.match(entry, /\+10,00%/);
  assert.match(entry, /~%55/);
  assert.match(entry, /href="https:\/\/ornek\.netlify\.app\/#ASELS"/);
  assert.match(m.eventText({ ...e, type: "exit" }, base), /takip eden stop, kâr korundu/);
  assert.match(m.eventText({ ...e, type: "exit", ret: -2 }, base), /\(stop\)/);
  assert.match(m.eventText({ ...e, type: "exit", reason: "Zaman stopu" }, base), /zaman stopu/);
  assert.match(m.eventText({ ...e, type: "pending" }, base), /4 mum \(~2 işlem günü\)/);
  assert.match(m.eventText({ ...e, type: "stopwarn" }, base), /saat 18:10/);
  assert.match(m.eventText({ ...e, type: "tp" }, base), /hedefe ulaştı/);
  assert.doesNotMatch(m.eventText({ ...e, type: "entry" }, ""), /href/, "adres yoksa link yok");
  assert.match(m.eventText({ ...e, type: "entry", cur: 100.5 }, base), /Şu anki fiyat: 100,50 \(giriş seviyesine göre \+0,50%\)/);
  assert.doesNotMatch(m.eventText({ ...e, type: "entry", cur: 100 }, base), /Şu anki fiyat/, "fark yoksa satır yok");
  assert.match(m.eventText({ ...e, type: "pending" }, base), /şartlı \(stop\) alış emri/);
  assert.doesNotMatch(m.eventText({ ...e, type: "pending", earn: "x" }, base), /şartlı/, "bilanço filtresinde emir önerisi yok");
  assert.match(m.eventText({ ...e, type: "pending", guard: "x" }, base), /şartlı/, "tavan/taban notu girişi engellemez");
  assert.match(m.eventText({ ...e, type: "entry", caution: "28 Eylül +%10 (tavan)" }, base), /avantajı düşüktü/);
  assert.match(m.eventText({ ...e, type: "guard", reason: "28 Eylül +%10 (tavan)" }, base), /giriş yapılmadı[\s\S]*28 Eylül/);
  assert.match(m.eventText({ ...e, type: "pending", guard: "bugün +%9,8 (tavana dayandı)" }, base), /tavan\/taban görüldü/);
});

test("örnek bildirim mesajı: tüm türler, geçerli HTML, Telegram sınırı içinde", () => {
  const s = m.sampleText("https://x.app");
  assert.match(s, /ÖRNEK/);
  for (const k of ["hazırlanıyor", "işleme girdi", "hedefe ulaştı", "stop seviyesinin altında", "kapandı", "giriş yapılmadı"]) assert.ok(s.includes(k), k);
  assert.equal((s.match(/<b>/g) || []).length, (s.match(/<\/b>/g) || []).length);
  assert.equal((s.match(/<a /g) || []).length, (s.match(/<\/a>/g) || []).length);
  assert.ok(s.length < 4096);
});

test("günlük özet", () => {
  const now = at(18, 45);
  const state = {
    dataTime: at(18, 9), errors: [], unsent: 0,
    results: [
      { sym: "ASELS", position: { pnl: 2.5, stop: 95, tp: 110 }, events: [{ type: "entry", t: at(10, 0) }, { type: "tp", t: at(14, 0) }] },
      { sym: "TUPRS", pending: { level: 384.5, score: 4, left: 3 }, events: [{ type: "exit", t: at(14, 0, "2026-09-30") }] },
    ],
  };
  const s = m.summaryText(state, { now, base: "https://x.app" });
  assert.match(s, /İşlemde \(1\)/);
  assert.match(s, /ASELS \+2,50%/);
  assert.match(s, /TUPRS 384,50 üstü/);
  assert.match(s, /Bugün: 1 giriş, 0 kapanış, 1 hedef/);
  assert.match(s, /Sistem normal/);
  const bad = m.summaryText({ ...state, unsent: 2, dataTime: at(17, 0, "2026-09-30") }, { now, problem: "XU100: veri 50 dakika gecikmeli" });
  assert.match(bad, /tatil olabilir/);
  assert.match(bad, /2 bildirim gönderilemedi/);
  assert.match(bad, /gecikmeli/);
  assert.match(m.summaryText(null, { now, problem: "Veri alınamadı" }), /Açık işlem yok[\s\S]*Veri alınamadı/);
});
