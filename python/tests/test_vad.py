import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vad import features as F  # noqa: E402
from vad import postprocess as P  # noqa: E402
from vad.classifier import VADConfig, detect  # noqa: E402
from vad.evaluate import evaluate, scores_from_counts  # noqa: E402
from vad.trim import trim_silence  # noqa: E402

SR = 16000


def tone_with_gaps(rng=None):
    """0.5 s sessizlik + 0.6 s ses + 0.8 s sessizlik + 0.4 s ses + 0.5 s sessizlik."""
    rng = rng or np.random.default_rng(0)
    t = lambda d: np.arange(int(SR * d)) / SR  # noqa: E731
    sil = lambda d: 1e-4 * rng.standard_normal(int(SR * d))  # noqa: E731
    voiced = lambda d: 0.4 * np.sin(2 * np.pi * 220 * t(d)) * (1 + 0.3 * np.sin(2 * np.pi * 4 * t(d)))  # noqa: E731
    x = np.concatenate([sil(0.5), voiced(0.6), sil(0.8), voiced(0.4), sil(0.5)]).astype(np.float32)
    return x, [(0.5, 1.1), (1.9, 2.3)]


def test_frame_count_and_center():
    x = np.arange(1000, dtype=np.float32)
    fr = F.frame_signal(x, 400, 160)
    assert fr.shape == (1 + (1000 + 400 - 400) // 160, 400)
    assert fr[0, 200] == 0  # ilk çerçevenin merkezi 0. örnek


def test_rms_and_zcr():
    fr = np.array([[1, -1, 1, -1], [0.5, 0.5, 0.5, 0.5]], dtype=np.float32)
    assert np.allclose(F.short_time_energy(fr), [1.0, 0.5])
    assert np.allclose(F.zero_crossing_rate(fr), [0.75, 0.0])


def test_postprocess_merges_and_drops():
    lab = np.array([0, 1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0], dtype=np.int8)
    segs = P.postprocess(lab, 0.01, 0.16, min_silence_ms=15, min_speech_ms=20, pad_ms=0)
    assert segs == [(0.01, 0.06)]  # 10 ms boşluk birleşti, tek çerçevelik bölüt atıldı


def test_detect_finds_two_segments():
    x, ref = tone_with_gaps()
    res = detect(x, SR, VADConfig(pad_ms=0))
    assert len(res.segments) == 2
    for (s, e), (rs, re_) in zip(res.segments, ref):
        assert abs(s - rs) < 0.05 and abs(e - re_) < 0.05
    sc = evaluate(ref, res.segments, res.duration)
    assert sc.f1 > 0.95


def test_fixed_threshold_mode():
    x, ref = tone_with_gaps()
    res = detect(x, SR, VADConfig(adaptive=False, energy_threshold_db=-30))
    assert len(res.segments) == 2


def test_fricative_caught_by_zcr():
    rng = np.random.default_rng(1)
    t = np.arange(int(SR * 0.4)) / SR
    vowel = 0.4 * np.sin(2 * np.pi * 180 * t)
    hp = np.diff(rng.standard_normal(int(SR * 0.15) + 1))  # yüksek frekanslı "sss"
    fric = 0.001 * hp / np.std(hp)
    sil = 1e-4 * rng.standard_normal(int(SR * 0.5))
    x = np.concatenate([sil, fric, vowel, sil]).astype(np.float32)
    with_zcr = detect(x, SR, VADConfig(pad_ms=0, min_silence_ms=0))
    without = detect(x, SR, VADConfig(pad_ms=0, min_silence_ms=0, use_zcr=False))
    assert with_zcr.segments[0][0] < without.segments[0][0] - 0.05


def test_trim_removes_silence():
    x, _ = tone_with_gaps()
    res = detect(x, SR, VADConfig(pad_ms=0))
    tr = trim_silence(x, SR, res.segments, keep_pause_ms=0)
    assert abs(tr.new_duration - 1.0) < 0.1
    assert tr.saved_ratio > 0.5


def test_scores():
    s = scores_from_counts(8, 2, 2, 8)
    assert abs(s.precision - 0.8) < 1e-9 and abs(s.recall - 0.8) < 1e-9 and abs(s.accuracy - 0.8) < 1e-9
