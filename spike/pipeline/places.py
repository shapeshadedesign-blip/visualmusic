"""Wikidata lookups shared by the origin sources: a genre's English Wikipedia title, and what a place
is (English label, coordinate, and whether it is a city-sized place rather than a region or country).
Read-only SELECTs, batched by VALUES, at most 5 in parallel, cached like the rest of the spike."""
from __future__ import annotations

import math
import re
from concurrent.futures import ThreadPoolExecutor

from . import sparql, wikidata
from .http import Source

BATCH = 200
WORKERS = 5
# human settlement, municipality: a place is city-sized when its type is (a subclass of) one of these.
CITY_CLASSES = ("Q486972", "Q15284")
WKT_POINT = re.compile(r"^Point\(\s*(-?[\d.]+(?:[eE][-+]?\d+)?)\s+(-?[\d.]+(?:[eE][-+]?\d+)?)\s*\)$")


def parse_point(wkt: str) -> tuple[float, float] | None:
    """Wikidata writes a coordinate as WKT `Point(lon lat)`. Returns (lat, lon), or None when the
    text is not a point or a value is not finite or outside the globe."""
    m = WKT_POINT.match(wkt.strip())
    if not m:
        return None
    try:
        lon, lat = float(m.group(1)), float(m.group(2))
    except ValueError:
        return None
    if not (math.isfinite(lat) and math.isfinite(lon)) or not -90 <= lat <= 90 or not -180 <= lon <= 180:
        return None
    return lat, lon


def distance_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Great-circle distance between two (lat, lon) points."""
    (la1, lo1), (la2, lo2) = a, b
    p1, p2 = math.radians(la1), math.radians(la2)
    h = (math.sin((p2 - p1) / 2) ** 2
         + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lo2 - lo1) / 2) ** 2)
    return 2 * 6371.0 * math.asin(math.sqrt(h))


def _values(qids: list[str]) -> str:
    return " ".join(f"wd:{q}" for q in qids)


def _run_batches(src: Source, qids: list[str], make_query) -> list[dict[str, str]]:
    batches = list(sparql.chunks(sorted(set(qids)), BATCH))
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        pages = list(pool.map(lambda b: sparql.run(src, wikidata.ENDPOINT, make_query(b)), batches))
    return [row for page in pages for row in page]


def genre_titles(src: Source, qids: list[str]) -> dict[str, str]:
    """Genre QID -> title of its English Wikipedia article, for those that have one."""
    rows = _run_batches(src, qids, lambda b: (
        f"SELECT ?g ?title WHERE {{ VALUES ?g {{ {_values(b)} }} "
        "?art schema:about ?g ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title }"))
    return {wikidata.qid(r["g"]): r["title"] for r in sorted(rows, key=lambda r: r["title"], reverse=True)}


def places(src: Source, qids: list[str]) -> dict[str, dict]:
    """QID -> {"label", "lat", "lon", "city", "country", "population"} for the items that have a
    coordinate and an English label. `city` is true for a human settlement or municipality (a city,
    town, borough...), false for a country, state, region or anything else; `country` is the QID of
    its country (P17), or None; `population` (P1082) is 0 when unknown. When an item has several
    coordinates or countries the smallest is used, so a rerun gives the same answer."""
    # Two plain queries, not one UNION: the type walk (P279*) is the slow part and is kept apart.
    located = _run_batches(src, qids, lambda b: (
        f"SELECT ?p ?label ?coord ?country ?pop WHERE {{ VALUES ?p {{ {_values(b)} }} ?p wdt:P625 ?coord . "
        'OPTIONAL { ?p rdfs:label ?label FILTER(LANG(?label) = "en") } OPTIONAL { ?p wdt:P17 ?country } '
        'OPTIONAL { ?p wdt:P1082 ?pop } }'))
    cities = _run_batches(src, qids, lambda b: (
        f"SELECT DISTINCT ?p WHERE {{ VALUES ?p {{ {_values(b)} }} VALUES ?c {{ {_values(list(CITY_CLASSES))} }} "
        "?p wdt:P31/wdt:P279* ?c }"))
    city = {wikidata.qid(r["p"]) for r in cities}
    best: dict[str, tuple] = {}
    population: dict[str, int] = {}
    for r in located:
        qid = wikidata.qid(r["p"])
        point = parse_point(r["coord"])
        label = (r.get("label") or "").strip()
        if point is None or not label:
            continue
        country = wikidata.qid(r["country"]) if r.get("country") else ""
        try:
            population[qid] = max(population.get(qid, 0), int(float(r.get("pop") or 0)))
        except (ValueError, OverflowError):
            pass
        key = (point, label, country)
        if qid not in best or key < best[qid]:
            best[qid] = key
    return {q: {"label": label, "lat": point[0], "lon": point[1], "city": q in city,
                "country": country or None, "population": population.get(q, 0)}
            for q, (point, label, country) in best.items()}
