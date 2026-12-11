"""A genre's home city read from the "Cultural origins" line of its English Wikipedia infobox,
for example "Early 1980s, [[Detroit]], [[Michigan]], US". Only linked places count: a link names
exactly one Wikidata item, while free text such as "Detroit" could be any of a dozen places."""
from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor

from . import infobox, places, sparql, wikidata, wikipedia
from .http import Source

# Cities named by one infobox must lie this close to the first one, or the line is ambiguous
# ("Chicago, Detroit and New York") and no city is chosen. A borough and its city are far inside it.
AMBIGUITY_KM = 100.0
# origins.json `via` value for a city read from the Wikipedia infobox.
VIA = 2


def _number(item_uri: str) -> int:
    digits = wikidata.qid(item_uri)[1:]
    return int(digits) if digits.isdigit() else 0


def infobox_links(wp: Source, titles: dict[str, str]) -> dict[str, list[str]]:
    """Genre QID -> the article titles its infobox's cultural origins links to, for the genres with
    such a line. `titles` maps genre QID to its English Wikipedia title."""
    leads = wikipedia.lookup(wp, list(titles.values()), lead=True)
    out: dict[str, list[str]] = {}
    for qid, title in titles.items():
        lead = leads.get(title)
        links = infobox.cultural_origin_links(lead["text"]) if lead and lead["text"] else []
        if links:
            out[qid] = links
    return out


def resolve_titles(wd: Source, wp: Source, titles: list[str]) -> dict[str, str]:
    """Article title -> Wikidata QID. Wikidata's sitelinks answer exact titles in bulk; the rest
    (redirects such as "NYC", other spellings) go to Wikipedia, which follows them."""
    wanted = sorted(set(titles))

    def batch(b: list[str]) -> list[dict[str, str]]:
        values = " ".join(f"{json.dumps(t, ensure_ascii=False)}@en" for t in b)
        return sparql.run(wd, wikidata.ENDPOINT,
                          f"SELECT ?item ?title WHERE {{ VALUES ?title {{ {values} }} "
                          "?art schema:name ?title ; schema:isPartOf <https://en.wikipedia.org/> ; "
                          "schema:about ?item }")

    with ThreadPoolExecutor(max_workers=places.WORKERS) as pool:
        pages = list(pool.map(batch, sparql.chunks(wanted, places.BATCH)))
    found: dict[str, str] = {}
    # Highest QID first so that, should two items share a title, the lowest is kept.
    for r in sorted((r for page in pages for r in page), key=lambda r: _number(r["item"]), reverse=True):
        found[r["title"]] = wikidata.qid(r["item"])
    rest = [t for t in wanted if t not in found]
    for title, hit in wikipedia.lookup(wp, rest).items():
        if hit["qid"]:
            found[title] = hit["qid"]
    return found


def pick_city(link_qids: list[str], where: dict[str, dict], allowed_countries: set[str] | None = None
              ) -> tuple[dict | None, str]:
    """The first linked place that is a city, unless another linked city lies farther than
    AMBIGUITY_KM from it, or (when the genre's country of origin is known) it is in another country.
    Returns (city, "ok") or (None, reason)."""
    cities = [q for q in link_qids if q in where and where[q]["city"]]
    if not cities:
        return None, "no_city_link"
    first = where[cities[0]]
    for q in cities[1:]:
        other = where[q]
        if places.distance_km((first["lat"], first["lon"]), (other["lat"], other["lon"])) > AMBIGUITY_KM:
            return None, "ambiguous"
    if allowed_countries and first.get("country") not in allowed_countries:
        return None, "other_country"
    return {"label": first["label"], "lat": first["lat"], "lon": first["lon"]}, "ok"


def cities(wd: Source, wp: Source, titles: dict[str, str], allowed: dict[str, set[str]]
           ) -> tuple[dict[str, dict], dict[str, int]]:
    """Genre QID -> {"via": VIA, "label", "lat", "lon"} for the genres whose infobox names a city,
    and counts of what happened to the others. `titles` maps genre QID to its Wikipedia title and
    `allowed` to the countries (QIDs) it is said to come from, when known."""
    links = infobox_links(wp, titles)
    resolved = resolve_titles(wd, wp, [t for ts in links.values() for t in ts])
    where = places.places(wd, sorted(set(resolved.values())))
    out: dict[str, dict] = {}
    stats = {"with_field": len(links), "ok": 0, "no_city_link": 0, "ambiguous": 0,
             "other_country": 0}
    for qid, ts in links.items():
        city, reason = pick_city([resolved[t] for t in ts if t in resolved], where, allowed.get(qid))
        stats[reason] += 1
        if city:
            out[qid] = {"via": VIA, **city}
    return out, stats
