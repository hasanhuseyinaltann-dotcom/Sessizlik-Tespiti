"""Etiket dosyaları.

Elle etiketleme Audacity'de "Etiket İzi" ile yapılır ve "Dışa Aktar > Etiketler"
ile ``başlangıç<TAB>bitiş<TAB>etiket`` biçiminde .txt olarak kaydedilir. Sistemin
çıktısı da aynı biçimde yazılır; böylece sonuçlar Audacity'de kayıt üzerine
bindirilerek incelenebilir.
"""
from __future__ import annotations

from pathlib import Path


def read_labels(path: str | Path, speech_tag: str | None = None):
    segs = []
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        parts = line.strip().split("\t")
        if len(parts) < 2 or line.startswith("\\"):
            continue
        tag = parts[2] if len(parts) > 2 else "konusma"
        if speech_tag is None or tag == speech_tag:
            segs.append((float(parts[0]), float(parts[1])))
    return sorted(segs)


def write_labels(path: str | Path, segments, tag: str = "konusma") -> None:
    lines = [f"{s:.3f}\t{e:.3f}\t{tag}" for s, e in segments]
    Path(path).write_text("\n".join(lines) + "\n", encoding="utf-8")
