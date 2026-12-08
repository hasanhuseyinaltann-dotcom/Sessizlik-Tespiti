// Dosyayı paylaşma / kaydetme. Telefonda Capacitor Filesystem + Share eklentileri,
// tarayıcıda Web Share API ya da indirme bağlantısı kullanılır.
import { encodeWav } from './dsp/wav.js';
import { toast } from './ui/dom.js';
import { isNative, plugin } from './native.js';

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function shareBlob(blob, filename, title = 'Duraksız') {
  if (isNative()) {
    const fs = plugin('Filesystem'), share = plugin('Share');
    const data = toBase64(await blob.arrayBuffer());
    const res = await fs.writeFile({ path: filename, data, directory: 'CACHE' });
    await share.share({ title, url: res.uri, dialogTitle: 'Paylaş veya kaydet' });
    return;
  }
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast(`${filename} indirildi`);
}

export const shareAudio = (data, sr, filename) =>
  shareBlob(new Blob([encodeWav(data, sr)], { type: 'audio/wav' }), filename);

export const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};
