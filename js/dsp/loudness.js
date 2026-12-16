// Ses seviyesi ayarı: telefon mikrofonları sesi çoğu zaman kısık kaydeder.
// Konuşmanın ortalama seviyesi (sessiz kısımlar hesaba katılmadan) hedef seviyeye
// getirilir; ardından ileriye bakan bir tepe sınırlayıcı (limiter) sesin
// patlamasını (clipping) önler.

const dbToGain = (db) => Math.pow(10, db / 20);

/** Konuşma bölümlerinin RMS seviyesi (dBFS). Sessiz çerçeveler hesaba katılmaz. */
export function activeLevelDb(x, sr) {
  const frame = Math.max(1, Math.round(sr * 0.02));
  const n = Math.floor(x.length / frame);
  if (!n) return -100;
  const db = new Float64Array(n);
  let maxDb = -200;
  for (let f = 0; f < n; f++) {
    let s = 0;
    for (let i = f * frame; i < (f + 1) * frame; i++) s += x[i] * x[i];
    db[f] = 10 * Math.log10(s / frame + 1e-20);
    if (db[f] > maxDb) maxDb = db[f];
  }
  // en yüksek çerçevenin 35 dB altındakiler sessizlik sayılır
  const gate = Math.max(maxDb - 35, -70);
  let sum = 0, cnt = 0;
  for (let f = 0; f < n; f++) if (db[f] > gate) { sum += Math.pow(10, db[f] / 10); cnt++; }
  return cnt ? 10 * Math.log10(sum / cnt) : -100;
}

/** Tepe sınırlayıcı: 5 ms ileriye bakar, 80 ms'de bırakır; çıkış hiçbir zaman ceiling'i aşmaz. */
export function limit(x, sr, ceiling = 0.97) {
  const n = x.length;
  const look = Math.max(1, Math.round(sr * 0.005));
  const rel = Math.exp(-1 / (sr * 0.08));
  // her örnek için gereken kazanç; ileriye bakan pencerede en küçüğü alınır
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = Math.abs(x[i]); need[i] = a > ceiling ? ceiling / a : 1; }
  const y = new Float32Array(n);
  // kayan minimum (monoton kuyruk), pencere [i, i + look]
  const q = new Int32Array(n);
  let head = 0, tail = 0, next = 0, g = 1;
  for (let i = 0; i < n; i++) {
    while (next < n && next <= i + look) {
      while (tail > head && need[q[tail - 1]] >= need[next]) tail--;
      q[tail++] = next++;
    }
    while (q[head] < i) head++;
    const target = need[q[head]];
    g = target < g ? target : target - (target - g) * rel; // anında in, yavaşça çık
    y[i] = x[i] * Math.min(g, need[i]);
  }
  return y;
}

/**
 * Konuşma seviyesini hedefe (varsayılan -14 dBFS) getirir.
 * onlyBoost: true ise yalnızca kısık sesi yükseltir, yüksek sesi kısmaz (hazır dosyalar için).
 * Döndürür: { data, gainDb }.
 */
export const TARGET_DB = -14; // telefon hoparlöründe net duyulan konuşma seviyesi

export function normalizeLoudness(x, sr, { targetDb = TARGET_DB, maxGainDb = 30, onlyBoost = false, ceiling = 0.98 } = {}) {
  const level = activeLevelDb(x, sr);
  if (level < -90) return { data: x, gainDb: 0 }; // tamamen sessiz kayıt
  let gainDb = Math.min(maxGainDb, targetDb - level);
  if (onlyBoost) gainDb = Math.max(0, gainDb);
  if (Math.abs(gainDb) < 0.5) return { data: x, gainDb: 0 };
  const g = dbToGain(gainDb);
  const boosted = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) boosted[i] = x[i] * g;
  return { data: limit(boosted, sr, ceiling), gainDb };
}
