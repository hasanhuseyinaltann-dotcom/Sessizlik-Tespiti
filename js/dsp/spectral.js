// Gürültülü ortam modu: python/vad/denoise.py'nin birebir JavaScript karşılığı.
// Her frekans bandında gürültü zamanla izlenir (minimum istatistik); enerji,
// bant SNR'si ve periyodiklik birleştirilip lojistik regresyonla konuşma
// olasılığı hesaplanır.
import { percentile } from './vad.js';

// python/experiments/train_robust.py ile eğitildi (python/vad/denoise.py ile aynı)
export const ROBUST_WEIGHTS = [0.516, 2.52, 0.164, 0.623, 0.012, 1.845, -0.797];
const SMOOTH_FRAMES = 15;

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

export const nextPow2 = (n) => { let p = 1; while (p < n) p <<= 1; return p; };

/**
 * Merkezlenmiş, Hann pencereli STFT. Belleği az tutmak için yalnızca konuşma
 * bandındaki (300-3400 Hz) güç saklanır; her çerçevenin otokorelasyon tepe değeri
 * (periyodiklik) hemen hesaplanır.
 */
export function stftBand(x, sr, frameLen, hop) {
  const nfft = nextPow2(frameLen);
  const half = nfft / 2;
  let b0 = -1, b1 = -1;
  for (let k = 0; k <= half; k++) {
    const f = (k * sr) / nfft;
    if (f >= 300 && f <= Math.min(3400, 0.48 * sr)) { if (b0 < 0) b0 = k; b1 = k; }
  }
  const nb = b1 - b0 + 1;
  const lagLo = Math.floor(sr / 400), lagHi = Math.floor(sr / 80);
  const pad = frameLen >> 1;
  const padded = Math.max(x.length + 2 * pad, frameLen);
  const n = 1 + Math.floor((padded - frameLen) / hop);
  const win = new Float64Array(frameLen);
  for (let i = 0; i < frameLen; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 1)) / (frameLen + 1));
  const band = new Float32Array(n * nb);
  const periodicity = new Float64Array(n);
  const re = new Float64Array(nfft), im = new Float64Array(nfft), pw = new Float64Array(half + 1);
  for (let f = 0; f < n; f++) {
    re.fill(0); im.fill(0);
    const start = f * hop - pad;
    for (let k = 0; k < frameLen; k++) {
      const i = start + k;
      if (i >= 0 && i < x.length) re[k] = x[i] * win[k];
    }
    fft(re, im);
    for (let k = 0; k <= half; k++) pw[k] = re[k] * re[k] + im[k] * im[k];
    for (let k = 0; k < nb; k++) band[f * nb + k] = pw[b0 + k];
    // otokorelasyon = güç spektrumunun ters dönüşümü (simetrik, gerçel)
    for (let k = 0; k < nfft; k++) { re[k] = pw[k <= half ? k : nfft - k]; im[k] = 0; }
    fft(re, im);
    let best = -Infinity;
    for (let l = lagLo; l < lagHi; l++) best = Math.max(best, re[l]);
    periodicity[f] = Math.min(1, Math.max(0, best / (re[0] + 1e-12 * nfft)));
  }
  return { band, nb, n, periodicity };
}

/** scipy.ndimage.uniform_filter1d (mode="nearest"), O(n). */
export function movingMean(v, size) {
  const n = v.length, left = size >> 1, right = size - left - 1;
  const at = (i) => v[i < 0 ? 0 : i >= n ? n - 1 : i];
  const out = new Float64Array(n);
  let acc = 0;
  for (let k = -left; k <= right; k++) acc += at(k);
  for (let i = 0; i < n; i++) {
    out[i] = acc / size;
    acc += at(i + right + 1) - at(i - left);
  }
  return out;
}

