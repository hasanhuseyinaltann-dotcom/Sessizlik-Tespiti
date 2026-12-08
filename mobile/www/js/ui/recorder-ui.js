// Sayaç halkalı kayıt düğmesi. Konuşma bittikten sonra uzun sessizlik gelirse
// (canlı VAD ile) kaydı kendiliğinden durdurabilir.
import { Recorder, stopPlayback } from '../audio/engine.js';
import { StreamingVAD } from '../dsp/vad.js';
import { el, toast, haptic } from './dom.js';
import { icon } from './icons.js';
import { LevelMeter } from './waveform.js';

const R = 66, C = 2 * Math.PI * R;

export function recorderWidget({ maxSeconds = 10, autoStopSilence = 0, idleText = 'Kayda başlamak için dokun', onDone }) {
  const root = el(`
    <div class="recorder">
      <div class="rec-ring">
        <svg class="ring" viewBox="0 0 168 168"><circle class="track" cx="84" cy="84" r="${R}"/>
          <circle class="prog" cx="84" cy="84" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg>
        <button class="rec-btn" aria-label="Kaydı başlat">${icon('mic')}</button>
      </div>
      <div class="rec-time num">0,0 / ${maxSeconds} sn</div>
      <canvas class="level" aria-hidden="true"></canvas>
      <div class="muted small rec-hint">${idleText}</div>
    </div>`);
  const btn = root.querySelector('.rec-btn');
  const prog = root.querySelector('.prog');
  const time = root.querySelector('.rec-time');
  const hint = root.querySelector('.rec-hint');
  const meter = new LevelMeter(root.querySelector('.level'));
  let rec = null;
  let vad = null;
  let heardSpeech = false;
  let silentFor = 0;

  const fmt = (s) => s.toFixed(1).replace('.', ',');
  const setProgress = (sec) => {
    prog.style.strokeDashoffset = String(C * (1 - Math.min(1, sec / maxSeconds)));
    time.textContent = `${fmt(sec)} / ${maxSeconds} sn`;
  };

  async function start() {
    stopPlayback();
    rec = new Recorder();
    heardSpeech = false;
    silentFor = 0;
    meter.reset();
    setProgress(0);
    try {
      await rec.start({
        maxSeconds,
        onData: (chunk, sec) => {
          meter.push(chunk);
          setProgress(sec);
          if (autoStopSilence && vad) {
            vad.push(chunk, (f) => {
              if (f.speech) { heardSpeech = true; silentFor = 0; }
              else if (heardSpeech) silentFor += 0.01;
            });
            if (heardSpeech && silentFor >= autoStopSilence) stop();
          }
        },
        onLimit: () => stop(),
      });
    } catch (e) {
      rec = null;
      toast(e.message, 4200);
      return;
    }
    vad = autoStopSilence ? new StreamingVAD(rec.sr) : null;
    haptic();
    btn.classList.add('live');
    btn.innerHTML = icon('stop');
    btn.setAttribute('aria-label', 'Kaydı durdur');
    hint.textContent = autoStopSilence ? 'Konuşman bitince kendiliğinden durur' : 'Durdurmak için dokun';
  }

  function stop() {
    if (!rec) return;
    const r = rec;
    rec = null;
    const out = r.stop();
    haptic();
    btn.classList.remove('live');
    btn.innerHTML = icon('mic');
    btn.setAttribute('aria-label', 'Kaydı başlat');
    hint.textContent = idleText;
    if (out.data.length < out.sr * 0.3) { toast('Kayıt çok kısa. Biraz daha uzun konuş.'); return; }
    onDone?.(out.data, out.sr);
  }

  btn.onclick = () => (rec ? stop() : start());
  root.cancel = () => { if (rec) { rec.stop(); rec = null; } };
  return root;
}
