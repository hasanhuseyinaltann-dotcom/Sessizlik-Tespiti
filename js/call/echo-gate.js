// Yankı bastırıcı (giden ses kapısı).
//
// Karşı tarafın sesi bu telefonun hoparlöründen çıkıp mikrofona geri girebilir;
// tarayıcının yankı engelleyicisi bunu her zaman tam silemez ve kalan yankı
// karşı tarafa "kendi sesi" olarak döner. Bu kapı, karşı taraf konuşurken
// mikrofona gelen sesi ancak gürültü tabanının belirgin üstündeyse (yani gerçekten
// konuşuluyorsa) geçirir; hoparlörden sızan düşük seviyeli sesi kısar.
// Karşı taraf susarken eşik düşüktür; normal konuşma her zaman geçer.

export const GATE_DEFAULTS = Object.freeze({
  remoteActiveDb: -48,   // karşı taraf bu seviyenin üstündeyse "konuşuyor"
  remoteHoldMs: 350,     // karşı taraf sustuktan sonra bu kadar süre yankı riski sürer
  openMarginDb: 9,       // karşı taraf susarken: gürültü tabanı + bu kadar = konuşma
  doubleTalkMarginDb: 20, // karşı taraf konuşurken: gürültü tabanı + bu kadar = gerçekten konuşma
  speechHoldMs: 300,     // konuşma bitince kapı bu kadar süre açık kalır (sözün sonu kesilmesin)
  duckGain: 0.06,        // yankı şüphesinde giden ses (yaklaşık -24 dB)
  idleGain: 0.35,        // kimse konuşmazken (arka plan gürültüsü büyütülmesin)
});

export class EchoGate {
  constructor(opts = {}) {
    this.o = { ...GATE_DEFAULTS, ...opts };
    this.floor = -60;
    this.remoteUntil = -Infinity;
    this.speechUntil = -Infinity;
    this.t = 0;
    this.gain = 1;
    this.state = 'bos';
  }

  /**
   * localDb: mikrofonun (efektlerden önce) seviyesi, remoteDb: karşıdan gelen sesin seviyesi,
   * dtMs: önceki çağrıdan bu yana geçen süre. Hedef kazancı döndürür.
   */
  step(localDb, remoteDb, dtMs) {
    const o = this.o;
    this.t += dtMs;
    // mikrofonun gürültü tabanı: hızlı düşer, yavaş yükselir
    if (localDb < this.floor) this.floor = 0.6 * this.floor + 0.4 * localDb;
    else this.floor += Math.min(0.02 * dtMs / 20, (localDb - this.floor) * 0.002 * dtMs / 20);
    if (remoteDb > o.remoteActiveDb) this.remoteUntil = this.t + o.remoteHoldMs;
    const remoteActive = this.t < this.remoteUntil;
    const margin = remoteActive ? o.doubleTalkMarginDb : o.openMarginDb;
    if (localDb > this.floor + margin) this.speechUntil = this.t + o.speechHoldMs;
    if (this.t < this.speechUntil) { this.gain = 1; this.state = remoteActive ? 'ikisi-birden' : 'konusma'; }
    else if (remoteActive) { this.gain = o.duckGain; this.state = 'yanki-bastiriliyor'; }
    else { this.gain = o.idleGain; this.state = 'bos'; }
    return this.gain;
  }
}

export const rmsDb = (buf) => {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return 10 * Math.log10(s / buf.length + 1e-12);
};
