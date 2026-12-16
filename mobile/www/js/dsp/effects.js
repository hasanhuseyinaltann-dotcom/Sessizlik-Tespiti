// 15 ses tipi. Tüm işlemler saf JavaScript ile, örnek düzeyinde yapılır; bu sayede
// her platformda aynı sonucu verir ve Web Worker içinde çalışabilir.
import { biquad, applyBiquad } from './filters.js';
import { pitchShift, timeStretch, resample, reverse } from './stretch.js';
import { normalizeLoudness } from './loudness.js';

// ------------------------------------------------------------ yapı taşları
const lfo = (i, sr, hz, phase = 0) => Math.sin((2 * Math.PI * hz * i) / sr + phase);

function filt(x, sr, ...specs) {
  for (const [type, f, q = 0.7071, g = 0] of specs) applyBiquad(x, biquad(type, f, sr, q, g));
  return x;
}

function ringMod(x, sr, hz, mix = 1) {
  for (let i = 0; i < x.length; i++) x[i] = x[i] * (1 - mix) + x[i] * lfo(i, sr, hz) * mix;
  return x;
}

function softClip(x, drive) {
  const k = Math.tanh(drive);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * drive) / k;
  return x;
}

function tremolo(x, sr, hz, depth) {
  for (let i = 0; i < x.length; i++) x[i] *= 1 - depth * (0.5 + 0.5 * lfo(i, sr, hz));
  return x;
}

function readFrac(x, p) {
  const k = Math.floor(p);
  if (k < 0 || k >= x.length - 1) return 0;
  const f = p - k;
  return x[k] + (x[k + 1] - x[k]) * f;
}

/** Modüle edilmiş gecikme (vibrato). */
function vibrato(x, sr, hz, depthMs) {
  const y = new Float32Array(x.length);
  const base = (depthMs / 1000) * sr + 2;
  const depth = (depthMs / 1000) * sr;
  for (let i = 0; i < x.length; i++) y[i] = readFrac(x, i - base - depth * lfo(i, sr, hz));
  return y;
}

function chorus(x, sr, voices = 3) {
  const y = Float32Array.from(x);
  for (let v = 0; v < voices; v++) {
    const base = ((18 + v * 7) / 1000) * sr;
    const depth = (3 / 1000) * sr;
    const hz = 0.4 + v * 0.37;
    for (let i = 0; i < x.length; i++) y[i] += 0.6 * readFrac(x, i - base - depth * lfo(i, sr, hz, v * 2.1));
  }
  return normalize(y, 0.9);
}

function echo(x, sr, delayMs, feedback, mix, tail = 1.5) {
  const d = Math.round((delayMs / 1000) * sr);
  const y = new Float32Array(x.length + Math.round(tail * sr));
  y.set(x);
  const wet = new Float32Array(y.length);
  for (let i = d; i < y.length; i++) wet[i] = (i - d < x.length ? x[i - d] : 0) + feedback * wet[i - d];
  for (let i = 0; i < y.length; i++) y[i] = y[i] + mix * wet[i];
  return y;
}

/** Freeverb (Jezar) — 8 paralel tarak + 4 seri tüm geçiren filtre. */
function reverb(x, sr, { room = 0.84, damp = 0.25, wet = 0.45, dry = 0.8, tail = 2 } = {}) {
  const s = sr / 44100;
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((d) => ({
    buf: new Float32Array(Math.round(d * s)), i: 0, store: 0,
  }));
  const alls = [556, 441, 341, 225].map((d) => ({ buf: new Float32Array(Math.round(d * s)), i: 0 }));
  const n = x.length + Math.round(tail * sr);
  const y = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    const inp = (t < x.length ? x[t] : 0) * 0.015;
    let out = 0;
    for (const c of combs) {
      const o = c.buf[c.i];
      c.store = o * (1 - damp) + c.store * damp;
      c.buf[c.i] = inp + c.store * room;
      if (++c.i >= c.buf.length) c.i = 0;
      out += o;
    }
    for (const a of alls) {
      const b = a.buf[a.i];
      a.buf[a.i] = out + b * 0.5;
      if (++a.i >= a.buf.length) a.i = 0;
      out = b - out;
    }
    y[t] = (t < x.length ? x[t] : 0) * dry + out * wet * 3;
  }
  return y;
}

