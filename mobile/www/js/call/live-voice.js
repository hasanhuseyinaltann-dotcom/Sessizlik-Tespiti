// Mikrofon sesini seçilen ses tipiyle gerçek zamanlı değiştirip WebRTC'ye
// verilecek bir MediaStream üretir. Ses tipleri Ses Lab'deki 15 tipin canlı
// karşılıklarıdır (Hayalet'teki "ters yankı" canlı yapılamadığı için normal
// yankıyla yaklaşıklanır).

const semis = (n) => Math.pow(2, n / 12);

/** Her ses tipinin canlı zinciri. worklet: live-fx-worklet.js ayarları. */
export const LIVE_PRESETS = {
  normal: {},
  robot: { worklet: { comb: { ms: 9, fb: 0.55 }, ring: { freq: 55, mix: 0.7 }, crush: { bits: 10, hold: 1 } },
    filters: [['highpass', 150], ['peaking', 1800, 1.2, 5]] },
  tavsan: { worklet: { pitch: semis(8) }, filters: [['highpass', 200]] },
  dev: { worklet: { pitch: semis(-6) }, filters: [['lowpass', 3500], ['peaking', 160, 1, 4]] },
  bebek: { worklet: { pitch: semis(5) }, filters: [['highpass', 300], ['peaking', 3200, 1, 4]] },
  uzayli: { worklet: { vib: { rate: 6, depthMs: 1.2 }, ring: { freq: 320, mix: 0.6 } }, reverb: { seconds: 0.8, wet: 0.25 } },
  canavar: { worklet: { pitch: semis(-9) }, drive: 3.5, filters: [['peaking', 120, 0.9, 6], ['lowpass', 3000]] },
  hayalet: { worklet: { pitch: semis(-2), trem: { rate: 4.5, depth: 0.35 } }, reverb: { seconds: 2.2, wet: 0.7 } },
  magara: { reverb: { seconds: 3, wet: 0.65 } },
  kanyon: { filters: [['highpass', 120]], echo: { ms: 380, fb: 0.45, mix: 0.7 } },
  telefon: { filters: [['highpass', 400, 0.9], ['highpass', 400, 0.9], ['lowpass', 3000, 0.9], ['lowpass', 3000, 0.9]], drive: 1.8 },
  radyo: { worklet: { crush: { bits: 7, hold: 4 }, noise: 0.012 },
    filters: [['highpass', 600, 1], ['lowpass', 2600, 1], ['peaking', 1200, 1.5, 6]], drive: 2 },
  sualti: { worklet: { vib: { rate: 1.3, depthMs: 4 } }, sweep: { freq: 450, depth: 250, rate: 0.7, q: 2.5 },
    reverb: { seconds: 1, wet: 0.3 } },
  koro: { chorus: 3 },
  megafon: { filters: [['highpass', 700, 0.9], ['lowpass', 4500], ['peaking', 2000, 1.4, 8]], drive: 5,
    echo: { ms: 90, fb: 0.2, mix: 0.25 } },
  keci: { worklet: { vib: { rate: 7.5, depthMs: 2.2 }, trem: { rate: 7.5, depth: 0.5 } } },
};

function impulse(ctx, seconds) {
  const len = Math.round(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  let s = 7;
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      s = (s * 16807) % 2147483647;
      d[i] = ((s / 2147483647) * 2 - 1) * Math.pow(1 - i / len, 3);
    }
  }
  return buf;
}

function driveCurve(k) {
  const n = 1024, c = new Float32Array(n), norm = Math.tanh(k);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / norm; }
  return c;
}

function softLimitCurve(knee, ceiling) {
  const n = 2048, c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 4 - 2; // -2..2 aralığı (makeup sonrası taşmalar için)
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (ceiling - knee) * Math.tanh((a - knee) / (ceiling - knee));
    c[i] = Math.sign(x) * y;
  }
  return c;
}

let workletReady = new WeakMap();

/**
 * @param {AudioContext} ctx
 * @param {MediaStream} micStream
 */
