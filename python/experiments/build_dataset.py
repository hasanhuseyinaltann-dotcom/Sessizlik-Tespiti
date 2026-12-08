"""Etiketli test kümesi oluşturur.

Kendi kayıtlarımıza ek olarak tekrarlanabilir ve daha geniş bir test yapabilmek
için açık kaynaklı Free Spoken Digit Dataset (FSDD; 6 konuşmacı, 3000 kayıt, 8 kHz)
kullanılır. Her test kaydında rastgele seçilmiş 8-14 kelime, 0.15-1.5 s arası
rastgele duraksamalarla art arda eklenir. Kelimelerin sınırları bilindiği için
referans etiketleri kesindir ve Audacity etiket biçiminde kaydedilir.

Kullanım::

    git clone https://github.com/Jakobovski/free-spoken-digit-dataset fsdd
    python experiments/build_dataset.py fsdd/recordings data/test_set
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vad.audio_io import load_audio, save_wav  # noqa: E402
from vad.labels import write_labels  # noqa: E402

SR = 8000


def active_bounds(x: np.ndarray, rel_db: float = -45.0) -> tuple[int, int]:
    """Kelime kaydının içindeki gerçek konuşma sınırları (tepe değerin rel_db altı)."""
    hop = 80
    n = len(x) // hop
    if n == 0:
        return 0, len(x)
    e = np.sqrt(np.mean(x[: n * hop].reshape(n, hop) ** 2, axis=1))
    db = 20 * np.log10(np.maximum(e, 1e-10))
    on = np.where(db > db.max() + rel_db)[0]
    return int(on[0] * hop), int(min(len(x), (on[-1] + 1) * hop))


def build(src: Path, out: Path, n_rec: int = 36, seed: int = 7) -> None:
    rng = np.random.default_rng(seed)
    files = sorted(src.glob("*.wav"))
    speakers = sorted({f.name.split("_")[1] for f in files})
    out.mkdir(parents=True, exist_ok=True)
    for r in range(n_rec):
        spk = speakers[r % len(speakers)]
        pool = [f for f in files if f.name.split("_")[1] == spk]
        n_words = int(rng.integers(8, 15))
        chosen = rng.choice(len(pool), n_words, replace=False)
        parts = [np.zeros(int(SR * rng.uniform(0.4, 1.2)), np.float32)]
        segs = []
        t = len(parts[0])
        for k, idx in enumerate(chosen):
            w, _ = load_audio(pool[idx], SR)
            a, b = active_bounds(w)
            w = w[a:b] * (10 ** (rng.uniform(-8, 2) / 20))
            segs.append((t / SR, (t + len(w)) / SR))
            parts.append(w.astype(np.float32))
            t += len(w)
            gap = rng.uniform(0.15, 1.5) if k < n_words - 1 else rng.uniform(0.4, 1.2)
            parts.append(np.zeros(int(SR * gap), np.float32))
            t += len(parts[-1])
        x = np.concatenate(parts)
        x = x + 10 ** (-62 / 20) * rng.standard_normal(len(x)).astype(np.float32)  # mikrofon tabanı
        name = f"kayit_{r + 1:02d}_{spk}"
        save_wav(out / f"{name}.wav", x, SR)
        write_labels(out / f"{name}.txt", segs)
    print(f"{n_rec} kayıt oluşturuldu -> {out}")


if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(sys.argv[2]))
