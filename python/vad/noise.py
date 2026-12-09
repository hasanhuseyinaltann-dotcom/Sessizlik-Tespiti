"""Gürültü ekleme (Hafta 6) — farklı SNR seviyelerinde test için."""
from __future__ import annotations

import numpy as np


def white_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    return rng.standard_normal(n).astype(np.float32)


def pink_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    """1/f gürültü (frekans alanında şekillendirme)."""
    spec = np.fft.rfft(rng.standard_normal(n))
    f = np.arange(len(spec), dtype=np.float64)
    f[0] = 1.0
    y = np.fft.irfft(spec / np.sqrt(f), n)
    return (y / np.std(y)).astype(np.float32)


def hum_noise(n: int, sr: int, rng: np.random.Generator, f0: float = 50.0) -> np.ndarray:
    """Şebeke uğultusu + harmonikleri + hafif beyaz gürültü (bant geçiren filtrenin etkisini görmek için)."""
    t = np.arange(n) / sr
    y = sum(np.sin(2 * np.pi * f0 * k * t + rng.uniform(0, 6.28)) / k for k in (1, 2, 3))
    y = y + 0.05 * rng.standard_normal(n)
    return (y / np.std(y)).astype(np.float32)


def add_noise(clean: np.ndarray, noise: np.ndarray, snr_db: float, speech_mask=None) -> np.ndarray:
    """Gürültüyü, konuşma gücüne göre istenen SNR'de ekler.

    ``speech_mask`` verilirse sinyal gücü yalnızca konuşma örneklerinden hesaplanır
    (sessizlikler SNR'yi yapay olarak düşürmesin diye).
    """
    sig = clean[speech_mask] if speech_mask is not None and np.any(speech_mask) else clean
    p_sig = float(np.mean(sig.astype(np.float64) ** 2))
    p_noise = float(np.mean(noise.astype(np.float64) ** 2))
    k = np.sqrt(p_sig / (p_noise * 10 ** (snr_db / 10)))
    y = clean + k * noise[: len(clean)]
    m = float(np.max(np.abs(y)))
    return (y / m * 0.95 if m > 0.95 else y).astype(np.float32)


def babble_noise(n: int, sources: list, rng: np.random.Generator, talkers: int = 6) -> np.ndarray:
    """Kalabalık uğultusu: başka konuşmacıların kayıtları rastgele kaydırılıp üst üste eklenir."""
    y = np.zeros(n, dtype=np.float64)
    for _ in range(talkers):
        s = sources[int(rng.integers(len(sources)))]
        s = np.tile(s, int(np.ceil(n / len(s))) + 1)
        off = int(rng.integers(len(s) - n))
        y += s[off:off + n] / (np.std(s) + 1e-9)
    return (y / (np.std(y) + 1e-9)).astype(np.float32)


def varying_noise(n: int, sr: int, rng: np.random.Generator, swing_db: float = 18.0) -> np.ndarray:
    """Şiddeti zamanla değişen pembe gürültü (yaklaşan/uzaklaşan trafik gibi)."""
    base = pink_noise(n, rng)
    t = np.arange(n) / sr
    rate = rng.uniform(0.08, 0.15)
    env_db = swing_db / 2 * np.sin(2 * np.pi * rate * t + rng.uniform(0, 6.28))
    y = base * 10 ** (env_db / 20)
    return (y / np.std(y)).astype(np.float32)
