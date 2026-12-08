// İki tarayıcıyla uçtan uca görüşme testi (Playwright gerekir).
// Kullanım: npm run signal & (cd www && python3 -m http.server 8766) & node tests/call-e2e.cjs
const { chromium } = require('playwright');
const URL = 'http://localhost:8766/index.html?signal=' + encodeURIComponent('ws://localhost:9000/peerjs') + '#call';
const domFreq = (p) => p.evaluate(() => {
  const a = window.__duraksizCall?.remote(); if (!a) return null;
  const f = new Float32Array(a.frequencyBinCount); a.getFloatFrequencyData(f);
  let best = 0; for (let i = 3; i < f.length; i++) if (f[i] > f[best]) best = i;
  let s = 0; const t = new Float32Array(a.fftSize); a.getFloatTimeDomainData(t); for (const v of t) s += v * v;
  return { hz: Math.round(best * a.context.sampleRate / a.fftSize), rms: +Math.sqrt(s / t.length).toFixed(4) };
});
const median = async (p, n = 40) => { const xs = []; for (let i = 0; i < n; i++) { const r = await domFreq(p); if (r && r.rms > 0.01) xs.push(r); await p.waitForTimeout(100); } xs.sort((a, b) => a.hz - b.hz); return xs.length ? { ...xs[xs.length >> 1], ornek: xs.length } : { hz: 0, rms: 0, ornek: 0 }; };
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const mk = async () => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['microphone'] });
    const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text())); p.errs = errs; return p; };
  const A = await mk(), B = await mk();
  await A.goto(URL); await B.goto(URL);
  await A.fill('#name', 'Hasan'); await B.fill('#name', 'Veli');
  await A.click('#voices [data-id="normal"]');
  
  await A.click('#create');
  await A.waitForSelector('.room-code', { timeout: 15000 });
  const code = (await A.textContent('.room-code')).replace(/\D/g, '');
  console.log('oda kodu:', code);
  
  await B.fill('#code', code); await B.click('#join');
  await Promise.all([A.waitForSelector('#timer', { timeout: 30000 }), B.waitForSelector('#timer', { timeout: 30000 })]);
  await B.waitForTimeout(2500);
  console.log('B ekranında karşı taraf:', await B.textContent('#peer-name'), '|', await B.textContent('#peer-voice'));
  const f0 = await median(B); console.log('B duyduğu (A normal):', f0);
  const back = await median(A); console.log('A duyduğu (B normal):', back);
  await A.click('#live-voices [data-id="tavsan"]');
  await B.waitForTimeout(2000);
  const f1 = await median(B); console.log('B duyduğu (A tavşan):', f1, 'oran', (f1.hz / f0.hz).toFixed(3), 'beklenen 1.587');
  console.log('B ekranında:', await B.textContent('#peer-voice'));
  await A.click('#live-voices [data-id="dev"]'); await B.waitForTimeout(2000);
  const f2 = await median(B); console.log('B duyduğu (A dev):', f2, 'oran', (f2.hz / f0.hz).toFixed(3), 'beklenen 0.707');
  await A.click('#live-voices [data-id="robot"]'); await B.waitForTimeout(1500);
  console.log('B duyduğu (A robot):', await median(B));
  await A.waitForTimeout(500);
  
  await A.click('#hangup');
  await B.waitForSelector('text=Görüşme bitti', { timeout: 8000 });
  console.log('B:', (await B.textContent('.panel p')).trim());
  
  console.log('hatalar A:', JSON.stringify(A.errs), 'B:', JSON.stringify(B.errs));
  await b.close();
})().catch(e => { console.error('TEST HATASI', e.message); process.exit(1); });
