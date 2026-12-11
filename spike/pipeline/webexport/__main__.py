"""python -m pipeline.webexport [--out DIR] [--iterations N] [--no-preview] [--facts FILE]
        [--pool-limit N] [--keep-layout DIR] [--aliases] [--fetch-aliases]

Reads out/graph.json (written by `python -m pipeline`) and data/parquet/artist_activity.parquet,
writes the web bundle to ../app/public/data and the layout preview to out/. Offline.

A trial build that leaves the live bundle alone:
    python -m pipeline.webexport --out out/web_staging --facts out/web_staging/webexport_facts.json \\
        --preview-dir out/web_staging --graph out/web_staging/graph/graph.json --pool-limit 15000 \\
        --keep-layout ../app/public/data --aliases
`--pool-limit` adds that many extra artists from the Wikidata pool fetched by
`python -m pipeline.webexport.pool fetch`; `--aliases` writes aliases.json from the cache (with
`--fetch-aliases` it may ask Wikidata, in small cached queries, for the aliases it does not have)."""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from .. import dump, wikidata
from . import aliases as alias_mod, bundle, output, pool, preview
from .names import normalise_name

SPIKE = Path(__file__).resolve().parents[2]
OUT = SPIKE / "out"
DEFAULT_TARGET = SPIKE.parent / "app" / "public" / "data"
PERSON = 1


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


def add_pool(graph: dict, limit: int, counts: dict[str, int]) -> tuple[dict, dict]:
    """The graph with the `limit` most notable extra artists added, and a report; `counts` gets
    their release group counts."""
    rows = pool.read_cached()
    if rows is None:
        raise SystemExit("the extra artist pool is not cached: run `python -m pipeline.webexport.pool fetch`")
    mbids = sorted({r["m"] for r in rows})
    activity = pool.activity_for(mbids)
    nodes, edges, report = pool.candidates(rows, graph, activity)
    nodes, edges = pool.admit(nodes, edges, activity, limit)
    counts.update({n["mbid"]: activity[n["mbid"]]["release_groups"] for n in nodes})
    report["admitted"], report["limit"] = len(nodes), limit
    return pool.merge(graph, nodes, edges), report


def build_aliases(b: bundle.Bundle, graph: dict, fetch: bool) -> tuple[dict[str, int], dict]:
    """Alias table for the artists of bundle `b` (see aliases.py)."""
    gnode = {n["id"]: n for n in graph["nodes"]}
    first = b.n_genres
    nodes = {first + k: gnode[i] for k, i in enumerate(b.ids[first:])}
    alts = sorted({m for n in nodes.values() for m in n.get("mbid_alt") or ()})
    activity = pool.activity_for(alts)
    found = alias_mod.musicbrainz_aliases(nodes, activity)
    keys: dict[str, list[int]] = {}
    for k, n in nodes.items():
        keys.setdefault(normalise_name(b.labels[k]), []).append(k)
    persons = {key: ks[0] for key, ks in keys.items()
               if len(ks) == 1 and nodes[ks[0]].get("mb_artist_type") == PERSON}
    found += alias_mod.leader_aliases(persons)
    by_qid = {n["qid"]: k for k, n in nodes.items() if n.get("qid")}
    qids = sorted(by_qid)
    if fetch:
        wd = alias_mod.fetch_wikidata_aliases(wikidata.new_source(offline=False, refresh=False), qids)
    else:
        wd = alias_mod.read_wikidata_aliases(qids)
    if wd is None:
        print("warning: Wikidata aliases are not cached; run with --fetch-aliases to fetch them")
        wd = {}
    found += [(by_qid[q], alias, "wikidata") for q, names in wd.items() for alias in names]
    table, report = alias_mod.resolve({k: b.labels[k] for k in nodes}, found)
    report["wikidata_aliases_available"] = bool(wd)
    return table, report


def main() -> int:
    ap = argparse.ArgumentParser(prog="pipeline.webexport", description=__doc__.split("\n\n")[0])
    ap.add_argument("--graph", type=Path, default=OUT / "graph.json")
    ap.add_argument("--out", type=Path, default=DEFAULT_TARGET)
    ap.add_argument("--iterations", type=int, default=250)
    ap.add_argument("--seed", type=int, default=bundle.SEED)
    ap.add_argument("--no-preview", action="store_true")
    ap.add_argument("--preview-dir", type=Path, default=OUT)
    ap.add_argument("--facts", type=Path, default=OUT / "webexport_facts.json")
    ap.add_argument("--pool-limit", type=int, default=0, help="extra artists from the Wikidata pool")
    ap.add_argument("--keep-layout", type=Path, default=None,
                    help="bundle whose genre positions are copied instead of recomputed")
    ap.add_argument("--aliases", action="store_true", help="also write aliases.json")
    ap.add_argument("--fetch-aliases", action="store_true", help="may query Wikidata for aliases")
    args = ap.parse_args()

    t0 = time.time()
    graph = json.loads(args.graph.read_text())
    mbids = [n["mbid"] for n in graph["nodes"] if n["type"] == "artist" and n.get("mbid")]
    counts = release_group_counts(mbids)
    pool_report = None
    if args.pool_limit:
        graph, pool_report = add_pool(graph, args.pool_limit, counts)
    previous = output.read_positions(args.keep_layout) if args.keep_layout else None
    b = bundle.build(graph, counts, seed=args.seed, iterations=args.iterations, previous=previous)
    b.report["release_group_counts_available"] = bool(counts)
    if pool_report:
        b.report["pool"] = pool_report
    aliases = None
    if args.aliases or args.fetch_aliases:
        aliases = build_aliases(b, graph, args.fetch_aliases)
        b.report["aliases"] = aliases[1]
    meta = {k: graph["meta"][k] for k in ("generated_at", "edge_direction", "licence_note")}
    manifest = output.write(b, args.out, meta, b.report, aliases)
    args.facts.parent.mkdir(parents=True, exist_ok=True)
    args.facts.write_text(json.dumps(
        {"counts": manifest["counts"], "families": manifest["families"],
         "yearCoverage": manifest["yearCoverage"], "report": b.report,
         "files": [{k: f[k] for k in ("name", "bytes", "gzipBytes")}
                   for f in [*manifest["files"], *manifest["optionalFiles"]]]}, indent=1))
    if not args.no_preview:
        preview.render(b, args.preview_dir / "layout_preview.png", "xy")
        preview.render(b, args.preview_dir / "layout_preview_side.png", "xz", width=1600)
    print(json.dumps({"counts": manifest["counts"], "seconds": round(time.time() - t0, 1)}))
    for f in [*manifest["files"], *manifest["optionalFiles"]]:
        print(f"{f['name']}: {f['bytes']:,} bytes, gzip {f['gzipBytes']:,}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
