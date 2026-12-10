// Ses giriş/çıkış: dosya çözme, kayıt, çalma.
import { normalizeLoudness } from '../dsp/loudness.js';

let ctx = null;
export function audioContext() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

const MAX_SECONDS = 20 * 60;

/** Kullanıcının seçtiği ses dosyasını mono Float32Array'e çözer. */
export async function decodeFile(file) {
  const buf = await file.arrayBuffer();
  const ac = audioContext();
  let audio;
  try {
    audio = await ac.decodeAudioData(buf.slice(0));
  } catch {
    throw new Error('Bu dosya okunamadı. WAV, MP3, M4A veya OGG biçiminde bir ses dosyası seçin.');
  }
  if (audio.duration > MAX_SECONDS) throw new Error('Kayıt 20 dakikadan uzun. Daha kısa bir dosya seçin.');
  // kısık kaydedilmiş dosyaları yükselt; zaten yüksek olanlara dokunma
  const { data } = normalizeLoudness(mixdown(audio), audio.sampleRate, { onlyBoost: true });
  return { data, sr: audio.sampleRate };
}

export function mixdown(audio) {
  if (audio.numberOfChannels === 1) return audio.getChannelData(0).slice();
  const out = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const d = audio.getChannelData(c);
    for (let i = 0; i < d.length; i++) out[i] += d[i] / audio.numberOfChannels;
  }
  return out;
}

// ------------------------------------------------------------ çalma
let current = null;

export function stopPlayback() {
  if (current) {
    const c = current;
    current = null;
    try { c.src.onended = null; c.src.stop(); } catch { /* zaten durdu */ }
    cancelAnimationFrame(c.raf);
    c.onEnd?.(false);
  }
}

export function isPlaying() { return !!current; }

/**
 * Örnekleri çalar. onProgress(saniye) her karede, onEnd(bitti_mi) sonda çağrılır.
 */
export function play(samples, sr, { offset = 0, onProgress, onEnd } = {}) {
  stopPlayback();
  const ac = audioContext();
  const buffer = ac.createBuffer(1, Math.max(1, samples.length), sr);
  buffer.copyToChannel(samples instanceof Float32Array ? samples : Float32Array.from(samples), 0);
  const src = ac.createBufferSource();
  src.buffer = buffer;
  src.connect(ac.destination);
  const startAt = ac.currentTime;
  const entry = { src, onEnd, raf: 0 };
  const tick = () => {
    if (current !== entry) return;
    onProgress?.(Math.min(buffer.duration, offset + ac.currentTime - startAt));
    entry.raf = requestAnimationFrame(tick);
  };
  src.onended = () => {
    if (current !== entry) return;
    current = null;
    cancelAnimationFrame(entry.raf);
    onProgress?.(buffer.duration);
    onEnd?.(true);
  };
  current = entry;
  src.start(0, offset);
  entry.raf = requestAnimationFrame(tick);
  return entry;
}

// ------------------------------------------------------------ kayıt
export class Recorder {
  constructor() {
    this.chunks = [];
    this.length = 0;
    this.running = false;
  }

  /**
   * @param {{maxSeconds?:number, onData?:(chunk:Float32Array, seconds:number)=>void, onLimit?:()=>void}} o
   */
  async start({ maxSeconds = 600, onData, onLimit } = {}) {
    const ac = audioContext();
    await ac.resume();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 },
      });
    } catch (e) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      throw new Error(denied
        ? 'Mikrofon izni verilmedi. Ayarlar > Uygulamalar > Duraksız > İzinler bölümünden mikrofona izin verin.'
        : 'Mikrofon başlatılamadı. Başka bir uygulama mikrofonu kullanıyor olabilir.');
    }
    this.sr = ac.sampleRate;
    this.max = Math.round(maxSeconds * this.sr);
    this.chunks = [];
    this.length = 0;
    this.running = true;
    this.source = ac.createMediaStreamSource(this.stream);
    const handle = (chunk) => {
      if (!this.running) return;
      const room = this.max - this.length;
      const c = chunk.length > room ? chunk.subarray(0, room) : chunk;
      this.chunks.push(c);
      this.length += c.length;
      onData?.(c, this.length / this.sr);
      if (this.length >= this.max) { this.running = false; onLimit?.(); }
    };
    try {
      if (!ac.audioWorklet) throw new Error('worklet yok');
      if (!Recorder.workletLoaded) {
        await ac.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url));
        Recorder.workletLoaded = true;
      }
      this.node = new AudioWorkletNode(ac, 'capture-processor');
      this.node.port.onmessage = (e) => handle(e.data);
      this.source.connect(this.node);
    } catch {
      // eski WebView'lar için yedek yol
      this.node = ac.createScriptProcessor(2048, 1, 1);
      this.node.onaudioprocess = (e) => handle(e.inputBuffer.getChannelData(0).slice());
      this.source.connect(this.node);
      this.node.connect(ac.destination);
    }
  }

  stop() {
    this.running = false;
    try { this.source?.disconnect(); this.node?.disconnect(); } catch { /* yok say */ }
    if (this.node?.port) this.node.port.onmessage = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    const out = new Float32Array(this.length);
    let o = 0;
    for (const c of this.chunks) { out.set(c, o); o += c.length; }
    this.chunks = [];
    // telefon mikrofonları kısık kaydeder: konuşmayı hedef seviyeye getir
    const { data, gainDb } = normalizeLoudness(out, this.sr);
    return { data, sr: this.sr, gainDb };
  }
}
