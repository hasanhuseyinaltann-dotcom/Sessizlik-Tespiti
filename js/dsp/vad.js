// Ses Etkinliği Tespiti — python/vad paketinin birebir JavaScript karşılığı.
// Kısa zamanlı enerji (RMS, dB) + sıfır geçiş oranı, adaptif çift eşik,
// ZCR ile sürtünmeli ünsüz yakalama ve son işleme.
import { speechBandpass } from './filters.js';
import { robustFeatures, speechProbability, movingMin, movingMean } from './spectral.js';

export const DEFAULT_CONFIG = Object.freeze({
  frameMs: 25,
  hopMs: 10,
  adaptive: true,
  energyThresholdDb: -40,
  marginDb: 12,
  marginRatio: 0.2,
  minMarginDb: 3,
  lowRatio: 0.3,
  noisePercentile: 10,
  peakRangeDb: 40,
  zcrThresholdHz: 2500,
  zcrExtendMs: 200,
  useZcr: true,
  // gürültülü ortam modu: 'otomatik' | 'kapali' | 'acik'
  noiseMode: 'otomatik',
  robustSwitchRatio: 0.6,
  robustThreshold: 0.65,
  bandpass: true,
  postprocess: true,
  minSilenceMs: 200,
  minSpeechMs: 80,
  padMs: 30,
  postPadMs: null,     // sondaki pay (boşsa padMs)
  extendBackMs: 0,     // sınırı gürültü tabanına kadar geriye uzatma sınırı
  extendFwdMs: 0,
  extendMarginDb: 4,
});

const msToSamples = (ms, sr) => Math.max(1, Math.round((ms * sr) / 1000));

