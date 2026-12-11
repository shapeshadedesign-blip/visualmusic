"""DBpedia fetcher: genre nodes, genre-genre edges, origin text, artist influence probe.

The public endpoint caps a result at 10,000 rows and may be slow, so queries are
paged at 5,000 rows and issued one at a time, one second apart.
"""
from __future__ import annotations

from . import sparql
from .http import Source

ENDPOINT = "https://dbpedia.org/sparql"
PAGE = 5000
EDGE_PROPS = ["dbo:stylisticOrigin", "dbo:derivative", "dbo:musicSubgenre", "dbo:musicFusionGenre"]


def new_source(offline: bool, refresh: bool) -> Source:
    return Source("dbpedia", min_interval_s=1.0, max_parallel=1,
                  offline=offline, refresh=refresh)


def _page(src: Source, select: str, where: str, order: str) -> list[dict[str, str]]:
    """SELECT DISTINCT pages. Duplicates are common here because resources carry
    several rdf:types, so DISTINCT is part of the count as well as the page."""
    total = sparql.scalar(
        src, ENDPOINT,
        f"SELECT (COUNT(*) AS ?n) WHERE {{ SELECT DISTINCT {select} WHERE {{ {where} }} }}")
    template = (f"SELECT DISTINCT {select} WHERE {{ {where} }} ORDER BY {order} "
                "LIMIT {limit} OFFSET {offset}")
    rows = sparql.paged(src, ENDPOINT, template, total, PAGE)
    if len(rows) != total:
        raise RuntimeError(f"paging returned {len(rows)} rows, COUNT said {total}")
    return rows


def fetch(src: Source) -> dict:
    nodes = _page(
        src, "?g ?label ?q",
        """?g a dbo:MusicGenre .
           OPTIONAL { ?g rdfs:label ?label FILTER(LANG(?label) = "en") }
           OPTIONAL { ?g owl:sameAs ?q FILTER(STRSTARTS(STR(?q), "http://www.wikidata.org/entity/Q")) }""",
        "?g ?label ?q")
    # An edge may point at a redirect page (e.g. "Hip-hop" -> "Hip hop"); follow it.
    edges = _page(
        src, "?a ?p ?b",
        f"""VALUES ?p {{ {' '.join(EDGE_PROPS)} }}
            ?a a dbo:MusicGenre . ?a ?p ?r .
            OPTIONAL {{ ?r dbo:wikiPageRedirects ?red }}
            BIND(COALESCE(?red, ?r) AS ?b)
            ?b a dbo:MusicGenre""",
        "?a ?p ?b")
    # Edges whose far end is not a music genre at all (instruments, places, dates...).
    dropped_non_genre = sparql.scalar(
        src, ENDPOINT,
        f"""SELECT (COUNT(*) AS ?n) WHERE {{ SELECT DISTINCT ?a ?p ?r WHERE {{
              VALUES ?p {{ {' '.join(EDGE_PROPS)} }}
              ?a a dbo:MusicGenre . ?a ?p ?r .
              OPTIONAL {{ ?r dbo:wikiPageRedirects ?red }}
              BIND(COALESCE(?red, ?r) AS ?b)
              FILTER NOT EXISTS {{ ?b a dbo:MusicGenre }} }} }}""")
    origins = _page(
        src, "?g ?o",
        """?g a dbo:MusicGenre ; dbp:culturalOrigins ?o . FILTER(isLiteral(?o) && STR(?o) != "")""",
        "?g ?o")
    return {"nodes": nodes, "edges": edges, "dropped_non_genre": dropped_non_genre,
            "origins": origins, "influence_probe": probe_artist_influence(src)}


def probe_artist_influence(src: Source) -> dict[str, int]:
    """Can musician-to-musician influence be isolated in DBpedia?"""
    def n(where: str, select: str = "?a ?b") -> int:
        return sparql.scalar(
            src, ENDPOINT,
            f"SELECT (COUNT(*) AS ?n) WHERE {{ SELECT DISTINCT {select} WHERE {{ {where} }} }}")

    musical = "VALUES ?t { dbo:MusicalArtist dbo:Band }"
    return {
        "influencedBy_all": n("?a dbo:influencedBy ?b"),
        "influencedBy_musician_both_ends": n(f"?a dbo:influencedBy ?b . ?a a ?t . ?b a ?u . "
                                             f"{musical} VALUES ?u {{ dbo:MusicalArtist dbo:Band }}"),
        "influencedBy_musician_either_end": n(f"?a dbo:influencedBy ?b . ?a a ?t . {musical}") +
                                            n(f"?a dbo:influencedBy ?b . ?b a ?t . {musical}"),
        "influencedBy_with_music_genre": n("?a dbo:influencedBy ?b . ?a dbo:genre ?g . "
                                           "?g a dbo:MusicGenre"),
        "musicians_total": n("?a a dbo:MusicalArtist", "?a"),
        "dbp_influences_on_musicians": n("?a a dbo:MusicalArtist . ?a dbp:influences ?b"),
    }
