"""Görselleştirme (Hafta 4).

Dalga formu üzerinde konuşma bölütleri renkli bantlarla gösterilir; alt grafiklerde
enerji ve sıfır geçiş oranı eşikleriyle birlikte çizilir.
"""
from __future__ import annotations

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from matplotlib.patches import Patch  # noqa: E402

SPEECH = "#2F5BFF"
REF = "#F28C28"
GRAY = "#6B7280"


def plot_result(x, sr, result, ref_segments=None, title="", path=None, show_features=True):
    t = np.arange(len(x)) / sr
    rows = 3 if show_features else 1
    fig, axes = plt.subplots(rows, 1, figsize=(11, 2.4 * rows + 0.6), sharex=True,
                             gridspec_kw={"height_ratios": [2, 1, 1][:rows]})
    axes = np.atleast_1d(axes)
    ax = axes[0]
    ax.plot(t, x, color="#1F2937", lw=0.5)
    for s, e in result.segments:
        ax.axvspan(s, e, color=SPEECH, alpha=0.22, lw=0)
    if ref_segments:
        for s, e in ref_segments:
            ax.plot([s, e], [-1.02, -1.02], color=REF, lw=4, solid_capstyle="butt")
        ax.plot([], [], color=REF, lw=4, label="Elle etiket (referans)")
    ax.set_ylim(-1.08, 1.05)
    ax.set_ylabel("Genlik")
    handles, _ = ax.get_legend_handles_labels()
    handles.append(Patch(color=SPEECH, alpha=0.22, label="Sistem: konuşma"))
    ax.legend(handles=handles, loc="upper right", fontsize=8, frameon=False)
    ax.set_title(title, fontsize=11, loc="left")
    if show_features:
        th = result.thresholds
        axes[1].plot(result.times, result.energy_db, color="#111827", lw=0.8)
        axes[1].axhline(th["t_high_db"], color=SPEECH, ls="--", lw=1, label="T yüksek")
        axes[1].axhline(th["t_low_db"], color=SPEECH, ls=":", lw=1, label="T düşük")
        axes[1].axhline(th["noise_floor_db"], color=GRAY, ls="-.", lw=1, label="Gürültü tabanı")
        axes[1].set_ylabel("Enerji (dB)")
        axes[1].legend(loc="upper right", fontsize=7, frameon=False, ncol=3)
        axes[2].plot(result.times, result.zcr * sr, color="#111827", lw=0.8)
        axes[2].axhline(th["zcr_threshold_hz"], color=REF, ls="--", lw=1, label="ZCR eşiği")
        axes[2].set_ylabel("ZCR (1/s)")
        axes[2].legend(loc="upper right", fontsize=7, frameon=False)
    axes[-1].set_xlabel("Zaman (s)")
    for a in axes:
        a.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    if path:
        fig.savefig(path, dpi=150)
        plt.close(fig)
    return fig


def plot_confusion(scores, path=None, title="Karmaşıklık matrisi"):
    m = np.array([[scores.tp, scores.fn], [scores.fp, scores.tn]])
    fig, ax = plt.subplots(figsize=(3.8, 3.4))
    ax.imshow(m, cmap="Blues")
    labels = ["Konuşma", "Sessizlik"]
    ax.set_xticks([0, 1], labels)
    ax.set_yticks([0, 1], labels)
    ax.set_xlabel("Sistem kararı")
    ax.set_ylabel("Referans")
    tot = m.sum()
    for i in range(2):
        for j in range(2):
            ax.text(j, i, f"{m[i, j]}\n%{100 * m[i, j] / tot:.1f}", ha="center", va="center",
                    color="white" if m[i, j] > m.max() / 2 else "black", fontsize=9)
    ax.set_title(title, fontsize=10)
    fig.tight_layout()
    if path:
        fig.savefig(path, dpi=150)
        plt.close(fig)
    return fig
