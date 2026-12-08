// Canlı analiz: mikrofondan gelen sesi çerçeve çerçeve sınıflandırır.
import { Recorder } from '../audio/engine.js';
import { StreamingVAD } from '../dsp/vad.js';
import { toast, haptic } from '../ui/dom.js';
import { icon } from '../ui/icons.js';

const WINDOW = 500; // 5 sn (10 ms adım)

export function mount(root, { go }) {
  root.dataset.mode = 'cut';
  root.innerHTML = `
    <header class="screen-head"><div>
      <button class="btn plain" id="back" style="min-height:36px;padding:0 12px;margin-bottom:12px">${icon('back')} Ana sayfa</button>
      <h1 class="title">Canlı analiz</h1>
      <p class="subtitle">Algoritmanın her 10 ms'de verdiği kararı izle. Konuş, sus, “sss” de.</p></div></header>
    <div class="panel">
      <div class="row between"><div class="live-state" id="state">Hazır</div>
        <button class="play-btn" id="toggle" aria-label="Başlat">${icon('mic')}</button></div>
      <canvas class="live-canvas" id="cv" style="margin-top:12px"></canvas>
      <div class="legend"><span><i class="sp"></i>Konuşma</span><span><i class="si"></i>Sessizlik</span>
        <span style="margin-left:auto">— eşik</span></div>
    </div>
    <div class="durations" style="margin-top:12px">
      <div><b class="num" id="db">–</b><span>Enerji (dBFS)</span></div>
      <div><b class="num" id="zcr">–</b><span>Sıfır geçişi (1/sn)</span></div>
      <div><b class="num" id="ratio">–</b><span>Konuşma oranı</span></div>
    </div>
    <div class="durations" style="grid-template-columns:1fr 1fr">
      <div><b class="num" id="floor">–</b><span>Gürültü tabanı (dB)</span></div>
      <div><b class="num" id="th">–</b><span>Eşik (dB)</span></div>
    </div>
    <div id="after" style="margin-top:12px"></div>`;
  root.querySelector('#back').onclick = () => go('home');
  const cv = root.querySelector('#cv');
  const g = cv.getContext('2d');
  const frames = [];
  let rec = null;
  let vad = null;
  let speechCount = 0, total = 0;
  let raf = 0;
  const $ = (id) => root.querySelector('#' + id);
  const css = (n) => getComputedStyle(root).getPropertyValue(n).trim();

  function draw() {
    raf = 0;
    const dpr = window.devicePixelRatio || 1;
    const W = (cv.width = cv.clientWidth * dpr), H = (cv.height = cv.clientHeight * dpr);
    g.clearRect(0, 0, W, H);
    const y = (db) => H - ((Math.max(-80, Math.min(0, db)) + 80) / 80) * H;
    const bw = W / WINDOW;
    const sp = css('--cut'), si = css('--silence');
    frames.forEach((f, i) => {
      const x = W - (frames.length - i) * bw;
      g.fillStyle = f.speech ? sp : si;
      g.fillRect(x, y(f.db), Math.max(1, bw - 0.3), H - y(f.db));
    });
    if (frames.length) {
      g.strokeStyle = css('--ink');
      g.lineWidth = 1.5 * dpr;
      g.setLineDash([5 * dpr, 4 * dpr]);
      g.beginPath();
      frames.forEach((f, i) => { const x = W - (frames.length - i) * bw; i ? g.lineTo(x, y(f.threshold)) : g.moveTo(x, y(f.threshold)); });
      g.stroke();
      g.setLineDash([]);
    }
  }

  async function start() {
    rec = new Recorder();
    frames.length = 0; speechCount = 0; total = 0;
    $('after').innerHTML = '';
    try {
      await rec.start({
        maxSeconds: 600,
        onData: (chunk) => vad?.push(chunk, (f) => {
          frames.push(f);
          if (frames.length > WINDOW) frames.shift();
          total++; if (f.speech) speechCount++;
          if (!raf) raf = requestAnimationFrame(() => { draw(); update(f); });
        }),
        onLimit: stop,
      });
    } catch (e) { rec = null; toast(e.message, 4200); return; }
    vad = new StreamingVAD(rec.sr);
    haptic();
    $('toggle').innerHTML = icon('stop');
    $('toggle').setAttribute('aria-label', 'Durdur');
  }

  function update(f) {
    $('state').textContent = f.speech ? 'Konuşma' : 'Sessizlik';
    $('state').classList.toggle('on', f.speech);
    $('db').textContent = f.db.toFixed(0);
    $('zcr').textContent = Math.round(f.zcrHz);
    $('ratio').textContent = `%${Math.round((100 * speechCount) / Math.max(1, total))}`;
    $('floor').textContent = f.floor.toFixed(0);
    $('th').textContent = f.threshold.toFixed(0);
  }

  function stop() {
    if (!rec) return;
    const out = rec.stop();
    rec = null;
    $('toggle').innerHTML = icon('mic');
    $('toggle').setAttribute('aria-label', 'Başlat');
    $('state').textContent = 'Durdu';
    $('state').classList.remove('on');
    if (out.data.length > out.sr) {
      $('after').innerHTML = `<button class="btn block" id="send">${icon('cut')} Bu kaydı kırpıcıda aç</button>`;
      $('send').onclick = () => go('cut', { incoming: { data: out.data, sr: out.sr, name: 'Canlı kayıt' } });
    }
  }

  $('toggle').onclick = () => (rec ? stop() : start());
  draw();
  return () => { if (rec) rec.stop(); cancelAnimationFrame(raf); };
}
