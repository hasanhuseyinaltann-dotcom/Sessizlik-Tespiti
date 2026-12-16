"""Enerji + ZCR tabanlı Ses Etkinliği Tespiti (VAD).

Karar kuralı (Hafta 3'te sabit eşikle başladı, Hafta 6'da adaptif hale getirildi):

* ``E_dB > T_yüksek``                         -> kesin konuşma (güçlü çerçeve)
* ``E_dB > T_düşük`` ve güçlü bir çerçeveye bitişik -> konuşma (çift eşik / histerezis)
* ``E_dB > T_taban`` ve ``ZCR > Z_eşik`` ve bölüt kenarında -> konuşma
  (enerjisi düşük "s, ş, f" gibi sürtünmeli ünsüzlerin yakalanması)

Adaptif modda eşikler her kayıt için yeniden hesaplanır: gürültü tabanı, çerçeve
enerjilerinin alt yüzdeliği ile tahmin edilir ve eşik bunun ``margin`` kadar üstüne
konur (Lamel vd., 1981; Rabiner & Sambur, 1975 yaklaşımı).
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field

import numpy as np

from . import denoise as D
from . import features as F
from . import postprocess as P
from . import preprocess as pre


@dataclass
class VADConfig:
    frame_ms: float = 25.0
    hop_ms: float = 10.0
    # eşikleme
    adaptive: bool = True
    energy_threshold_db: float = -40.0   # sabit modda T_yüksek (dBFS)
    margin_db: float = 12.0              # adaptif: gürültü tabanı + margin (üst sınır)
    margin_ratio: float = 0.2            # margin = min(margin_db, oran * dinamik aralık)
    min_margin_db: float = 3.0
    low_ratio: float = 0.3               # T_düşük = taban + margin*low_ratio
    noise_percentile: float = 10.0
    peak_range_db: float = 40.0          # eşik, tepe değerin en fazla bu kadar altında olabilir
    zcr_threshold_hz: float = 2500.0     # saniyedeki sıfır geçişi (örnekleme hızından bağımsız)
    zcr_extend_ms: float = 200.0         # ZCR ile kenar genişletme sınırı
    use_zcr: bool = True
    # gürültülü ortam modu: "otomatik" | "kapali" | "acik"
    noise_mode: str = "otomatik"
    robust_switch_ratio: float = 0.6     # klasik yöntem kaydın bu kadarından fazlasını konuşma derse geç
    robust_threshold: float = 0.65       # konuşma olasılığı eşiği (düşük eşik = bu - 0.2)
    # ön işleme
    bandpass: bool = True
    # son işleme
    postprocess: bool = True
    min_silence_ms: float = 200.0
    min_speech_ms: float = 80.0
    pad_ms: float = 30.0                 # baştaki pay
    post_pad_ms: float | None = None     # sondaki pay (boşsa pad_ms)
    extend_back_ms: float = 0.0          # sınırı gürültü tabanına kadar geriye uzatma sınırı
    extend_fwd_ms: float = 0.0           # ... ileriye uzatma sınırı
    extend_margin_db: float = 4.0

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def for_trimming(cls, **kw) -> "VADConfig":
        """Sessizlik kırpma için ayarlar: söz yarıda kesilmesin diye sınırlar gürültü tabanına
        kadar uzatılır, sona daha fazla pay bırakılır ve kısa duraksamalara dokunulmaz."""
        base = dict(min_silence_ms=400.0, pad_ms=80.0, post_pad_ms=150.0, extend_back_ms=250.0,
                    extend_fwd_ms=350.0, extend_margin_db=4.0)
        base.update(kw)
        return cls(**base)


@dataclass
class VADResult:
    sr: int
    duration: float
    hop_s: float
    times: np.ndarray
    energy_db: np.ndarray
    zcr: np.ndarray
    raw_labels: np.ndarray
    labels: np.ndarray
    segments: list
    thresholds: dict = field(default_factory=dict)

    @property
    def speech_duration(self) -> float:
        return float(sum(e - s for s, e in self.segments))

    @property
    def speech_ratio(self) -> float:
        return self.speech_duration / self.duration if self.duration else 0.0


def _runs(mask: np.ndarray):
    """True olan ardışık blokların [başlangıç, bitiş) indekslerini üretir."""
    m = np.concatenate(([0], mask.astype(np.int8), [0]))
    d = np.diff(m)
    return zip(np.where(d == 1)[0], np.where(d == -1)[0])


def compute_thresholds(e_db: np.ndarray, zcr_hz: np.ndarray, cfg: VADConfig) -> dict:
    if cfg.adaptive:
        floor = float(np.percentile(e_db, cfg.noise_percentile))
        peak = float(np.percentile(e_db, 99))
        # gürültü arttıkça (dinamik aralık daraldıkça) pay da küçülür
        margin = float(np.clip(cfg.margin_ratio * (peak - floor), cfg.min_margin_db, cfg.margin_db))
        t_high = max(floor + margin, peak - cfg.peak_range_db)
        t_low = max(floor + margin * cfg.low_ratio, peak - cfg.peak_range_db - 6)
        noise_mask = e_db <= floor + 3
        if np.count_nonzero(noise_mask) >= 5:
            z_noise = zcr_hz[noise_mask]
            z_th = max(cfg.zcr_threshold_hz, float(np.mean(z_noise) + 2 * np.std(z_noise)))
        else:
            z_th = cfg.zcr_threshold_hz
    else:
        floor = float(np.percentile(e_db, cfg.noise_percentile))
        t_high = cfg.energy_threshold_db
        t_low = cfg.energy_threshold_db - 6
        z_th = cfg.zcr_threshold_hz
    return {"noise_floor_db": floor, "t_high_db": t_high, "t_low_db": t_low,
            "t_zcr_floor_db": floor + 3.0, "zcr_threshold_hz": z_th}


def classify_frames(e_db: np.ndarray, zcr_hz: np.ndarray, th: dict, cfg: VADConfig,
                    hop_s: float) -> np.ndarray:
    strong = e_db > th["t_high_db"]
    weak = e_db > th["t_low_db"]
    labels = np.zeros(len(e_db), dtype=np.int8)
    # çift eşik: zayıf bölgelerden en az bir güçlü çerçeve içerenler konuşmadır
    for a, b in _runs(weak):
        if strong[a:b].any():
            labels[a:b] = 1
    if cfg.use_zcr:
        fric = (zcr_hz > th["zcr_threshold_hz"]) & (e_db > th["t_zcr_floor_db"])
        max_ext = int(round(cfg.zcr_extend_ms / 1000.0 / hop_s))
        for a, b in list(_runs(labels.astype(bool))):
            i = a - 1
            while i >= 0 and a - i <= max_ext and fric[i] and not labels[i]:
                labels[i] = 1
                i -= 1
            j = b
            while j < len(labels) and j - b < max_ext and fric[j] and not labels[j]:
                labels[j] = 1
                j += 1
        # tek başına duran, yeterince uzun sürtünmeli bölgeler ("şşş", "sss")
        min_fric = int(round(0.06 / hop_s))
        for a, b in _runs(fric & (e_db > th["t_low_db"])):
            if b - a >= min_fric:
                labels[a:b] = 1
    return labels


def classify_probability(prob: np.ndarray, threshold: float) -> np.ndarray:
    """Olasılık için çift eşik: düşük eşiği aşan bölgeler, içinde yüksek eşiği aşan an varsa konuşma."""
    strong, weak = prob > threshold, prob > threshold - 0.2
    labels = np.zeros(len(prob), dtype=np.int8)
    for a, b in _runs(weak):
        if strong[a:b].any():
            labels[a:b] = 1
    return labels


def _segments(raw: np.ndarray, hop_s: float, duration: float, cfg: VADConfig, e_db=None) -> list:
    if cfg.postprocess:
        return P.postprocess(raw, hop_s, duration, cfg.min_silence_ms, cfg.min_speech_ms, cfg.pad_ms,
                             e_db=e_db, extend_back_ms=cfg.extend_back_ms, extend_fwd_ms=cfg.extend_fwd_ms,
                             extend_margin_db=cfg.extend_margin_db, post_pad_ms=cfg.post_pad_ms)
    return [(round(s, 4), round(min(e, duration), 4)) for s, e in P.labels_to_segments(raw, hop_s)]


def detect(x: np.ndarray, sr: int, cfg: VADConfig | None = None) -> VADResult:
    """Ses sinyalinde konuşma bölütlerini tespit eder."""
    cfg = cfg or VADConfig()
    x = pre.remove_dc(np.asarray(x, dtype=np.float32))
    if cfg.bandpass and len(x) > 64:
        x = pre.bandpass(x, sr)
    flen = F.ms_to_samples(cfg.frame_ms, sr)
    hop = F.ms_to_samples(cfg.hop_ms, sr)
    frames = F.frame_signal(x, flen, hop)
    e_db = F.to_db(F.short_time_energy(frames))
    zcr = F.zero_crossing_rate(frames)
    zcr_hz = zcr * sr
    hop_s = hop / sr
    duration = len(x) / sr
    th = compute_thresholds(e_db, zcr_hz, cfg)
    raw = classify_frames(e_db, zcr_hz, th, cfg, hop_s)
    segs = _segments(raw, hop_s, duration, cfg, e_db)
    th["yontem"] = "klasik"
    if cfg.noise_mode != "kapali":
        # geçiş kararı kullanıcının kırpma ayarlarından bağımsız, sabit bir son işlemeyle verilir
        ref_segs = P.postprocess(raw, hop_s, duration, 200, 80, 30)
        ratio = sum(e - s for s, e in ref_segs) / duration if duration else 0.0
        # Gürültü konuşmayla aynı seviyeye çıktığında klasik eşik kaydın neredeyse tamamını
        # konuşma sayar; o zaman enerji + bant SNR + periyodikliği birleştiren model devreye girer.
        if cfg.noise_mode == "acik" or ratio > cfg.robust_switch_ratio:
            prob = D.speech_probability(D.robust_features(x, sr, cfg.frame_ms, cfg.hop_ms))
            raw = classify_probability(prob, cfg.robust_threshold)
            segs = _segments(raw, hop_s, duration, cfg, e_db)
            th["yontem"] = "gurultulu"
    labels = P.segments_to_labels(segs, len(e_db), hop_s)
    return VADResult(sr=sr, duration=duration, hop_s=hop_s, times=F.frame_times(len(e_db), hop, sr),
                     energy_db=e_db, zcr=zcr, raw_labels=raw, labels=labels, segments=segs,
                     thresholds=th)
