"""python -m pipeline.albums [--bundle DIR] [--out DIR] [--limit N] [--sample N] [--seed S]

Reads the bundle in ../app/public/data and the MusicBrainz tables in data/parquet, writes
albums/albums.json and albums/albums.manifest.json next to the bundle and refreshes the albums
section of its README. Offline and deterministic."""
from __future__ import annotations

import argparse
import json
import random
import sys
import time
from pathlib import Path

from .. import dump
from . import build, output, selection, source

SPIKE = Path(__file__).resolve().parents[2]
DEFAULT_BUNDLE = SPIKE.parent / "app" / "public" / "data"


def main() -> int:
    ap = argparse.ArgumentParser(prog="pipeline.albums")
    ap.add_argument("--bundle", type=Path, default=DEFAULT_BUNDLE)
    ap.add_argument("--out", type=Path, default=None, help="default: <bundle>/albums")
    ap.add_argument("--limit", type=int, default=selection.ARTIST_LIMIT,
                    help="build albums for this many of the most notable artists (default 5000)")
    ap.add_argument("--sample", type=int, default=0, help="print this many random artists with their albums")
    ap.add_argument("--seed", type=int, default=1)
    args = ap.parse_args()
    if not dump.available():
        raise SystemExit("data/parquet is missing: run `python -I pipeline/dump.py convert` first")

    t0 = time.time()
    sel = selection.load(args.bundle, args.limit)
    per_slot, stats = source.read_groups(sel.mbids)
    result = build.assemble(sel, per_slot)
    manifest = output.write(result, sel, args.bundle, args.out or args.bundle / "albums")
    print(json.dumps({"coverage": manifest["coverage"], "source": stats,
                      "files": manifest["files"], "seconds": round(time.time() - t0, 1)}, indent=1))
    if args.sample:
        rng = random.Random(args.seed)
        for slot in rng.sample([s for s, a in enumerate(result.artist_albums) if a], args.sample):
            print(f"\n{sel.names[slot]} (node {sel.first_node + slot})")
            for i in result.artist_albums[slot]:
                g = result.albums[i]
                print(f"  {g.year or '----'}  {g.title}  [{','.join(g.ids) or '-'}]{' upc' if g.barcode else ''}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
