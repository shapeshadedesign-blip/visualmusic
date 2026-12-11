"""Display years: source years where they exist, an inferred year for undated genres, and the
nonlinear mapping from year to the z axis."""
from __future__ import annotations

from statistics import median

NO_YEAR = -32768  # Int16 sentinel for "no year"
# Year kinds, as stored in the Uint8 column.
KIND_NONE, KIND_SOURCE, KIND_ARTIST, KIND_INFERRED = 0, 1, 2, 3
KIND_NAMES = ("none", "source", "artist_derived", "inferred")

MAX_YEAR = 2025
# An inferred genre is placed this long after the median of its dated predecessors.
OFFSET = 5
ROUNDS = 12
# Edge types that say this genre grew out of the older end. Only these bound the year from
# below: derivative and influence links are looser and only inform the median.
STRONG = ("subclass", "subgenre", "stylistic_origin", "fusion")

# z mapping: years before PRE_YEAR are squeezed into the first PRE_SHARE of the range.
FLOOR_YEAR, PRE_YEAR, POST_YEAR = 500, 1900, 2025
PRE_SHARE = 0.18


def source_year(node: dict) -> tuple[int | None, int]:
    """(year, kind) of a genre node from the merged graph."""
    year = node.get("date_year")
    if year is None:
        return None, KIND_NONE
    return int(year), KIND_ARTIST if node.get("date_source") == "musicbrainz:artists" else KIND_SOURCE


def infer_years(genres: list[str], known: dict[str, int],
                predecessors: dict[str, list[tuple[str, str]]],
                successors: dict[str, list[str]],
                artist_years: dict[str, list[int]]) -> dict[str, int]:
    """Inferred year for each undated genre that has any evidence (others are left out).

    `known` holds the source years, `predecessors[g]` lists (older genre, edge type) pairs and
    `successors[g]` the newer ends. An undated genre takes, in rounds so the result does not
    depend on the order:
      * with dated predecessors: the median of their years plus OFFSET, never earlier than the
        latest dated strong predecessor (parent, stylistic origin, fusion parent) plus 1;
      * else with dated successors: the earliest of them minus OFFSET;
      * else the median first-release year of its linked artists.
    Years inferred in one round count as dated in the next, still reported as inferred."""
    inferred: dict[str, int] = {}
    year_of = lambda g: known.get(g, inferred.get(g))
    for _ in range(ROUNDS):
        step: dict[str, int] = {}
        for g in genres:
            if g in known or g in inferred:
                continue
            dated = [(y, t) for p, t in predecessors.get(g, ()) if (y := year_of(p)) is not None]
            if dated:
                base = median(y for y, _ in dated) + OFFSET
                strong = [y for y, t in dated if t in STRONG]
                step[g] = max(base, max(strong) + 1) if strong else base
                continue
            later = [y for s in successors.get(g, ()) if (y := year_of(s)) is not None]
            if later:
                step[g] = min(later) - OFFSET
        if not step:
            break
        inferred.update({g: clamp(round(y)) for g, y in step.items()})
    for g in genres:
        if g not in known and g not in inferred and artist_years.get(g):
            inferred[g] = clamp(round(median(artist_years[g])))
    return inferred


def clamp(y: float) -> int:
    return int(min(max(y, FLOOR_YEAR), MAX_YEAR))


def year_to_t(year: float) -> float:
    """Era position in [0, 1]: FLOOR_YEAR..PRE_YEAR use the first PRE_SHARE, with the older
    years squeezed more (square-root easing from the floor), PRE_YEAR..POST_YEAR the rest."""
    y = min(max(year, FLOOR_YEAR), POST_YEAR)
    if y < PRE_YEAR:
        return PRE_SHARE * ((y - FLOOR_YEAR) / (PRE_YEAR - FLOOR_YEAR)) ** 2
    return PRE_SHARE + (1 - PRE_SHARE) * (y - PRE_YEAR) / (POST_YEAR - PRE_YEAR)
