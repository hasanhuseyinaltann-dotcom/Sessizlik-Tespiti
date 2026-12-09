"""Gürültülü ortamlar için spektral analiz (Hafta 10+ geliştirmesi).

Enerji eşiği, gürültü konuşmayla aynı seviyeye çıktığında ya da kayıt boyunca
değiştiğinde (trafik geçişi, kalabalık, klima açılıp kapanması) yetersiz kalır.
Bu modül sinyali frekans bantlarına ayırıp her bantta gürültüyü zaman içinde
izler:

* ``stft`` / ``istft``           : kısa zamanlı Fourier dönüşümü ve tersi
* ``noise_psd``                  : minimum istatistik (Martin, 2001) ile her bant için
                                   zamanla değişen gürültü gücü tahmini
* ``band_snr_db``                : konuşma bandındaki (300-3400 Hz) çerçeve SNR'si
* ``spectral_subtract``          : spektral çıkarma ile gürültü azaltma (Boll, 1979)

VAD kararı artık "enerji gürültü tabanının ne kadar üstünde" değil, "her frekansta
gürültünün ne kadar üstünde" sorusuna göre verilir; böylece geniş bantlı gürültü
konuşmayı maskelese de konuşmanın yoğun olduğu bantlar öne çıkar.
"""
from __future__ import annotations

import numpy as np
from scipy.ndimage import minimum_filter1d, uniform_filter1d


def _nfft(frame_len: int) -> int:
    n = 1
    while n < frame_len:
        n <<= 1
    return n


def stft(x: np.ndarray, frame_len: int, hop: int) -> np.ndarray:
    """Hann pencereli, merkezlenmiş STFT; (çerçeve, frekans) boyutlu karmaşık dizi.

    Çerçeveleme ``features.frame_signal`` ile aynıdır; i. çerçevenin merkezi i*hop.
    """
    pad = frame_len // 2
    xp = np.pad(np.asarray(x, dtype=np.float64), (pad, pad))
    if len(xp) < frame_len:
        xp = np.pad(xp, (0, frame_len - len(xp)))
    n = 1 + (len(xp) - frame_len) // hop
    idx = np.arange(frame_len)[None, :] + hop * np.arange(n)[:, None]
    win = np.hanning(frame_len + 2)[1:-1]
    return np.fft.rfft(xp[idx] * win, _nfft(frame_len), axis=1)


def istft(spec: np.ndarray, frame_len: int, hop: int, length: int) -> np.ndarray:
    """Ağırlıklı örtüşmeli toplama ile STFT'nin tersi."""
    win = np.hanning(frame_len + 2)[1:-1]
    frames = np.fft.irfft(spec, _nfft(spec.shape[1] * 2 - 2), axis=1)[:, :frame_len] * win
    pad = frame_len // 2
    out = np.zeros(hop * (len(frames) - 1) + frame_len)
    norm = np.zeros_like(out)
    for i, f in enumerate(frames):
        out[i * hop:i * hop + frame_len] += f
        norm[i * hop:i * hop + frame_len] += win ** 2
    out = out / np.maximum(norm, 1e-8)
    return out[pad:pad + length].astype(np.float32)


