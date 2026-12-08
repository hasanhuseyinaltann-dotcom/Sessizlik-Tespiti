// Kanvas dalga formu: konuşma bölgeleri renkli, sessizlik taramalı gri.
// collapse() sessizlik boşluklarını kapatan "kesme" animasyonunu oynatır.

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export class Waveform {
  constructor(canvas, { onSeek, color = '--cut' } = {}) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.onSeek = onSeek;
    this.colorVar = color;
    this.data = null;
    this.segments = null;
    this.progress = -1;
    this.morph = null; // {map, p, newDur}
    this.buckets = null;
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas);
    this._ro = ro;
    if (onSeek) {
      const seek = (e) => {
        if (!this.duration) return;
        const r = canvas.getBoundingClientRect();
        const t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * this.duration;
        onSeek(t);
      };
      canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); seek(e); });
      canvas.addEventListener('pointermove', (e) => { if (e.buttons) seek(e); });
    }
  }

  destroy() { this._ro.disconnect(); }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(this.c.clientWidth * dpr), h = Math.round(this.c.clientHeight * dpr);
    if (w && h && (w !== this.c.width || h !== this.c.height)) {
      this.c.width = w; this.c.height = h;
      this.draw();
    }
  }

  setAudio(data, sr) {
    this.data = data;
    this.sr = sr;
    this.duration = data.length / sr;
    this.segments = null;
    this.morph = null;
    this.progress = -1;
    // sabit sayıda kova: tepe değerleri bir kez hesaplanır
    const n = Math.min(900, Math.max(60, Math.floor(data.length / 64)));
    const per = data.length / n;
    const mins = new Float32Array(n), maxs = new Float32Array(n);
    let peak = 1e-6;
    for (let b = 0; b < n; b++) {
      let lo = 0, hi = 0;
      const a = Math.floor(b * per), z = Math.min(data.length, Math.floor((b + 1) * per));
      for (let i = a; i < z; i++) { const v = data[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      mins[b] = lo; maxs[b] = hi;
      peak = Math.max(peak, hi, -lo);
    }
    this.buckets = { n, mins, maxs, peak };
    this.resize();
    this.draw();
  }

  setSegments(segs) { this.segments = segs; this.draw(); }
  setProgress(t) { this.progress = t; this.draw(); }

  /** Sessizlikleri kapatma animasyonu. Tamamlanınca resolve olur. */
  collapse(keepPause, ms = 900) {
    const segs = this.segments || [];
    const starts = [];
    let acc = 0;
    segs.forEach(([s, e], i) => { starts.push(acc + i * keepPause); acc += e - s; });
    const newDur = acc + Math.max(0, segs.length - 1) * keepPause;
    const map = (t) => {
      for (let i = 0; i < segs.length; i++) {
        const [s, e] = segs[i];
        if (t < s) {
          if (i === 0) return 0;
          const [ps, pe] = segs[i - 1];
          return starts[i - 1] + (pe - ps) + (keepPause * (t - pe)) / Math.max(1e-6, s - pe);
        }
        if (t <= e) return starts[i] + (t - s);
      }
      return newDur;
    };
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    return new Promise((resolve) => {
      const t0 = performance.now();
      const step = (now) => {
        const k = reduce ? 1 : Math.min(1, (now - t0) / ms);
        const p = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        this.morph = { map, p, newDur };
        this.draw();
        if (k < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }

  draw() {
    const { g, c } = this;
    const W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    if (!this.buckets) {
      g.fillStyle = css('--line');
      g.fillRect(0, H / 2 - 1, W, 2);
      return;
    }
    const { n, mins, maxs, peak } = this.buckets;
    const dur = this.duration;
    const speechColor = css(this.colorVar) || css('--cut');
    const silColor = css('--silence');
    const mid = H / 2;
    const amp = (H / 2 - 4) / peak;
    const segs = this.segments;
    const inSpeech = (t) => {
      if (!segs) return true;
      for (const [s, e] of segs) if (t >= s && t <= e) return true;
      return false;
    };
    const m = this.morph;
    const span = m ? dur + (m.newDur - dur) * m.p : dur;
    const xOf = (t) => {
      const tt = m ? t + (m.map(t) - t) * m.p : t;
      return (tt / span) * W;
    };
    // sessizlik bölgeleri için tarama deseni
    if (segs && (!m || m.p < 1)) {
      g.save();
      g.globalAlpha = m ? 1 - m.p : 1;
      g.strokeStyle = silColor;
      g.lineWidth = 1;
      const gaps = [];
      let last = 0;
      for (const [s, e] of segs) { if (s > last) gaps.push([last, s]); last = e; }
      if (last < dur) gaps.push([last, dur]);
      for (const [a, b] of gaps) {
        const x0 = xOf(a), x1 = xOf(b);
        if (x1 - x0 < 1) continue;
        g.save();
        g.beginPath();
        g.rect(x0, 0, x1 - x0, H);
        g.clip();
        g.globalAlpha *= 0.55;
        for (let x = x0 - H; x < x1; x += 7) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + H, 0); g.stroke(); }
        g.restore();
      }
      g.restore();
    }
    const bw = W / n;
    for (let b = 0; b < n; b++) {
      const t0 = (b / n) * dur, t1 = ((b + 1) / n) * dur;
      const tc = (t0 + t1) / 2;
      const sp = inSpeech(tc);
      if (m && !sp && m.p > 0.98) continue;
      const x0 = xOf(t0), x1 = xOf(t1);
      const w = Math.max(1, (x1 - x0) * 0.72);
      const top = mid - Math.max(1, maxs[b] * amp);
      const bot = mid - Math.min(-1, mins[b] * amp);
      g.globalAlpha = sp ? 1 : m ? 0.9 * (1 - m.p) + 0.1 : 0.9;
      g.fillStyle = sp ? speechColor : silColor;
      g.fillRect(x0 + (bw > 2 ? 0.5 : 0), top, w, bot - top);
    }
    g.globalAlpha = 1;
    if (this.progress >= 0 && !m) {
      const x = (this.progress / dur) * W;
      g.fillStyle = css('--ink');
      g.fillRect(Math.min(W - 2, x), 0, 2 * (window.devicePixelRatio || 1), H);
    }
  }
}

/** Kayıt sırasında akan seviye çubukları. */
export class LevelMeter {
  constructor(canvas, colorVar = '--accent') {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.vals = [];
    this.colorVar = colorVar;
  }
  push(chunk) {
    let s = 0;
    for (let i = 0; i < chunk.length; i++) s += chunk[i] * chunk[i];
    const db = 10 * Math.log10(s / chunk.length + 1e-10);
    this.vals.push(Math.max(0, Math.min(1, (db + 60) / 50)));
    if (this.vals.length > 400) this.vals.shift();
    this.draw();
  }
  reset() { this.vals = []; this.draw(); }
  draw() {
    const dpr = window.devicePixelRatio || 1;
    const W = (this.c.width = this.c.clientWidth * dpr), H = (this.c.height = this.c.clientHeight * dpr);
    const g = this.g;
    g.clearRect(0, 0, W, H);
    g.fillStyle = getComputedStyle(this.c).getPropertyValue(this.colorVar).trim() || '#888';
    const bar = 4 * dpr, gap = 2.5 * dpr;
    const count = Math.floor(W / (bar + gap));
    const vals = this.vals.slice(-count);
    vals.forEach((v, i) => {
      const h = Math.max(2 * dpr, v * H);
      g.fillRect(W - (vals.length - i) * (bar + gap), (H - h) / 2, bar, h);
    });
  }
}
