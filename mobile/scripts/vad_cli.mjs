// Python ile tutarlılık testi için: WAV dosyasını okuyup JS VAD sonucunu JSON olarak yazar.
// Kullanım: node scripts/vad_cli.mjs dosya.wav '{"bandpass":false}'
import { readFileSync } from 'node:fs';
import { decodeWav } from '../www/js/dsp/wav.js';
import { detect } from '../www/js/dsp/vad.js';

const buf = readFileSync(process.argv[2]);
const { data, sr } = decodeWav(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const r = detect(data, sr, JSON.parse(process.argv[3] || '{}'));
console.log(JSON.stringify({ segments: r.segments, thresholds: r.thresholds,
  energyDb: Array.from(r.energyDb.slice(0, 400)), zcr: Array.from(r.zcr.slice(0, 400)) }));
