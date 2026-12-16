// node --test tests/  — saf DSP modüllerinin birim testleri
import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, trimSilence, StreamingVAD } from '../www/js/dsp/vad.js';
import { render, VOICES } from '../www/js/dsp/effects.js';
import { activeLevelDb, TARGET_DB } from '../www/js/dsp/loudness.js';
import { timeStretch, pitchShift } from '../www/js/dsp/stretch.js';
import { encodeWav, decodeWav } from '../www/js/dsp/wav.js';
import { LIVE_PRESETS } from '../www/js/call/live-voice.js';
import { textSimilarity, guessPoints, voiceSimilarity } from '../www/js/dsp/similarity.js';

const SR = 48000;
function rand(seed) { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1; }
function synth() {
  const r = rand(3);
  const parts = [];
  const sil = (d) => Float32Array.from({ length: SR * d }, () => 1e-4 * r());
  const voiced = (d, f) => Float32Array.from({ length: SR * d }, (_, i) =>
    0.4 * Math.sin((2 * Math.PI * f * i) / SR) * (1 + 0.3 * Math.sin((2 * Math.PI * 4 * i) / SR)));
  parts.push(sil(0.5), voiced(0.6, 220), sil(0.8), voiced(0.4, 300), sil(0.5));
  const x = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of parts) { x.set(p, o); o += p.length; }
  return x;
}
const dominantFreq = (x) => { // sıfır geçişinden kaba frekans
  let c = 0; for (let i = 1; i < x.length; i++) if ((x[i] >= 0) !== (x[i - 1] >= 0)) c++;
  return (c / 2) * SR / x.length;
};

test('VAD iki bölüt bulur ve kırpma sessizliği siler', () => {
  const x = synth();
  const r = detect(x, SR, { padMs: 0 });
  assert.equal(r.segments.length, 2);
  assert.ok(Math.abs(r.segments[0][0] - 0.5) < 0.05);
  const t = trimSilence(x, SR, r.segments, 0);
  assert.ok(Math.abs(t.newDuration - 1.0) < 0.1);
  assert.ok(t.savedRatio > 0.5);
});

test('Canlı VAD konuşmayı yakalar', () => {
  const v = new StreamingVAD(SR);
  const states = [];
  v.push(synth(), (f) => states.push(f.speech));
  const at = (s) => states[Math.round(s * 100)];
  assert.equal(at(0.3), false);
  assert.equal(at(0.8), true);
  assert.equal(at(1.6), false);
});

test('WSOLA süreyi değiştirir, perdeyi korur', () => {
  const tone = Float32Array.from({ length: SR }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / SR));
  const fast = timeStretch(tone, SR, 2);
  assert.ok(Math.abs(fast.length - SR / 2) < SR * 0.02);
  assert.ok(Math.abs(dominantFreq(fast.subarray(2000, -2000)) - 200) < 10);
  const slow = timeStretch(tone, SR, 0.5);
  assert.ok(Math.abs(slow.length - 2 * SR) < SR * 0.02);
});

test('Perde kaydırma süreyi korur, frekansı değiştirir', () => {
  const tone = Float32Array.from({ length: SR }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / SR));
  const up = pitchShift(tone, SR, 12);
  assert.equal(up.length, tone.length);
  assert.ok(Math.abs(dominantFreq(up.subarray(4000, -4000)) - 400) < 20);
});

test('15 ses tipinin hepsi geçerli çıktı üretir', () => {
  assert.equal(VOICES.filter((v) => v.id !== 'normal').length, 15);
  const x = synth().subarray(0, SR * 2);
  for (const v of VOICES) {
    const y = render(x, SR, { voice: v.id });
    assert.ok(y.length > SR, v.id);
    assert.ok(y.every(Number.isFinite), v.id + ' NaN içeriyor');
    const peak = y.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
    const level = activeLevelDb(y, SR);
    assert.ok(peak <= 0.98 + 1e-6, `${v.id} tepe ${peak}`);
    assert.ok(Math.abs(level - TARGET_DB) < 3, `${v.id} seviye ${level.toFixed(1)} dB`);
  }
});

test('Hız ve ters çalma', () => {
  const x = synth();
  assert.ok(Math.abs(render(x, SR, { speed: 2 }).length - x.length / 2) < SR * 0.05);
  assert.ok(Math.abs(render(x, SR, { speed: 0.5, keepPitch: false }).length - x.length * 2) < 10);
  const r = render(x, SR, { reversed: true });
  assert.ok(Math.abs(r[100]) < 0.01); // sonda sessizlik vardı
});

