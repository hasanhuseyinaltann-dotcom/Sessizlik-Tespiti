"""Son işleme (Hafta 5).

Çerçeve düzeyindeki ham kararlar kısa duraksamalar nedeniyle parçalı olabilir. Bu
modül:

1. çerçeve etiketlerini (başlangıç, bitiş) saniye cinsinden bölütlere çevirir,
2. ``min_silence_ms`` altındaki sessizlikleri komşu konuşma bölütleriyle birleştirir,
3. ``min_speech_ms`` altındaki konuşma bölütlerini (tık, nefes, çarpma sesi) atar,
4. her bölütün başına/sonuna ``pad_ms`` kadar pay ekler; böylece kelime başı ve
   sonundaki zayıf sesler kesilmez.
"""
from __future__ import annotations

import numpy as np

Segment = tuple[float, float]


def labels_to_segments(labels: np.ndarray, hop_s: float) -> list[Segment]:
    """Ardışık 1 değerli çerçeveleri (başlangıç, bitiş) zaman çiftlerine çevirir."""
    segs: list[Segment] = []
    start = None
    for i, v in enumerate(labels):
        if v and start is None:
            start = i
        elif not v and start is not None:
            segs.append((start * hop_s, i * hop_s))
            start = None
    if start is not None:
        segs.append((start * hop_s, len(labels) * hop_s))
    return segs


def merge_close(segs: list[Segment], min_gap_s: float) -> list[Segment]:
    """Aradaki sessizlik ``min_gap_s``'den kısaysa iki bölütü birleştirir."""
    out: list[Segment] = []
    for s, e in segs:
        if out and s - out[-1][1] < min_gap_s:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out


def drop_short(segs: list[Segment], min_len_s: float) -> list[Segment]:
    return [(s, e) for s, e in segs if e - s >= min_len_s]


def pad_segments(segs: list[Segment], pad_s: float, duration: float) -> list[Segment]:
    padded = [(max(0.0, s - pad_s), min(duration, e + pad_s)) for s, e in segs]
    return merge_close(padded, 0.0)


def postprocess(labels: np.ndarray, hop_s: float, duration: float,
                min_silence_ms: float = 200, min_speech_ms: float = 80,
                pad_ms: float = 60) -> list[Segment]:
    segs = labels_to_segments(labels, hop_s)
    segs = merge_close(segs, min_silence_ms / 1000.0)
    segs = drop_short(segs, min_speech_ms / 1000.0)
    segs = pad_segments(segs, pad_ms / 1000.0, duration)
    return [(round(s, 4), round(e, 4)) for s, e in segs]


def segments_to_labels(segs: list[Segment], n_frames: int, hop_s: float) -> np.ndarray:
    """Bölütleri tekrar çerçeve etiketine çevirir (çerçeve merkezi bölüt içindeyse 1)."""
    t = np.arange(n_frames) * hop_s
    lab = np.zeros(n_frames, dtype=np.int8)
    for s, e in segs:
        lab[(t >= s) & (t < e)] = 1
    return lab
