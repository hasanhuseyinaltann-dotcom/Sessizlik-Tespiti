// Mod 3 — Ses Laboratuvarı: 15 ses tipi, hız ve tersten çalma.
import { decodeFile, play, stopPlayback } from '../audio/engine.js';
import { run } from '../dsp/client.js';
import { VOICES } from '../dsp/effects.js';
import { el, esc, fmtTime, toast } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { Waveform } from '../ui/waveform.js';
import { recorderWidget } from '../ui/recorder-ui.js';
import { pickRecording } from '../ui/picker.js';
import { saveRecording, bumpStats } from '../store.js';
import { shareAudio, stamp } from '../share.js';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const MAX_REC = 30;

export function mount(root, { incoming } = {}) {
  root.dataset.mode = 'lab';
  let src = incoming || null;
  const state = { voice: 'normal', speed: 1, keepPitch: true, reversed: false };
  const cache = new Map();
  let wave = null;
  let rec = null;
  let token = 0;

  root.innerHTML = `
    <header class="screen-head"><div><h1 class="title">Ses Lab</h1>
      <p class="subtitle">Sesini robot, tavşan ya da mağarada konuşan birine çevir.</p></div></header>
    <div id="body"></div>`;
  const body = root.querySelector('#body');

  function showSource() {
    stopPlayback();
    wave?.destroy(); wave = null;
    body.innerHTML = `
      <div class="panel" id="rec"></div>
      <div class="row" style="gap:8px;margin-top:12px">
        <label class="btn ghost block" for="lab-file">${icon('upload')} Dosya seç
          <input id="lab-file" type="file" accept="audio/*" hidden></label>
        <button class="btn plain block" id="lib">${icon('library')} Kayıtlarım</button>
      </div>`;
    rec = recorderWidget({ maxSeconds: MAX_REC, idleText: `Kaydet (en fazla ${MAX_REC} sn)`,
      onDone: (data, sr) => setSource({ data, sr, name: `Kayıt ${stamp()}` }) });
    body.querySelector('#rec').append(rec);
    body.querySelector('#lab-file').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const { data, sr } = await decodeFile(f);
        const max = sr * 120;
        if (data.length > max) toast('Ses Lab ilk 2 dakikayı kullanır.');
        setSource({ data: data.length > max ? data.slice(0, max) : data, sr, name: f.name.replace(/\.[^.]+$/, '') });
      } catch (err) { toast(err.message, 4000); }
    };
    body.querySelector('#lib').onclick = async () => {
      const r = await pickRecording('lab');
      if (r) setSource({ data: r.data.length > r.sr * 120 ? r.data.slice(0, r.sr * 120) : r.data, sr: r.sr, name: r.name });
    };
  }

  function setSource(s) {
    rec?.cancel(); rec = null;
    src = s;
    cache.clear();
    showStudio();
    renderAndPlay();
  }

  const key = () => `${state.voice}|${state.speed}|${state.keepPitch}|${state.reversed}`;

  function showStudio() {
    body.innerHTML = `
      <div class="source-pill"><span class="badge" style="width:36px;height:36px;border-radius:10px;display:grid;place-items:center;background:var(--lab-soft);color:var(--lab)">${icon('mic')}</span>
        <span class="meta"><b style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(src.name)}</b><span class="muted small">${fmtTime(src.data.length / src.sr)}</span></span>
        <button class="btn plain" id="change" style="min-height:38px;padding:0 14px">Değiştir</button></div>
      <div class="panel" style="margin-top:12px">
        <div class="player-bar">
          <button class="play-btn" id="play" aria-label="Çal">${icon('play')}</button>
          <canvas class="wave small" id="wave" style="flex:1"></canvas>
        </div>
        <div class="voice-hint" id="hint"></div>
      </div>
      <h2 class="section-title">Ses tipi</h2>
      <div class="voice-grid" id="voices">${VOICES.map((v) => `<button class="voice" data-id="${v.id}" aria-pressed="${v.id === state.voice}"><span class="e">${v.emoji}</span>${esc(v.name)}</button>`).join('')}</div>
      <h2 class="section-title">Hız</h2>
      <div class="chips" id="speeds">${SPEEDS.map((s) => `<button class="chip" data-s="${s}" aria-pressed="${s === state.speed}">${String(s).replace('.', ',')}x</button>`).join('')}</div>
      <div class="panel" style="margin-top:12px">
        <label class="switch"><span class="label"><b>Perdeyi koru</b><span>Hız değişince ses incelip kalınlaşmasın</span></span><input type="checkbox" id="pitch" ${state.keepPitch ? 'checked' : ''}></label>
        <label class="switch"><span class="label"><b>Tersten çal</b><span>Kaydı sondan başa doğru oynat</span></span><input type="checkbox" id="rev" ${state.reversed ? 'checked' : ''}></label>
      </div>
      <div class="row" style="gap:8px;margin-top:14px">
        <button class="btn block" id="share">${icon('share')} Paylaş</button>
        <button class="btn ghost block" id="save">${icon('library')} Kaydet</button>
      </div>`;
    wave = new Waveform(body.querySelector('#wave'), { color: '--lab' });
    body.querySelector('#change').onclick = () => { src = null; showSource(); };
    body.querySelector('#play').onclick = () => {
      if (body.querySelector('#play').dataset.on) stopPlayback();
      else renderAndPlay();
    };
    body.querySelectorAll('.voice').forEach((b) => (b.onclick = () => {
      state.voice = b.dataset.id;
      body.querySelectorAll('.voice').forEach((x) => x.setAttribute('aria-pressed', x === b));
      renderAndPlay();
    }));
    body.querySelectorAll('#speeds .chip').forEach((b) => (b.onclick = () => {
      state.speed = +b.dataset.s;
      body.querySelectorAll('#speeds .chip').forEach((x) => x.setAttribute('aria-pressed', x === b));
      renderAndPlay();
    }));
    body.querySelector('#pitch').onchange = (e) => { state.keepPitch = e.target.checked; renderAndPlay(); };
    body.querySelector('#rev').onchange = (e) => { state.reversed = e.target.checked; renderAndPlay(); };
    body.querySelector('#share').onclick = async () => {
      const out = await rendered();
      const v = VOICES.find((x) => x.id === state.voice);
      shareAudio(out, src.sr, `${src.name}-${v.id}-${state.speed}x.wav`.replace(/\s+/g, '-'));
    };
    body.querySelector('#save').onclick = async () => {
      const out = await rendered();
      const v = VOICES.find((x) => x.id === state.voice);
      await saveRecording({ name: `${src.name} (${v.name}${state.speed !== 1 ? `, ${state.speed}x` : ''}${state.reversed ? ', ters' : ''})`, kind: 'lab', data: out, sr: src.sr, meta: { ...state } });
      toast('Kayıtlarıma eklendi');
    };
  }

  async function rendered() {
    const k = key();
    if (!cache.has(k)) {
      const r = await run('render', { data: src.data, sr: src.sr, options: { ...state } });
      cache.set(k, r.audio);
      bumpStats({ renders: 1 });
    }
    return cache.get(k);
  }

  async function renderAndPlay() {
    const my = ++token;
    stopPlayback();
    const btn = body.querySelector('#play');
    const hint = body.querySelector('#hint');
    const v = VOICES.find((x) => x.id === state.voice);
    if (!cache.has(key())) hint.innerHTML = '<span class="busy" style="padding:0"><span class="spinner"></span>Ses işleniyor…</span>';
    const out = await rendered();
    if (my !== token || !body.contains(btn)) return;
    hint.textContent = `${v.emoji} ${v.name}: ${v.hint}, ${fmtTime(out.length / src.sr)}`;
    wave.setAudio(out, src.sr);
    btn.dataset.on = '1';
    btn.innerHTML = icon('pause');
    play(out, src.sr, {
      onProgress: (t) => wave.setProgress(t),
      onEnd: () => { delete btn.dataset.on; btn.innerHTML = icon('play'); wave.setProgress(-1); },
    });
  }

  if (src) { showStudio(); renderAndPlay(); } else showSource();
  return () => { stopPlayback(); rec?.cancel(); wave?.destroy(); token++; };
}
