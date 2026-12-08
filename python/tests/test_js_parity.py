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
