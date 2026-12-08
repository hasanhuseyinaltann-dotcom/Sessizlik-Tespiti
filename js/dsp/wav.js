// 16 bit PCM WAV kodlama / çözme.

export function encodeWav(samples, sr) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

/** Yalnızca PCM 16 bit WAV (testlerde ve kayıt geçmişinde kullanılır). */
export function decodeWav(arrayBuffer) {
  const v = new DataView(arrayBuffer);
  let off = 12, sr = 0, ch = 1, bits = 16;
  while (off + 8 <= v.byteLength) {
    const id = String.fromCharCode(v.getUint8(off), v.getUint8(off + 1), v.getUint8(off + 2), v.getUint8(off + 3));
    const size = v.getUint32(off + 4, true);
    if (id === 'fmt ') {
      ch = v.getUint16(off + 10, true); sr = v.getUint32(off + 12, true); bits = v.getUint16(off + 22, true);
    } else if (id === 'data') {
      if (bits !== 16) throw new Error('Yalnızca 16 bit WAV desteklenir');
      const frames = Math.floor(size / (2 * ch));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let s = 0;
        for (let c = 0; c < ch; c++) s += v.getInt16(off + 8 + (i * ch + c) * 2, true);
        out[i] = s / ch / 32768;
      }
      return { data: out, sr };
    }
    off += 8 + size + (size & 1);
  }
  throw new Error('Geçersiz WAV dosyası');
}
