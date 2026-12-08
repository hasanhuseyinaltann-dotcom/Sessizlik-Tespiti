// İkinci dereceden IIR filtreler (RBJ Audio EQ Cookbook) ve yardımcılar.

export function biquad(type, f, sr, q = Math.SQRT1_2, gainDb = 0) {
  const w0 = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lowpass':
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'highpass':
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'bandpass':
      b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'peaking': {
      const A = Math.pow(10, gainDb / 40);
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
      break;
    }
    default:
      throw new Error('Bilinmeyen filtre: ' + type);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** Filtreyi yerinde uygular (Direct Form II Transposed). */
export function applyBiquad(x, c, out = x) {
  let z1 = 0, z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = c.b0 * v + z1;
    z1 = c.b1 * v - c.a1 * y + z2;
    z2 = c.b2 * v - c.a2 * y;
    out[i] = y;
  }
  return out;
}

export function filterChain(x, coeffs) {
  const y = Float32Array.from(x);
  for (const c of coeffs) applyBiquad(y, c);
  return y;
}

/** 4. dereceden Butterworth = Q değerleri 0.5412 ve 1.3066 olan iki biquad. */
const BW4 = [0.5411961, 1.3065630];

/** Sıfır fazlı (ileri-geri) konuşma bandı filtresi — Python'daki sosfiltfilt karşılığı. */
export function speechBandpass(x, sr, low = 100, high = 7000) {
  const hi = Math.min(high, 0.45 * sr);
  const chain = [
    ...BW4.map((q) => biquad('highpass', low, sr, q)),
    ...BW4.map((q) => biquad('lowpass', hi, sr, q)),
  ];
  const y = filterChain(x, chain);
  y.reverse();
  for (const c of chain) applyBiquad(y, c);
  y.reverse();
  return y;
}
