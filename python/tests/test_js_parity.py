"""Mobil uygulamadaki JavaScript VAD'ın Python sürümüyle aynı sonucu verdiğini doğrular."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from vad.audio_io import load_audio  # noqa: E402
from vad.classifier import VADConfig, detect  # noqa: E402
from vad.evaluate import evaluate  # noqa: E402

DATA = sorted((ROOT / "python" / "data" / "test_set").glob("*.wav"))[:6]
pytestmark = pytest.mark.skipif(shutil.which("node") is None or not DATA, reason="node veya veri yok")


def run_js(path, opts):
    out = subprocess.run(["node", str(ROOT / "mobile" / "scripts" / "vad_cli.mjs"), str(path), json.dumps(opts)],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@pytest.mark.parametrize("wav", DATA, ids=lambda p: p.stem)
def test_features_and_segments_identical_without_filter(wav):
    x, sr = load_audio(wav)
    py = detect(x, sr, VADConfig(bandpass=False))
    js = run_js(wav, {"bandpass": False})
    n = len(js["energyDb"])
    assert np.allclose(py.energy_db[:n], js["energyDb"], atol=1e-3)
    assert np.allclose(py.zcr[:n], js["zcr"], atol=1e-9)
    assert [tuple(s) for s in js["segments"]] == [tuple(s) for s in py.segments]


@pytest.mark.parametrize("wav", DATA, ids=lambda p: p.stem)
def test_segments_agree_with_filter(wav):
    x, sr = load_audio(wav)
    py = detect(x, sr, VADConfig())
    js = run_js(wav, {})
    agreement = evaluate(py.segments, [tuple(s) for s in js["segments"]], py.duration)
    assert agreement.f1 > 0.98


def _noisy_wav(tmp_path, wav, kind, sr_out=None):
    """Test kaydına zor gürültü ekleyip (istenirse 48 kHz'e çevirip) geçici WAV olarak yazar."""
    sys.path.insert(0, str(ROOT / "python" / "experiments"))
    from run_experiments import load_set, make_noisy  # noqa: E402
    from vad.audio_io import resample, save_wav  # noqa: E402
    items = load_set(wav.parent)
    it = next(i for i in items if i["name"] == wav.stem)
    x = make_noisy(it, items, kind, 5, seed=7)
    sr = it["sr"]
    if sr_out:
        x, sr = resample(x, sr, sr_out), sr_out
    path = tmp_path / f"{wav.stem}_{kind}_{sr}.wav"
    save_wav(path, x, sr)
    return path


@pytest.mark.parametrize("kind,sr_out", [("degisken", None), ("kalabalik", None), ("degisken", 48000)])
def test_noisy_mode_agrees(tmp_path, kind, sr_out):
    path = _noisy_wav(tmp_path, DATA[0], kind, sr_out)
    x, sr = load_audio(path)
    for opts, cfg in (({"noiseMode": "acik", "bandpass": False}, VADConfig(noise_mode="acik", bandpass=False)),
                      ({}, VADConfig())):
        py = detect(x, sr, cfg)
        js = run_js(path, opts)
        assert js["thresholds"]["yontem"] == py.thresholds["yontem"]
        agreement = evaluate(py.segments, [tuple(s) for s in js["segments"]], py.duration)
        assert agreement.f1 > 0.97, (opts, agreement.f1)


@pytest.mark.parametrize("wav", DATA[:3], ids=lambda p: p.stem)
def test_trimming_preset_agrees(wav):
    """Kırpıcının sınır uzatmalı ayarları iki sürümde aynı bölütleri verir."""
    x, sr = load_audio(wav)
    py = detect(x, sr, VADConfig.for_trimming(bandpass=False))
    js = run_js(wav, {"bandpass": False, "minSilenceMs": 400, "padMs": 80, "postPadMs": 150,
                      "extendBackMs": 250, "extendFwdMs": 350, "extendMarginDb": 4})
    assert [tuple(s) for s in js["segments"]] == [tuple(s) for s in py.segments]
