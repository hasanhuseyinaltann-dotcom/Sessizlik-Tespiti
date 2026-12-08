// Kayıt geçmişinden seçim yapan alt sayfa.
import { listRecordings, loadRecording } from '../store.js';
import { el, esc, fmtTime, sheet } from './dom.js';
import { icon } from './icons.js';

export const KIND = {
  trim: { label: 'Kırpılmış', icon: 'cut', mode: 'cut' },
  game: { label: 'Oyun', icon: 'reverse', mode: 'game' },
  lab: { label: 'Ses Lab', icon: 'lab', mode: 'lab' },
  record: { label: 'Kayıt', icon: 'mic', mode: 'cut' },
};

export function relDate(ts) {
  const d = new Date(ts);
  const today = new Date();
  const hm = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Bugün ${hm}`;
  return `${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} ${hm}`;
}

export function rowHtml(r) {
  const k = KIND[r.kind] || KIND.record;
  return `<span class="badge" data-mode="${k.mode}">${icon(k.icon)}</span>
    <span class="meta"><b>${esc(r.name)}</b><span>${k.label} · ${fmtTime(r.duration)} · ${relDate(r.createdAt)}</span></span>`;
}

export async function pickRecording(mode) {
  const items = await listRecordings();
  const body = el('<div></div>');
  if (!items.length) {
    body.innerHTML = '<div class="empty">Henüz kayıt yok. Kırpıcı, oyun veya Ses Lab ile kaydettiklerin burada görünür.</div>';
  }
  let chosen = null;
  const p = sheet('Kayıtlarımdan seç', body, { mode });
  const s = body.closest('.sheet');
  for (const r of items) {
    const b = el(`<button class="list-row">${rowHtml(r)}</button>`);
    b.onclick = async () => { chosen = await loadRecording(r.id); s.close(); };
    body.append(b);
  }
  await p;
  return chosen;
}