/** scipy.ndimage.minimum_filter1d (mode="nearest"), monoton kuyrukla O(n). */
export function movingMin(v, size) {
  const n = v.length, left = size >> 1;
  const m = n + size - 1; // kenarları en yakın değerle uzatılmış dizi
  const ext = new Float64Array(m);
  for (let j = 0; j < m; j++) ext[j] = v[Math.min(n - 1, Math.max(0, j - left))];
  const out = new Float64Array(n);
  const q = new Int32Array(m);
  let head = 0, tail = 0;
  for (let j = 0; j < m; j++) {
    while (tail > head && ext[q[tail - 1]] >= ext[j]) tail--;
    q[tail++] = j;
    const i = j - size + 1; // pencere [i, j] tamamlandı
    if (i >= 0) {
      while (q[head] < i) head++;
      out[i] = ext[q[head]];
    }
  }
  return out;
}

/** Minimum istatistik ile bant başına gürültü gücü (denoise.noise_psd). */
export function noisePsdBand(band, n, nb, hopS, { windowS = 1.5, alpha = 0.8, bias = 1.8 } = {}) {
  const d = Math.max(3, Math.round(windowS / hopS));
  const out = new Float32Array(n * nb);
  const col = new Float64Array(n);
  for (let k = 0; k < nb; k++) {
    let acc = band[k];
    for (let t = 0; t < n; t++) { acc = alpha * acc + (1 - alpha) * band[t * nb + k]; col[t] = acc; }
    const mins = movingMean(movingMin(col, d), Math.max(3, Math.floor(d / 4)));
    for (let t = 0; t < n; t++) out[t * nb + k] = Math.max(mins[t] * bias, 1e-12);
  }
  return out;
}

/** Analiz hızı: yüksek örnekleme hızlarında 16 kHz'e indirilir (denoise.ANALYSIS_SR). */
export const ANALYSIS_SR = 16000;

function decimate(x, sr) {
  if (sr <= ANALYSIS_SR) return { y: x, sr };
  const ratio = sr / ANALYSIS_SR;
  const n = Math.floor(x.length / ratio);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * ratio, k = Math.floor(p), f = p - k;
    y[i] = x[k] + ((x[k + 1] ?? x[k]) - x[k]) * f;
  }
  return { y, sr: ANALYSIS_SR };
}

/**
 * Her çerçeve için 6 öznitelik, kayda göre normalize (denoise.robust_features).
 * xb bant geçiren filtreden geçmiş sinyaldir (7 kHz üstü zaten süzülmüştür).
 */
export function robustFeatures(xb, srIn, frameMs = 25, hopMs = 10) {
  const { y, sr } = decimate(xb, srIn);
  const frameLen = Math.max(1, Math.round((frameMs * sr) / 1000));
  const hop = Math.max(1, Math.round((hopMs * sr) / 1000));
  const { band, nb, n, periodicity } = stftBand(y, sr, frameLen, hop);
  const noise = noisePsdBand(band, n, nb, hop / sr);
  const e = new Float64Array(n), snr = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    let s = 0, r = 0;
    for (let k = 0; k < nb; k++) {
      const p = band[t * nb + k];
      s += p; r += Math.max(p / noise[t * nb + k], 1);
    }
    e[t] = 10 * Math.log10(s / nb + 1e-12);
    snr[t] = 10 * Math.log10(r / nb);
  }
  const sm = (v) => movingMean(v, SMOOTH_FRAMES);
  const es = sm(e.map((v) => 10 ** (v / 10))).map((v) => 10 * Math.log10(v));
  const cols = [e, es, snr, sm(snr), periodicity, sm(periodicity)];
  const feats = Array.from({ length: n }, () => new Float64Array(6));
  cols.forEach((c, j) => {
    const med = percentile(c, 50);
    const spread = percentile(c, 90) - percentile(c, 10) + 1e-6;
    for (let t = 0; t < n; t++) feats[t][j] = (c[t] - med) / spread;
  });
  return feats;
}

export function speechProbability(feats, w = ROBUST_WEIGHTS) {
  return feats.map((f) => {
    let z = w[6];
    for (let j = 0; j < 6; j++) z += w[j] * f[j];
    return 1 / (1 + Math.exp(-z));
  });
}
