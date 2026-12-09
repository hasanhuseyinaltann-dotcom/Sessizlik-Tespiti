// İki kişilik sesli görüşme (WebRTC). Odayı açan "ev sahibi" 6 haneli bir kod
// alır; diğer kişi bu kodla katılır. Görüşme boyunca bir veri kanalı üzerinden
// ad ve seçilen ses tipi karşı tarafa bildirilir.
import { Signal } from './signal.js';

const ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478' },
  // Doğrudan bağlantı kurulamayan ağlar (bazı mobil operatörler) için ücretsiz,
  // herkese açık aktarma sunucusu. Çalışmazsa Görüşme › Ayarlar'dan kendi TURN sunucunuzu girin.
  { urls: 'turn:freestun.net:3478', username: 'free', credential: 'free' },
];
const PREFIX = 'duraksiz-oda-';

export const newRoomCode = () => String(Math.floor(100000 + Math.random() * 900000));

export class CallSession extends EventTarget {
  /**
   * @param {{stream: MediaStream, name: string, voice: string, signalUrl?: string, iceServers?: RTCIceServer[]}} o
   */
  constructor({ stream, name, voice, signalUrl, iceServers }) {
    super();
    this.stream = stream;
    this.name = name;
    this.voice = voice;
    this.signal = new Signal(signalUrl || undefined);
    this.ice = iceServers?.length ? [...ICE, ...iceServers] : ICE;
    this.pc = null;
    this.dc = null;
    this.peerId = null;
    this.pending = [];
    // PeerJS bulut sunucusu, içinde bağlantı türü ve numarası olmayan mesajları iletmiyor
    this.cid = `mc_${Math.random().toString(36).slice(2, 12)}`;
    this.ended = false;
    this.signal.addEventListener('message', (e) => this._onSignal(e.detail));
    this.signal.addEventListener('close', () => { if (!this.pc && !this.ended) this._fail('Bağlantı sunucusuyla bağlantı koptu.'); });
  }

  _sig(type, payload) { this.signal.send(type, this.peerId, { ...payload, type: 'media', connectionId: this.cid }); }

  _emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  /** Oda açar; kodu döndürür. Biri katılınca 'peer-joined' olayı gelir. */
  async host() {
    this.role = 'host';
    for (let tries = 0; tries < 4; tries++) {
      const code = newRoomCode();
      try {
        await this.signal.connect(PREFIX + code);
        this.code = code;
        return code;
      } catch (e) {
        if (e.code !== 'id-taken') throw e;
      }
    }
    throw new Error('Oda açılamadı, tekrar dene.');
  }

  /** Verilen koddaki odaya katılır. */
  async join(code) {
    this.role = 'guest';
    this.code = code;
    await this.signal.connect(`${PREFIX}g-${Math.random().toString(36).slice(2, 10)}`);
    this.peerId = PREFIX + code;
    this._createPc();
    this._setupDc(this.pc.createDataChannel('bilgi'));
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this._sig('OFFER', { sdp: offer, metadata: { app: 'duraksiz' } });
    this._joinTimer = setTimeout(() => {
      if (this.pc?.connectionState !== 'connected') this._fail('Odaya bağlanılamadı. Kodu kontrol et ya da ikiniz de aynı Wi-Fi ağını dene.');
    }, 25000);
  }

  _createPc() {
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    this.pc = pc;
    for (const t of this.stream.getAudioTracks()) pc.addTrack(t, this.stream);
    pc.onicecandidate = (e) => { if (e.candidate && this.peerId) this._sig('CANDIDATE', { candidate: e.candidate }); };
    pc.ontrack = (e) => this._emit('remote', e.streams[0] || new MediaStream([e.track]));
    pc.ondatachannel = (e) => this._setupDc(e.channel);
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected') { clearTimeout(this._joinTimer); this._emit('connected'); }
      else if (s === 'failed') this._fail('Bağlantı kurulamadı. İkiniz de aynı Wi-Fi ağına bağlanıp tekrar deneyin.');
      else if (s === 'disconnected') this._emit('unstable');
    };
    return pc;
  }

  _setupDc(dc) {
    this.dc = dc;
    dc.onopen = () => this._send({ t: 'merhaba', name: this.name, voice: this.voice });
    dc.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'merhaba') this._emit('peer-info', { name: String(m.name || 'Arkadaşın').slice(0, 24), voice: m.voice });
      else if (m.t === 'ses') this._emit('peer-voice', { voice: m.voice });
      else if (m.t === 'gorusmeyi-bitir') this.hangup(true);
    };
  }

  _send(obj) { if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify(obj)); }

  async _onSignal(msg) {
    try {
      if (msg.type === 'OFFER' && this.role === 'host') {
        if (this.pc) return; // oda iki kişilik: üçüncü kişiyi kabul etme
        this.peerId = msg.src;
        if (msg.payload?.connectionId) this.cid = msg.payload.connectionId;
        this._createPc();
        await this.pc.setRemoteDescription(msg.payload.sdp);
        await this._flush();
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this._sig('ANSWER', { sdp: answer });
        this._emit('peer-joined');
      } else if (msg.type === 'ANSWER' && this.role === 'guest' && msg.src === this.peerId) {
        await this.pc.setRemoteDescription(msg.payload.sdp);
        await this._flush();
      } else if (msg.type === 'CANDIDATE' && msg.src === this.peerId) {
        if (this.pc?.remoteDescription) await this.pc.addIceCandidate(msg.payload.candidate);
        else this.pending.push(msg.payload.candidate);
      } else if (msg.type === 'EXPIRE' && this.role === 'guest') {
        this._fail('Bu kodla açık bir oda bulunamadı. Kodu kontrol et.');
      } else if (msg.type === 'LEAVE' && msg.src === this.peerId) {
        this.hangup(true);
      }
    } catch (e) {
      console.error(e);
      this._fail('Bağlantı kurulurken bir hata oluştu, tekrar dene.');
    }
  }

  async _flush() {
    for (const c of this.pending.splice(0)) await this.pc.addIceCandidate(c);
  }

  setVoice(voice) { this.voice = voice; this._send({ t: 'ses', voice }); }

  _fail(message) {
    if (this.ended) return;
    this._emit('error', { message });
    this.hangup(false, true);
  }

  hangup(byPeer = false, silent = false) {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this._joinTimer);
    if (!byPeer) {
      this._send({ t: 'gorusmeyi-bitir' });
      if (this.peerId) this._sig('LEAVE', {});
    }
    setTimeout(() => {
      try { this.pc?.close(); } catch { /* yok say */ }
      this.signal.close();
    }, 150);
    if (!silent) this._emit('ended', { byPeer });
  }
}
