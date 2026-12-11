"""Wikidata fetcher: genres, genre edges, genre dates, artists with a MusicBrainz ID.

Limits respected: at most 5 parallel queries, 60 s client timeout, every large
result paged with ORDER BY + LIMIT/OFFSET or batched by ID (VALUES).
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from . import sparql
from .http import Source

ENDPOINT = "https://query.wikidata.org/sparql"
ENTITY = "http://www.wikidata.org/entity/"
MUSIC_GENRE = "wd:Q188451"
# Artists below this many sitelinks are only fetched when they sit on an influence edge.
NOTABLE_SITELINKS = 10
GENRE_PAGE = 5000
ARTIST_PAGE = 5000
BATCH = 200
WORKERS = 5

# Genre date fields probed. P571 is the one the brief asks for; the rest are the
# other date-like fields that exist on genre items (counts: see REPORT.md).
EXTRA_DATE_PROPS = {"P575": "time of discovery or invention", "P580": "start time"}


def new_source(offline: bool, refresh: bool) -> Source:
    return Source("wikidata", min_interval_s=0.0, max_parallel=WORKERS,
                  offline=offline, refresh=refresh)


def qid(uri: str) -> str:
    return uri.removeprefix(ENTITY)


def _page_all(src: Source, select: str, where: str, order: str, page: int,
              workers: int = 1) -> list[dict[str, str]]:
    total = sparql.scalar(src, ENDPOINT, f"SELECT (COUNT(*) AS ?n) WHERE {{ {where} }}")
    template = (f"SELECT {select} WHERE {{ {where} }} ORDER BY {order} "
                "LIMIT {limit} OFFSET {offset}")
    rows = sparql.paged(src, ENDPOINT, template, total, page, workers)
    if len(rows) != total:
        raise RuntimeError(f"paging returned {len(rows)} rows, COUNT said {total}: {where[:80]}")
    return rows


def fetch_genres(src: Source) -> dict:
    g = f"?g wdt:P31 {MUSIC_GENRE}"
    items = _page_all(
        src, "?g ?label ?title",
        f"""{g} .
            OPTIONAL {{ ?g rdfs:label ?label FILTER(LANG(?label) = "en") }}
            OPTIONAL {{ ?art schema:about ?g ; schema:isPartOf <https://en.wikipedia.org/> ;
                             schema:name ?title }}""",
        "?g ?label ?title", GENRE_PAGE)
    mbids = _page_all(src, "?g ?mb", f"{g} ; wdt:P8052 ?mb", "?g ?mb", GENRE_PAGE)
    date_branches = [
        f"""{{ {g} . ?g p:{p}/psv:{p} ?v . ?v wikibase:timeValue ?t ; wikibase:timePrecision ?prec .
              BIND("{p}" AS ?prop) }}""" for p in ("P571", *EXTRA_DATE_PROPS)]
    dates = _page_all(src, "?g ?prop ?t ?prec", " UNION ".join(date_branches),
                      "?g ?prop ?t", GENRE_PAGE)
    # P2348 (time period) points at an item such as "20th century"; keep its label.
    periods = _page_all(
        src, "?g ?period",
        f"""{g} . ?g wdt:P2348 ?p . ?p rdfs:label ?period FILTER(LANG(?period) = "en")""",
        "?g ?period", GENRE_PAGE)
    edges = _page_all(
        src, "?g ?prop ?h ?h_is_genre",
        f"""{g} .
            {{ ?g wdt:P279 ?h BIND("P279" AS ?prop) }} UNION
            {{ ?g wdt:P737 ?h BIND("P737" AS ?prop) }}
            BIND(EXISTS {{ ?h wdt:P31 {MUSIC_GENRE} }} AS ?h_is_genre)""",
        "?g ?prop ?h", GENRE_PAGE)
    # How many genres carry each candidate date property, for the coverage section.
    prop_counts = {}
    for p in ("P571", "P575", "P580", "P2348", "P1319", "P577"):
        prop_counts[p] = sparql.scalar(
            src, ENDPOINT,
            f"SELECT (COUNT(DISTINCT ?g) AS ?n) WHERE {{ {g} ; wdt:{p} ?x }}")
    return {"items": items, "mbids": mbids, "dates": dates, "periods": periods,
            "edges": edges, "date_prop_counts": prop_counts}


def fetch_artist_edges(src: Source) -> list[dict[str, str]]:
    return _page_all(
        src, "?a ?b ?ma ?mb",
        "?a wdt:P737 ?b . ?a wdt:P434 ?ma . ?b wdt:P434 ?mb",
        "?a ?b ?ma ?mb", ARTIST_PAGE, WORKERS)


def fetch_notable_artists(src: Source) -> list[dict[str, str]]:
    """Artists with a MusicBrainz ID and >= NOTABLE_SITELINKS sitelinks.

    LIMIT/OFFSET over this set timed out at depth (every page re-sorts ~50k rows),
    so it is fetched by sitelink-count ranges instead: a histogram first, then
    ranges grouped to hold at most ARTIST_PAGE rows each. No offsets, no ordering
    needed, and the sum of range sizes is checked against the histogram.
    """
    where = "?a wdt:P434 ?m ; wikibase:sitelinks ?s . FILTER(?s >= %d)" % NOTABLE_SITELINKS
    hist = sparql.run(src, ENDPOINT,
                      f"SELECT ?s (COUNT(*) AS ?n) WHERE {{ {where} }} GROUP BY ?s ORDER BY ?s")
    ranges, lo, acc, prev = [], None, 0, None
    for row in hist:
        s_val, n = int(row["s"]), int(row["n"])
        if lo is not None and acc + n > ARTIST_PAGE:
            ranges.append((lo, prev + 1, acc))
            lo, acc = None, 0
        lo = s_val if lo is None else lo
        acc, prev = acc + n, s_val
    if lo is not None:
        ranges.append((lo, prev + 1, acc))

    def one(rng):
        lo_, hi_, n = rng
        rows = sparql.run(src, ENDPOINT, f"SELECT ?a ?m ?s WHERE {{ ?a wdt:P434 ?m ; "
                          f"wikibase:sitelinks ?s . FILTER(?s >= {lo_} && ?s < {hi_}) }}")
        if len(rows) != n:
            raise RuntimeError(f"sitelinks {lo_}..{hi_}: got {len(rows)} rows, histogram said {n}")
        return rows

    with ThreadPoolExecutor(max_workers=3) as pool:
        return [row for rows in pool.map(one, ranges) for row in rows]


def fetch_artist_attributes(src: Source, qids: list[str]) -> list[dict[str, str]]:
    """Label, sitelink count, music-genre (P136) values and a musician flag for each artist QID,
    in batches of BATCH by VALUES."""
    # The last two branches flag musicians: an occupation under "musician" or an
    # instance of a subclass of "musical group". (No SPARQL comments: queries are
    # collapsed to one line, which would comment out the rest.)
    def run_batch(batch: list[str]) -> list[dict[str, str]]:
        values = " ".join(f"wd:{q}" for q in batch)
        return sparql.run(src, ENDPOINT, f"""
            SELECT DISTINCT ?a ?kind ?v WHERE {{
              VALUES ?a {{ {values} }}
              {{ ?a rdfs:label ?v FILTER(LANG(?v) = "en") BIND("label" AS ?kind) }}
              UNION {{ ?a wikibase:sitelinks ?v BIND("sitelinks" AS ?kind) }}
              UNION {{ ?a wdt:P136 ?v . ?v wdt:P31 {MUSIC_GENRE} BIND("genre" AS ?kind) }}
              UNION {{ ?a wdt:P106 ?o . ?o wdt:P279* wd:Q639669 BIND("musician" AS ?kind) BIND("occupation" AS ?v) }}
              UNION {{ ?a wdt:P31 ?t . ?t wdt:P279* wd:Q215380 BIND("musician" AS ?kind) BIND("group" AS ?v) }}
            }}""")

    def one(batch: list[str]) -> list[dict[str, str]]:
        # The occupation/group path branches can push a batch over the 60 s limit;
        # halve it and retry rather than fail the whole run.
        try:
            return run_batch(batch)
        except RuntimeError as exc:
            if "timed out" not in str(exc) or len(batch) < 2:
                raise
            mid = len(batch) // 2
            return one(batch[:mid]) + one(batch[mid:])

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = pool.map(one, list(sparql.chunks(sorted(qids), BATCH)))
    return [row for rows in results for row in rows]
