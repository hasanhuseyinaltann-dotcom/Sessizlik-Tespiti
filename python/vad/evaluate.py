"""Başarım ölçütleri (Hafta 4).

Sistem çıktısı, elle etiketlenmiş referans ile çerçeve bazında karşılaştırılır.
Pozitif sınıf = "konuşma".
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np

from .postprocess import segments_to_labels


@dataclass
class Scores:
    tp: int
    fp: int
    fn: int
    tn: int
    accuracy: float
    precision: float
    recall: float
    f1: float

    def to_dict(self) -> dict:
        return asdict(self)


def confusion(ref: np.ndarray, hyp: np.ndarray) -> tuple[int, int, int, int]:
    ref = np.asarray(ref).astype(bool)
    hyp = np.asarray(hyp).astype(bool)
    n = min(len(ref), len(hyp))
    ref, hyp = ref[:n], hyp[:n]
    tp = int(np.sum(ref & hyp))
    fp = int(np.sum(~ref & hyp))
    fn = int(np.sum(ref & ~hyp))
    tn = int(np.sum(~ref & ~hyp))
    return tp, fp, fn, tn


def scores_from_counts(tp: int, fp: int, fn: int, tn: int) -> Scores:
    total = tp + fp + fn + tn
    acc = (tp + tn) / total if total else 0.0
    prec = tp / (tp + fp) if tp + fp else 0.0
    rec = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
    return Scores(tp, fp, fn, tn, acc, prec, rec, f1)


def evaluate(ref_segments, hyp_segments, duration: float, hop_s: float = 0.01) -> Scores:
    n = int(np.ceil(duration / hop_s))
    ref = segments_to_labels(ref_segments, n, hop_s)
    hyp = segments_to_labels(hyp_segments, n, hop_s)
    return scores_from_counts(*confusion(ref, hyp))
