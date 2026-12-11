"""python -m pipeline.webexport.compare LIVE_DIR NEW_DIR [name ...]

Compares two bundles by node id: how many nodes are new or gone, how far the nodes that exist in both
moved, how many changed family, and, for the named artists (a default list of well-known ones), the
family and primary genre in each. Read-only."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

from . import binfile

FAMOUS = ("Sting", "Queen", "The Beatles", "David Bowie", "Madonna", "Bob Marley", "Paul McCartney",
          "Elton John", "Michael Jackson", "Prince", "Bob Dylan", "Led Zeppelin", "Pink Floyd", "Nirvana",
          "Metallica", "Black Sabbath", "Iron Maiden", "AC/DC", "U2", "Radiohead", "Coldplay", "Taylor Swift",
          "Beyoncé", "Eminem", "Kanye West", "Miles Davis", "John Coltrane", "Louis Armstrong", "Ella Fitzgerald",
          "Johann Sebastian Bach", "Ludwig van Beethoven", "Wolfgang Amadeus Mozart", "Kraftwerk", "Daft Punk",
          "Aphex Twin", "Johnny Cash", "Dolly Parton", "Stevie Wonder", "Aretha Franklin", "Fela Kuti")


def load(d: Path) -> dict:
    m = json.loads((d / "manifest.json").read_text())
    files = {f["name"]: f for f in m["files"]}
    blob = (d / "nodes.bin").read_bytes()
    cols = {c["name"]: binfile.unpack(blob, c) for c in files["nodes.bin"]["columns"]}
    lab = json.loads((d / "labels.json").read_text())
    return {"m": m, "cols": cols, "ids": lab["ids"], "labels": lab["labels"],
            "index": {i: k for k, i in enumerate(lab["ids"])}, "families": [f["name"] for f in m["families"]]}


def describe(b: dict, name: str) -> str:
    hits = [k for k, (lab, kind) in enumerate(zip(b["labels"], b["cols"]["kind"])) if kind == 1 and lab == name]
    if not hits:
        return "not found"
    k = min(hits)
    a = int(b["cols"]["anchor"][k])
    return f"{b['families'][int(b['cols']['family'][k])]} (anchor {b['labels'][a] if a >= 0 else '-'})"


def moves(old: dict, new: dict) -> dict:
    shared = [(i, old["index"][g], new["index"][g]) for g, i in zip(old["ids"], range(len(old["ids"])))
              if g in new["index"]]
    _, o, n = (np.array(x) for x in zip(*shared))
    out = {"shared": len(o), "only_old": len(old["ids"]) - len(o), "only_new": len(new["ids"]) - len(o)}
    kind = old["cols"]["kind"][o]
    for name, sel in (("genres", kind == 0), ("artists", kind == 1)):
        d = np.hypot(old["cols"]["x"][o][sel] - new["cols"]["x"][n][sel], old["cols"]["y"][o][sel] - new["cols"]["y"][n][sel])
        fam = (old["cols"]["family"][o][sel] != new["cols"]["family"][n][sel]).sum()
        out[name] = {"count": int(sel.sum()), "moved_over_1_unit": int((d > 1).sum()), "moved_over_20_units": int((d > 20).sum()),
                     "median": round(float(np.median(d)), 2), "p90": round(float(np.percentile(d, 90)), 2),
                     "max": round(float(d.max()), 1), "family_changed": int(fam),
                     "year_changed": int((old["cols"]["year"][o][sel] != new["cols"]["year"][n][sel]).sum())}
    return out


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(__doc__)
        return 2
    old, new = load(Path(argv[0])), load(Path(argv[1]))
    print(json.dumps(moves(old, new), indent=1))
    print("\nartist | family before | family after")
    for name in argv[2:] or FAMOUS:
        print(f"{name} | {describe(old, name)} | {describe(new, name)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
