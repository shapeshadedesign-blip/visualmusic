"""python -m pipeline [--offline] [--refresh] [--only wikidata,dbpedia,musicbrainz] [--fetch-only]"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .fetch import SOURCES, fetch_all


def main() -> int:
    ap = argparse.ArgumentParser(prog="pipeline")
    ap.add_argument("--offline", action="store_true",
                    help="use cache only; a cache miss is an error")
    ap.add_argument("--refresh", action="store_true", help="ignore the cache and refetch")
    ap.add_argument("--only", default=",".join(SOURCES), help="comma-separated sources")
    ap.add_argument("--out", type=Path, default=None,
                    help="write graph.json and friends here instead of out/ (and skip REPORT.md)")
    ap.add_argument("--fetch-only", action="store_true", help="fill the cache, skip build/report")
    args = ap.parse_args()
    only = tuple(s for s in args.only.split(",") if s)
    raw, status = fetch_all(args.offline, args.refresh, only)
    for name, st in status.items():
        print(f"{name}: {st['state']} {st.get('detail', '')} {st['requests']} {st['seconds']}s")
    if args.fetch_only:
        return 0 if all(s["state"] == "ok" for s in status.values()) else 1
    from .build import build_all
    if args.out is not None:
        return build_all(raw, status, out=args.out, report=False)
    return build_all(raw, status)


if __name__ == "__main__":
    sys.exit(main())
