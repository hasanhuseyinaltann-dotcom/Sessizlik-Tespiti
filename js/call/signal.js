// İki telefonun birbirini bulması için sinyalleşme (WebSocket).
// PeerJS sunucu protokolüyle uyumludur: varsayılan olarak ücretsiz, herkese açık
// PeerJS bulut sunucusu (0.peerjs.com) kullanılır; istenirse server/signal.mjs
// ile kendi sunucunuzu çalıştırıp adresini Ayarlar'dan girebilirsiniz.
// Sunucu yalnızca bağlantı bilgisini (SDP, ICE) aktarır; ses doğrudan iki telefon
// arasında WebRTC ile, şifreli olarak gider.

export const DEFAULT_SIGNAL_URL = 'wss://0.peerjs.com/peerjs';

export class Signal extends EventTarget {
  constructor(url = DEFAULT_SIGNAL_URL, key = 'peerjs') {
    super();
    this.url = url;
    this.key = key;
    this.ws = null;
    this.id = null;
    this.hb = 0;
  }

  /** Verilen kimlikle sunucuya bağlanır. Kimlik alınmışsa 'id-taken' hatası verir. */
  connect(id) {
    this.id = id;
    const token = Math.random().toString(36).slice(2);
    const sep = this.url.includes('?') ? '&' : '?';
    const full = `${this.url}${sep}key=${encodeURIComponent(this.key)}&id=${encodeURIComponent(id)}&token=${token}&version=1.5.4`;
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        err ? reject(err) : resolve();
      };
      const timer = setTimeout(() => { done(new Error('Bağlantı sunucusuna ulaşılamadı. İnternet bağlantını kontrol et.')); this.close(); }, 12000);
      let ws;
      try { ws = new WebSocket(full); } catch { done(new Error('Bağlantı sunucusu adresi geçersiz.')); return; }
      this.ws = ws;
      ws.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.type === 'OPEN') {
          this.hb = setInterval(() => this._raw({ type: 'HEARTBEAT' }), 5000);
          done();
        } else if (msg.type === 'ID-TAKEN') {
          done(Object.assign(new Error('Bu oda kodu kullanımda.'), { code: 'id-taken' }));
          this.close();
        } else if (msg.type === 'ERROR') {
          done(new Error(msg.payload?.msg || 'Bağlantı sunucusu hata verdi.'));
        } else {
          this.dispatchEvent(new CustomEvent('message', { detail: msg }));
        }
      };
      ws.onerror = () => done(new Error('Bağlantı sunucusuna ulaşılamadı. İnternet bağlantını kontrol et.'));
      ws.onclose = () => {
        clearInterval(this.hb);
        done(new Error('Bağlantı sunucusu bağlantıyı kapattı.'));
        this.dispatchEvent(new Event('close'));
      };
    });
  }

  _raw(obj) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  /** type: OFFER | ANSWER | CANDIDATE | LEAVE */
  send(type, dst, payload) { this._raw({ type, dst, payload }); }

  close() {
    clearInterval(this.hb);
    try { this.ws?.close(); } catch { /* yok say */ }
    this.ws = null;
  }
}
