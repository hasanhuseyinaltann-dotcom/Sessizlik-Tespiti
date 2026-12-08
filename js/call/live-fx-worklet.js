// Görüşmede mikrofon sesini gerçek zamanlı değiştiren işlemci (AudioWorklet).
// Sırasıyla: perde kaydırma → tarak filtre → halka modülasyonu → vibrato →
// tremolo → bit azaltma → gürültü. Filtre, yankı ve distorsiyon gibi adımlar
// ana iş parçacığında hazır Web Audio düğümleriyle yapılır (live-voice.js).

const TWO_PI = 2 * Math.PI;

class DelayLine {
  constructor(size) { this.buf = new Float32Array(size); this.w = 0; }
  write(v) { this.buf[this.w] = v; this.w = (this.w + 1) % this.buf.length; }
  // d örnek önceki değeri (kesirli, doğrusal ara değerleme)
  read(d) {
    const n = this.buf.length;
    let p = this.w - 1 - d;
    while (p < 0) p += n;
    const i = Math.floor(p), f = p - i;
    const a = this.buf[i % n], b = this.buf[(i + 1) % n];
    return a + (b - a) * f;
  }
  clear() { this.buf.fill(0); }
}

class LiveFx extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = sampleRate;
    this.cfg = {};
    this.n = 0;
    // perde kaydırma: iki okuma kafalı, 50 ms pencereli gecikme hattı
    this.pWin = Math.round(sr * 0.05);
    this.pLine = new DelayLine(this.pWin + 8);
    this.pD = 0;
    this.comb = new DelayLine(Math.round(sr * 0.05));
    this.vib = new DelayLine(Math.round(sr * 0.03));
    this.hold = 0;
    this.held = 0;
    this.seed = 12345;
    this.port.onmessage = (e) => {
      this.cfg = e.data || {};
      this.pLine.clear(); this.comb.clear(); this.vib.clear();
      this.pD = 0;
    };
  }

  process(inputs, outputs) {
    const inp = inputs[0] && inputs[0][0];
    const out = outputs[0][0];
    if (!out) return true;
    if (!inp) { out.fill(0); return true; }
    const c = this.cfg;
    const sr = sampleRate;
    const W = this.pWin;
    for (let i = 0; i < inp.length; i++, this.n++) {
      let x = inp[i];
      const t = this.n / sr;

      if (c.pitch && c.pitch !== 1) {
        this.pLine.write(x);
        this.pD += 1 - c.pitch;
        while (this.pD < 0) this.pD += W;
        while (this.pD >= W) this.pD -= W;
        const d1 = this.pD, d2 = (this.pD + W / 2) % W;
        const g1 = 1 - Math.abs((2 * d1) / W - 1), g2 = 1 - g1;
        x = this.pLine.read(d1) * g1 + this.pLine.read(d2) * g2;
      }
      if (c.comb) {
        const d = c.comb.ms * sr / 1000;
        const y = x + c.comb.fb * this.comb.read(d - 1);
        this.comb.write(y);
        x = y * (1 - c.comb.fb * 0.5);
      }
      if (c.ring) x = x * (1 - c.ring.mix) + x * Math.sin(TWO_PI * c.ring.freq * t) * c.ring.mix;
      if (c.vib) {
        this.vib.write(x);
        const depth = c.vib.depthMs * sr / 1000;
        x = this.vib.read(depth + 2 + depth * Math.sin(TWO_PI * c.vib.rate * t));
      }
      if (c.trem) x *= 1 - c.trem.depth * (0.5 + 0.5 * Math.sin(TWO_PI * c.trem.rate * t));
      if (c.crush) {
        const q = Math.pow(2, c.crush.bits - 1);
        if (this.hold++ % (c.crush.hold || 1) === 0) this.held = Math.round(x * q) / q;
        x = this.held;
      }
      if (c.noise) {
        this.seed = (this.seed * 16807) % 2147483647;
        const r = (this.seed / 2147483647) * 2 - 1;
        x += c.noise * r + (this.seed % 9973 === 0 ? c.noise * 6 : 0);
      }
      out[i] = x;
    }
    for (let ch = 1; ch < outputs[0].length; ch++) outputs[0][ch].set(out);
    return true;
  }
}

registerProcessor('live-fx', LiveFx);