function bitcrush(x, bits, holdFactor) {
  const q = Math.pow(2, bits - 1);
  let held = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % holdFactor === 0) held = Math.round(x[i] * q) / q;
    x[i] = held;
  }
  return x;
}

function combFilter(x, sr, delayMs, fb) {
  const d = Math.max(1, Math.round((delayMs / 1000) * sr));
  const y = Float32Array.from(x);
  for (let i = d; i < y.length; i++) y[i] += fb * y[i - d];
  return y;
}

function addNoise(x, level, seed = 1) {
  let s = seed;
  for (let i = 0; i < x.length; i++) {
    s = (s * 16807) % 2147483647;
    x[i] += level * ((s / 2147483647) * 2 - 1);
    if (s % 9973 === 0) x[i] += level * 6 * (s & 1 ? 1 : -1); // cızırtı
  }
  return x;
}

export function normalize(x, peak = 0.95) {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 1e-6) { const g = peak / m; for (let i = 0; i < x.length; i++) x[i] *= g; }
  return x;
}

// ------------------------------------------------------------ ses tipleri
export const VOICES = [
  { id: 'normal', name: 'Orijinal', emoji: '🎙️', hint: 'Efektsiz' },
  { id: 'robot', name: 'Robot', emoji: '🤖', hint: 'Metalik, tekdüze' },
  { id: 'tavsan', name: 'Tavşan', emoji: '🐰', hint: 'İnce ve hızlı' },
  { id: 'dev', name: 'Dev', emoji: '🗿', hint: 'Kalın ve ağır' },
  { id: 'bebek', name: 'Bebek', emoji: '👶', hint: 'Tiz, minik' },
  { id: 'uzayli', name: 'Uzaylı', emoji: '👽', hint: 'Halka modülasyon' },
  { id: 'canavar', name: 'Canavar', emoji: '👹', hint: 'Derin, hırıltılı' },
  { id: 'hayalet', name: 'Hayalet', emoji: '👻', hint: 'Ters yankı' },
  { id: 'magara', name: 'Mağara', emoji: '🪨', hint: 'Uzun yansıma' },
  { id: 'kanyon', name: 'Kanyon', emoji: '🏜️', hint: 'Tekrarlayan yankı' },
  { id: 'telefon', name: 'Telefon', emoji: '📞', hint: 'Dar bant' },
  { id: 'radyo', name: 'Eski Radyo', emoji: '📻', hint: 'Cızırtılı, boğuk' },
  { id: 'sualti', name: 'Su Altı', emoji: '🫧', hint: 'Boğuk, dalgalı' },
  { id: 'koro', name: 'Koro', emoji: '🎶', hint: 'Çok sesli' },
  { id: 'megafon', name: 'Megafon', emoji: '📢', hint: 'Sert, yüksek' },
  { id: 'keci', name: 'Keçi', emoji: '🐐', hint: 'Titrek meleme' },
];

