"""Komut satırı arayüzü.

Örnekler::

    python -m vad kayit.wav                       # bölütleri yazdır
    python -m vad kayit.wav --plot sonuc.png      # dalga formu grafiği
    python -m vad kayit.wav --trim kirpilmis.wav  # sessizlikleri sil
    python -m vad kayit.wav --ref kayit_etiket.txt  # elle etiketle karşılaştır
"""
from __future__ import annotations

import argparse
import json

from .audio_io import load_audio, save_wav
from .classifier import VADConfig, detect
from .evaluate import evaluate
from .labels import read_labels, write_labels
from .trim import trim_silence


def main(argv=None):
    p = argparse.ArgumentParser(prog="vad", description="Konuşma / sessizlik tespiti")
    p.add_argument("audio")
    p.add_argument("--fixed", action="store_true", help="adaptif yerine sabit eşik kullan")
    p.add_argument("--threshold", type=float, default=-40.0, help="sabit eşik (dBFS)")
    p.add_argument("--margin", type=float, default=12.0, help="adaptif eşik payının üst sınırı (dB)")
    p.add_argument("--frame-ms", type=float, default=25.0)
    p.add_argument("--min-silence-ms", type=float, default=200.0)
    p.add_argument("--no-filter", action="store_true")
    p.add_argument("--no-post", action="store_true")
    p.add_argument("--ref", help="Audacity etiket dosyası (referans)")
    p.add_argument("--labels", help="sonuçları Audacity etiketi olarak yaz")
    p.add_argument("--plot", help="grafiği bu PNG dosyasına kaydet")
    p.add_argument("--trim", help="sessizliği silinmiş kaydı bu WAV dosyasına yaz")
    p.add_argument("--keep-pause-ms", type=float, default=200.0)
    p.add_argument("--json", action="store_true")
    a = p.parse_args(argv)

    cfg = VADConfig(adaptive=not a.fixed, energy_threshold_db=a.threshold, margin_db=a.margin,
                    frame_ms=a.frame_ms, min_silence_ms=a.min_silence_ms,
                    bandpass=not a.no_filter, postprocess=not a.no_post)
    x, sr = load_audio(a.audio)
    res = detect(x, sr, cfg)
    if a.trim:
        # kırpma için sözü kesmeyen ayarlar (sınır uzatma + sonda daha fazla pay)
        from dataclasses import replace
        tcfg = VADConfig.for_trimming(**{k: v for k, v in cfg.to_dict().items()
                                         if k not in ("min_silence_ms", "pad_ms", "post_pad_ms", "extend_back_ms",
                                                      "extend_fwd_ms", "extend_margin_db")})
        if a.min_silence_ms != 200.0:
            tcfg = replace(tcfg, min_silence_ms=a.min_silence_ms)
        trim_segments = detect(x, sr, tcfg).segments
    else:
        trim_segments = res.segments
    out = {"dosya": a.audio, "sure_s": round(res.duration, 3),
           "konusma_s": round(res.speech_duration, 3), "konusma_orani": round(res.speech_ratio, 3),
           "esikler": {k: (round(v, 2) if isinstance(v, float) else v) for k, v in res.thresholds.items()},
           "bolutler": [{"baslangic": s, "bitis": e} for s, e in res.segments]}
    if a.ref:
        ref = read_labels(a.ref)
        out["basarim"] = {k: (round(v, 4) if isinstance(v, float) else v)
                          for k, v in evaluate(ref, res.segments, res.duration).to_dict().items()}
    if a.labels:
        write_labels(a.labels, res.segments)
    if a.plot:
        from .visualize import plot_result
        plot_result(x, sr, res, read_labels(a.ref) if a.ref else None, a.audio, a.plot)
    if a.trim:
        tr = trim_silence(x, sr, trim_segments, a.keep_pause_ms)
        save_wav(a.trim, tr.audio, sr)
        out["kirpma"] = {"yeni_sure_s": round(tr.new_duration, 3),
                         "kazanilan_s": round(tr.saved_seconds, 3),
                         "kazanc_orani": round(tr.saved_ratio, 3)}
    if a.json:
        print(json.dumps(out, ensure_ascii=False, indent=2))
    else:
        print(f"{a.audio}: {out['sure_s']} s, konuşma {out['konusma_s']} s (%{100 * out['konusma_orani']:.0f})")
        for i, b in enumerate(out["bolutler"], 1):
            print(f"  {i:3d}. {b['baslangic']:8.3f} s  ->  {b['bitis']:8.3f} s")
        if "basarim" in out:
            s = out["basarim"]
            print(f"  Doğruluk {s['accuracy']:.3f}  Kesinlik {s['precision']:.3f}  "
                  f"Duyarlılık {s['recall']:.3f}  F1 {s['f1']:.3f}")
        if "kirpma" in out:
            k = out["kirpma"]
            print(f"  Kırpılmış kayıt: {k['yeni_sure_s']} s (kazanç {k['kazanilan_s']} s, %{100 * k['kazanc_orani']:.0f})")


if __name__ == "__main__":
    main()
