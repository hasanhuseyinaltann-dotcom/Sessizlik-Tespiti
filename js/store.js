// Kayıt geçmişi (IndexedDB) ve küçük ayarlar (localStorage).
import { encodeWav, decodeWav } from './dsp/wav.js';
import { normalizeLoudness } from './dsp/loudness.js';

const DB = 'duraksiz';
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const s = req.result.createObjectStore('recordings', { keyPath: 'id', autoIncrement: true });
        s.createIndex('createdAt', 'createdAt');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('recordings', mode);
    const r = fn(t.objectStore('recordings'));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  });
};

/** kind: 'trim' | 'game' | 'lab' | 'record' */
export async function saveRecording({ name, kind, data, sr, meta = {} }) {
  const wav = new Blob([encodeWav(data, sr)], { type: 'audio/wav' });
  return tx('readwrite', (s) => s.add({ name, kind, wav, sr, duration: data.length / sr, meta, createdAt: Date.now() }));
}

export async function listRecordings() {
  const all = (await tx('readonly', (s) => s.getAll())) || [];
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function loadRecording(id) {
  const rec = await tx('readonly', (s) => s.get(id));
  if (!rec) throw new Error('Kayıt bulunamadı');
  const { data: raw, sr } = decodeWav(await rec.wav.arrayBuffer());
  // eski sürümde kısık kaydedilmiş kayıtlar da yüksek çalsın
  const { data } = normalizeLoudness(raw, sr, { onlyBoost: true });
  return { ...rec, data, sr };
}

export const deleteRecording = (id) => tx('readwrite', (s) => s.delete(id));

// ------------------------------------------------------------ istatistikler
const KEY = 'duraksiz.stats';
export function getStats() {
  try { return { savedSeconds: 0, trims: 0, games: 0, renders: 0, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return { savedSeconds: 0, trims: 0, games: 0, renders: 0 }; }
}
export function bumpStats(patch) {
  const s = getStats();
  for (const [k, v] of Object.entries(patch)) s[k] = (s[k] || 0) + v;
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* yok say */ }
  return s;
}

export function getPref(k, d) {
  try { const v = localStorage.getItem('duraksiz.' + k); return v === null ? d : JSON.parse(v); } catch { return d; }
}
export function setPref(k, v) {
  try { localStorage.setItem('duraksiz.' + k, JSON.stringify(v)); } catch { /* yok say */ }
}
