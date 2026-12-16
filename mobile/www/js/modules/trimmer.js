// Mod 1 — Sessizlik Kırpıcı: dosyadaki sessiz bölümleri bulur ve siler.
import { decodeFile, play, stopPlayback } from '../audio/engine.js';
import { run } from '../dsp/client.js';
import { el, esc, fmtTime, fmtClock, pct, sheet, toast } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { Waveform } from '../ui/waveform.js';
import { recorderWidget } from '../ui/recorder-ui.js';
import { pickRecording } from '../ui/picker.js';
import { saveRecording, bumpStats, getPref, setPref } from '../store.js';
import { shareAudio, shareBlob, stamp } from '../share.js';
import { VOICES } from '../dsp/effects.js';
import { TRIM_CONFIG } from '../dsp/vad.js';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

const SENS = {
  dusuk: { label: 'Düşük', marginRatio: 0.3, minMarginDb: 6, hint: 'Yalnızca belirgin konuşmayı tutar' },
  orta: { label: 'Orta', marginRatio: 0.2, minMarginDb: 3, hint: 'Çoğu kayıt için önerilen' },
  yuksek: { label: 'Yüksek', marginRatio: 0.12, minMarginDb: 2, hint: 'Fısıltı ve uzak sesleri de tutar' },
};
const DEFAULTS = { v: 2, sens: 'orta', minSilenceMs: 400, keepPauseMs: 200, bandpass: true, adaptive: true, noiseMode: 'otomatik' };
const NOISE_MODES = {
  otomatik: { label: 'Otomatik', hint: 'Kayıt gürültülüyse gürültüye dayanıklı yöntem kendiliğinden devreye girer' },
  acik: { label: 'Her zaman', hint: 'Kafe, sokak, araç içi gibi ortamlardaki kayıtlar için' },
  kapali: { label: 'Kapalı', hint: 'Yalnızca klasik enerji + sıfır geçiş yöntemi' },
};

