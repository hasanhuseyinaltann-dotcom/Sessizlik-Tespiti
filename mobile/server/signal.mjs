// İsteğe bağlı, kendi bilgisayarınızda çalışan sinyalleşme sunucusu.
// PeerJS sunucu protokolünün görüşme için gereken kısmını uygular; ek paket gerektirmez.
//
//   node server/signal.mjs            # ws://0.0.0.0:9000/peerjs
//   PORT=9100 node server/signal.mjs
//
// Uygulamada Görüşme › Ayarlar › Bağlantı sunucusu alanına ws://<bilgisayarın-ip>:9000/peerjs
// yazın. Varsayılan olarak uygulama herkese açık PeerJS bulut sunucusunu kullanır; bu
// sunucu internet olmadan aynı Wi-Fi'da denemek ve otomatik testler için vardır.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

const PORT = Number(process.env.PORT || 9000);
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const clients = new Map(); // id -> socket

function frame(text) {
  const data = Buffer.from(text);
  const len = data.length;
  let head;
  if (len < 126) head = Buffer.from([0x81, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, data]);
}

function send(sock, obj) { if (!sock.destroyed) sock.write(frame(JSON.stringify(obj))); }

function parser(onText, onClose, sock) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const op = buf[0] & 0x0f;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const masked = buf[1] & 0x80;
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      let payload = buf.subarray(off + (masked ? 4 : 0), need);
      if (masked) {
        const mask = buf.subarray(off, off + 4);
        payload = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
      }
      buf = buf.subarray(need);
      if (op === 0x1) onText(payload.toString());
      else if (op === 0x8) { onClose(); sock.end(); return; }
      else if (op === 0x9) sock.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload]));
    }
  };
}

const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Duraksız sinyalleşme sunucusu çalışıyor\n');
});

server.on('upgrade', (req, sock) => {
  const url = new URL(req.url, 'http://x');
  const id = url.searchParams.get('id');
  const key = req.headers['sec-websocket-key'];
  if (!id || !key) { sock.destroy(); return; }
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  if (clients.has(id)) { send(sock, { type: 'ID-TAKEN', payload: { msg: 'ID is taken' } }); sock.end(); return; }
  clients.set(id, sock);
  send(sock, { type: 'OPEN' });
  const close = () => { if (clients.get(id) === sock) clients.delete(id); };
  sock.on('data', parser((text) => {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg.type === 'HEARTBEAT' || !msg.dst) return;
    // PeerJS bulut sunucusu gibi: bağlantı türü ve numarası olmayan mesajları iletme
    if (['OFFER', 'ANSWER', 'CANDIDATE'].includes(msg.type) && !(msg.payload?.type && msg.payload?.connectionId)) return;
    const dst = clients.get(msg.dst);
    if (dst) send(dst, { type: msg.type, src: id, dst: msg.dst, payload: msg.payload });
    else if (msg.type === 'OFFER') send(sock, { type: 'EXPIRE', src: msg.dst, dst: id });
  }, close, sock));
  sock.on('close', close);
  sock.on('error', close);
});

server.listen(PORT, () => console.log(`Sinyalleşme sunucusu: ws://localhost:${PORT}/peerjs`));
