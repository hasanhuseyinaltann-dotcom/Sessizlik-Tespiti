"""Hafta 4-6 deneyleri: parametre taramaları, gürültü testleri, ablasyon.

Test kümesi iki parçaya ayrılır: ilk 12 kayıt parametre seçimi (geliştirme),
kalan 24 kayıt raporlanan sonuçlar (test) için kullanılır.

    python experiments/run_experiments.py data/test_set results
"""
from __future__ import annotations

import json
import sys
from dataclasses import replace
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vad import noise as N  # noqa: E402
from vad.audio_io import load_audio  # noqa: E402
from vad.classifier import VADConfig, detect  # noqa: E402
from vad.evaluate import confusion, scores_from_counts  # noqa: E402
from vad.labels import read_labels  # noqa: E402
from vad.postprocess import segments_to_labels  # noqa: E402
from vad.trim import trim_silence  # noqa: E402
from vad.visualize import plot_confusion, plot_result  # noqa: E402

HOP = 0.01
BLUE, ORANGE, GRAY, GREEN = "#2F5BFF", "#F28C28", "#6B7280", "#12A150"
plt.rcParams.update({"axes.spines.top": False, "axes.spines.right": False, "font.size": 9})


def load_set(folder: Path):
    items = []
    for wav in sorted(folder.glob("*.wav")):
        x, sr = load_audio(wav)
        items.append({"name": wav.stem, "x": x, "sr": sr, "ref": read_labels(wav.with_suffix(".txt"))})
    return items


def speech_mask(it):
    n = int(np.ceil(len(it["x"]) / it["sr"] / HOP))
    return np.repeat(segments_to_labels(it["ref"], n, HOP), int(it["sr"] * HOP))[: len(it["x"])].astype(bool)


def make_noisy(it, all_items, kind, snr, seed):
    """Kayda istenen türde ve SNR'de gürültü ekler. kind=None ise kaydı olduğu gibi verir."""
    x, sr = it["x"], it["sr"]
    if not kind:
        return x
    rng = np.random.default_rng(seed)
    if kind == "beyaz":
        nz = N.white_noise(len(x), rng)
    elif kind == "pembe":
        nz = N.pink_noise(len(x), rng)
    elif kind == "ugultu":
        nz = N.hum_noise(len(x), sr, rng)
    elif kind == "degisken":
        nz = N.varying_noise(len(x), sr, rng)
    elif kind == "kalabalik":
        speaker = it["name"].split("_")[-1]
        others = [o["x"] for o in all_items if o["name"].split("_")[-1] != speaker]
        nz = N.babble_noise(len(x), others, rng)
    else:
        raise ValueError(kind)
    return N.add_noise(x, nz, snr, speech_mask(it))


ALL_ITEMS: list = []


def run(items, cfg: VADConfig, noise_kind=None, snr=None, seed=0):
    tp = fp = fn = tn = 0
    for k, it in enumerate(items):
        sr = it["sr"]
        x = make_noisy(it, ALL_ITEMS or items, noise_kind, snr, seed + k)
        res = detect(x, sr, cfg)
        nfr = int(np.ceil(len(x) / sr / HOP))
        c = confusion(segments_to_labels(it["ref"], nfr, HOP), segments_to_labels(res.segments, nfr, HOP))
        tp, fp, fn, tn = tp + c[0], fp + c[1], fn + c[2], tn + c[3]
    return scores_from_counts(tp, fp, fn, tn)


def row(sc, **kw):
    d = {k: round(v, 4) if isinstance(v, float) else v for k, v in sc.to_dict().items()}
    return {**kw, **d}


