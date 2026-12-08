"""Sessizlik kırpma (Hafta 7).

Tespit edilen konuşma bölütleri art arda eklenerek sessiz kısımlar kayıttan çıkarılır.
Kesim noktalarında "tık" sesi oluşmaması için kısa çapraz geçiş (crossfade)
uygulanır; istenirse bölütler arasında doğal bir duraksama payı bırakılır.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass
class TrimResult:
    audio: np.ndarray
    sr: int
    original_duration: float
    new_duration: float

    @property
    def saved_seconds(self) -> float:
        return self.original_duration - self.new_duration

    @property
    def saved_ratio(self) -> float:
        return self.saved_seconds / self.original_duration if self.original_duration else 0.0


def trim_silence(x: np.ndarray, sr: int, segments, keep_pause_ms: float = 120.0,
                 fade_ms: float = 8.0) -> TrimResult:
    x = np.asarray(x, dtype=np.float32)
    fade = max(1, int(sr * fade_ms / 1000))
    pause = np.zeros(int(sr * keep_pause_ms / 1000), dtype=np.float32)
    ramp_in = np.linspace(0.0, 1.0, fade, dtype=np.float32)
    parts = []
    for k, (s, e) in enumerate(segments):
        a, b = int(round(s * sr)), int(round(e * sr))
        seg = x[a:b].copy()
        if len(seg) == 0:
            continue
        n = min(fade, len(seg) // 2)
        if n > 0:
            ramp = ramp_in if n == fade else np.linspace(0.0, 1.0, n, dtype=np.float32)
            seg[:n] *= ramp
            seg[-n:] *= ramp[::-1]
        if k > 0 and len(pause):
            parts.append(pause)
        parts.append(seg)
    y = np.concatenate(parts) if parts else np.zeros(0, dtype=np.float32)
    return TrimResult(audio=y, sr=sr, original_duration=len(x) / sr, new_duration=len(y) / sr)
