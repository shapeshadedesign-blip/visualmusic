"""Run every source fetcher. A source that fails or is blocked is recorded in
`status` and skipped; the other sources still run."""
from __future__ import annotations

import time
import traceback

from . import dbpedia, musicbrainz, wikidata
from .http import Source, SourceBlocked

SOURCES = ("wikidata", "dbpedia", "musicbrainz")


def _timed(status: dict, name: str, fn, *sources: Source):
    t0 = time.monotonic()
    try:
        result = fn()
        status[name] = {"state": "ok"}
        return result
    except SourceBlocked as exc:
        status[name] = {"state": "blocked", "detail": str(exc)}
    except Exception as exc:  # noqa: BLE001 - recorded, reported, never hidden
        traceback.print_exc()
        status[name] = {"state": "failed", "detail": f"{type(exc).__name__}: {exc}"}
    finally:
        status[name]["seconds"] = round(time.monotonic() - t0, 1)
        status[name]["requests"] = {
            s.name: dict(s.stats) for s in sources}
    return None


def _wikidata(src: Source) -> dict:
    genres = wikidata.fetch_genres(src)
    print(f"  wikidata genres: {len(genres['items'])} rows, {len(genres['edges'])} edge rows")
    edges = wikidata.fetch_artist_edges(src)
    print(f"  wikidata artist influence edges (both ends P434): {len(edges)}")
    notable = wikidata.fetch_notable_artists(src)
    print(f"  wikidata artists with >= {wikidata.NOTABLE_SITELINKS} sitelinks: {len(notable)}")
    qids = {wikidata.qid(r[k]) for r in edges for k in ("a", "b")}
    qids |= {wikidata.qid(r["a"]) for r in notable}
    attrs = wikidata.fetch_artist_attributes(src, sorted(qids))
    print(f"  wikidata artist attribute rows for {len(qids)} artists: {len(attrs)}")
    return {"genres": genres, "artist_edges": edges, "notable": notable, "artist_attrs": attrs}


def _musicbrainz(mb: Source, gh: Source) -> dict:
    genres = musicbrainz.fetch_genres(mb)
    print(f"  musicbrainz genres: {len(genres)}")
    return {"genres": genres, "probe": musicbrainz.probe_relations(mb, genres),
            "stats": musicbrainz.fetch_stats(mb), "dumps": musicbrainz.fetch_dump_facts(mb, gh)}


def fetch_all(offline: bool, refresh: bool, only: tuple[str, ...] = SOURCES):
    raw: dict[str, dict] = {}
    status: dict[str, dict] = {}
    if "wikidata" in only:
        print("wikidata ...")
        wd = wikidata.new_source(offline, refresh)
        raw["wikidata"] = _timed(status, "wikidata", lambda: _wikidata(wd), wd)
    if "dbpedia" in only:
        print("dbpedia ...")
        db = dbpedia.new_source(offline, refresh)
        raw["dbpedia"] = _timed(status, "dbpedia", lambda: dbpedia.fetch(db), db)
    if "musicbrainz" in only:
        print("musicbrainz ...")
        mb, gh = musicbrainz.new_sources(offline, refresh)
        raw["musicbrainz"] = _timed(status, "musicbrainz", lambda: _musicbrainz(mb, gh), mb, gh)
    return {k: v for k, v in raw.items() if v is not None}, status