export function mount(root, { incoming, go } = {}) {
  root.dataset.mode = 'cut';
  let settings = { ...DEFAULTS, ...getPref('trim', {}) };
  // eski sürümün kısa duraksamaları da silen ayarlarını yeni varsayılanlara taşı
  if ((settings.v || 1) < 2) settings = { ...settings, v: 2, minSilenceMs: 400, keepPauseMs: 200 };
  let src = null; // {data, sr, name}
  let analysis = null;
  let trimmed = null;
  // kırpılmış sese uygulanan hız / ses tipi
  const fx = { voice: 'normal', speed: 1, keepPitch: true, reversed: false };
  const fxCache = new Map();
  let fxAudio = null;
  let fxToken = 0;
  let view = 'source';
  let wave = null;
  let recorder = null;

  root.innerHTML = `
    <header class="screen-head"><div><h1 class="title">Sessizlik Kırpıcı</h1>
      <p class="subtitle">Kayıttaki duraksamaları bulur, siler; yalnızca konuşma kalır.</p></div></header>
    <div id="body"></div>`;
  const body = root.querySelector('#body');

  function options() {
    const s = SENS[settings.sens];
    return { ...TRIM_CONFIG, noiseMode: settings.noiseMode || 'otomatik', marginRatio: s.marginRatio, minMarginDb: s.minMarginDb, minSilenceMs: settings.minSilenceMs,
      bandpass: settings.bandpass, adaptive: settings.adaptive };
  }

  // ---------------------------------------------------------------- 1. kaynak
  function showSource() {
    view = 'source';
    stopPlayback();
    wave?.destroy(); wave = null;
    body.innerHTML = `
      <label class="dropzone" for="file-in">
        ${icon('upload')}
        <b>Ses dosyası seç</b>
        <span class="muted small">WAV, MP3, M4A, OGG — en fazla 20 dakika</span>
        <input id="file-in" type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg,.aac,.flac" hidden />
      </label>
      <div class="or">ya da</div>
      <div class="row" style="gap:8px">
        <button class="btn ghost block" id="rec-toggle">${icon('mic')} Şimdi kaydet</button>
        <button class="btn plain block" id="from-lib">${icon('library')} Kayıtlarım</button>
      </div>
      <div id="rec-area" class="panel hidden" style="margin-top:12px"></div>`;
    body.querySelector('#file-in').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      busy('Dosya okunuyor…');
      try {
        const { data, sr } = await decodeFile(f);
        load({ data, sr, name: f.name.replace(/\.[^.]+$/, '') });
      } catch (err) { toast(err.message, 4000); showSource(); }
    };
    body.querySelector('#from-lib').onclick = async () => {
      const r = await pickRecording('cut');
      if (r) load({ data: r.data, sr: r.sr, name: r.name });
    };
    body.querySelector('#rec-toggle').onclick = () => {
      const area = body.querySelector('#rec-area');
      area.classList.toggle('hidden');
      if (!recorder) {
        recorder = recorderWidget({ maxSeconds: 300, idleText: 'En fazla 5 dakika kaydedebilirsin',
          onDone: (data, sr) => load({ data, sr, name: `Kayıt ${stamp()}` }) });
        area.append(recorder);
      }
    };
  }

  function busy(msg) {
    body.innerHTML = `<div class="panel"><div class="busy"><span class="spinner"></span>${esc(msg)}</div></div>`;
  }

  // ---------------------------------------------------------------- 2. analiz
  async function load(s) {
    recorder?.cancel(); recorder = null;
    src = s;
    trimmed = null;
    resetFx();
    await analyze();
  }

  async function analyze() {
    busy('Konuşma ve sessizlik bölümleri ayırt ediliyor…');
    const t0 = performance.now();
    analysis = await run('detect', { data: src.data, sr: src.sr, options: options() });
    analysis.ms = performance.now() - t0;
    showResult();
  }

  // ---------------------------------------------------------------- 3. sonuç
  function showResult() {
    view = 'result';
    const a = analysis;
    const silence = a.duration - a.speechDuration;
    const est = Math.max(0, silence - Math.max(0, a.segments.length - 1) * (settings.keepPauseMs / 1000));
    body.innerHTML = `
      <div class="panel">
        <div class="row between"><b class="small" style="max-width:70%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(src.name)}</b>
          <button class="icon-btn" id="settings" aria-label="Ayarlar">${icon('settings')}</button></div>
        <div class="wave-wrap" style="margin-top:10px"><canvas class="wave" id="wave"></canvas></div>
        <div class="legend"><span><i class="sp"></i>Konuşma</span><span><i class="si"></i>Sessizlik</span>
          <span class="num" id="clock" style="margin-left:auto">0:00,0</span></div>
      </div>
      <div class="panel" id="summary">
        ${a.segments.length ? `
        <div class="result-big"><b class="num" id="big">−${fmtTime(est)}</b><span id="big-sub">silinecek sessizlik</span></div>
        <div class="durations">
          <div><b id="d1">${fmtTime(a.duration)}</b><span>Orijinal</span></div>
          <div><b id="d2">${fmtTime(a.duration - est)}</b><span>Kırpılmış</span></div>
          <div><b>${a.segments.length}</b><span>Konuşma bölümü</span></div>
        </div>
        ${a.thresholds?.yontem === 'gurultulu' ? `<p class="noise-note">${icon('wave')}<span>Kayıt gürültülü olduğu için <b>gürültülü ortam modu</b> kullanıldı: karar enerjinin yanında sesin frekans dağılımına ve titreşim düzenine göre verildi.</span></p>` : ''}` : '<div class="empty">Bu kayıtta konuşma bulunamadı. Ayarlardan hassasiyeti yükseltip tekrar dene.</div>'}
      </div>
      <div class="panel stack" id="actions">
        <div class="player-bar">
          <button class="play-btn" id="play" aria-label="Dinle">${icon('play')}</button>
          <div><b id="play-label">Orijinali dinle</b><div class="muted small" id="play-sub">${fmtTime(a.duration)}</div></div>
        </div>
        <button class="btn block" id="cut" ${a.segments.length ? '' : 'disabled'}>${icon('cut')} Sessizliği kes</button>
        <div class="row" style="gap:8px">
          <button class="btn plain block" id="segs">${icon('text')} Bölümler</button>
          <button class="btn plain block" id="new">${icon('refresh')} Yeni dosya</button>
        </div>
      </div>`;
    wave = new Waveform(body.querySelector('#wave'), { onSeek: (t) => playCurrent(t) });
    wave.setAudio(src.data, src.sr);
    wave.setSegments(a.segments);
    body.querySelector('#settings').onclick = openSettings;
    body.querySelector('#new').onclick = showSource;
    body.querySelector('#segs').onclick = showSegments;
    body.querySelector('#play').onclick = () => togglePlay();
    body.querySelector('#cut').onclick = doCut;
  }

  const isPlainFx = () => fx.voice === 'normal' && fx.speed === 1 && !fx.reversed;
  const output = () => fxAudio || trimmed.audio;

  function current() {
    return trimmed && view === 'cut' ? { data: output(), sr: src.sr } : { data: src.data, sr: src.sr };
  }

  function fxLabel() {
    const parts = [];
    if (fx.voice !== 'normal') parts.push(VOICES.find((v) => v.id === fx.voice).name);
    if (fx.speed !== 1) parts.push(`${String(fx.speed).replace('.', ',')}x`);
    if (fx.reversed) parts.push('ters');
    return parts.join(', ');
  }

  // kırpılmış görünümü güncel çıktıyla yeniden çizer
  function showCut() {
    view = 'cut';
    const d = output();
    wave.setAudio(d, src.sr);
    wave.setSegments([[0, d.length / src.sr]]);
    const label = fxLabel();
    body.querySelector('#play-label').textContent = label ? `Kırpılmış kaydı dinle (${label})` : 'Kırpılmış kaydı dinle';
    body.querySelector('#play-sub').textContent = fmtTime(d.length / src.sr);
    const cmp = body.querySelector('#compare');
    if (cmp) cmp.innerHTML = `${icon('reverse')} Orijinalle karşılaştır`;
  }

  function fxPanel() {
    const p = el(`<div class="panel stack" id="fx">
      <div class="row between"><b>Hız ve ses tipi</b><span class="muted small" id="fx-state">Kırpılmış kayda uygulanır</span></div>
      <div><div class="small muted" style="margin-bottom:8px">Hız</div>
        <div class="chips" id="fx-speeds">${SPEEDS.map((v) => `<button class="chip" data-s="${v}" aria-pressed="${v === fx.speed}">${String(v).replace('.', ',')}x</button>`).join('')}</div></div>
      <div><div class="small muted" style="margin-bottom:8px">Ses tipi</div>
        <div class="chips scroll" id="fx-voices">${VOICES.map((v) => `<button class="chip" data-v="${v.id}" aria-pressed="${v.id === fx.voice}">${v.emoji} ${esc(v.name)}</button>`).join('')}</div></div>
      <label class="switch"><span class="label"><b>Perdeyi koru</b><span>Hız değişince ses incelip kalınlaşmasın</span></span><input type="checkbox" id="fx-pitch" checked></label>
      <label class="switch"><span class="label"><b>Tersten çal</b><span>Kaydı sondan başa doğru oynat</span></span><input type="checkbox" id="fx-rev"></label>
      ${go ? `<button class="btn plain block" id="fx-lab">${icon('lab')} Ses Lab'de aç</button>` : ''}
    </div>`);
    p.querySelectorAll('#fx-speeds .chip').forEach((c) => (c.onclick = () => {
      fx.speed = +c.dataset.s;
      p.querySelectorAll('#fx-speeds .chip').forEach((x) => x.setAttribute('aria-pressed', x === c));
      applyFx();
    }));
    p.querySelectorAll('#fx-voices .chip').forEach((c) => (c.onclick = () => {
      fx.voice = c.dataset.v;
      p.querySelectorAll('#fx-voices .chip').forEach((x) => x.setAttribute('aria-pressed', x === c));
      applyFx();
    }));
    p.querySelector('#fx-pitch').onchange = (e) => { fx.keepPitch = e.target.checked; if (fx.speed !== 1) applyFx(); };
    p.querySelector('#fx-rev').onchange = (e) => { fx.reversed = e.target.checked; applyFx(); };
    p.querySelector('#fx-lab')?.addEventListener('click', () =>
      go('lab', { incoming: { data: trimmed.audio, sr: src.sr, name: `${src.name} (kırpılmış)` } }));
    return p;
  }

  async function applyFx() {
    const my = ++fxToken;
    stopPlayback();
    const state = body.querySelector('#fx-state');
    if (isPlainFx()) {
      fxAudio = null;
    } else {
      const key = `${fx.voice}|${fx.speed}|${fx.keepPitch}|${fx.reversed}`;
      if (!fxCache.has(key)) {
        state.innerHTML = '<span class="busy" style="padding:0"><span class="spinner"></span>İşleniyor…</span>';
        const r = await run('render', { data: trimmed.audio, sr: src.sr, options: { ...fx } });
        fxCache.set(key, r.audio);
        bumpStats({ renders: 1 });
      }
      if (my !== fxToken || !body.contains(state)) return;
      fxAudio = fxCache.get(key);
    }
    state.textContent = isPlainFx() ? 'Kırpılmış kayda uygulanır' : `${fxLabel()} uygulandı`;
    showCut();
    playCurrent(0);
  }

  function togglePlay() {
    const btn = body.querySelector('#play');
    if (btn.dataset.playing) { stopPlayback(); return; }
    playCurrent(0);
  }

  function playCurrent(offset) {
    const { data, sr } = current();
    const btn = body.querySelector('#play');
    const clock = body.querySelector('#clock');
    btn.dataset.playing = '1';
    btn.innerHTML = icon('pause');
    play(data, sr, {
      offset: Math.min(offset, data.length / sr - 0.05),
      onProgress: (t) => { wave?.setProgress(t); if (clock) clock.textContent = fmtClock(t); },
      onEnd: () => { delete btn.dataset.playing; btn.innerHTML = icon('play'); wave?.setProgress(-1); },
    });
  }

  async function doCut() {
    stopPlayback();
    const cutBtn = body.querySelector('#cut');
    cutBtn.disabled = true;
    trimmed = await run('trim', { data: src.data, sr: src.sr, segments: analysis.segments, keepPauseMs: settings.keepPauseMs });
    await wave.collapse(settings.keepPauseMs / 1000, 950);
    view = 'cut';
    wave.setAudio(trimmed.audio, src.sr);
    // kırpılmış kayıtta her yer konuşma
    wave.setSegments([[0, trimmed.newDuration]]);
    bumpStats({ savedSeconds: trimmed.savedSeconds, trims: 1 });
    body.querySelector('#big').textContent = `−${fmtTime(trimmed.savedSeconds)}`;
    body.querySelector('#big-sub').textContent = `kazandın, kayıt ${pct(trimmed.savedRatio)} daha kısa`;
    body.querySelector('#d2').textContent = fmtTime(trimmed.newDuration);
    body.querySelector('#play-label').textContent = 'Kırpılmış kaydı dinle';
    body.querySelector('#play-sub').textContent = fmtTime(trimmed.newDuration);
    const actions = body.querySelector('#actions');
    cutBtn.remove();
    actions.insertAdjacentHTML('beforeend', `
      <div class="row" style="gap:8px">
        <button class="btn block" id="share">${icon('share')} Paylaş</button>
        <button class="btn ghost block" id="save">${icon('library')} Kaydet</button>
      </div>
      <button class="btn plain block" id="compare">${icon('reverse')} Orijinalle karşılaştır</button>`);
    body.querySelector('#summary').insertAdjacentElement('afterend', fxPanel());
    const suffix = () => (isPlainFx() ? '' : `-${fx.voice}-${fx.speed}x${fx.reversed ? '-ters' : ''}`);
    actions.querySelector('#share').onclick = () => shareAudio(output(), src.sr, `${safe(src.name)}-kirpilmis${suffix()}.wav`);
    actions.querySelector('#save').onclick = async () => {
      const label = fxLabel();
      await saveRecording({ name: `${src.name} (kırpılmış${label ? ', ' + label : ''})`, kind: 'trim', data: output(), sr: src.sr,
        meta: { savedSeconds: trimmed.savedSeconds, ...fx } });
      toast('Kayıtlarıma eklendi');
    };
    actions.querySelector('#compare').onclick = () => {
      stopPlayback();
      if (view !== 'cut') { showCut(); return; }
      view = 'result';
      wave.setAudio(src.data, src.sr);
      wave.setSegments(analysis.segments);
      body.querySelector('#play-label').textContent = 'Orijinali dinle';
      body.querySelector('#play-sub').textContent = fmtTime(src.data.length / src.sr);
      actions.querySelector('#compare').innerHTML = `${icon('reverse')} Kırpılmış hâline dön`;
    };
  }

  function resetFx() {
    Object.assign(fx, { voice: 'normal', speed: 1, keepPitch: true, reversed: false });
    fxCache.clear();
    fxAudio = null;
    fxToken++;
  }

  const safe = (s) => s.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40) || 'kayit';

  function showSegments() {
    const segs = analysis.segments;
    const rows = segs.map(([s, e], i) => `<div><span>${i + 1}</span><span>${fmtClock(s)}</span><span>${fmtClock(e)}</span><span>${(e - s).toFixed(2).replace('.', ',')} sn</span></div>`).join('');
    const content = el(`<div>
      <p class="muted small" style="margin-top:0">Tespit edilen konuşma bölümlerinin başlangıç ve bitiş zamanları. Analiz ${Math.round(analysis.ms)} ms sürdü.</p>
      <div class="seg-list"><div class="muted"><span>#</span><span>Başlangıç</span><span>Bitiş</span><span>Süre</span></div>${rows}</div>
      <button class="btn ghost block" style="margin-top:14px">${icon('share')} Etiket dosyası olarak paylaş</button>
      <p class="muted small">Audacity etiket biçimindedir; Dosya › İçe Aktar › Etiketler ile kayıt üzerine bindirilebilir.</p></div>`);
    content.querySelector('button').onclick = () => {
      const txt = segs.map(([s, e]) => `${s.toFixed(3)}\t${e.toFixed(3)}\tkonusma`).join('\n') + '\n';
      shareBlob(new Blob([txt], { type: 'text/plain' }), `${safe(src.name)}-etiketler.txt`);
    };
    sheet(`${segs.length} konuşma bölümü`, content, { mode: 'cut' });
  }

  function openSettings() {
    const content = el(`<div class="stack">
      <div><div class="small muted" style="margin-bottom:8px">Hassasiyet</div>
        <div class="chips" id="sens">${Object.entries(SENS).map(([k, v]) => `<button class="chip" data-k="${k}" aria-pressed="${settings.sens === k}">${v.label}</button>`).join('')}</div>
        <div class="small muted" id="sens-hint" style="margin-top:6px">${SENS[settings.sens].hint}</div></div>
      <label class="slider"><div class="row"><span>Bu süreden kısa duraksamaları silme</span><output id="o1">${settings.minSilenceMs} ms</output></div>
        <input type="range" id="minsil" min="100" max="1000" step="50" value="${settings.minSilenceMs}"></label>
      <label class="slider"><div class="row"><span>Bölümler arasında bırakılacak boşluk</span><output id="o2">${settings.keepPauseMs} ms</output></div>
        <input type="range" id="keep" min="0" max="500" step="10" value="${settings.keepPauseMs}"></label>
      <div><div class="small muted" style="margin-bottom:8px">Gürültülü ortam modu</div>
        <div class="chips" id="noise">${Object.entries(NOISE_MODES).map(([k, v]) => `<button class="chip" data-k="${k}" aria-pressed="${(settings.noiseMode || 'otomatik') === k}">${v.label}</button>`).join('')}</div>
        <div class="small muted" id="noise-hint" style="margin-top:6px">${NOISE_MODES[settings.noiseMode || 'otomatik'].hint}</div></div>
      <label class="switch"><span class="label"><b>Gürültü filtresi</b><span>Uğultu ve hışırtıyı analizden önce süzer</span></span><input type="checkbox" id="bp" ${settings.bandpass ? 'checked' : ''}></label>
      <label class="switch"><span class="label"><b>Adaptif eşik</b><span>Eşiği her kaydın gürültü düzeyine göre ayarlar</span></span><input type="checkbox" id="ad" ${settings.adaptive ? 'checked' : ''}></label>
      <button class="btn block" id="apply">Uygula ve yeniden analiz et</button>
      <button class="btn plain block" id="reset">Varsayılanlara dön</button></div>`);
    const draft = { ...settings };
    content.querySelectorAll('#sens .chip').forEach((c) => (c.onclick = () => {
      draft.sens = c.dataset.k;
      content.querySelectorAll('#sens .chip').forEach((x) => x.setAttribute('aria-pressed', x === c));
      content.querySelector('#sens-hint').textContent = SENS[draft.sens].hint;
    }));
    content.querySelector('#minsil').oninput = (e) => { draft.minSilenceMs = +e.target.value; content.querySelector('#o1').textContent = `${e.target.value} ms`; };
    content.querySelector('#keep').oninput = (e) => { draft.keepPauseMs = +e.target.value; content.querySelector('#o2').textContent = `${e.target.value} ms`; };
    content.querySelector('#bp').onchange = (e) => (draft.bandpass = e.target.checked);
    content.querySelector('#ad').onchange = (e) => (draft.adaptive = e.target.checked);
    content.querySelectorAll('#noise .chip').forEach((c) => (c.onclick = () => {
      draft.noiseMode = c.dataset.k;
      content.querySelectorAll('#noise .chip').forEach((x) => x.setAttribute('aria-pressed', x === c));
      content.querySelector('#noise-hint').textContent = NOISE_MODES[draft.noiseMode].hint;
    }));
    const p = sheet('Kırpma ayarları', content, { mode: 'cut' });
    const s = content.closest('.sheet');
    content.querySelector('#apply').onclick = () => { settings = draft; setPref('trim', settings); s.close(true); };
    content.querySelector('#reset').onclick = () => { settings = { ...DEFAULTS }; setPref('trim', settings); s.close(true); };
    p.then((changed) => { if (changed && src) { trimmed = null; resetFx(); analyze(); } });
  }

  if (incoming) load(incoming); else showSource();
  return () => { stopPlayback(); recorder?.cancel(); wave?.destroy(); };
}
