// Uygulama kabuğu: sekmeler ve ekran geçişleri.
import { icon } from './ui/icons.js';
import { stopPlayback } from './audio/engine.js';
import { plugin, isNative } from './native.js';
import * as home from './modules/home.js';
import * as trimmer from './modules/trimmer.js';
import * as game from './modules/game.js';
import * as lab from './modules/lab.js';
import * as library from './modules/library.js';
import * as live from './modules/live.js';
import * as call from './modules/call.js';

const ROUTES = {
  home: { mod: home, label: 'Ana sayfa', icon: 'home', color: 'var(--ink)' },
  cut: { mod: trimmer, label: 'Kırpıcı', icon: 'cut', color: 'var(--cut)' },
  game: { mod: game, label: 'Oyun', icon: 'reverse', color: 'var(--game)' },
  lab: { mod: lab, label: 'Ses Lab', icon: 'lab', color: 'var(--lab)' },
  call: { mod: call, label: 'Görüşme', icon: 'phone', color: 'var(--call)' },
  library: { mod: library, label: 'Kayıtlar', icon: 'library', color: 'var(--ink)' },
  live: { mod: live, label: 'Canlı', icon: 'live', color: 'var(--cut)', hidden: true, tab: 'home' },
};

const screen = document.getElementById('screen');
const tabs = document.getElementById('tabs');
let unmount = null;
let currentRoute = null;

try {
  const t = localStorage.getItem('duraksiz.theme');
  if (t) document.documentElement.dataset.theme = t;
} catch { /* yok say */ }

tabs.innerHTML = Object.entries(ROUTES)
  .filter(([, r]) => !r.hidden)
  .map(([k, r]) => `<button class="tab" data-route="${k}" style="--tab-color:${r.color}">${icon(r.icon)}<span>${r.label}</span></button>`)
  .join('');
tabs.addEventListener('click', (e) => {
  const b = e.target.closest('[data-route]');
  if (b) go(b.dataset.route);
});

export function go(route, params = {}) {
  if (!ROUTES[route]) route = 'home';
  if (route === currentRoute && !params.incoming) return;
  stopPlayback();
  document.querySelector('.handoff')?.remove();
  document.querySelectorAll('.sheet, .sheet-backdrop').forEach((n) => n.remove());
  try { unmount?.(); } catch (e) { console.error(e); }
  currentRoute = route;
  const r = ROUTES[route];
  screen.innerHTML = '';
  screen.scrollTop = 0;
  unmount = r.mod.mount(screen, { go, ...params }) || null;
  for (const t of tabs.children) {
    if (t.dataset.route === (r.tab || route)) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  }
  if (location.hash !== '#' + route) history.replaceState(null, '', '#' + route);
}

// Android geri tuşu: ana sayfaya dön, ana sayfadaysa uygulamadan çık
const App = plugin('App');
App?.addListener?.('backButton', () => {
  if (document.querySelector('.sheet')) document.querySelector('.sheet-backdrop')?.click();
  else if (currentRoute !== 'home') go('home');
  else App.exitApp();
});

window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  import('./ui/dom.js').then(({ toast }) => toast(e.reason?.message || 'Beklenmeyen bir hata oluştu'));
});

go(location.hash.slice(1) || 'home');

if ('serviceWorker' in navigator && location.protocol === 'https:' && !isNative()) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