def noise_psd(power: np.ndarray, hop_s: float, window_s: float = 1.5, alpha: float = 0.8,
              bias: float = 1.8) -> np.ndarray:
    """Minimum istatistik ile her bant için gürültü gücü.

    Güç önce zamanda yumuşatılır; ``window_s`` saniyelik kayan penceredeki en küçük
    değer, o anki gürültü düzeyi kabul edilir. Konuşma kelime aralarında kesintiye
    uğradığı için pencere içinde her zaman gürültünün tek başına olduğu bir an
    bulunur. Minimum, ortalamanın altında kaldığından ``bias`` ile düzeltilir.
    """
    sm = np.empty_like(power)
    acc = power[0]
    for t in range(len(power)):
        acc = alpha * acc + (1 - alpha) * power[t]
        sm[t] = acc
    d = max(3, int(round(window_s / hop_s)))
    mins = minimum_filter1d(sm, size=d, axis=0, mode="nearest")
    # pencere kenarlarındaki basamakları yumuşat
    mins = uniform_filter1d(mins, size=max(3, d // 4), axis=0, mode="nearest")
    return np.maximum(mins * bias, 1e-12)


def band_slice(sr: int, nfft: int, lo: float = 300.0, hi: float = 3400.0) -> slice:
    f = np.arange(nfft // 2 + 1) * sr / nfft
    idx = np.where((f >= lo) & (f <= min(hi, 0.48 * sr)))[0]
    return slice(int(idx[0]), int(idx[-1]) + 1)


def band_snr_db(power: np.ndarray, noise: np.ndarray, band: slice) -> np.ndarray:
    """Konuşma bandındaki ortalama a posteriori SNR (dB), çerçeve başına.

    Bantların her biri için güç/gürültü oranı alınır, 1'in altı kırpılır ve
    ortalaması dB'ye çevrilir (Sohn vd., 1999'daki olabilirlik oranının basit hâli).
    """
    ratio = np.maximum(power[:, band] / noise[:, band], 1.0)
    return 10 * np.log10(np.mean(ratio, axis=1))


def spectral_subtract(spec: np.ndarray, noise: np.ndarray, over: float = 2.0,
                      floor: float = 0.08) -> np.ndarray:
    """Spektral çıkarma: |X|^2'den gürültü gücü çıkarılır, faz korunur."""
    power = np.abs(spec) ** 2
    gain = np.sqrt(np.maximum(1 - over * noise / np.maximum(power, 1e-12), floor ** 2))
    # "müzikal gürültü"yü azaltmak için kazancı zamanda yumuşat
    gain = uniform_filter1d(gain, size=3, axis=0, mode="nearest")
    return spec * gain


# ---------------------------------------------------------------- gürültüye dayanıklı karar
# Lojistik regresyon ağırlıkları: experiments/train_robust.py ile geliştirme kümesindeki
# 12 kaydın 8 farklı gürültü koşuluyla eğitildi (test kümesi kullanılmadı).
# Öznitelik sırası: enerji, yumuşatılmış enerji, bant SNR, yumuşatılmış bant SNR,
# periyodiklik, yumuşatılmış periyodiklik, sabit terim.
ROBUST_WEIGHTS = (0.516, 2.52, 0.164, 0.623, 0.012, 1.845, -0.797)
SMOOTH_FRAMES = 15  # 150 ms


ANALYSIS_SR = 16000  # yüksek örnekleme hızlarında analiz 16 kHz'de yapılır (bellek ve hız için)


def _decimate(x: np.ndarray, sr: int) -> tuple[np.ndarray, int]:
    """Doğrusal ara değerlemeyle 16 kHz'e indirir (girdi zaten 7 kHz'de süzülmüştür).

    Mobil uygulamadaki spectral.js ile aynı yöntem; iki sürüm aynı sonucu verir.
    """
    if sr <= ANALYSIS_SR:
        return x, sr
    ratio = sr / ANALYSIS_SR
    n = int(len(x) // ratio)
    p = np.arange(n) * ratio
    k = np.floor(p).astype(int)
    f = p - k
    xn = np.append(x, x[-1:])
    return (xn[k] + (xn[k + 1] - xn[k]) * f).astype(np.float32), ANALYSIS_SR


def robust_features(xb: np.ndarray, sr: int, frame_ms: float = 25.0, hop_ms: float = 10.0) -> np.ndarray:
    """Her çerçeve için 6 öznitelik; kayda göre normalize edilmiş (medyan / yüzdelik aralığı).

    ``xb`` bant geçiren filtreden geçmiş sinyaldir. Normalizasyon sayesinde model,
    mikrofonun ve gürültünün mutlak seviyesinden bağımsız çalışır.
    """
    xb, sr = _decimate(np.asarray(xb, dtype=np.float32), sr)
    frame_len = max(1, int(round(frame_ms * sr / 1000)))
    hop = max(1, int(round(hop_ms * sr / 1000)))
    nfft = _nfft(frame_len)
    power = np.abs(stft(xb, frame_len, hop)) ** 2
    band = band_slice(sr, nfft)
    noise = noise_psd(power[:, band], hop / sr)
    pb = power[:, band]
    e = 10 * np.log10(pb.mean(axis=1) + 1e-12)
    snr = 10 * np.log10(np.mean(np.maximum(pb / noise, 1.0), axis=1))
    # periyodiklik: güç spektrumunun ters dönüşümü = otokorelasyon; 80-400 Hz perde aralığı
    r = np.fft.irfft(power, nfft, axis=1)
    lo, hi = int(sr / 400), int(sr / 80)
    per = np.clip(r[:, lo:hi].max(axis=1) / (r[:, 0] + 1e-12), 0, 1)
    sm = lambda v: uniform_filter1d(v, SMOOTH_FRAMES, mode="nearest")  # noqa: E731
    es = 10 * np.log10(sm(10 ** (e / 10)))
    raw = np.stack([e, es, snr, sm(snr), per, sm(per)], axis=1)
    med = np.median(raw, axis=0)
    spread = np.percentile(raw, 90, axis=0) - np.percentile(raw, 10, axis=0) + 1e-6
    return (raw - med) / spread


def speech_probability(features: np.ndarray, weights=ROBUST_WEIGHTS) -> np.ndarray:
    w = np.asarray(weights)
    return 1.0 / (1.0 + np.exp(-(features @ w[:-1] + w[-1])))


def denoise(x: np.ndarray, sr: int, frame_ms: float = 25.0, hop_ms: float = 10.0) -> np.ndarray:
    """Kayıttaki durağan ve yavaş değişen gürültüyü azaltır (kırpılmış çıktı için)."""
    flen = max(1, int(round(frame_ms * sr / 1000)))
    hop = max(1, int(round(hop_ms * sr / 1000)))
    spec = stft(x, flen, hop)
    n = noise_psd(np.abs(spec) ** 2, hop / sr)
    return istft(spectral_subtract(spec, n), flen, hop, len(x))
