import { Analyzer, words } from "./analyzer.js";

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/* ---------- Geçmiş (localStorage, hata toleranslı) ---------- */
const KEY = "sanalJuri.history.v1";
const store = {
  read() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } },
  write(a) { try { localStorage.setItem(KEY, JSON.stringify(a.slice(-10))); } catch { /* depolama kapalı */ } },
};
function renderHistory() {
  const h = store.read(), box = $("hist");
  $("history").hidden = !h.length; box.replaceChildren();
  h.forEach(x => {
    const bar = el("div"); bar.style.height = Math.max(6, x.puan) + "%";
    bar.title = `${x.topic || "Konu yok"} • ${new Date(x.t).toLocaleDateString("tr-TR")}`;
    bar.append(el("span", "", x.puan)); box.append(bar);
  });
}
$("clear").onclick = () => { store.write([]); renderHistory(); };

/* ---------- Sunucu ---------- */
async function api(body) {
  const res = await fetch("/api/judge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || "Sunucu hatası");
  return j;
}

/* ---------- Oturum ---------- */
let analyzer = null, target = 180;
const say = t => { $("msg").textContent = t || ""; };

analyzer = new Analyzer({
  onNeedManual: () => { $("manual").hidden = false; },
  onStats: s => {
    $("lt").textContent = mmss(s.s); $("lw").textContent = s.n; $("lp").textContent = s.tempo; $("ls").textContent = s.ses;
    $("prog").style.width = Math.min(100, (s.s / target) * 100) + "%";
  },
  onIssue: (issues, tracked) => {
    const chip = $("chip");
    chip.hidden = !issues.length; chip.textContent = issues.map(i => i.label).join(" • ");
    if (tracked) $("lq").textContent = issues.length ? "dikkat" : "iyi";
  },
});

$("start").onclick = async () => {
  say("Kamera ve model hazırlanıyor…"); $("report").replaceChildren(); $("start").disabled = true;
  target = +$("dur").value;
  try {
    const poseOk = await analyzer.start($("vid"), $("ov"));
    say(poseOk ? "" : "Duruş modeli yüklenemedi (internet?). Ses ve metin analizi devam ediyor.");
    $("stage").hidden = false; $("setup").hidden = true;
  } catch {
    say("Kamera/mikrofon izni verilmedi. Metni elle girerek devam edebilirsin.");
    $("manual").hidden = false; $("start").disabled = false;
  }
};

$("stop").onclick = () => {
  const r = analyzer.stop();
  $("stage").hidden = true; $("setup").hidden = false; $("start").disabled = false;
  evaluate(r.text || $("tx").value.trim(), r.metrics, r.events);
};
$("sendtx").onclick = () => { const t = $("tx").value.trim(); if (t) evaluate(t, { sureSn: 0, kelime: words(t).length, poz: null }, []); };

async function evaluate(text, metrics, events) {
  const out = $("report"); out.replaceChildren();
  if (words(text).length < 8) { say("Yeterli konuşma yakalanamadı. Metni elle ekleyebilirsin."); $("manual").hidden = false; return; }
  say(""); out.append(el("p", "muted", "Jüri değerlendiriyor…"));
  try {
    const j = await api({ mode: "report", topic: $("topic").value, persona: $("persona").value, text, metrics });
    const h = store.read(); h.push({ t: Date.now(), topic: $("topic").value, puan: j.puan ?? 0 }); store.write(h);
    render(j, events, metrics); renderHistory();
  } catch (e) { out.replaceChildren(el("p", "msg", "Hata: " + e.message)); }
}

/* ---------- Rapor ---------- */
function list(cls, title, items) {
  const d = el("div", "box " + cls); d.append(el("h3", "", title));
  const u = el("ul"); items.forEach(t => u.append(el("li", "", t))); d.append(u); return d;
}
const colorFor = v => (v >= 75 ? "var(--g)" : v >= 50 ? "var(--y)" : "var(--r)");

function render(j, events, metrics) {
  const out = $("report"), c = el("div", "card");
  const head = el("div", "score"); head.append(el("div", "n", `${j.puan ?? "?"}`), el("div", "", j.genel || ""));
  c.append(head);

  const names = { turkce: "Türkçe", beden: "Beden dili", ses: "Ses ve tempo", icerik: "İçerik" };
  Object.entries(names).forEach(([k, label]) => {
    const v = j.skorlar?.[k]; if (typeof v !== "number") return;
    const row = el("div", "cat"), tr = el("div", "track"), fill = el("i");
    fill.style.width = v + "%"; fill.style.background = colorFor(v); tr.append(fill);
    row.append(el("span", "", label), tr, el("b", "", v)); c.append(row);
  });

  if (metrics) {
    const m = [
      ["Süre", metrics.sureSn ? mmss(metrics.sureSn) : null],
      ["Kelime sayısı", metrics.kelime],
      ["Dakikadaki kelime", metrics.dakikadaKelime],
      ["Dolgu kelime", metrics.dolguKelime],
      ["Uzun duraksama", metrics.uzunDuraksama],
      ["Kolların kapalı olduğu süre (%)", metrics.poz?.kolKapaliYuzde],
      ["Kameradan kaçan bakış (%)", metrics.poz?.kameradanKacanBakisYuzde],
    ].filter(([, v]) => v != null).map(([k, v]) => `${k}: ${v}`);
    if (m.length) c.append(list("info", "Ölçümler", m));
  }

  if (j.guclu?.length) c.append(list("ok", "Güçlü yanların", j.guclu));
  if (j.turkce?.length) {
    const d = el("div", "box bad"); d.append(el("h3", "", "Türkçe hataların")); const u = el("ul");
    j.turkce.forEach(x => {
      const li = el("li", "err-pair"), del = el("del", "", x.hata), ins = el("ins", "", x.dogrusu);
      li.append(del, " → ", ins, el("span", "muted", ` (${x.neden})`)); u.append(li);
    });
    d.append(u); c.append(d);
  }
  if (j.beden?.length) c.append(list("info", "Beden dili", j.beden));
  if (events.length) c.append(list("info", "Zaman çizelgesi", events.slice(0, 8).map(e => `${mmss(e.t)} — ${e.label}`)));
  if (j.ses_tempo?.length) c.append(list("info", "Ses ve tempo", j.ses_tempo));
  if (j.calisma_plani?.length) c.append(list("ok", "Bir sonraki prova için", j.calisma_plani));

  if (j.juri_sorusu) {
    c.append(list("bad", "Jürinin sorusu", [j.juri_sorusu]));
    const ta = el("textarea"); ta.rows = 3; ta.placeholder = "Soruyu cevapla…"; ta.style.marginTop = "10px";
    const btn = el("button", "btn", "Cevabımı değerlendir"), res = el("div");
    btn.onclick = async () => {
      if (ta.value.trim().length < 5) return;
      btn.disabled = true; btn.textContent = "Değerlendiriliyor…";
      try {
        const f = await api({ mode: "followup", topic: $("topic").value, persona: $("persona").value, question: j.juri_sorusu, answer: ta.value });
        res.replaceChildren(list(f.puan >= 60 ? "ok" : "bad", `Cevap puanı: ${f.puan}/100`, [f.geri_bildirim, ...(f.daha_iyi ? ["Daha iyi cevap: " + f.daha_iyi] : [])]));
      } catch (e) { res.replaceChildren(el("p", "msg", "Hata: " + e.message)); }
      btn.disabled = false; btn.textContent = "Cevabımı değerlendir";
    };
    c.append(ta, btn, res);
  }

  const pb = el("button", "btn", "Raporu PDF olarak kaydet");
  pb.onclick = () => window.print();
  c.append(pb);

  out.replaceChildren(c); c.scrollIntoView({ behavior: "smooth" });
}

$("demo").onclick = () => render({
  puan: 72, genel: "Konuya hâkimsin ve akışın net. Dolgu kelimeler ve kapalı kollar etkini düşürüyor.",
  skorlar: { turkce: 68, beden: 61, ses: 80, icerik: 78 }, guclu: ["Giriş cümlen dikkat çekici", "Ses seviyen dengeli"],
  turkce: [{ hata: "Yapay zeka eğitimi çok etkiliyor yani işte", dogrusu: "Yapay zekâ eğitimi önemli ölçüde etkiliyor", neden: "dolgu kelime, belirsiz ifade" }],
  beden: ["Sunumun %35’inde kolların kapalıydı", "Zamanın %20’sinde kameradan uzağa baktın"],
  ses_tempo: ["Dakikada 165 kelime: biraz hızlısın, cümle aralarında nefes al"],
  calisma_plani: ["Her cümleden sonra 1 saniye dur", "Ellerini göğüs hizasında açık tut"],
  juri_sorusu: "Bu iddiayı destekleyen somut bir veri gösterebilir misin?",
}, [{ t: 12, label: "Kolların/ ellerin kapalı" }, { t: 41, label: "Kameradan uzağa bakıyorsun" }]);

renderHistory();
