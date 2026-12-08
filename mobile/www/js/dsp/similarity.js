// Oyun puanlaması: ses benzerliği (DTW) ve tahmin metni benzerliği.
import { speechBandpass } from './filters.js';

// ---------------------------------------------------------------- MFCC
function fft(re, im) {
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

const mel = (f) => 2595 * Math.log10(1 + f / 700);
const imel = (m) => 700 * (Math.pow(10, m / 2595) - 1);

/** Kayıttan MFCC dizisi (20 ms adım, 13 katsayı, kepstral ortalama normalizasyonu). */
export function mfcc(x, sr, { nMels = 24, nCoef = 13, hopMs = 20 } = {}) {
  const y = speechBandpass(x, sr);
  const flen = Math.round(sr * 0.025), hop = Math.round((sr * hopMs) / 1000);
  let nfft = 1; while (nfft < flen) nfft <<= 1;
  const fmax = Math.min(sr / 2, 7000);
  const pts = Array.from({ length: nMels + 2 }, (_, i) => imel(mel(80) + ((mel(fmax) - mel(80)) * i) / (nMels + 1)));
  const bins = pts.map((f) => Math.floor(((nfft + 1) * f) / sr));
  const win = Float64Array.from({ length: flen }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (flen - 1)));
  const frames = [], energy = [];
  const re = new Float64Array(nfft), im = new Float64Array(nfft);
  for (let s = 0; s + flen <= y.length; s += hop) {
    re.fill(0); im.fill(0);
    let e = 0;
    for (let i = 0; i < flen; i++) { const v = (y[s + i] - (i ? 0.97 * y[s + i - 1] : 0)) * win[i]; re[i] = v; e += y[s + i] ** 2; }
    fft(re, im);
    const logMel = new Float64Array(nMels);
    for (let m = 1; m <= nMels; m++) {
      let acc = 0;
      for (let k = bins[m - 1]; k < bins[m + 1]; k++) {
        const w = k < bins[m] ? (k - bins[m - 1]) / Math.max(1, bins[m] - bins[m - 1]) : (bins[m + 1] - k) / Math.max(1, bins[m + 1] - bins[m]);
        acc += w * (re[k] * re[k] + im[k] * im[k]);
      }
      logMel[m - 1] = Math.log(acc + 1e-10);
    }
    const c = new Float64Array(nCoef);
    for (let k = 0; k < nCoef; k++) {
      let acc = 0;
      for (let m = 0; m < nMels; m++) acc += logMel[m] * Math.cos((Math.PI * k * (m + 0.5)) / nMels);
      c[k] = acc;
    }
    frames.push(c);
    energy.push(10 * Math.log10(e / flen + 1e-12));
  }
  // sessiz kenarları at
  const peak = Math.max(...energy);
  let a = 0, b = energy.length - 1;
  while (a < b && energy[a] < peak - 35) a++;
  while (b > a && energy[b] < peak - 35) b--;
  const seq = frames.slice(a, b + 1);
  // kepstral ortalama ve varyans normalizasyonu (mikrofon/konuşmacı farkını azaltır)
  for (let k = 0; k < nCoef; k++) {
    const m = seq.reduce((s, f) => s + f[k], 0) / seq.length;
    const sd = Math.sqrt(seq.reduce((s, f) => s + (f[k] - m) ** 2, 0) / seq.length) || 1;
    for (const f of seq) f[k] = (f[k] - m) / sd;
  }
  return seq.map((f) => Array.from(f.subarray(1))); // c0 (enerji) hariç
}

function dtw(a, b) {
  const n = a.length, m = b.length;
  const band = Math.max(Math.abs(n - m) + 10, Math.round(0.3 * Math.max(n, m)));
  let prev = new Float64Array(m + 1).fill(Infinity);
  let cur = new Float64Array(m + 1).fill(Infinity);
  prev[0] = 0;
  for (let i = 1; i <= n; i++) {
    cur.fill(Infinity);
    const jc = Math.round((i * m) / n);
    for (let j = Math.max(1, jc - band); j <= Math.min(m, jc + band); j++) {
      let d = 0;
      for (let k = 0; k < a[i - 1].length; k++) d += (a[i - 1][k] - b[j - 1][k]) ** 2;
      d = Math.sqrt(d);
      cur[j] = d + Math.min(prev[j], cur[j - 1], prev[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m] / (n + m);
}

/** 0-100 arası ses benzerliği. Süre oranı çok farklıysa ceza uygulanır. */
export function voiceSimilarity(x1, sr1, x2, sr2) {
  const a = mfcc(x1, sr1), b = mfcc(x2, sr2);
  if (a.length < 5 || b.length < 5) return 0;
  const d = dtw(a, b);
  const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
  // Lojistik eşleme FSDD üzerinde ayarlandı: aynı kelime/farklı konuşmacı medyanı d≈2.27 (≈75),
  // farklı kelime medyanı d≈2.52 (≈27).
  const score = (100 / (1 + Math.exp((d - 2.4) / 0.12))) * (0.85 + 0.15 * ratio);
  return Math.round(Math.max(0, Math.min(100, score)));
}

// ------------------------------------------------------------ metin
export function normalizeTr(s) {
  return s
    .replace(/İ/g, 'i').replace(/I/g, 'ı')
    .toLocaleLowerCase('tr')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  const m = b.length;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[m];
}

/** Tahmin ile gizli cümle arasındaki benzerlik (0-100). Harf ve kelime düzeyini birleştirir. */
export function textSimilarity(guess, answer) {
  const g = normalizeTr(guess), a = normalizeTr(answer);
  if (!g || !a) return 0;
  if (g === a) return 100;
  const charSim = 1 - levenshtein(g, a) / Math.max(g.length, a.length);
  const gw = g.split(' '), aw = a.split(' ');
  let hit = 0;
  const used = new Set();
  for (const w of aw) {
    const k = gw.findIndex((x, i) => !used.has(i) && (x === w || (w.length > 3 && levenshtein(x, w) <= 1)));
    if (k >= 0) { hit++; used.add(k); }
  }
  const wordSim = hit / Math.max(aw.length, gw.length);
  return Math.round(100 * Math.max(charSim, 0.5 * charSim + 0.5 * wordSim));
}

export function guessPoints(textScore) {
  if (textScore >= 85) return { points: 3, label: 'Tam isabet' };
  if (textScore >= 55) return { points: 2, label: 'Çok yakın' };
  if (textScore >= 30) return { points: 1, label: 'Yaklaştın' };
  return { points: 0, label: 'Olmadı' };
}