/** NumPy'nin varsayılan (doğrusal) yüzdelik hesabı. */
export function percentile(arr, p) {
  const s = Float64Array.from(arr).sort();
  if (!s.length) return 0;
  const pos = (p / 100) * (s.length - 1);
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** Merkezlenmiş çerçeveler üzerinde RMS (dB) ve ZCR hesaplar. */
export function computeFeatures(x, sr, frameMs = 25, hopMs = 10) {
  const flen = msToSamples(frameMs, sr);
  const hop = msToSamples(hopMs, sr);
  const pad = flen >> 1;
  const padded = Math.max(x.length + 2 * pad, flen);
  const n = 1 + Math.floor((padded - flen) / hop);
  const energyDb = new Float64Array(n);
  const zcr = new Float64Array(n);
  for (let f = 0; f < n; f++) {
    const start = f * hop - pad;
    let sum = 0, cross = 0;
    let prev = start >= 0 && start < x.length ? x[start] >= 0 : true;
    for (let k = 0; k < flen; k++) {
      const i = start + k;
      const v = i >= 0 && i < x.length ? x[i] : 0;
      sum += v * v;
      const pos = v >= 0;
      if (k > 0 && pos !== prev) cross++;
      prev = pos;
    }
    energyDb[f] = 20 * Math.log10(Math.max(Math.sqrt(sum / flen), 1e-10));
    zcr[f] = cross / flen;
  }
  return { energyDb, zcr, hop, flen, hopS: hop / sr };
}

function* runs(mask) {
  let a = -1;
  for (let i = 0; i <= mask.length; i++) {
    const v = i < mask.length && mask[i];
    if (v && a < 0) a = i;
    else if (!v && a >= 0) { yield [a, i]; a = -1; }
  }
}

export function computeThresholds(energyDb, zcrHz, cfg) {
  const floor = percentile(energyDb, cfg.noisePercentile);
  if (!cfg.adaptive) {
    return { noiseFloorDb: floor, tHighDb: cfg.energyThresholdDb, tLowDb: cfg.energyThresholdDb - 6,
      tZcrFloorDb: floor + 3, zcrThresholdHz: cfg.zcrThresholdHz };
  }
  const peak = percentile(energyDb, 99);
  const margin = Math.min(cfg.marginDb, Math.max(cfg.minMarginDb, cfg.marginRatio * (peak - floor)));
  const tHighDb = Math.max(floor + margin, peak - cfg.peakRangeDb);
  const tLowDb = Math.max(floor + margin * cfg.lowRatio, peak - cfg.peakRangeDb - 6);
  const noise = [];
  for (let i = 0; i < energyDb.length; i++) if (energyDb[i] <= floor + 3) noise.push(zcrHz[i]);
  let zth = cfg.zcrThresholdHz;
  if (noise.length >= 5) {
    const m = noise.reduce((a, b) => a + b, 0) / noise.length;
    const sd = Math.sqrt(noise.reduce((a, b) => a + (b - m) ** 2, 0) / noise.length);
    zth = Math.max(cfg.zcrThresholdHz, m + 2 * sd);
  }
  return { noiseFloorDb: floor, tHighDb, tLowDb, tZcrFloorDb: floor + 3, zcrThresholdHz: zth };
}

/** Olasılık için çift eşik (classifier.classify_probability). */
export function classifyProbability(prob, threshold) {
  const n = prob.length;
  const labels = new Uint8Array(n), weak = new Uint8Array(n);
  for (let i = 0; i < n; i++) weak[i] = prob[i] > threshold - 0.2 ? 1 : 0;
  for (const [a, b] of runs(weak)) {
    let strong = false;
    for (let i = a; i < b && !strong; i++) strong = prob[i] > threshold;
    if (strong) labels.fill(1, a, b);
  }
  return labels;
}

export function classifyFrames(energyDb, zcrHz, th, cfg, hopS) {
  const n = energyDb.length;
  const labels = new Uint8Array(n);
  const weak = new Uint8Array(n);
  for (let i = 0; i < n; i++) weak[i] = energyDb[i] > th.tLowDb ? 1 : 0;
  for (const [a, b] of runs(weak)) {
    let strong = false;
    for (let i = a; i < b && !strong; i++) strong = energyDb[i] > th.tHighDb;
    if (strong) labels.fill(1, a, b);
  }
  if (cfg.useZcr) {
    const fric = new Uint8Array(n);
    for (let i = 0; i < n; i++) fric[i] = zcrHz[i] > th.zcrThresholdHz && energyDb[i] > th.tZcrFloorDb ? 1 : 0;
    const maxExt = Math.round(cfg.zcrExtendMs / 1000 / hopS);
    for (const [a, b] of [...runs(labels)]) {
      for (let i = a - 1; i >= 0 && a - i <= maxExt && fric[i] && !labels[i]; i--) labels[i] = 1;
      for (let j = b; j < n && j - b < maxExt && fric[j] && !labels[j]; j++) labels[j] = 1;
    }
    const minFric = Math.round(0.06 / hopS);
    const strongFric = new Uint8Array(n);
    for (let i = 0; i < n; i++) strongFric[i] = fric[i] && energyDb[i] > th.tLowDb ? 1 : 0;
    for (const [a, b] of runs(strongFric)) if (b - a >= minFric) labels.fill(1, a, b);
  }
  return labels;
}

// ---------------------------------------------------------------- son işleme
export function labelsToSegments(labels, hopS) {
  const out = [];
  for (const [a, b] of runs(labels)) out.push([a * hopS, b * hopS]);
  return out;
}

export function mergeClose(segs, minGapS) {
  const out = [];
  for (const [s, e] of segs) {
    if (out.length && s - out[out.length - 1][1] < minGapS) {
      out[out.length - 1][1] = Math.max(out[out.length - 1][1], e);
    } else out.push([s, e]);
  }
  return out;
}

/** Çerçeve enerjisinin zamanla değişen gürültü tabanı (postprocess.local_floor). */
export function localFloor(eDb, hopS, windowS = 1.5) {
  const d = Math.max(3, Math.round(windowS / hopS));
  return movingMean(movingMin(eDb, d), Math.max(3, Math.floor(d / 4)));
}

/** Bölüt sınırlarını enerji gürültü tabanı + marginDb'nin üstünde kaldıkça uzatır (postprocess.extend_boundaries). */
export function extendBoundaries(segs, eDb, hopS, backS, fwdS, marginDb) {
  const floor = localFloor(eDb, hopS);
  const n = eDb.length;
  const loud = (i) => eDb[i] > floor[i] + marginDb;
  return segs.map(([s, e]) => {
    let a = Math.round(s / hopS), b = Math.min(n, Math.round(e / hopS));
    const limA = Math.max(0, a - Math.round(backS / hopS)), limB = Math.min(n, b + Math.round(fwdS / hopS));
    while (a > limA && loud(a - 1)) a--;
    while (b < limB && loud(b)) b++;
    return [a * hopS, b * hopS];
  });
}

export function postprocess(labels, hopS, duration, minSilenceMs, minSpeechMs, padMs, opts = {}) {
  const { eDb = null, extendBackMs = 0, extendFwdMs = 0, extendMarginDb = 4, postPadMs = null } = opts;
  let segs = labelsToSegments(labels, hopS);
  segs = mergeClose(segs, minSilenceMs / 1000);
  segs = segs.filter(([s, e]) => e - s >= minSpeechMs / 1000);
  if (eDb && (extendBackMs || extendFwdMs)) {
    segs = extendBoundaries(segs, eDb, hopS, extendBackMs / 1000, extendFwdMs / 1000, extendMarginDb);
  }
  const pre = padMs / 1000, post = (postPadMs ?? padMs) / 1000;
  segs = mergeClose(segs.map(([s, e]) => [Math.max(0, s - pre), Math.min(duration, e + post)]), 0);
  return segs.map(([s, e]) => [round4(s), round4(e)]);
}

/** Sessizlik kırpma ayarları (VADConfig.for_trimming): söz yarıda kesilmez. */
export const TRIM_CONFIG = Object.freeze({
  minSilenceMs: 400, padMs: 80, postPadMs: 150, extendBackMs: 250, extendFwdMs: 350, extendMarginDb: 4,
});

const round4 = (v) => Math.round(v * 1e4) / 1e4;

export function segmentsToLabels(segs, n, hopS) {
  const lab = new Uint8Array(n);
  for (const [s, e] of segs) {
    for (let i = Math.max(0, Math.floor(s / hopS) - 1); i < n && i * hopS < e; i++) {
      if (i * hopS >= s) lab[i] = 1;
    }
  }
  return lab;
}

/** Ana fonksiyon: kayıttaki konuşma bölütlerini [başlangıç, bitiş] (saniye) olarak döndürür. */
export function detect(input, sr, options = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...options };
  let x = Float32Array.from(input);
  let mean = 0;
  for (let i = 0; i < x.length; i++) mean += x[i];
  mean /= x.length || 1;
  for (let i = 0; i < x.length; i++) x[i] -= mean;
  if (cfg.bandpass && x.length > 64) x = speechBandpass(x, sr);
  const { energyDb, zcr, hopS } = computeFeatures(x, sr, cfg.frameMs, cfg.hopMs);
  const zcrHz = zcr.map((z) => z * sr);
  const duration = x.length / sr;
  const thresholds = computeThresholds(energyDb, zcrHz, cfg);
  let raw = classifyFrames(energyDb, zcrHz, thresholds, cfg, hopS);
  const toSegments = (lab) => (cfg.postprocess
    ? postprocess(lab, hopS, duration, cfg.minSilenceMs, cfg.minSpeechMs, cfg.padMs, {
      eDb: energyDb, extendBackMs: cfg.extendBackMs, extendFwdMs: cfg.extendFwdMs,
      extendMarginDb: cfg.extendMarginDb, postPadMs: cfg.postPadMs })
    : labelsToSegments(lab, hopS).map(([s, e]) => [round4(s), round4(Math.min(e, duration))]));
  let segments = toSegments(raw);
  thresholds.yontem = 'klasik';
  if (cfg.noiseMode !== 'kapali') {
    // geçiş kararı kullanıcının kırpma ayarlarından bağımsız, sabit bir son işlemeyle verilir
    const refSegs = postprocess(raw, hopS, duration, 200, 80, 30);
    const ratio = duration ? refSegs.reduce((a, [s, e]) => a + (e - s), 0) / duration : 0;
    // Gürültü konuşmayla aynı seviyeye çıkınca klasik eşik kaydın neredeyse tamamını konuşma
    // sayar; o zaman enerji + bant SNR + periyodikliği birleştiren model devreye girer.
    if (cfg.noiseMode === 'acik' || ratio > cfg.robustSwitchRatio) {
      const prob = speechProbability(robustFeatures(x, sr, cfg.frameMs, cfg.hopMs));
      raw = classifyProbability(prob, cfg.robustThreshold);
      segments = toSegments(raw);
      thresholds.yontem = 'gurultulu';
    }
  }
  const speech = segments.reduce((a, [s, e]) => a + (e - s), 0);
  return { sr, duration, hopS, energyDb, zcr, raw, segments, thresholds,
    speechDuration: speech, speechRatio: duration ? speech / duration : 0 };
}

