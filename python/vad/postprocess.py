"""Son işleme (Hafta 5).

Çerçeve düzeyindeki ham kararlar kısa duraksamalar nedeniyle parçalı olabilir. Bu
modül:

1. çerçeve etiketlerini (başlangıç, bitiş) saniye cinsinden bölütlere çevirir,
2. ``min_silence_ms`` altındaki sessizlikleri komşu konuşma bölütleriyle birleştirir,
3. ``min_speech_ms`` altındaki konuşma bölütlerini (tık, nefes, çarpma sesi) atar,
4. bölüt sınırlarını, enerji o andaki gürültü tabanına inene kadar geriye ve ileriye
   genişletir (kelime başındaki "h, f, s" ve kelime sonundaki sönümlenme eşiğin altında
   kaldığı için ilk karar onları keser),
5. her bölütün başına/sonuna pay ekler (son tarafta daha fazla; sesler yavaş söner).
"""
from __future__ import annotations

import numpy as np
from scipy.ndimage import minimum_filter1d, uniform_filter1d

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


def local_floor(e_db: np.ndarray, hop_s: float, window_s: float = 1.5) -> np.ndarray:
    """Çerçeve enerjisinin zamanla değişen gürültü tabanı (kayan pencerede en küçük değer)."""
    d = max(3, int(round(window_s / hop_s)))
    return uniform_filter1d(minimum_filter1d(e_db, size=d, mode="nearest"), size=max(3, d // 4), mode="nearest")


def extend_boundaries(segs: list[Segment], e_db: np.ndarray, hop_s: float, back_s: float, fwd_s: float,
                      margin_db: float) -> list[Segment]:
    """Bölüt başını geriye, sonunu ileriye; enerji gürültü tabanı + margin_db'nin üstünde kaldıkça uzatır."""
    floor = local_floor(e_db, hop_s)
    loud = e_db > floor + margin_db
    n = len(e_db)
    out = []
    for s, e in segs:
        a, b = int(round(s / hop_s)), min(n, int(round(e / hop_s)))
        lim_a, lim_b = max(0, a - int(round(back_s / hop_s))), min(n, b + int(round(fwd_s / hop_s)))
        while a > lim_a and loud[a - 1]:
            a -= 1
        while b < lim_b and loud[b]:
            b += 1
        out.append((a * hop_s, b * hop_s))
    return out


def postprocess(labels: np.ndarray, hop_s: float, duration: float,
                min_silence_ms: float = 200, min_speech_ms: float = 80,
                pad_ms: float = 60, e_db: np.ndarray | None = None, extend_back_ms: float = 0,
                extend_fwd_ms: float = 0, extend_margin_db: float = 4.0,
                post_pad_ms: float | None = None) -> list[Segment]:
    segs = labels_to_segments(labels, hop_s)
    segs = merge_close(segs, min_silence_ms / 1000.0)
    segs = drop_short(segs, min_speech_ms / 1000.0)
    if e_db is not None and (extend_back_ms or extend_fwd_ms):
        segs = extend_boundaries(segs, e_db, hop_s, extend_back_ms / 1000.0, extend_fwd_ms / 1000.0,
                                 extend_margin_db)
    pre, post = pad_ms / 1000.0, (pad_ms if post_pad_ms is None else post_pad_ms) / 1000.0
    segs = merge_close([(max(0.0, s - pre), min(duration, e + post)) for s, e in segs], 0.0)
    return [(round(s, 4), round(e, 4)) for s, e in segs]


def segments_to_labels(segs: list[Segment], n_frames: int, hop_s: float) -> np.ndarray:
    """Bölütleri tekrar çerçeve etiketine çevirir (çerçeve merkezi bölüt içindeyse 1)."""
    t = np.arange(n_frames) * hop_s
    lab = np.zeros(n_frames, dtype=np.int8)
    for s, e in segs:
        lab[(t >= s) & (t < e)] = 1
    return lab
