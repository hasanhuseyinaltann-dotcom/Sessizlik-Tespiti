"""Çerçeveleme ve kısa zamanlı öznitelikler (Hafta 2-3).

* ``frame_signal``  : sinyali örtüşen çerçevelere böler (librosa ``center=True`` ile aynı mantık)
* ``short_time_energy`` : her çerçevenin RMS enerjisi
* ``zero_crossing_rate`` : her çerçevedeki sıfır geçişlerinin oranı

Hesaplamalar NumPy ile açıkça yazılmıştır; böylece mobil uygulamadaki JavaScript
sürümüyle birebir aynı sonuçlar üretilir (bkz. ``tests/test_js_parity.py``).
"""
from __future__ import annotations

import numpy as np


def ms_to_samples(ms: float, sr: int) -> int:
    return max(1, int(round(ms * sr / 1000.0)))


def frame_signal(x: np.ndarray, frame_len: int, hop: int, center: bool = True) -> np.ndarray:
    """Sinyali (n_frames, frame_len) boyutlu bir matrise böler.

    ``center=True`` iken sinyalin başına ve sonuna frame_len//2 sıfır eklenir; böylece
    i. çerçevenin merkezi i*hop örneğine denk gelir.
    """
    x = np.asarray(x, dtype=np.float32)
    if center:
        pad = frame_len // 2
        x = np.pad(x, (pad, pad), mode="constant")
    if len(x) < frame_len:
        x = np.pad(x, (0, frame_len - len(x)))
    n_frames = 1 + (len(x) - frame_len) // hop
    idx = np.arange(frame_len)[None, :] + hop * np.arange(n_frames)[:, None]
    return x[idx]


def short_time_energy(frames: np.ndarray) -> np.ndarray:
    """Çerçeve başına RMS enerji: sqrt(mean(x^2))."""
    return np.sqrt(np.mean(frames.astype(np.float64) ** 2, axis=1))


def zero_crossing_rate(frames: np.ndarray) -> np.ndarray:
    """Çerçeve başına sıfır geçiş oranı (0-1 arası).

    Ardışık iki örneğin işaretinin değiştiği noktaların sayısı, çerçeve uzunluğuna
    bölünür. Tam sıfır değerleri pozitif kabul edilir.
    """
    signs = frames >= 0
    crossings = np.sum(signs[:, 1:] != signs[:, :-1], axis=1)
    return crossings / frames.shape[1]


def to_db(e: np.ndarray, eps: float = 1e-10) -> np.ndarray:
    """RMS değerini dBFS'e çevirir."""
    return 20.0 * np.log10(np.maximum(e, eps))


def frame_times(n_frames: int, hop: int, sr: int) -> np.ndarray:
    """Her çerçevenin merkez zamanı (saniye)."""
    return np.arange(n_frames) * hop / sr
