"""Extra artist candidates for the bundle: Wikidata artists below the 10-sitelink line that have a
MusicBrainz id and a music genre (P136). The main fetch only takes artists with at least
`wikidata.NOTABLE_SITELINKS` sitelinks, so a band with a real discography and a short Wikipedia
footprint never reached the graph.

Rows are (artist QID, MusicBrainz id, sitelinks, genre QID), one per genre. They are fetched in small
slices (a band of sitelink counts and the first character of the MusicBrainz id, which is uniformly
random) so that each query stays inside the endpoint's time limit, and cached like every other
response, so a rerun offline reads them back. A slice that times out is split by the next character.

    python -m pipeline.webexport.pool fetch    # network, cache first; resumable
    python -m pipeline.webexport.pool status   # is every slice cached
"""
from __future__ import annotations

import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from .. import build as graph_build
from .. import dump, sparql, wikidata
from ..http import CacheMiss, Source
from . import bundle

# Sitelink bands, [low, high): the bands are narrower where artists are denser.
BANDS = ((5, wikidata.NOTABLE_SITELINKS), (3, 5), (1, 3))
HEX = "0123456789abcdef"
WORKERS = 3
# MusicBrainz placeholders that Wikidata items sometimes point at; they are not artists.
PLACEHOLDER_NAMES = {"various artists", "[unknown]", "[anonymous]", "[no artist]", "[traditional]",
                     "[data]", "[dialogue]", "[theatre]", "unknown artist", "traditional"}
CHARACTER = 4


def _query(low: int, high: int, prefix: str) -> str:
    return (f"SELECT ?a ?m ?s ?g WHERE {{ ?a wdt:P434 ?m ; wikibase:sitelinks ?s ; wdt:P136 ?g . "
            f"?g wdt:P31 {wikidata.MUSIC_GENRE} . FILTER(?s >= {low} && ?s < {high}) "
            f"FILTER(STRSTARTS(?m, \"{prefix}\")) }}")


def _slice(src: Source, low: int, high: int, prefix: str) -> list[dict[str, str]]:
    try:
        return sparql.run(src, wikidata.ENDPOINT, _query(low, high, prefix))
    except RuntimeError as exc:
        if "timed out" not in str(exc) or len(prefix) >= 3:
            raise
        return [r for c in HEX for r in _slice(src, low, high, prefix + c)]


def fetch(src: Source, bands: tuple[tuple[int, int], ...] = BANDS) -> list[dict[str, str]]:
    """All rows for artists in the sitelink bands. In offline mode a missing slice raises
    `CacheMiss`; callers that can live without the pool catch it."""
    jobs = [(lo, hi, c) for lo, hi in bands for c in HEX]
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        parts = list(pool.map(lambda j: _slice(src, *j), jobs))
    return [r for part in parts for r in part]


def read_cached(bands: tuple[tuple[int, int], ...] = BANDS) -> list[dict[str, str]] | None:
    """The pool from the cache alone, or None when any slice is missing."""
    src = wikidata.new_source(offline=True, refresh=False)
    try:
        return fetch(src, bands)
    except CacheMiss:
        return None


def activity_for(mbids: list[str]) -> dict[str, dict]:
    """MusicBrainz name, type, years and release group count for the given artist ids."""
    import duckdb
    rows = duckdb.connect().execute(
        f"""SELECT gid::VARCHAR, name, type, begin_date_year, end_date_year, first_release_year,
                   release_groups FROM read_parquet('{dump.PARQUET / 'artist_activity.parquet'}')
            WHERE gid::VARCHAR IN (SELECT unnest(?))""", [mbids]).fetchall()
    return {g: {"name": n, "type": t, "begin": b, "end": e, "first_release": f, "release_groups": rg}
            for g, n, t, b, e, f, rg in rows}


