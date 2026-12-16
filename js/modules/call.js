// Mod 4 — Sesli Görüşme: iki kişi, seçilen ses tipiyle canlı konuşur.
import { audioContext, stopPlayback } from '../audio/engine.js';
import { createLiveVoice } from '../call/live-voice.js';
import { CallSession } from '../call/session.js';
import { DEFAULT_SIGNAL_URL } from '../call/signal.js';
import { EchoGate, rmsDb } from '../call/echo-gate.js';
import { VOICES } from '../dsp/effects.js';
import { el, esc, sheet, toast, haptic } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { getPref, setPref } from '../store.js';
import { shareBlob } from '../share.js';

const voiceOf = (id) => VOICES.find((v) => v.id === id) || VOICES[0];

export function mount(root) {
  root.dataset.mode = 'call';
  let name = getPref('callName', '');
  let voiceId = getPref('callVoice', 'robot');
  let live = null;      // canlı ses zinciri
  let session = null;   // WebRTC görüşmesi
  let remoteAudio = null;
  let remoteLevel = null;
  let raf = 0;
  let gateTimer = 0;
  let gate = null;
  let startedAt = 0;
  let previewing = false;

  const params = new URLSearchParams(location.search);
  const signalUrl = () => params.get('signal') || getPref('signalUrl', '') || DEFAULT_SIGNAL_URL;

  function header(sub) {
    return `<header class="screen-head"><div><h1 class="title">Sesli Görüşme</h1>
      <p class="subtitle">${sub}</p></div>
      <button class="icon-btn" id="call-settings" aria-label="Görüşme ayarları">${icon('settings')}</button></header>`;
  }

  function voiceGrid(selected, id = 'voices') {
    return `<div class="voice-grid" id="${id}">${VOICES.map((v) =>
      `<button class="voice" data-id="${v.id}" aria-pressed="${v.id === selected}"><span class="e">${v.emoji}</span>${esc(v.name)}</button>`).join('')}</div>`;
  }

  function bindVoices(container, onPick) {
    container.querySelectorAll('.voice').forEach((b) => (b.onclick = () => {
      container.querySelectorAll('.voice').forEach((x) => x.setAttribute('aria-pressed', x === b));
      onPick(b.dataset.id);
    }));
  }

  async function ensureLive() {
    if (live) return live;
    const ctx = audioContext();
    await ctx.resume();
    let mic;
    try {
      mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (e) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      throw new Error(denied ? 'Mikrofon izni verilmedi. Ayarlardan Duraksız için mikrofona izin ver.' : 'Mikrofon başlatılamadı.');
    }
    live = await createLiveVoice(ctx, mic);
    live.setVoice(voiceId);
    return live;
  }

  function stopLive() {
    previewing = false;
    live?.stop();
    live = null;
  }

  // ---------------------------------------------------------------- başlangıç
  function showSetup() {
    cleanupCall();
    root.innerHTML = `${header('Bir arkadaşınla konuş; sesin seçtiğin ses tipinde gitsin.')}
      <div class="panel stack">
        <label class="field"><span>Adın (karşı taraf görecek)</span>
          <input id="name" maxlength="20" autocomplete="nickname" placeholder="örn. Hasan" value="${esc(name)}"></label>
      </div>
      <h2 class="section-title">Sesin nasıl gitsin?</h2>
      ${voiceGrid(voiceId)}
      <div class="panel" style="margin-top:12px">
        <label class="switch"><span class="label"><b>Kendi sesimi dene</b><span>Kulaklıkla dinle; hoparlörden yankı yapabilir</span></span>
          <input type="checkbox" id="preview"></label>
      </div>
      <div class="panel stack" style="margin-top:12px">
        <button class="btn block" id="create">${icon('phone')} Oda aç</button>
        <div class="or" style="margin:4px 0">ya da arkadaşının kodunu gir</div>
        <div class="row" style="gap:8px">
          <input id="code" class="code-input" inputmode="numeric" maxlength="6" placeholder="6 haneli kod" aria-label="Oda kodu">
          <button class="btn ghost" id="join" style="flex:none">Katıl</button>
        </div>
      </div>
      <p class="muted small" style="margin-top:12px">Ses doğrudan iki telefon arasında, şifreli olarak gider; kaydedilmez. En iyi sonuç için iki tarafta da internet bağlantısı olmalı.</p>`;
    root.querySelector('#call-settings').onclick = openSettings;
    const nameIn = root.querySelector('#name');
    nameIn.oninput = () => { name = nameIn.value.trim(); setPref('callName', name); };
    bindVoices(root.querySelector('#voices'), (id) => {
      voiceId = id; setPref('callVoice', id);
      live?.setVoice(id);
    });
    root.querySelector('#preview').onchange = async (e) => {
      try {
        if (e.target.checked) { previewing = true; (await ensureLive()).setMonitor(true); }
        else stopLive();
      } catch (err) { e.target.checked = false; toast(err.message, 4200); }
    };
    const codeIn = root.querySelector('#code');
    codeIn.oninput = () => { codeIn.value = codeIn.value.replace(/\D/g, '').slice(0, 6); };
    codeIn.onkeydown = (e) => { if (e.key === 'Enter') root.querySelector('#join').click(); };
    root.querySelector('#create').onclick = () => start('host');
    root.querySelector('#join').onclick = () => {
      if (!/^\d{6}$/.test(codeIn.value)) { toast('Oda kodu 6 haneli olmalı.'); codeIn.focus(); return; }
      start('guest', codeIn.value);
    };
  }

  function busy(text) {
    root.innerHTML = `${header('')}<div class="panel"><div class="busy"><span class="spinner"></span>${esc(text)}</div>
      <button class="btn plain block" id="cancel" style="margin-top:8px">Vazgeç</button></div>`;
    root.querySelector('#call-settings').onclick = openSettings;
    root.querySelector('#cancel').onclick = () => { session?.hangup(); showSetup(); };
  }

  // ---------------------------------------------------------------- bağlantı
  async function start(role, code) {
    if (!name) name = 'Arkadaşın';
    busy(role === 'host' ? 'Oda açılıyor…' : 'Odaya bağlanılıyor…');
    try {
      const lv = await ensureLive();
      lv.setMonitor(false);
      previewing = false;
      session = new CallSession({ stream: lv.stream, name, voice: voiceId, signalUrl: signalUrl(), iceServers: turnServers() });
      session.addEventListener('remote', (e) => attachRemote(e.detail));
      session.addEventListener('peer-joined', () => busy('Arkadaşın bağlanıyor…'));
      session.addEventListener('connected', () => showInCall());
      session.addEventListener('peer-info', (e) => { peer = e.detail; updatePeer(); });
      session.addEventListener('peer-voice', (e) => { peer.voice = e.detail.voice; updatePeer(); });
      session.addEventListener('unstable', () => toast('Bağlantı zayıf…'));
      session.addEventListener('error', (e) => { toast(e.detail.message, 5000); showSetup(); });
      session.addEventListener('ended', (e) => showEnded(e.detail.byPeer));
      if (role === 'host') {
        const c = await session.host();
        showWaiting(c);
      } else {
        await session.join(code);
      }
    } catch (err) {
      toast(err.message, 5000);
      session?.hangup(false, true);
      showSetup();
    }
  }

  let peer = { name: 'Arkadaşın', voice: 'normal' };

  function showWaiting(code) {
    root.innerHTML = `${header('Kodu arkadaşına söyle; o “Katıl”a bastığında görüşme başlar.')}
      <div class="panel" style="text-align:center">
        <div class="muted small">Oda kodu</div>
        <div class="room-code num" aria-label="Oda kodu ${code.split('').join(' ')}">${code.slice(0, 3)}<span> </span>${code.slice(3)}</div>
        <div class="busy" style="justify-content:center"><span class="spinner"></span>Arkadaşın bekleniyor…</div>
        <div class="row" style="gap:8px;margin-top:8px">
          <button class="btn ghost block" id="share-code">${icon('share')} Paylaş</button>
          <button class="btn plain block" id="cancel">Odayı kapat</button>
        </div>
      </div>`;
    root.querySelector('#call-settings').onclick = openSettings;
    root.querySelector('#share-code').onclick = () => shareText(`Duraksız'da benimle konuş! Görüşme sekmesinde şu kodu gir: ${code}`);
    root.querySelector('#cancel').onclick = () => { session?.hangup(); showSetup(); };
  }

  async function shareText(text) {
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); toast('Kod panoya kopyalandı'); }
    catch { shareBlob(new Blob([text], { type: 'text/plain' }), 'duraksiz-oda-kodu.txt'); }
  }

  function attachRemote(stream) {
    if (!remoteAudio) {
      remoteAudio = document.createElement('audio');
      remoteAudio.autoplay = true;
      remoteAudio.setAttribute('playsinline', '');
      document.body.append(remoteAudio);
    }
    remoteAudio.srcObject = stream;
    remoteAudio.play().catch(() => {});
    try {
      const ctx = audioContext();
      const a = ctx.createAnalyser();
      a.fftSize = 2048;
      ctx.createMediaStreamSource(stream).connect(a);
      remoteLevel = a;
    } catch { remoteLevel = null; }
    window.__duraksizCall = { remote: () => remoteLevel, session: () => session, gate: () => gate };
  }

  // ---------------------------------------------------------------- görüşme
  function showInCall() {
    haptic(30);
    startedAt = Date.now();
    root.innerHTML = `
      <div class="call-stage">
        <div class="muted small">Görüşmedesin</div>
        <div class="call-peer" id="peer-name">${esc(peer.name)}</div>
        <div class="call-peer-voice" id="peer-voice"></div>
        <div class="call-timer num" id="timer">0:00</div>
        <div class="call-meters">
          <div><span>Sen</span><div class="meter"><i id="lv-me"></i></div></div>
          <div><span id="lv-peer-label">${esc(peer.name)}</span><div class="meter"><i id="lv-peer"></i></div></div>
        </div>
      </div>
      <h2 class="section-title">Sesin şu an: <span id="my-voice-label"></span></h2>
      <div class="chips scroll" id="live-voices">${VOICES.map((v) =>
        `<button class="chip" data-id="${v.id}" aria-pressed="${v.id === voiceId}">${v.emoji} ${esc(v.name)}</button>`).join('')}</div>
      <div class="call-controls">
        <button class="call-btn" id="mute" aria-pressed="false" aria-label="Mikrofonu kapat">${icon('mic')}<span>Sessize al</span></button>
        <button class="call-btn" id="monitor" aria-pressed="false" aria-label="Kendi sesimi duy">${icon('live')}<span>Kendimi duy</span></button>
        <button class="call-btn end" id="hangup" aria-label="Görüşmeyi bitir">${icon('phone')}<span>Bitir</span></button>
      </div>`;
    updatePeer();
    const myLabel = root.querySelector('#my-voice-label');
    const setLabel = () => { const v = voiceOf(voiceId); myLabel.textContent = `${v.emoji} ${v.name}`; };
    setLabel();
    const chips = root.querySelector('#live-voices');
    chips.querySelectorAll('.chip').forEach((c) => (c.onclick = () => {
      voiceId = c.dataset.id;
      setPref('callVoice', voiceId);
      chips.querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', x === c));
      live?.setVoice(voiceId);
      session?.setVoice(voiceId);
      setLabel();
      haptic();
    }));
    chips.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    const mute = root.querySelector('#mute');
    mute.onclick = () => {
      const on = mute.getAttribute('aria-pressed') !== 'true';
      mute.setAttribute('aria-pressed', on);
      mute.querySelector('span').textContent = on ? 'Sesi aç' : 'Sessize al';
      live?.setMuted(on);
    };
    const mon = root.querySelector('#monitor');
    mon.onclick = () => {
      const on = mon.getAttribute('aria-pressed') !== 'true';
      mon.setAttribute('aria-pressed', on);
      live?.setMonitor(on);
      if (on) toast('Kulaklık takılı değilse karşı taraf yankı duyabilir.');
    };
    root.querySelector('#hangup').onclick = () => session?.hangup();
    startEchoGate();
    tick();
  }

  function updatePeer() {
    const n = root.querySelector('#peer-name');
    if (!n) return;
    n.textContent = peer.name;
    root.querySelector('#lv-peer-label').textContent = peer.name;
    const v = voiceOf(peer.voice);
    root.querySelector('#peer-voice').textContent = peer.voice && peer.voice !== 'normal' ? `${v.emoji} ${v.name} sesiyle konuşuyor` : 'Kendi sesiyle konuşuyor';
  }

  const rms = (a) => {
    if (!a) return 0;
    const b = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(b);
    let s = 0; for (const v of b) s += v * v;
    return Math.sqrt(s / b.length);
  };
  const toPct = (r) => Math.max(0, Math.min(100, ((20 * Math.log10(r + 1e-6) + 55) / 50) * 100));

  // yankı bastırıcı: her 20 ms'de mikrofon ve karşı taraf seviyesine bakıp giden sesi ayarlar
  function startEchoGate() {
    clearInterval(gateTimer);
    gate = new EchoGate();
    const buf = new Float32Array(2048);
    let last = performance.now();
    gateTimer = setInterval(() => {
      if (!live) return;
      const now = performance.now();
      let remoteDb = -120;
      if (remoteLevel) { remoteLevel.getFloatTimeDomainData(buf); remoteDb = rmsDb(buf); }
      live.setGate(gate.step(live.inputDb(), remoteDb, now - last));
      last = now;
    }, 20);
  }

  function tick() {
    cancelAnimationFrame(raf);
    const step = () => {
      const t = root.querySelector('#timer');
      if (!t) return;
      const s = Math.floor((Date.now() - startedAt) / 1000);
      t.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      root.querySelector('#lv-me').style.width = `${toPct(live?.level() || 0)}%`;
      root.querySelector('#lv-peer').style.width = `${toPct(rms(remoteLevel))}%`;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  function showEnded(byPeer) {
    const s = startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0;
    const peerName = peer.name;
    cleanupCall();
    root.innerHTML = `${header('')}
      <div class="panel" style="text-align:center">
        <div class="verdict" style="color:var(--accent)">Görüşme bitti</div>
        <p class="muted">${byPeer ? `${esc(peerName)} görüşmeyi bitirdi.` : 'Görüşmeyi bitirdin.'}${s ? ` Süre: ${Math.floor(s / 60)} dk ${s % 60} sn.` : ''}</p>
        <button class="btn block" id="again">${icon('phone')} Yeni görüşme</button>
      </div>`;
    root.querySelector('#call-settings').onclick = openSettings;
    root.querySelector('#again').onclick = showSetup;
  }

  function cleanupCall() {
    cancelAnimationFrame(raf);
    clearInterval(gateTimer);
    gate = null;
    if (session && !session.ended) session.hangup();
    session = null;
    stopLive();
    if (remoteAudio) { remoteAudio.srcObject = null; remoteAudio.remove(); remoteAudio = null; }
    remoteLevel = null;
    startedAt = 0;
    peer = { name: 'Arkadaşın', voice: 'normal' };
  }

  // ---------------------------------------------------------------- ayarlar
  function turnServers() {
    const t = getPref('turn', null);
    return t?.urls ? [t] : [];
  }

  function openSettings() {
    const t = getPref('turn', {}) || {};
    const c = el(`<div class="stack">
      <p class="muted small" style="margin:0">Görüşme çoğu ağda ayar gerektirmeden çalışır. Mobil veride bağlanamıyorsanız bir TURN sunucusu ekleyin ya da ikiniz de Wi-Fi'a geçin.</p>
      <label class="field"><span>Bağlantı sunucusu (boş: herkese açık PeerJS sunucusu)</span>
        <input id="sig" placeholder="${DEFAULT_SIGNAL_URL}" value="${esc(getPref('signalUrl', ''))}" autocomplete="off"></label>
      <label class="field"><span>TURN adresi (isteğe bağlı)</span>
        <input id="turn-url" placeholder="turn:ornek.com:3478" value="${esc(t.urls || '')}" autocomplete="off"></label>
      <div class="row" style="gap:8px">
        <label class="field" style="flex:1"><span>Kullanıcı adı</span><input id="turn-user" value="${esc(t.username || '')}" autocomplete="off"></label>
        <label class="field" style="flex:1"><span>Parola</span><input id="turn-pass" type="password" value="${esc(t.credential || '')}" autocomplete="off"></label>
      </div>
      <button class="btn block" id="save">Kaydet</button></div>`);
    const p = sheet('Görüşme ayarları', c, { mode: 'call' });
    const s = c.closest('.sheet');
    c.querySelector('#save').onclick = () => {
      setPref('signalUrl', c.querySelector('#sig').value.trim());
      const urls = c.querySelector('#turn-url').value.trim();
      setPref('turn', urls ? { urls, username: c.querySelector('#turn-user').value.trim(), credential: c.querySelector('#turn-pass').value } : null);
      s.close();
      toast('Görüşme ayarları kaydedildi');
    };
    return p;
  }

  stopPlayback();
  showSetup();
  return () => cleanupCall();
}
