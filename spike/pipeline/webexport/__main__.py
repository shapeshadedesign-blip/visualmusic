"""python -m pipeline.webexport [--out DIR] [--iterations N] [--no-preview]

Reads out/graph.json (written by `python -m pipeline`) and data/parquet/artist_activity.parquet,
writes the web bundle to ../app/public/data and the layout preview to out/. Offline."""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from .. import dump
from . import bundle, output, preview

SPIKE = Path(__file__).resolve().parents[2]
OUT = SPIKE / "out"
DEFAULT_TARGET = SPIKE.parent / "app" / "public" / "data"


def release_group_counts(mbids: list[str]) -> dict[str, int]:
    """MusicBrainz release groups per artist (Album, EP, Single) from artist_activity.parquet;
    empty when the dump tables are not there."""
    path = dump.PARQUET / "artist_activity.parquet"
    if not path.exists():
        return {}
    import duckdb
    con = duckdb.connect()
    rows = con.execute(f"""SELECT gid::VARCHAR, release_groups FROM read_parquet('{path}')
                           WHERE gid::VARCHAR IN (SELECT unnest(?))""", [mbids]).fetchall()
    return {g: n for g, n in rows}


def main() -> int:
    ap = argparse.ArgumentParser(prog="pipeline.webexport")
    ap.add_argument("--graph", type=Path, default=OUT / "graph.json")
    ap.add_argument("--out", type=Path, default=DEFAULT_TARGET)
    ap.add_argument("--iterations", type=int, default=250)
    ap.add_argument("--seed", type=int, default=bundle.SEED)
    ap.add_argument("--no-preview", action="store_true")
    args = ap.parse_args()

    t0 = time.time()
    graph = json.loads(args.graph.read_text())
    mbids = [n["mbid"] for n in graph["nodes"] if n["type"] == "artist" and n.get("mbid")]
    counts = release_group_counts(mbids)
    b = bundle.build(graph, counts, seed=args.seed, iterations=args.iterations)
    b.report["release_group_counts_available"] = bool(counts)
    meta = {k: graph["meta"][k] for k in ("generated_at", "edge_direction", "licence_note")}
    manifest = output.write(b, args.out, meta, b.report)
    (OUT / "webexport_facts.json").write_text(json.dumps(
        {"counts": manifest["counts"], "families": manifest["families"],
         "yearCoverage": manifest["yearCoverage"], "report": b.report,
         "files": [{k: f[k] for k in ("name", "bytes", "gzipBytes")} for f in manifest["files"]]},
        indent=1))
    if not args.no_preview:
        preview.render(b, OUT / "layout_preview.png", "xy")
        preview.render(b, OUT / "layout_preview_side.png", "xz", width=1600)
    print(json.dumps({"counts": manifest["counts"], "seconds": round(time.time() - t0, 1)}))
    for f in manifest["files"]:
        print(f"{f['name']}: {f['bytes']:,} bytes, gzip {f['gzipBytes']:,}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
