export const FILLERS = ["yani", "işte", "şey", "hani", "falan", "filan", "ııı", "eee", "aslında", "böyle", "ee"];
export const words = t => t.toLowerCase().replace(/[.,!?;:]/g, " ").split(/\s+/).filter(Boolean);

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24]];
const JOINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24];
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

let poseModel = null;
async function loadPose() {
  if (poseModel) return poseModel;
  // Kütüphane sadece burada yüklenir; yüklenemezse site yine de çalışır.
  const { PoseLandmarker, FilesetResolver } = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm");
  const fileset = await FilesetResolver.forVisionTasks(WASM);
  poseModel = await PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL }, runningMode: "VIDEO", numPoses: 1,
  });
  return poseModel;
}

/** Her kare için sorunları döndürür: [{kind, label}] */
function detectIssues(L) {
  const [nose, le, re] = [L[0], L[7], L[8]];
  const [ls, rs, lw, rw, lh, rh] = [L[11], L[12], L[15], L[16], L[23], L[24]];
  const sw = Math.max(dist(ls, rs), 0.05), shY = (ls.y + rs.y) / 2, hipY = (lh.y + rh.y) / 2;
  const hands = [lw, rw].filter(w => (w.visibility ?? 1) > 0.4);
  const out = { issues: [], gesture: hands.some(w => w.y < hipY - 0.03) };
  const add = (kind, label) => out.issues.push({ kind, label });

  if (Math.abs(ls.y - rs.y) / sw > 0.18) add("tilt", "Omuzların eğik");
  const yaw = (nose.x - (le.x + re.x) / 2) / Math.max(dist(le, re), 0.02);
  if (Math.abs(yaw) > 0.45) add("away", "Kameradan uzağa bakıyorsun");
  if (hands.some(w => dist(w, nose) / sw < 0.55)) add("face", "Elin yüzüne gidiyor");
  if (hands.length === 2 && dist(lw, rw) / sw < 0.6 && lw.y > shY && lw.y < hipY && rw.y > shY && rw.y < hipY) add("cross", "Kolların/ ellerin kapalı");
  if ((shY - nose.y) / sw < 0.5) add("slouch", "Öne çökük duruyorsun");
  out.cx = (ls.x + rs.x) / 2 / sw;
  return out;
}

export class Analyzer {
  constructor({ onStats, onIssue, onNeedManual }) {
    Object.assign(this, { onStats, onIssue, onNeedManual });
    this.reset();
  }
  reset() {
    this.t0 = 0; this.text = ""; this.interim = ""; this.stream = null; this.rec = null; this.ctx = null;
    this.timers = []; this.raf = 0; this.vol = []; this.pauses = 0; this.lastSound = Date.now();
    this.cnt = { n: 0, lost: 0, tilt: 0, away: 0, face: 0, cross: 0, slouch: 0, gest: 0 };
    this.cx = []; this.events = []; this.cool = {};
  }
  elapsed() { return (Date.now() - this.t0) / 1000; }

