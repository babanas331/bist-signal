import { sendTelegram, sampleText } from "./lib/engine.mjs";
import { stateStore } from "./lib/run.mjs";

// Adres herkese açık: art arda çağrılarak Telegram'a mesaj yağdırılmasın diye dakikada bir kez.
const COOLDOWN = 60 * 1000;

// /api/test        → bağlantı testi (düz metin)
// /api/test?ornek=1 → her bildirim türünden örnek (HTML biçimi gerçek botla sınanır)
export default async (req, context) => {
  const sample = new URL(req.url).searchParams.get("ornek") === "1";
  const store = stateStore();
  const last = await store.get("testAt", { type: "json" });
  if (last && Date.now() - last < COOLDOWN) {
    return Response.json({ ok: false, message: "Az önce test mesajı gönderildi, bir dakika sonra tekrar dene." }, { status: 429 });
  }
  await store.setJSON("testAt", Date.now());

  const text = sample
    ? sampleText(context?.site?.url || process.env.URL)
    : "✅ BIST Sinyal bağlantısı çalışıyor. Bildirimler bu sohbete gelecek.";
  const ok = await sendTelegram(text);
  return Response.json({
    ok,
    message: ok
      ? (sample ? "Örnek bildirimler gönderildi, Telegram'ı kontrol et." : "Test mesajı gönderildi, Telegram'ı kontrol et.")
      : "Gönderilemedi. Netlify ortam değişkenlerinde TELEGRAM_TOKEN ve TELEGRAM_CHAT_ID'yi kontrol et.",
  });
};

export const config = { path: "/api/test" };