test('Kırpılmış kayda hız + ses tipi birlikte uygulanır', () => {
  const x = synth();
  const r = detect(x, SR, { padMs: 0 });
  const t = trimSilence(x, SR, r.segments, 120);
  const y = render(t.audio, SR, { voice: 'robot', speed: 1.5 });
  assert.ok(Math.abs(y.length - t.audio.length / 1.5) < SR * 0.05);
  assert.ok(y.every(Number.isFinite));
});

test('WAV kodla / çöz', () => {
  const x = synth().subarray(0, 1000);
  const { data, sr } = decodeWav(encodeWav(x, SR));
  assert.equal(sr, SR);
  assert.ok(data.every((v, i) => Math.abs(v - x[i]) < 1e-4));
});

test('Türkçe metin benzerliği', () => {
  assert.equal(textSimilarity('Kırmızı Elma!', 'kırmızı elma'), 100);
  assert.equal(textSimilarity('İSTANBUL', 'istanbul'), 100);
  assert.ok(textSimilarity('kirmizi elma', 'kırmızı elma') >= 70);
  assert.ok(textSimilarity('mavi araba', 'kırmızı elma') < 40);
  assert.equal(guessPoints(100).points, 3);
});

test('Ses benzerliği: aynı kayıt yüksek, gürültü düşük', () => {
  const x = synth();
  const same = voiceSimilarity(x, SR, x, SR);
  assert.ok(same >= 95, 'aynı: ' + same);
  const noise = Float32Array.from({ length: SR }, rand(9)).map((v) => v * 0.3);
  assert.ok(voiceSimilarity(x, SR, noise, SR) < same - 30);
});

test('Görüşmede her ses tipinin canlı karşılığı var', () => {
  for (const v of VOICES) assert.ok(LIVE_PRESETS[v.id], v.id + ' canlı sürümü yok');
  assert.ok(Math.abs(LIVE_PRESETS.tavsan.worklet.pitch - 2 ** (8 / 12)) < 1e-9);
});

test('Kısık kayıt hedef seviyeye yükselir, tepe sınırı aşılmaz', async () => {
  const { normalizeLoudness, activeLevelDb } = await import('../www/js/dsp/loudness.js');
  const quiet = synth().map((v) => v * 0.02); // yaklaşık -40 dBFS konuşma
  const before = activeLevelDb(quiet, SR);
  const { data, gainDb } = normalizeLoudness(quiet, SR);
  const after = activeLevelDb(data, SR);
  const peak = data.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(before < -35, 'önce ' + before);
  assert.ok(Math.abs(after - TARGET_DB) < 2.5, 'sonra ' + after);
  assert.ok(gainDb > 15);
  assert.ok(peak <= 0.98 + 1e-6, 'tepe ' + peak);
  // ani çok yüksek bir ses (ör. alkış) sınırlanır
  const loud = Float32Array.from(quiet); loud[SR] = 0.9;
  const lim = normalizeLoudness(loud, SR).data.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(lim <= 0.98 + 1e-6, 'sınırlayıcı ' + lim);
  // yalnızca yükselt modunda yüksek kayda dokunulmaz
  const strong = synth();
  assert.equal(normalizeLoudness(strong, SR, { onlyBoost: true }).gainDb, 0);
});

test('Yankı bastırıcı: hoparlörden sızan ses kısılır, gerçek konuşma geçer', async () => {
  const { EchoGate, GATE_DEFAULTS } = await import('../www/js/call/echo-gate.js');
  const g = new EchoGate();
  const run = (ms, local, remote) => { let v; for (let t = 0; t < ms; t += 20) v = g.step(local, remote, 20); return v; };
  run(2000, -62, -120);                                   // ortam sessiz: gürültü tabanı öğrenilir
  assert.equal(run(1000, -62, -120), GATE_DEFAULTS.idleGain);
  assert.equal(run(1000, -40, -120), 1);                  // karşı taraf susarken konuşma geçer
  run(400, -62, -120);
  assert.equal(run(1500, -46, -25), GATE_DEFAULTS.duckGain); // karşı taraf konuşuyor, mikrofona sızan yankı (-46 dB) kısılır
  assert.equal(run(200, -28, -25), 1);                    // ikisi birden konuşuyor: yüksek sesli konuşma geçer
  assert.equal(run(100, -62, -25), 1);                    // sözün sonu kesilmez (bekleme süresi)
  assert.equal(run(600, -62, -25), GATE_DEFAULTS.duckGain);
});
