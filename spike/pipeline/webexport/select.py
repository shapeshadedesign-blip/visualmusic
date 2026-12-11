"""Which nodes and edges go into the web bundle."""
from __future__ import annotations

from collections import defaultdict

GENRE_GENRE_TYPES = ("subclass", "subgenre", "stylistic_origin", "derivative", "fusion")
# MusicBrainz artist type ids: 1 Person, 2 Group, 3 Other, 4 Character, 5 Orchestra, 6 Choir.
PERSON, CHARACTER = 1, 4


def is_musician(node: dict, has_genre: bool, occupation_known: bool = False) -> bool:
    """A music genre (Wikidata P136) is strong evidence, but on its own it also holds for poets
    and actors who once sang. When the graph records the Wikidata occupation
    (`occupation_known`), a person with a genre and neither a musician occupation nor a single
    release on MusicBrainz is not kept. Without a genre the Wikidata musician flag is not enough
    either (it holds for writers and painters who also composed): it must come with a release on
    MusicBrainz and a type that is not a fictional character."""
    if has_genre:
        if occupation_known and node.get("mb_artist_type") == PERSON \
                and not node.get("occupation_musician") and node.get("first_release_year") is None:
            return False
        return True
    if not node.get("musician") or node.get("mb_artist_type") == CHARACTER:
        return False
    return node.get("first_release_year") is not None


def select_artists(artists: dict[str, dict], genre_ids: set[str], edges: list[dict]
                   ) -> tuple[set[str], dict]:
    """Returns (kept artist ids, report). Keep an artist that is a musician (see
    `is_musician`) and either has an artist-to-genre edge to a genre in `genre_ids` or sits on
    an influence edge with another musician."""
    with_genre: set[str] = set()
    influence: dict[str, set[str]] = defaultdict(set)
    for e in edges:
        if e["type"] == "artist_genre" and e["from"] in genre_ids and e["to"] in artists:
            with_genre.add(e["to"])
        elif e["type"] == "influence" and e["from"] in artists and e["to"] in artists:
            influence[e["from"]].add(e["to"])
            influence[e["to"]].add(e["from"])
    known = any("occupation_musician" in n for n in artists.values())
    musician = {a for a, n in artists.items() if is_musician(n, a in with_genre, known)}
    kept = {a for a in musician
            if a in with_genre or any(b in musician for b in influence.get(a, ()))}
    by_genre = kept & with_genre
    report = {
        "artists_total": len(artists), "kept": len(kept),
        "kept_by_genre_edge": len(by_genre), "kept_by_influence_only": len(kept - with_genre),
        "dropped": len(artists) - len(kept),
        "dropped_flagged_musician_without_edge": sum(
            1 for a, n in artists.items() if a not in kept and n.get("musician")
            and a not in with_genre and not influence.get(a)),
        "dropped_on_influence_edge": sum(1 for a in artists if a not in kept and influence.get(a)),
        "dropped_genre_edge_but_not_a_musician": len(with_genre - musician),
    }
    return kept, report