const PROCESSORS = {
  normal: (x) => x,
  robot: (x, sr) => {
    let y = combFilter(x, sr, 9, 0.55);
    y = ringMod(y, sr, 55, 0.7);
    y = bitcrush(y, 10, 1);
    return filt(y, sr, ['highpass', 150], ['peaking', 1800, 1.2, 5]);
  },
  tavsan: (x, sr) => filt(pitchShift(x, sr, 8), sr, ['highpass', 200]),
  dev: (x, sr) => filt(pitchShift(x, sr, -6), sr, ['lowpass', 3500], ['peaking', 160, 1, 4]),
  bebek: (x, sr) => filt(pitchShift(x, sr, 5), sr, ['highpass', 300], ['peaking', 3200, 1, 4]),
  uzayli: (x, sr) => {
    const y = vibrato(x, sr, 6, 1.2);
    ringMod(y, sr, 320, 0.6);
    return reverb(y, sr, { room: 0.6, wet: 0.25, tail: 0.8 });
  },
  canavar: (x, sr) => {
    const y = pitchShift(x, sr, -9);
    softClip(normalize(y, 0.9), 3.5);
    return filt(y, sr, ['peaking', 120, 0.9, 6], ['lowpass', 3000]);
  },
  hayalet: (x, sr) => {
    // ters yankı: tersine çevir, yankı ekle, yeniden çevir -> yankı sesten önce gelir
    let y = reverse(pitchShift(x, sr, -2));
    y = reverb(y, sr, { room: 0.9, damp: 0.3, wet: 0.7, dry: 0.6, tail: 1.2 });
    y = reverse(y);
    return tremolo(y, sr, 4.5, 0.35);
  },
  magara: (x, sr) => reverb(x, sr, { room: 0.93, damp: 0.15, wet: 0.65, dry: 0.75, tail: 3 }),
  kanyon: (x, sr) => echo(filt(Float32Array.from(x), sr, ['highpass', 120]), sr, 380, 0.45, 0.7, 2.4),
  telefon: (x, sr) => {
    const y = filt(x, sr, ['highpass', 400, 0.9], ['highpass', 400, 0.9], ['lowpass', 3000, 0.9], ['lowpass', 3000, 0.9]);
    return softClip(normalize(y, 0.8), 1.8);
  },
  radyo: (x, sr) => {
    let y = filt(x, sr, ['highpass', 600, 1], ['lowpass', 2600, 1], ['peaking', 1200, 1.5, 6]);
    y = bitcrush(normalize(y, 0.8), 7, Math.max(1, Math.round(sr / 11025)));
    return addNoise(softClip(y, 2), 0.015, 7);
  },
  sualti: (x, sr) => {
    const y = vibrato(x, sr, 1.3, 4);
    // süpürmeli alçak geçiren: blok blok kesim frekansı değişir
    const block = 256;
    let z1 = 0, z2 = 0;
    for (let b = 0; b < y.length; b += block) {
      const fc = 450 + 250 * lfo(b, sr, 0.7);
      const c = biquad('lowpass', fc, sr, 2.5);
      for (let i = b; i < Math.min(y.length, b + block); i++) {
        const v = y[i];
        const o = c.b0 * v + z1;
        z1 = c.b1 * v - c.a1 * o + z2;
        z2 = c.b2 * v - c.a2 * o;
        y[i] = o;
      }
    }
    return reverb(y, sr, { room: 0.7, damp: 0.6, wet: 0.3, tail: 1 });
  },
  koro: (x, sr) => chorus(x, sr, 3),
  megafon: (x, sr) => {
    const y = filt(x, sr, ['highpass', 700, 0.9], ['lowpass', 4500], ['peaking', 2000, 1.4, 8]);
    softClip(normalize(y, 0.9), 5);
    return echo(y, sr, 90, 0.2, 0.25, 0.4);
  },
  keci: (x, sr) => tremolo(vibrato(x, sr, 7.5, 2.2), sr, 7.5, 0.5),
};

/**
 * Bir kayda ses tipi + hız + tersten çalma uygular.
 * @param {Float32Array} x  mono örnekler
 * @param {number} sr       örnekleme hızı
 * @param {{voice?:string, speed?:number, keepPitch?:boolean, reversed?:boolean}} o
 */
export function render(x, sr, { voice = 'normal', speed = 1, keepPitch = true, reversed = false } = {}) {
  const proc = PROCESSORS[voice];
  if (!proc) throw new Error('Bilinmeyen ses tipi: ' + voice);
  let y = proc(Float32Array.from(x), sr);
  if (Math.abs(speed - 1) > 1e-3) y = keepPitch ? timeStretch(y, sr, speed) : resample(y, speed);
  if (reversed) y = reverse(y);
  // tepe değere göre değil konuşma seviyesine göre ayarla: tek bir ani ses tüm kaydı kısmasın
  return normalizeLoudness(y, sr).data;
}