export async function createLiveVoice(ctx, micStream) {
  if (!workletReady.get(ctx)) {
    await ctx.audioWorklet.addModule(new URL('./live-fx-worklet.js', import.meta.url));
    workletReady.set(ctx, true);
  }
  const src = ctx.createMediaStreamSource(micStream);
  const fx = new AudioWorkletNode(ctx, 'live-fx', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
  const muteGain = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.15;
  // karşı tarafa giden sesi yükselt; son aşamadaki sınırlayıcı patlamayı önler
  const makeup = ctx.createGain();
  makeup.gain.value = 1.7;
  // yumuşak tepe sınırlayıcı: 0,7'ye kadar dokunmaz, üstünü 0,98'e doğru yumuşakça büker
  const limiter = ctx.createWaveShaper();
  limiter.curve = softLimitCurve(0.7, 0.98);
  limiter.oversample = '2x';
  const dest = ctx.createMediaStreamDestination();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  const monitor = ctx.createGain();
  monitor.gain.value = 0;
  src.connect(fx);
  comp.connect(makeup).connect(limiter).connect(muteGain);
  // yankı bastırıcı kapısı: karşı taraf konuşurken hoparlörden sızan sesi kısar (echo-gate.js)
  const gate = ctx.createGain();
  muteGain.connect(gate);
  gate.connect(dest);
  gate.connect(analyser);
  // mikrofonun efektlerden önceki seviyesi (konuşuyor mu, yoksa yankı mı?)
  const inAnalyser = ctx.createAnalyser();
  inAnalyser.fftSize = 1024;
  src.connect(inAnalyser);
  const inBuf = new Float32Array(inAnalyser.fftSize);
  muteGain.connect(monitor).connect(ctx.destination);

  let chain = []; // fx çıkışıyla compressor arasındaki düğümler
  let voice = 'normal';

  function build(id) {
    for (const n of chain) { try { n.stop?.(); n.disconnect(); } catch { /* yok say */ } }
    chain = [];
    fx.disconnect();
    const p = LIVE_PRESETS[id] || {};
    fx.port.postMessage(p.worklet || {});
    let last = fx;
    const add = (node) => { last.connect(node); chain.push(node); last = node; return node; };
    for (const [type, f, q = 0.7071, g = 0] of p.filters || []) {
      const b = ctx.createBiquadFilter();
      b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = g;
      add(b);
    }
    if (p.sweep) {
      const b = add(ctx.createBiquadFilter());
      b.type = 'lowpass'; b.frequency.value = p.sweep.freq; b.Q.value = p.sweep.q;
      const lfo = ctx.createOscillator(), amt = ctx.createGain();
      lfo.frequency.value = p.sweep.rate; amt.gain.value = p.sweep.depth;
      lfo.connect(amt).connect(b.frequency); lfo.start();
      chain.push(lfo, amt);
    }
    if (p.drive) {
      const pre = add(ctx.createGain()); pre.gain.value = 1.5;
      const ws = add(ctx.createWaveShaper()); ws.curve = driveCurve(p.drive); ws.oversample = '2x';
    }
    // paralel efektler: kuru sinyal + ıslak yol, bir toplama düğümünde birleşir
    const sum = ctx.createGain();
    chain.push(sum);
    last.connect(sum);
    if (p.chorus) {
      for (let v = 0; v < p.chorus; v++) {
        const d = ctx.createDelay(0.1), lfo = ctx.createOscillator(), amt = ctx.createGain(), g = ctx.createGain();
        d.delayTime.value = (18 + v * 7) / 1000; lfo.frequency.value = 0.4 + v * 0.37; amt.gain.value = 0.003; g.gain.value = 0.6;
        lfo.connect(amt).connect(d.delayTime); lfo.start();
        last.connect(d).connect(g).connect(sum);
        chain.push(d, lfo, amt, g);
      }
    }
    if (p.echo) {
      const d = ctx.createDelay(1), fb = ctx.createGain(), wet = ctx.createGain();
      d.delayTime.value = p.echo.ms / 1000; fb.gain.value = p.echo.fb; wet.gain.value = p.echo.mix;
      last.connect(d); d.connect(fb).connect(d); d.connect(wet).connect(sum);
      chain.push(d, fb, wet);
    }
    if (p.reverb) {
      const conv = ctx.createConvolver(), wet = ctx.createGain();
      conv.buffer = impulse(ctx, p.reverb.seconds); wet.gain.value = p.reverb.wet;
      last.connect(conv).connect(wet).connect(sum);
      chain.push(conv, wet);
    }
    const norm = p.chorus ? 1 / (1 + 0.6 * p.chorus) : 1;
    sum.gain.value = norm;
    sum.connect(comp);
    voice = id;
  }

  build('normal');
  const buf = new Float32Array(analyser.fftSize);
  return {
    stream: dest.stream,
    get voice() { return voice; },
    setVoice: build,
    setMuted(m) { muteGain.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, 0.02); },
    /** Yankı kapısının kazancı: hızlı açılır (10 ms), yavaş kapanır (60 ms) ki söz kesilmesin. */
    setGate(g) {
      const now = gate.gain.value;
      gate.gain.setTargetAtTime(g, ctx.currentTime, g > now ? 0.01 : 0.06);
    },
    inputDb() {
      inAnalyser.getFloatTimeDomainData(inBuf);
      let s = 0; for (const v of inBuf) s += v * v;
      return 10 * Math.log10(s / inBuf.length + 1e-12);
    },
    setMonitor(on) { monitor.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.02); },
    level() {
      analyser.getFloatTimeDomainData(buf);
      let s = 0; for (const v of buf) s += v * v;
      return Math.sqrt(s / buf.length);
    },
    stop() {
      for (const n of chain) { try { n.stop?.(); n.disconnect(); } catch { /* yok say */ } }
      for (const n of [src, fx, comp, makeup, limiter, muteGain, gate, analyser, inAnalyser, monitor]) { try { n.disconnect(); } catch { /* yok say */ } }
      micStream.getTracks().forEach((t) => t.stop());
    },
  };
}
