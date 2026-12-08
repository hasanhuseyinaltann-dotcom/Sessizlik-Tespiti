// Zaman esnetme (WSOLA), yeniden örnekleme ve perde kaydırma.
import { biquad, applyBiquad } from './filters.js';

/** Doğrusal ara değerlemeli yeniden örnekleme: rate>1 hızlandırır (perde de yükselir). */
export function resample(x, rate) {
  const n = Math.max(1, Math.floor(x.length / rate));
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * rate;
    const k = Math.floor(p);
    const f = p - k;
    const a = x[k] ?? 0, b = x[k + 1] ?? a;
    y[i] = a + (b - a) * f;
  }
  return y;
}

/**
 * WSOLA (Waveform Similarity Overlap-Add) ile perdeyi koruyarak hız değiştirme.
 * rate = 2 -> iki kat hızlı (yarı süre), rate = 0.5 -> yarı hız (iki kat süre).
 */
export function timeStretch(x, sr, rate) {
  if (Math.abs(rate - 1) < 1e-3) return Float32Array.from(x);
  const N = 2 * Math.round(sr * 0.02); // 40 ms
  const Hs = N / 2;
  const Ha = Hs * rate;
  const tol = Math.round(sr * 0.008);
  const outLen = Math.ceil(x.length / rate) + N;
  const y = new Float32Array(outLen);
  const norm = new Float32Array(outLen);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const get = (i) => (i >= 0 && i < x.length ? x[i] : 0);
  let prev = 0; // önceki seçilen çerçevenin başlangıcı
  const frames = Math.floor((x.length - N) / Ha) + 1;
  const step = sr > 24000 ? 4 : 2;
  for (let k = 0; k < Math.max(1, frames); k++) {
    const nominal = Math.round(k * Ha);
    let best = nominal;
    if (k > 0) {
      const target = prev + Hs; // doğal devam noktası
      let bestC = -Infinity;
      for (let d = -tol; d <= tol; d += 2) {
        const c0 = nominal + d;
        let c = 0;
        for (let j = 0; j < N; j += step) c += get(c0 + j) * get(target + j);
        if (c > bestC) { bestC = c; best = c0; }
      }
    }
    const o = k * Hs;
    for (let j = 0; j < N && o + j < outLen; j++) {
      y[o + j] += get(best + j) * win[j];
      norm[o + j] += win[j];
    }
    prev = best;
  }
  const len = Math.min(outLen, Math.round(x.length / rate));
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = norm[i] > 1e-3 ? y[i] / norm[i] : y[i];
  return out;
}

/** Süreyi koruyarak perdeyi ``semitones`` yarım ton kaydırır. */
export function pitchShift(x, sr, semitones) {
  if (!semitones) return Float32Array.from(x);
  const f = Math.pow(2, semitones / 12);
  let y = timeStretch(x, sr, 1 / f); // f kat uzat
  if (f > 1) {
    // yukarı kaydırırken örtüşmeyi (aliasing) önlemek için alçak geçiren filtre
    const c = biquad('lowpass', (0.45 * sr) / f, sr, 0.7071);
    applyBiquad(y, c);
    applyBiquad(y, c);
  }
  y = resample(y, f);
  if (y.length > x.length) return y.subarray(0, x.length);
  if (y.length < x.length) { const z = new Float32Array(x.length); z.set(y); return z; }
  return y;
}

export function reverse(x) {
  return Float32Array.from(x).reverse();
}
