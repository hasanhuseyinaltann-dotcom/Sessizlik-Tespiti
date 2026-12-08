// Ana sayfa: üç mod, istatistikler, canlı analiz ve son kayıtlar.
import { getStats, listRecordings } from '../store.js';
import { fmtTime } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { rowHtml } from '../ui/picker.js';

// her modun kartında kendi "imzası" olan küçük bir dalga çizimi
function bars(heights, { gaps = [], step = 7, w = 4, dim = [] } = {}) {
  let x = 0;
  return heights.map((h, i) => {
    if (gaps.includes(i)) x += step * 2.2;
    const r = `<rect x="${x}" y="${32 - h / 2}" width="${w}" height="${h}" rx="2" fill="#fff" opacity="${dim.includes(i) ? 0.35 : 0.95}"/>`;
    x += step;
    return r;
  }).join('');
}
const ART = {
  // kırpıcı: konuşma kümeleri, aralarında kesik çizgi
  cut: `<svg class="art" viewBox="0 0 200 64" preserveAspectRatio="xMaxYMid meet">${bars([10, 26, 40, 22, 12, 30, 48, 34, 18, 24, 38, 20, 8], { gaps: [5, 9] })}
    <path d="M41 6v52M79 6v52" stroke="#fff" stroke-dasharray="3 4" opacity=".55"/></svg>`,
  // oyun: ayna simetrisi — ses ve tersi
  game: `<svg class="art" viewBox="0 0 200 64" preserveAspectRatio="xMaxYMid meet">${bars([8, 16, 30, 44, 28, 20, 36, 50, 36, 20, 28, 44, 30, 16, 8], { dim: [8, 9, 10, 11, 12, 13, 14] })}
    <path d="M52 2v60" stroke="#fff" stroke-width="2" opacity=".8"/></svg>`,
  // lab: düzgün dalga biçim değiştiriyor
  // görüşme: iki taraftan gelip ortada buluşan dalgalar
  call: `<svg class="art" viewBox="0 0 200 64" preserveAspectRatio="xMaxYMid meet">${bars([10, 20, 34, 46, 30, 18], { step: 8 })}
    <g transform="translate(200 0) scale(-1 1)">${bars([10, 20, 34, 46, 30, 18], { step: 8, dim: [0, 1, 2, 3, 4, 5] })}</g></svg>`,
  lab: `<svg class="art" viewBox="0 0 200 64" preserveAspectRatio="xMaxYMid meet">
    <path d="M0 32 C 12 4, 24 4, 36 32 S 60 60, 72 32 S 96 4, 108 32" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" opacity=".95"/>
    <path d="M114 32 l8 -18 l8 36 l8 -30 l8 24 l8 -16 l8 10 l8 -6 l8 0" fill="none" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round" opacity=".95"/></svg>`,
};

export function mount(root, { go }) {
  delete root.dataset.mode;
  const st = getStats();
  root.innerHTML = `
    <header class="row between" style="align-items:flex-start">
      <div><h1 class="brand">Duraksız</h1><p class="brand-sub">Kayıtlarındaki sessizliği kes, sesinle oyna.</p></div>
      <button class="icon-btn" id="theme" aria-label="Açık/koyu tema">${icon('moon')}</button>
    </header>
    <button class="mode-card" data-mode="cut" data-go="cut">${ART.cut}<div><h2>Sessizlik Kırpıcı</h2><p>Duraksamaları bul, sil, zaman kazan.</p></div><span class="go">${icon('chevron')}</span></button>
    <button class="mode-card" data-mode="game" data-go="game">${ART.game}<div><h2>Tersine Tahmin</h2><p>Tersten çalınan sesi taklit et, cümleyi bul.</p></div><span class="go">${icon('chevron')}</span></button>
    <button class="mode-card" data-mode="lab" data-go="lab">${ART.lab}<div><h2>Ses Lab</h2><p>15 ses tipi, 0,5x ile 2x arası hız.</p></div><span class="go">${icon('chevron')}</span></button>
    <button class="mode-card" data-mode="call" data-go="call">${ART.call}<div><h2>Sesli Görüşme</h2><p>Arkadaşınla konuş, sesin robot ya da tavşan gibi gitsin.</p></div><span class="go">${icon('chevron')}</span></button>
    <div class="stat-strip">
      <div class="stat"><b>${st.savedSeconds >= 60 ? Math.round(st.savedSeconds / 60) + ' dk' : Math.round(st.savedSeconds) + ' sn'}</b><span>kesilen sessizlik</span></div>
      <div class="stat"><b>${st.trims}</b><span>kırpılan kayıt</span></div>
      <div class="stat"><b>${st.games}</b><span>oynanan oyun</span></div>
    </div>
    <h2 class="section-title">Mikrofonu izle</h2>
    <div class="panel" style="padding:4px 12px" data-mode="cut">
      <button class="list-row" data-go="live"><span class="badge">${icon('live')}</span>
        <span class="meta"><b>Canlı analiz</b><span>Konuşurken enerji, sıfır geçiş oranı ve kararı anlık gör</span></span>${icon('chevron')}</button>
    </div>
    <div id="recent"></div>`;
  root.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
  root.querySelector('#theme').onclick = () => {
    const html = document.documentElement;
    const dark = html.dataset.theme ? html.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    html.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('duraksiz.theme', html.dataset.theme); } catch { /* yok say */ }
  };
  listRecordings().then((items) => {
    if (!items.length) return;
    const box = root.querySelector('#recent');
    box.innerHTML = `<h2 class="section-title">Son kayıtlar</h2><div class="panel" style="padding:4px 12px"></div>`;
    const panel = box.querySelector('.panel');
    items.slice(0, 3).forEach((r) => {
      const b = document.createElement('button');
      b.className = 'list-row';
      b.innerHTML = rowHtml(r);
      b.onclick = () => go('library');
      panel.append(b);
    });
  }).catch(() => {});
  void fmtTime;
}
