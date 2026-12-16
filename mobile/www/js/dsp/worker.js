// Ağır ses işlemlerini arayüzü dondurmadan arka planda çalıştırır.
import { detect, trimSilence, trimEdges, TRIM_CONFIG } from './vad.js';
import { normalizeLoudness } from './loudness.js';
import { render } from './effects.js';
import { reverse } from './stretch.js';
import { voiceSimilarity } from './similarity.js';

export const OPS = {
  detect: ({ data, sr, options }) => {
    const r = detect(data, sr, options);
    return { segments: r.segments, thresholds: r.thresholds, duration: r.duration,
      speechDuration: r.speechDuration, speechRatio: r.speechRatio, hopS: r.hopS,
      energyDb: Float32Array.from(r.energyDb) };
  },
  trim: ({ data, sr, segments, keepPauseMs }) => {
    const r = trimSilence(data, sr, segments, keepPauseMs);
    r.audio = normalizeLoudness(r.audio, sr, { onlyBoost: true }).data; // kırpılmış kayıt kısık kalmasın
    return r;
  },
  render: ({ data, sr, options }) => ({ audio: render(data, sr, options) }),
  // oyun: baş/son sessizliği kırp, sonra ters çevir
  prepareReverse: ({ data, sr }) => {
    // kelimenin başı/sonu kesilmesin diye kırpıcıyla aynı sınır uzatmalı ayarlar
    const r = detect(data, sr, TRIM_CONFIG);
    const edged = r.segments.length ? trimEdges(data, sr, r.segments, 80) : data;
    const clean = normalizeLoudness(edged, sr, { onlyBoost: true }).data;
    return { clean, reversed: reverse(clean), hasSpeech: r.segments.length > 0 };
  },
  similarity: ({ a, srA, b, srB }) => ({ score: voiceSimilarity(a, srA, b, srB) }),
};

if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (e) => {
    const { id, op, args } = e.data;
    try {
      const result = OPS[op](args);
      const transfer = [];
      for (const v of Object.values(result || {})) if (v instanceof Float32Array) transfer.push(v.buffer);
      self.postMessage({ id, result }, transfer);
    } catch (err) {
      self.postMessage({ id, error: err.message || String(err) });
    }
  };
}
