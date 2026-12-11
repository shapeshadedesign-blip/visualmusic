"""MusicBrainz: genre list, an API probe for genre-genre relationships, and the
facts about where those relationships live (statistics page, dump listing, schema).

Nothing here downloads a dump. The only requests are the genre list (23 pages), six
genre lookups and a handful of small HTML/text pages, at most one per second.
"""
from __future__ import annotations

import re

from .http import Source

API = "https://musicbrainz.org/ws/2"
STATS_URL = "https://musicbrainz.org/statistics/relationships"
DUMP_BASE = "https://data.metabrainz.org/pub/musicbrainz/data"
CONSTANTS_URL = ("https://raw.githubusercontent.com/metabrainz/musicbrainz-server/"
                 "master/lib/MusicBrainz/Server/Constants.pm")
PROBE_GENRES = ["rock", "heavy metal", "house", "hip hop", "jazz", "techno"]


def new_sources(offline: bool, refresh: bool) -> tuple[Source, Source]:
    # musicbrainz.org and data.metabrainz.org share the 1 request/second budget.
    mb = Source("musicbrainz", min_interval_s=1.05, max_parallel=1,
                offline=offline, refresh=refresh)
    gh = Source("github", min_interval_s=1.0, max_parallel=1, offline=offline, refresh=refresh)
    return mb, gh


def _text(html: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html))


def fetch_genres(mb: Source) -> list[dict]:
    genres: list[dict] = []
    offset, total = 0, None
    while total is None or offset < total:
        body = mb.get(f"{API}/genre/all", params={"fmt": "json", "limit": "100",
                                                  "offset": str(offset)})
        total = body["genre-count"]
        genres.extend(body["genres"])
        offset += 100
    return genres


def probe_relations(mb: Source, genres: list[dict]) -> list[dict]:
    """Look up a few well-connected genres with inc=genre-rels and note whether the
    response carries any relationships."""
    by_name = {g["name"]: g["id"] for g in genres}
    out = []
    for name in PROBE_GENRES:
        if name not in by_name:
            continue
        body = mb.get(f"{API}/genre/{by_name[name]}",
                      params={"fmt": "json", "inc": "genre-rels"})
        out.append({"name": name, "id": by_name[name], "keys": sorted(body),
                    "relations": len(body.get("relations", []))})
    return out


def fetch_stats(mb: Source) -> dict:
    text = _text(mb.get(STATS_URL, accept="text/html", as_text=True))
    m = re.search(r"Genre-Genre relationships: ([\d,]+) .*?(?=Genre-Instrument)", text)
    if not m:
        return {"genre_genre_total": None, "segment": None}
    return {"genre_genre_total": int(m.group(1).replace(",", "")), "segment": m.group(0).strip()}


def fetch_dump_facts(mb: Source, gh: Source) -> dict:
    latest = mb.get(f"{DUMP_BASE}/fullexport/LATEST", accept="text/plain", as_text=True).strip()
    listing = _text(mb.get(f"{DUMP_BASE}/fullexport/{latest}/", accept="text/html", as_text=True))
    files = {name: size for name, size in
             re.findall(r"(mbdump[\w-]*\.tar\.bz2) \d+-\w+-\d+ \d+:\d+ (\S+)", listing)}
    json_latest = mb.get(f"{DUMP_BASE}/json-dumps/LATEST", accept="text/plain",
                         as_text=True).strip()
    json_listing = _text(mb.get(f"{DUMP_BASE}/json-dumps/{json_latest}/", accept="text/html",
                                as_text=True))
    json_dumps = sorted(set(re.findall(r"([\w-]+)\.tar\.xz ", json_listing)))

    constants = gh.get(CONSTANTS_URL, accept="text/plain", as_text=True)
    lists = {}
    for name in ("CORE_TABLE_LIST", "DERIVED_TABLE_LIST"):
        block = re.search(rf"@{name} => qw\((.*?)\)", constants, re.S)
        lists[name] = block.group(1).split() if block else []
    wanted = ["genre", "l_genre_genre", "link", "link_type"]
    return {
        "dump_dir": latest, "files": files, "json_dumps": json_dumps,
        "tables_in_core_dump": {t: t in lists["CORE_TABLE_LIST"] for t in wanted},
        "tables_in_derived_dump": {t: t in lists["DERIVED_TABLE_LIST"] for t in wanted},
    }
