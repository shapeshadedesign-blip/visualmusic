"""A genre's home city read from where its earliest artists come from.

Each artist in the bundle has a MusicBrainz id; Wikidata (P434) maps it to an item whose place of
formation (P740, for groups) or place of birth (P19, for people) is a city. For a genre, the earliest
located artists vote for a city; a city wins only on clear agreement (see `pick_city`)."""
from __future__ import annotations

import json
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import places, sparql, wikidata
from .http import Source
from .places import distance_km
from .webexport import binfile

BATCH = 200
WORKERS = 5
# Artist properties, preferred first: a group's formation place beats a member's birthplace.
ARTIST_PLACE_PROPS = ("P740", "P19")
NO_YEAR = -32768
# origins.json `via` value for a city read from where a genre's earliest artists come from.
VIA = 3
# The earliest located artists of a genre who vote, and what a city needs to win.
SAMPLE = 8
MIN_VOTES = 3
MIN_SHARE = 0.5
# Places this close count as one city: Belleville and Inkster vote for Detroit.
CITY_RADIUS_KM = 40.0


def genre_artists(bundle_dir: Path, manifest: dict, labels: dict) -> dict[int, list[tuple[int, str]]]:
    """Genre node -> [(artist year, artist MusicBrainz id)] for its dated artists, earliest first
    (ties by node index), from the bundle's artist_genre edges and artist years."""
    def entry(file: str, column: str) -> tuple[bytes, dict]:
        f = next(f for f in manifest["files"] if f["name"] == file)
        return (bundle_dir / file).read_bytes(), next(c for c in f["columns"] if c["name"] == column)

    blob, col = entry("nodes.bin", "year")
    year = binfile.unpack(blob, col)
    blob, col = entry("edges.bin", "pairs")
    pairs = binfile.unpack(blob, col)
    blob, col = entry("edges.bin", "type")
    etype = binfile.unpack(blob, col)
    kind = next(t["index"] for t in manifest["edgeTypes"] if t["name"] == "artist_genre")
    out: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for (genre, artist), t in zip(pairs, etype):
        if t == kind and year[artist] != NO_YEAR:
            out[int(genre)].append((int(year[artist]), int(artist)))
    mbids = labels["mbids"]
    return {g: [(y, mbids[a]) for y, a in sorted(rows) if mbids[a]] for g, rows in out.items()}


def fetch_artist_places(src: Source, mbids: list[str]) -> dict[str, str]:
    """MusicBrainz artist id -> QID of its place of formation, else of birth. Several places:
    the lowest item number, so a rerun gives the same answer."""
    def query(prop: str, batch: list[str]) -> str:
        values = " ".join(json.dumps(m) for m in batch)
        return (f"SELECT ?mb ?place WHERE {{ VALUES ?mb {{ {values} }} "
                f"?a wdt:P434 ?mb . ?a wdt:{prop} ?place }}")

    jobs = [(prop, batch) for batch in sparql.chunks(sorted(set(mbids)), BATCH)
            for prop in ARTIST_PLACE_PROPS]
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        pages = list(pool.map(lambda j: (j[0], sparql.run(src, wikidata.ENDPOINT, query(*j))), jobs))
    best: dict[str, tuple[int, int, str]] = {}
    for prop, rows in pages:
        for r in rows:
            q = wikidata.qid(r["place"])
            if not q[1:].isdigit():
                continue
            key = (ARTIST_PLACE_PROPS.index(prop), int(q[1:]), q)
            if r["mb"] not in best or key < best[r["mb"]]:
                best[r["mb"]] = key
    return {mb: key[2] for mb, key in best.items()}


def pick_city(voters: list[str], where: dict[str, dict], allowed_countries: set[str] | None = None
              ) -> tuple[dict | None, str]:
    """The city a genre's earliest artists agree on, with the reason when there is none.

    `voters` are the place QIDs of the genre's earliest located artists, earliest first; only the
    first SAMPLE count. `where` maps a QID to {"label", "lat", "lon", "city", "country"}; a voter
    whose place is not a city is not counted. Places within CITY_RADIUS_KM are one city, named for
    the place with most votes (then the largest, then the lowest QID). The city must have at least MIN_VOTES votes and
    MIN_SHARE of the votes, and strictly more than any other. When the genre's country of origin is
    known (`allowed_countries`), a city in another country is refused, so a genre from elsewhere is
    not pulled to a global city such as London by the many artists that live there."""
    cast = [q for q in voters if q in where and where[q]["city"]][:SAMPLE]
    if len(cast) < MIN_VOTES:
        return None, "too_few_artists"
    tally: dict[str, int] = defaultdict(int)
    for q in cast:
        tally[q] += 1
    leaders = sorted(tally, key=lambda q: (-tally[q], -where[q].get("population", 0), int(q[1:])))
    clusters: list[tuple[str, int]] = []
    for q in leaders:
        point = (where[q]["lat"], where[q]["lon"])
        for k, (lead, _) in enumerate(clusters):
            if distance_km(point, (where[lead]["lat"], where[lead]["lon"])) <= CITY_RADIUS_KM:
                clusters[k] = (lead, clusters[k][1] + tally[q])
                break
        else:
            clusters.append((q, tally[q]))
    clusters.sort(key=lambda c: (-c[1], int(c[0][1:])))
    lead, votes = clusters[0]
    if votes < MIN_VOTES or votes / len(cast) < MIN_SHARE:
        return None, "no_agreement"
    if len(clusters) > 1 and clusters[1][1] == votes:
        return None, "tie"
    if allowed_countries and where[lead].get("country") not in allowed_countries:
        return None, "other_country"
    w = where[lead]
    return {"label": w["label"], "lat": w["lat"], "lon": w["lon"], "votes": votes, "of": len(cast)}, "ok"


def cities(wd: Source, by_genre: dict[str, list[tuple[int, str]]],
           allowed: dict[str, set[str]]) -> tuple[dict[str, dict], dict[str, int]]:
    """Genre QID -> {"via": VIA, "label", "lat", "lon"} for the genres whose earliest artists agree
    on a city, and counts of why the others got none. `by_genre` maps genre QID to its dated
    artists as (year, MusicBrainz id), earliest first; `allowed` maps genre QID to the countries
    (QIDs) it is said to come from, when known."""
    artist_place = fetch_artist_places(wd, [m for rows in by_genre.values() for _, m in rows])
    where = places.places(wd, sorted(set(artist_place.values())))
    out: dict[str, dict] = {}
    stats = {"ok": 0, "too_few_artists": 0, "no_agreement": 0, "tie": 0, "other_country": 0}
    for qid, rows in by_genre.items():
        city, reason = pick_city([artist_place[m] for _, m in rows if m in artist_place], where,
                                 allowed.get(qid))
        stats[reason] += 1
        if city:
            out[qid] = {"via": VIA, "label": city["label"], "lat": city["lat"], "lon": city["lon"],
                        "votes": city["votes"], "of": city["of"]}
    return out, stats