  async start(video, canvas) {
    this.reset();
    this.video = video; this.canvas = canvas;
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: true });
    video.srcObject = this.stream; await video.play().catch(() => {});
    let poseOk = true;
    try { await loadPose(); } catch { poseOk = false; }
    this.t0 = Date.now();
    this.startAudio(); this.startSpeech();
    if (poseOk) this.loop();
    this.timers.push(setInterval(() => this.emit(), 500));
    return poseOk;
  }

  emit() {
    const s = this.elapsed(), n = words(this.text + " " + this.interim).length, wpm = s > 15 ? Math.round(n / (s / 60)) : 0;
    const v = this.vol.at(-1) ?? 0;
    this.onStats({ s, n, tempo: !wpm ? "-" : wpm > 170 ? "hızlı" : wpm < 90 ? "yavaş" : "iyi", ses: v < 1.5 ? "sessiz" : v < 4 ? "kısık" : "iyi" });
  }

  loop() {
    const g = this.canvas.getContext("2d");
    this.canvas.width = this.video.videoWidth || 640; this.canvas.height = this.video.videoHeight || 480;
    let last = 0;
    const tick = () => {
      if (!this.stream) return;
      const now = performance.now();
      if (now - last > 100 && this.video.readyState >= 2) {
        last = now;
        const L = poseModel.detectForVideo(this.video, now).landmarks?.[0];
        g.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.cnt.n++;
        if (!L) { this.cnt.lost++; this.onIssue([{ kind: "lost", label: "Kameradan görünmüyorsun" }]); }
        else { this.consume(detectIssues(L)); this.draw(g, L); }
      }
      this.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  consume(r) {
    const c = this.cnt;
    r.issues.forEach(i => {
      c[i.kind]++;
      if (!this.cool[i.kind] || this.elapsed() - this.cool[i.kind] > 6) {
        this.cool[i.kind] = this.elapsed();
        this.events.push({ t: Math.round(this.elapsed()), label: i.label });
      }
    });
    if (r.gesture) c.gest++;
    this.cx.push(r.cx);
    this.onIssue(r.issues, true);
  }

  draw(g, L) {
    const W = this.canvas.width, H = this.canvas.height;
    g.strokeStyle = "#e08a97"; g.fillStyle = "#fff"; g.lineWidth = 3;
    BONES.forEach(([a, b]) => { g.beginPath(); g.moveTo(L[a].x * W, L[a].y * H); g.lineTo(L[b].x * W, L[b].y * H); g.stroke(); });
    JOINTS.forEach(i => { g.beginPath(); g.arc(L[i].x * W, L[i].y * H, 5, 0, 7); g.fill(); });
  }

  startAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      const an = this.ctx.createAnalyser(); an.fftSize = 512;
      this.ctx.createMediaStreamSource(this.stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      this.timers.push(setInterval(() => {
        an.getByteTimeDomainData(buf);
        let s = 0; for (const v of buf) s += (v - 128) ** 2;
        const rms = (Math.sqrt(s / buf.length) / 128) * 100;
        this.vol.push(rms);
        if (rms > 2) { if (Date.now() - this.lastSound > 3000) this.pauses++; this.lastSound = Date.now(); }
      }, 250));
    } catch { /* ses ölçümü isteğe bağlı */ }
  }

  startSpeech() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { this.onNeedManual(); return; }
    const r = new SR(); r.lang = "tr-TR"; r.continuous = true; r.interimResults = true;
    r.onresult = e => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) this.text += " " + e.results[i][0].transcript; else interim += e.results[i][0].transcript;
      }
      this.interim = interim;
    };
    r.onerror = () => this.onNeedManual();
    r.onend = () => { if (this.rec === r && this.stream) { try { r.start(); } catch { /* zaten çalışıyor */ } } };
    this.rec = r; try { r.start(); } catch { this.onNeedManual(); }
  }

  /** Oturumu bitirir, ölçümleri döndürür. */
  stop() {
    const dur = this.elapsed();
    this.timers.forEach(clearInterval); cancelAnimationFrame(this.raf);
    const r = this.rec; this.rec = null; try { r?.stop(); } catch { /* yok say */ }
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    this.ctx?.close().catch(() => {});
    const text = (this.text + " " + this.interim).trim(), w = words(text), c = this.cnt, ok = c.n - c.lost;
    const m = avg(this.cx), sd = Math.sqrt(avg(this.cx.map(x => (x - m) ** 2)));
    return {
      text, events: this.events.slice(0, 40),
      metrics: {
        sureSn: Math.round(dur), kelime: w.length, dakikadaKelime: dur > 10 ? Math.round(w.length / (dur / 60)) : null,
        dolguKelime: w.filter(x => FILLERS.includes(x)).length, uzunDuraksama: this.pauses, sesOrt: +avg(this.vol).toFixed(1),
        poz: c.n ? {
          goruntuDisiYuzde: pct(c.lost, c.n), omuzEgikYuzde: pct(c.tilt, ok), kameradanKacanBakisYuzde: pct(c.away, ok),
          elHareketiYuzde: pct(c.gest, ok), elYuzeYuzde: pct(c.face, ok), kolKapaliYuzde: pct(c.cross, ok),
          cokukDurusYuzde: pct(c.slouch, ok), sallanma: +sd.toFixed(2),
        } : null,
      },
    };
  }
}
