// Vercel Serverless Function: /api/judge
// Ortam değişkenleri: GEMINI_API_KEY (zorunlu), GEMINI_MODEL (isteğe bağlı)

const hits = new Map();
const TONE = {
  destekleyici: "Cesaretlendirici, önce güçlü yanları vurgulayan, ama dürüst bir jürisin.",
  dengeli: "Ciddi, adil ve yapıcı bir jürisin.",
  sert: "Titiz, talepkâr ve doğrudan bir jürisin; ama asla aşağılamazsın, her eleştiriye çözüm eklersin.",
};

const clip = (s, n) => String(s ?? "").slice(0, n);

function buildReport({ topic, persona, text, metrics }) {
  return `Sen Türkiye'de bir üniversite sunum jürisisin. ${TONE[persona] || TONE.dengeli}
Konu: "${clip(topic, 150) || "belirtilmedi"}"

KONUŞMA METNİ (otomatik yazıya çevrildi; noktalama ve büyük/küçük harf hatalarını sayma):
"""${clip(text, 8000)}"""

ÖLÇÜMLER (JSON): ${JSON.stringify(metrics)}

Rehber:
- dakikadaKelime 110-150 iyi; 170 üstü hızlı; 90 altı yavaş.
- poz alanları yüzdedir; omuzEgikYuzde, kolKapaliYuzde, elYuzeYuzde, cokukDurusYuzde, kameradanKacanBakisYuzde > 25 belirgin sorun. elHareketiYuzde 15-60 doğal jest; düşükse donuk. sallanma > 0.35 sallanma. poz null ise beden alanını boş bırak ve skorlar.beden verme.
- Türkçe hatalarını metinden alıntılayarak bul (yanlış kelime, dil bilgisi, dolgu, devrik cümle). Hata yoksa boş liste ver, uydurma.
- İçerik skoru: konunun net işlenmesi, örnek/veri, akış.
- Her eleştiri uygulanabilir düzeltmeyle gelsin.

Sadece geçerli JSON döndür:
{"puan":0-100,"genel":"2 cümle","skorlar":{"turkce":0-100,"beden":0-100,"ses":0-100,"icerik":0-100},"guclu":["..."],"turkce":[{"hata":"...","dogrusu":"...","neden":"kısa"}],"beden":["..."],"ses_tempo":["..."],"calisma_plani":["2-3 somut egzersiz"],"juri_sorusu":"tek zor soru"}`;
}

function buildFollowup({ topic, persona, question, answer }) {
  return `Sen bir sunum jürisisin. ${TONE[persona] || TONE.dengeli}
Konu: "${clip(topic, 150)}"
Sorduğun soru: "${clip(question, 500)}"
Öğrencinin cevabı: """${clip(answer, 3000)}"""
Cevabı netlik, doğruluk, kanıt ve Türkçe kullanımı açısından değerlendir.
Sadece JSON döndür: {"puan":0-100,"geri_bildirim":"2-3 cümle","daha_iyi":"örnek güçlü cevap, en fazla 2 cümle"}`;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Sadece POST" });

  const ip = String(req.headers["x-forwarded-for"] || "x").split(",")[0];
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (recent.length >= 8) return res.status(429).json({ error: "Çok fazla deneme, 1 dakika bekle." });
  hits.set(ip, [...recent, now]);

  const body = req.body || {};
  const followup = body.mode === "followup";
  if (followup ? String(body.answer || "").length < 5 : String(body.text || "").length < 20)
    return res.status(400).json({ error: "Girdi çok kısa." });

  try {
    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: followup ? buildFollowup(body) : buildReport(body) }] }],
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: 2000, temperature: 0.4 },
        }),
      }
    );
    const data = await r.json();
    if (!r.ok) return res.status(502).json({ error: data?.error?.message || "Model hatası" });
    const raw = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return res.status(502).json({ error: "Cevap okunamadı, tekrar dene." });
    return res.status(200).json(JSON.parse(m[0]));
  } catch (e) {
    return res.status(500).json({ error: "Sunucu hatası: " + e.message });
  }
}
