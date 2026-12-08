"""Ön işleme ve filtreleme (Hafta 2 ve Hafta 6).

Gürültülü kayıtlarda konuşma bandı dışındaki enerjinin (uğultu, şebeke gürültüsü,
yüksek frekanslı hışırtı) eşiklemeyi bozmaması için bant geçiren filtre uygulanır.
"""
from __future__ import annotations

import numpy as np
from scipy.signal import butter, sosfiltfilt


def remove_dc(x: np.ndarray) -> np.ndarray:
    return (x - np.mean(x)).astype(np.float32)


def normalize_peak(x: np.ndarray, peak: float = 0.95) -> np.ndarray:
    m = float(np.max(np.abs(x))) if len(x) else 0.0
    return (x * (peak / m)).astype(np.float32) if m > 0 else x


def bandpass(x: np.ndarray, sr: int, low_hz: float = 100.0, high_hz: float = 7000.0,
             order: int = 4) -> np.ndarray:
    """Konuşma bandı için Butterworth bant geçiren filtre (sıfır fazlı)."""
    nyq = sr / 2.0
    high = min(high_hz, 0.95 * nyq)
    sos = butter(order, [low_hz / nyq, high / nyq], btype="band", output="sos")
    return sosfiltfilt(sos, x).astype(np.float32)


def pre_emphasis(x: np.ndarray, coef: float = 0.97) -> np.ndarray:
    """y[n] = x[n] - a*x[n-1]; yüksek frekanslı ünsüzleri belirginleştirir."""
    return np.append(x[:1], x[1:] - coef * x[:-1]).astype(np.float32)
