// Küçük DOM yardımcıları: şablon, bildirim, alt sayfa, biçimlendirme.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let toastTimer;
export function toast(msg, ms = 2600) {
  document.querySelector('.toast')?.remove();
  const t = el(`<div class="toast" role="status">${esc(msg)}</div>`);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), ms);
}

/** Alttan açılan sayfa. Kapatılınca resolve olur. */
export function sheet(title, body, { mode } = {}) {
  return new Promise((resolve) => {
    const back = el('<div class="sheet-backdrop"></div>');
    const s = el(`<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="grab"></div><h3>${esc(title)}</h3></div>`);
    if (mode) s.dataset.mode = mode;
    if (typeof body === 'string') s.insertAdjacentHTML('beforeend', body);
    else s.append(body);
    const close = (v) => { back.remove(); s.remove(); resolve(v); };
    back.onclick = () => close();
    s.close = close;
    document.body.append(back, s);
    s.querySelector('input, button')?.focus({ preventScroll: true });
  });
}

export function fmtTime(sec, digits = 1) {
  if (!isFinite(sec)) return '0,0 sn';
  if (sec < 60) return `${sec.toFixed(digits).replace('.', ',')} sn`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec - m * 60);
  return `${m} dk ${String(s).padStart(2, '0')} sn`;
}

export const fmtClock = (sec) => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`.replace('.', ',');
};

export const pct = (v) => `%${Math.round(v * 100)}`;

export function haptic(ms = 12) {
  try {
    const H = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.Haptics : null;
    if (H) H.impact({ style: 'LIGHT' });
    else navigator.vibrate?.(ms);
  } catch { /* yok say */ }
}