def main(data: Path, out: Path):
    out.mkdir(parents=True, exist_ok=True)
    items = load_set(data)
    ALL_ITEMS[:] = items
    dev, test = items[:12], items[12:]
    print(f"{len(items)} kayıt (geliştirme {len(dev)}, test {len(test)})")
    base = VADConfig()  # gürültülü ortam modu otomatik
    classic = replace(base, noise_mode="kapali")
    fixed = replace(classic, adaptive=False, bandpass=False)
    summary = {}

    # --- Hafta 4: sabit eşik taraması (son işleme yok) --------------------------------
    rows = []
    for th in range(-60, -19, 5):
        sc = run(dev, replace(fixed, energy_threshold_db=th, postprocess=False))
        rows.append(row(sc, esik_db=th))
    df = pd.DataFrame(rows)
    df.to_csv(out / "h4_esik_taramasi.csv", index=False)
    fig, ax = plt.subplots(figsize=(5.6, 3.2))
    for col, c, lab in [("precision", BLUE, "Kesinlik"), ("recall", ORANGE, "Duyarlılık"), ("f1", GREEN, "F1")]:
        ax.plot(df.esik_db, df[col], "o-", color=c, label=lab, ms=4)
    ax.set_xlabel("Enerji eşiği (dBFS)")
    ax.set_ylabel("Skor")
    ax.set_ylim(0, 1.02)
    ax.legend(frameon=False)
    ax.set_title("Sabit enerji eşiğinin etkisi (son işleme yok)", loc="left", fontsize=10)
    fig.tight_layout()
    fig.savefig(out / "h4_esik_taramasi.png", dpi=160)
    plt.close(fig)
    best_th = int(df.loc[df.f1.idxmax(), "esik_db"])
    summary["h4_en_iyi_sabit_esik_db"] = best_th

    # çerçeve uzunluğu
    rows = []
    for fm in (10, 20, 25, 30, 50):
        sc = run(dev, replace(fixed, energy_threshold_db=best_th, frame_ms=fm, postprocess=False))
        rows.append(row(sc, cerceve_ms=fm))
    pd.DataFrame(rows).to_csv(out / "h4_cerceve_uzunlugu.csv", index=False)

    # ZCR ablasyonu
    rows = []
    for use in (False, True):
        sc = run(dev, replace(fixed, energy_threshold_db=best_th, use_zcr=use, postprocess=False))
        rows.append(row(sc, zcr_kullanimi=use))
    pd.DataFrame(rows).to_csv(out / "h4_zcr_ablasyon.csv", index=False)

    # --- Hafta 5: son işleme ------------------------------------------------------------
    rows = []
    fx = replace(fixed, energy_threshold_db=best_th)
    sc = run(dev, replace(fx, postprocess=False))
    rows.append(row(sc, ayar="son işleme yok", min_sessizlik_ms=0, pay_ms=0))
    for ms in (100, 200, 300, 500):
        for pad in (0, 30, 60):
            sc = run(dev, replace(fx, min_silence_ms=ms, pad_ms=pad))
            rows.append(row(sc, ayar="son işleme", min_sessizlik_ms=ms, pay_ms=pad))
    pd.DataFrame(rows).to_csv(out / "h5_son_isleme.csv", index=False)

    # bölüt sayısı karşılaştırması (parçalanma)
    frag = []
    for it in dev:
        r0 = detect(it["x"], it["sr"], replace(fx, postprocess=False))
        r1 = detect(it["x"], it["sr"], fx)
        frag.append({"kayit": it["name"], "referans": len(it["ref"]),
                     "son_isleme_yok": len(r0.segments), "son_isleme_var": len(r1.segments)})
    fdf = pd.DataFrame(frag)
    fdf.to_csv(out / "h5_bolut_sayilari.csv", index=False)
    summary["h5_bolut_sayisi"] = {k: int(fdf[k].sum()) for k in ("referans", "son_isleme_yok", "son_isleme_var")}

    # --- Hafta 6: gürültü testleri: sabit vs adaptif, filtre --------------------------------
    configs = {
        "Sabit eşik": fx,
        "Adaptif eşik": replace(classic, bandpass=False),
        "Adaptif + filtre": classic,
    }
    rows = []
    for name, cfg in configs.items():
        rows.append(row(run(test, cfg), gurultu="temiz", snr_db="temiz", yontem=name))
    for kind in ("beyaz", "pembe", "ugultu"):
        for snr in (20, 10, 5, 0):
            for name, cfg in configs.items():
                rows.append(row(run(test, cfg, kind, snr), gurultu=kind, snr_db=snr, yontem=name))
    ndf = pd.DataFrame(rows)
    ndf.to_csv(out / "h6_gurultu_testleri.csv", index=False)

    fig, axes = plt.subplots(1, 3, figsize=(10.5, 3.1), sharey=True)
    colors = {"Sabit eşik": GRAY, "Adaptif eşik": ORANGE, "Adaptif + filtre": BLUE}
    xs = ["temiz", 20, 10, 5, 0]
    for ax, kind, title in zip(axes, ("beyaz", "pembe", "ugultu"), ("Beyaz gürültü", "Pembe gürültü", "Şebeke uğultusu")):
        for name in configs:
            ys = []
            for s in xs:
                g = "temiz" if s == "temiz" else kind
                sel = ndf[(ndf.yontem == name) & (ndf.gurultu == g) & (ndf.snr_db.astype(str) == str(s))]
                ys.append(float(sel.f1.iloc[0]))
            ax.plot(range(len(xs)), ys, "o-", ms=4, color=colors[name], label=name)
        ax.set_xticks(range(len(xs)), ["Temiz", "20", "10", "5", "0"])
        ax.set_xlabel("SNR (dB)")
        ax.set_title(title, loc="left", fontsize=10)
        ax.set_ylim(0, 1.02)
    axes[0].set_ylabel("F1 skoru")
    axes[0].legend(frameon=False, fontsize=8, loc="lower left")
    fig.tight_layout()
    fig.savefig(out / "h6_gurultu_f1.png", dpi=160)
    plt.close(fig)

    # --- Gürültülü ortam modu: zor gürültüler (kalabalık, şiddeti değişen) -----------------
    rows = []
    hard = [("temiz", None)] + [(k, s) for k in ("beyaz", "pembe", "ugultu", "degisken", "kalabalik") for s in (10, 5, 0)]
    methods = {"Klasik (adaptif + filtre)": classic, "Yalnızca yeni model": replace(base, noise_mode="acik"),
               "Otomatik geçiş (son sistem)": base}
    for kind, snr in hard:
        for name, cfg in methods.items():
            sc = run(test, cfg, None if kind == "temiz" else kind, snr, seed=1000)
            rows.append(row(sc, gurultu=kind, snr_db="temiz" if snr is None else snr, yontem=name))
    gdf = pd.DataFrame(rows)
    gdf.to_csv(out / "h10_gurultulu_ortam.csv", index=False)
    fig, axes = plt.subplots(1, 3, figsize=(10.5, 3.1), sharey=True)
    colors = {"Klasik (adaptif + filtre)": GRAY, "Yalnızca yeni model": ORANGE, "Otomatik geçiş (son sistem)": BLUE}
    for ax, kind, title in zip(axes, ("degisken", "kalabalik", "beyaz"),
                               ("Şiddeti değişen gürültü", "Kalabalık uğultusu", "Beyaz gürültü")):
        for name in methods:
            ys = [float(gdf[(gdf.yontem == name) & (gdf.gurultu == "temiz")].f1.iloc[0])]
            ys += [float(gdf[(gdf.yontem == name) & (gdf.gurultu == kind) & (gdf.snr_db.astype(str) == str(s))].f1.iloc[0])
                   for s in (10, 5, 0)]
            ax.plot(range(4), ys, "o-", ms=4, color=colors[name], label=name)
        ax.set_xticks(range(4), ["Temiz", "10", "5", "0"])
        ax.set_xlabel("SNR (dB)")
        ax.set_title(title, loc="left", fontsize=10)
        ax.set_ylim(0, 1.02)
    axes[0].set_ylabel("F1 skoru")
    axes[0].legend(frameon=False, fontsize=7.5, loc="lower left")
    fig.tight_layout()
    fig.savefig(out / "h10_gurultulu_ortam.png", dpi=160)
    plt.close(fig)
    summary["gurultulu_ortam_f1"] = {f"{k}{'' if s is None else ' ' + str(s) + ' dB'}": {
        name: round(float(gdf[(gdf.yontem == name) & (gdf.gurultu == k) & (gdf.snr_db.astype(str) == ("temiz" if s is None else str(s)))].f1.iloc[0]), 3)
        for name in methods} for k, s in hard}

    # --- Final: test kümesinde son sistem + kırpma kazancı ----------------------------------
    final = run(test, base)
    summary["final_test"] = row(final)
    summary["final_sabit_esik_test"] = row(run(test, fx))
    plot_confusion(final, out / "final_karmasiklik_matrisi.png", "Karmaşıklık matrisi (test kümesi)")
    saved = []
    for it in test:
        r = detect(it["x"], it["sr"], base)
        tr = trim_silence(it["x"], it["sr"], r.segments, keep_pause_ms=120)
        saved.append({"kayit": it["name"], "orijinal_s": round(tr.original_duration, 2),
                      "kirpilmis_s": round(tr.new_duration, 2), "kazanc_orani": round(tr.saved_ratio, 3)})
    sdf = pd.DataFrame(saved)
    sdf.to_csv(out / "final_kirpma_kazanci.csv", index=False)
    summary["final_kirpma"] = {"toplam_orijinal_s": round(sdf.orijinal_s.sum(), 1),
                               "toplam_kirpilmis_s": round(sdf.kirpilmis_s.sum(), 1),
                               "ortalama_kazanc": round(float(sdf.kazanc_orani.mean()), 3)}

    # örnek görseller
    it = test[0]
    rng = np.random.default_rng(1)
    plot_result(it["x"], it["sr"], detect(it["x"], it["sr"], base), it["ref"],
                "Temiz kayıt — adaptif eşik + filtre + son işleme", out / "ornek_temiz.png")
    xn = N.add_noise(it["x"], N.white_noise(len(it["x"]), rng), 5, speech_mask(it))
    plot_result(xn, it["sr"], detect(xn, it["sr"], fx), it["ref"],
                "SNR 5 dB beyaz gürültü — sabit eşik", out / "ornek_gurultu_sabit.png")
    plot_result(xn, it["sr"], detect(xn, it["sr"], base), it["ref"],
                "SNR 5 dB beyaz gürültü — adaptif eşik + filtre", out / "ornek_gurultu_adaptif.png")
    r0 = detect(it["x"], it["sr"], replace(fx, postprocess=False))
    plot_result(it["x"], it["sr"], r0, it["ref"], "Son işleme öncesi (ham çerçeve kararları)",
                out / "ornek_son_isleme_oncesi.png", show_features=False)
    plot_result(it["x"], it["sr"], detect(it["x"], it["sr"], fx), it["ref"],
                "Son işleme sonrası (kısa sessizlik birleştirme + pay)", out / "ornek_son_isleme_sonrasi.png",
                show_features=False)

    (out / "ozet.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
