"""Ses dosyası okuma / yazma yardımcıları.

librosa kuruluysa okuma ve yeniden örnekleme librosa ile yapılır (MP3 vb. formatlar
için gereklidir). librosa yoksa WAV dosyaları scipy ile okunur, böylece testler ve
deneyler ek bağımlılık olmadan da çalışır.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly

try:  # librosa isteğe bağlı
    import librosa  # type: ignore
except Exception:  # pragma: no cover - ortamda yoksa
    librosa = None


def _to_float(x: np.ndarray) -> np.ndarray:
    if np.issubdtype(x.dtype, np.integer):
        info = np.iinfo(x.dtype)
        x = x.astype(np.float32) / max(abs(info.min), info.max)
    return x.astype(np.float32)


def resample(x: np.ndarray, sr_in: int, sr_out: int) -> np.ndarray:
    if sr_in == sr_out:
        return x
    if librosa is not None:
        return librosa.resample(x, orig_sr=sr_in, target_sr=sr_out).astype(np.float32)
    g = np.gcd(sr_in, sr_out)
    return resample_poly(x, sr_out // g, sr_in // g).astype(np.float32)


def load_audio(path: str | Path, sr: int | None = None) -> tuple[np.ndarray, int]:
    """Ses dosyasını mono float32 dizi olarak okur. ``sr`` verilirse yeniden örnekler."""
    path = Path(path)
    if librosa is not None:
        x, sr_out = librosa.load(str(path), sr=sr, mono=True)
        return x.astype(np.float32), int(sr_out)
    if path.suffix.lower() != ".wav":
        raise RuntimeError("WAV dışı formatlar için librosa kurulmalıdır: pip install librosa")
    sr_in, x = wavfile.read(str(path))
    x = _to_float(x)
    if x.ndim > 1:
        x = x.mean(axis=1)
    if sr is not None and sr != sr_in:
        x = resample(x, sr_in, sr)
        sr_in = sr
    return x, int(sr_in)


def save_wav(path: str | Path, x: np.ndarray, sr: int) -> None:
    """16 bit PCM WAV olarak kaydeder."""
    y = np.clip(np.asarray(x, dtype=np.float32), -1.0, 1.0)
    wavfile.write(str(path), sr, (y * 32767).astype(np.int16))