def candidates(rows: list[dict[str, str]], graph: dict, activity: dict[str, dict]
               ) -> tuple[list[dict], list[dict], dict]:
    """(artist nodes, artist_genre edges, counts) for the pool rows that are not in the graph yet.
    An artist needs a MusicBrainz release group (Album, EP or Single) and a genre that is a node
    of the graph; its name is the MusicBrainz one. A Wikidata item with several MusicBrainz ids
    takes the one with the most release groups; items that share an id are merged."""
    genre_of = {n["qid"]: n["id"] for n in graph["nodes"] if n["type"] == "genre" and n.get("qid")}
    known_ids = {n["id"] for n in graph["nodes"] if n["type"] == "artist"}
    known_qids = {n["qid"] for n in graph["nodes"] if n["type"] == "artist"}
    by_item: dict[str, dict] = defaultdict(lambda: {"mbids": set(), "genres": set(), "s": 0})
    for r in rows:
        item = by_item[wikidata.qid(r["a"])]
        item["mbids"].add(r["m"])
        item["genres"].add(wikidata.qid(r["g"]))
        item["s"] = int(r["s"])
    # Items that share a MusicBrainz id are one artist: the most notable item names it, the genres are united.
    by_mbid: dict[str, list[str]] = defaultdict(list)
    for q in sorted(by_item):
        by_mbid[graph_build.pick_mbid(by_item[q]["mbids"], activity)].append(q)
    counts = {"items": len(by_item), "items_sharing_an_id": len(by_item) - len(by_mbid), "already_in_graph": 0,
              "no_release_group": 0, "placeholder_or_character": 0, "no_genre_in_graph": 0, "admissible": 0}
    nodes, edges = [], []
    for mbid in sorted(by_mbid):
        qs = by_mbid[mbid]
        q = min(qs, key=lambda x: (-by_item[x]["s"], x))
        item = {"mbids": set().union(*(by_item[x]["mbids"] for x in qs)),
                "genres": set().union(*(by_item[x]["genres"] for x in qs)), "s": by_item[q]["s"]}
        node_id = f"artist:mb:{mbid}"
        if known_qids.intersection(qs) or node_id in known_ids:
            counts["already_in_graph"] += 1
            continue
        act = activity.get(mbid)
        if not act or not act["release_groups"]:
            counts["no_release_group"] += 1
            continue
        if act["type"] == CHARACTER or (act["name"] or "").casefold() in PLACEHOLDER_NAMES:
            counts["placeholder_or_character"] += 1
            continue
        genres = sorted({genre_of[g] for g in item["genres"] if g in genre_of})  # two Wikidata genres can share a node
        if not genres:
            counts["no_genre_in_graph"] += 1
            continue
        counts["admissible"] += 1
        node = {"id": node_id, "type": "artist", "sources": ["wikidata"], "qid": q, "mbid": mbid,
                "label": act["name"], "label_source": "musicbrainz", "sitelinks": item["s"],
                "musician": True, "pool": True}
        others = sorted(item["mbids"] - {mbid})
        if others:
            node["mbid_alt"] = others
        for key, field in (("begin_year", "begin"), ("end_year", "end"),
                           ("first_release_year", "first_release"), ("mb_artist_type", "type")):
            value = act.get(field)
            if value is None or (key in ("begin_year", "end_year") and not 1000 <= value <= 2027):
                continue
            node[key] = value
        nodes.append(node)
        edges += [{"from": g, "to": node_id, "type": "artist_genre", "sources": ["wikidata"],
                   "provenance": [{"source": "wikidata", "property": "P136"}]} for g in genres]
    return nodes, edges, counts


def admit(nodes: list[dict], edges: list[dict], activity: dict[str, dict], limit: int
          ) -> tuple[list[dict], list[dict]]:
    """The `limit` most notable candidates (`bundle.artist_score` over sitelinks and release
    groups; ties by id) with their edges."""
    def score(n: dict) -> tuple[float, str]:
        return (-bundle.artist_score(n["sitelinks"], activity[n["mbid"]]["release_groups"]), n["id"])
    top = sorted(nodes, key=score)[:limit]
    keep = {n["id"] for n in top}
    return top, [e for e in edges if e["to"] in keep]


def merge(graph: dict, nodes: list[dict], edges: list[dict]) -> dict:
    """A copy of the graph with the extra artists added (the input is left alone)."""
    return {**graph, "nodes": [*graph["nodes"], *nodes], "edges": [*graph["edges"], *edges]}


def main(argv: list[str]) -> int:
    cmd = argv[0] if argv else "status"
    if cmd == "fetch":
        src = wikidata.new_source(offline=False, refresh=False)
        rows = fetch(src)
        print(f"{len(rows)} rows, {len({r['a'] for r in rows})} artists; "
              f"cache hits {src.stats['hits']}, network {src.stats['network']}")
        return 0
    if cmd == "status":
        rows = read_cached()
        print("complete in the cache" if rows is not None else "incomplete: run `fetch`")
        if rows is not None:
            print(f"{len(rows)} rows, {len({r['a'] for r in rows})} artists")
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