/** Konuşma bölütlerini çapraz geçişle birleştirerek sessizliği siler. */
export function trimSilence(x, sr, segments, keepPauseMs = 120, fadeMs = 8) {
  const fade = Math.max(1, Math.round((sr * fadeMs) / 1000));
  const pause = Math.round((sr * keepPauseMs) / 1000);
  let total = 0;
  const ranges = [];
  for (const [s, e] of segments) {
    const a = Math.round(s * sr), b = Math.min(x.length, Math.round(e * sr));
    if (b > a) { ranges.push([a, b]); total += b - a; }
  }
  total += Math.max(0, ranges.length - 1) * pause;
  const y = new Float32Array(total);
  let pos = 0;
  ranges.forEach(([a, b], k) => {
    if (k > 0) pos += pause;
    const len = b - a;
    const n = Math.min(fade, len >> 1);
    for (let i = 0; i < len; i++) {
      let g = 1;
      if (n > 0 && i < n) g = n === 1 ? 0 : i / (n - 1);
      else if (n > 0 && i >= len - n) g = n === 1 ? 0 : (len - 1 - i) / (n - 1);
      y[pos + i] = x[a + i] * g;
    }
    pos += len;
  });
  return { audio: y, originalDuration: x.length / sr, newDuration: y.length / sr,
    savedSeconds: (x.length - y.length) / sr, savedRatio: x.length ? 1 - y.length / x.length : 0 };
}

