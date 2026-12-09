"""Gürültülü ortam modelinin (lojistik regresyon) eğitimi.

Yalnızca geliştirme kümesi (ilk 12 kayıt) kullanılır. Her kayda 8 farklı gürültü
koşulu eklenir; her 10 ms'lik çerçeve için 6 öznitelik (vad/denoise.py) çıkarılır ve
konuşma/sessizlik etiketiyle bir lojistik regresyon modeli eğitilir. Sınıflar
dengelenir (konuşma çerçeveleri daha az olduğu için). Çıkan ağırlıklar
vad/denoise.py içindeki ROBUST_WEIGHTS'e ve mobil uygulamadaki vad.js'e yazılır.

    python experiments/train_robust.py data/test_set
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from run_experiments import HOP, load_set, make_noisy  # noqa: E402
from vad import denoise as D  # noqa: E402
from vad import preprocess as pre  # noqa: E402
from vad.postprocess import segments_to_labels  # noqa: E402

TRAIN_CONDITIONS = [(None, None), ("beyaz", 10), ("beyaz", 0), ("pembe", 5), ("ugultu", 5),
                    ("degisken", 5), ("degisken", 0), ("kalabalik", 5)]


def main(data: Path):
    items = load_set(data)
    dev = items[:12]
    X, Y = [], []
    for kind, snr in TRAIN_CONDITIONS:
        for k, it in enumerate(dev):
            x = make_noisy(it, items, kind, snr, seed=50 + k)
            sr = it["sr"]
            xb = pre.bandpass(pre.remove_dc(x), sr)
            f = D.robust_features(xb, sr)
            X.append(f)
            Y.append(segments_to_labels(it["ref"], len(f), HOP))
    X = np.concatenate(X)
    Y = np.concatenate(Y).astype(float)
    Xb = np.c_[X, np.ones(len(X))]
    w = np.zeros(Xb.shape[1])
    pos = Y.mean()
    cw = np.where(Y == 1, 0.5 / pos, 0.5 / (1 - pos))
    for _ in range(3000):
        p = 1 / (1 + np.exp(-Xb @ w))
        g = Xb.T @ ((p - Y) * cw) / len(Y) + 1e-3 * np.r_[w[:-1], 0]
        w -= 0.5 * g
    print(f"{len(Y)} çerçeve, konuşma oranı {pos:.2f}")
    print("ROBUST_WEIGHTS =", tuple(round(float(v), 3) for v in w))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