/** Yalnızca baştaki ve sondaki sessizliği kırpar (oyun kayıtları için). */
export function trimEdges(x, sr, segments, padMs = 60) {
  if (!segments.length) return x;
  const pad = padMs / 1000;
  const a = Math.max(0, Math.floor((segments[0][0] - pad) * sr));
  const b = Math.min(x.length, Math.ceil((segments[segments.length - 1][1] + pad) * sr));
  return x.slice(a, b);
}

/**
 * Gerçek zamanlı VAD (Canlı Analiz ekranı ve otomatik kayıt durdurma için).
 * Gürültü tabanı minimum izleme ile güncellenir; konuşma kararı histerezis ve
 * "hangover" ile kararlı hale getirilir.
 */
export class StreamingVAD {
  constructor(sr, { frameMs = 25, hopMs = 10, marginDb = 9, hangoverMs = 250 } = {}) {
    this.sr = sr;
    this.flen = msToSamples(frameMs, sr);
    this.hop = msToSamples(hopMs, sr);
    this.buf = new Float32Array(this.flen);
    this.fill = 0;
    this.sinceHop = 0;
    this.floor = -60;
    this.marginDb = marginDb;
    this.hang = Math.round(hangoverMs / hopMs);
    this.hangLeft = 0;
    this.speaking = false;
    this.frames = 0;
  }

  /** Örnekleri işler; tamamlanan her çerçeve için onFrame({db, zcrHz, speech, floor}) çağrılır. */
  push(samples, onFrame) {
    for (let i = 0; i < samples.length; i++) {
      if (this.fill < this.flen) this.buf[this.fill++] = samples[i];
      else {
        this.buf.copyWithin(0, 1);
        this.buf[this.flen - 1] = samples[i];
      }
      if (++this.sinceHop >= this.hop && this.fill >= this.flen) {
        this.sinceHop = 0;
        onFrame(this._frame());
      }
    }
  }

  _frame() {
    let sum = 0, cross = 0;
    let prev = this.buf[0] >= 0;
    for (let k = 0; k < this.flen; k++) {
      const v = this.buf[k];
      sum += v * v;
      const pos = v >= 0;
      if (k && pos !== prev) cross++;
      prev = pos;
    }
    const db = 20 * Math.log10(Math.max(Math.sqrt(sum / this.flen), 1e-10));
    const zcrHz = (cross / this.flen) * this.sr;
    this.frames++;
    // gürültü tabanı: hızlı düşer, yavaş yükselir
    if (this.frames < 15) this.floor = Math.min(this.floor, db) * 0.5 + db * 0.5;
    else if (db < this.floor) this.floor = 0.7 * this.floor + 0.3 * db;
    else if (!this.speaking) this.floor += Math.min(0.05, (db - this.floor) * 0.02);
    const on = this.floor + this.marginDb;
    const off = this.floor + this.marginDb * 0.5;
    const active = db > (this.speaking ? off : on) || (zcrHz > 2500 && db > this.floor + 3 && this.speaking);
    if (active) { this.speaking = true; this.hangLeft = this.hang; }
    else if (this.hangLeft > 0) this.hangLeft--;
    else this.speaking = false;
    return { db, zcrHz, speech: this.speaking, floor: this.floor, threshold: on };
  }
}
