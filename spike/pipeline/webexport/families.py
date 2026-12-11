"""Colour families: group genres under the nearest non-geographic family root.

Wikidata puts places in the genre tree ("regional music" with "music of <place>" items is the
biggest root), so a genre goes to the family of its nearest non-geographic ancestor, counted in
hops over every parent edge, and only a genre with no such ancestor falls back to the regional
and world family. Pure functions over ids and label maps.
"""
from __future__ import annotations

import math
import re
from collections import defaultdict

# Listed in tie-break order: when two family roots are equally near, the earlier wins, so
# the specific families come before the broad ones. `ring` is the position around the map.
# Each family: (name, ring position, root genre labels, casefolded when matched).
FAMILIES = (
    ("Latin", 11, ("Latin music",)),
    ("Metal", 1, ("metal music", "heavy metal music")),
    ("Hip-hop and urban", 4, ("hip-hop", "urban contemporary")),
    ("Soul, funk and R&B", 6, ("rhythm and blues", "soul music", "funk", "Motown", "gospel music")),
    ("Jazz and blues", 7, ("jazz", "Outline of jazz", "blues")),
    ("Dance and club", 3, ("dance music", "electronic dance music", "club/dance music",
                           "bass music", "disco")),
    ("Electronic and experimental", 2, ("electronic music", "ambient music", "new age music",
                                        "experimental music", "Post-Industrial", "noise music",
                                        "industrial music")),
    ("Classical and art", 8, ("art music", "classical music", "ancient music", "polyphony",
                              "minimal music")),
    ("Sacred and functional", 9, ("religious music", "functional music", "chant", "hymn",
                                  "stage and screen", "film soundtrack", "event music")),
    ("Rock and punk", 0, ("rock music", "alternative music", "psychedelic music",
                          "punk rock", "hardcore punk", "independent music")),
    ("Pop", 5, ("pop music",)),
    ("Folk and country", 12, ("folk music", "country music", "contemporary folk music",
                              "singer-songwriter music", "acoustic music")),
    ("Regional and world", 10, ("ethnic music", "world music", "indigenous music")),
)
REGIONAL = "Regional and world"
OTHER = "Other"
GEOGRAPHIC = re.compile(r"^(music of |regional music$)", re.IGNORECASE)
# Hue (degrees) steps through the ring by the golden angle so ring neighbours sit far apart.
HUE_START, HUE_STEP = 350.0, 137.508


def family_names() -> list[str]:
    return [f[0] for f in FAMILIES] + [OTHER]


def family_hues() -> list[int]:
    """Suggested hue per family index (Other has none: draw it grey), rounded to 5 degrees.
    Hues follow the ring order, so families next to each other on the map differ the most."""
    ring = sorted(range(len(FAMILIES)), key=lambda i: FAMILIES[i][1])
    hue = {}
    for pos, i in enumerate(ring):
        hue[i] = int(round(((HUE_START + pos * HUE_STEP) % 360) / 5) * 5) % 360
    return [hue[i] for i in range(len(FAMILIES))]


def ring_angle_order() -> list[int]:
    """Family indices in ring order (the angular order used to seed the layout)."""
    return sorted(range(len(FAMILIES)), key=lambda i: FAMILIES[i][1])


def is_geographic(label: str | None) -> bool:
    return bool(label and GEOGRAPHIC.match(label))


def assign_families(genre_ids: list[str], labels: dict[str, str], dag_parents: dict[str, list[str]],
                    neighbours: dict[str, list[tuple[str, float]]]) -> tuple[dict[str, int], dict]:
    """Family index per genre id (index into `family_names()`), plus a stats dict.

    1. Roots are the genres whose casefolded label is in a family's root list.
    2. A breadth-first walk down from all roots at once gives each genre its nearest root
       family (ties: spec order). Geographic "music of <place>" genres are walked through but
       never become a family root.
    3. A genre no root reaches goes to the regional family when it has a geographic ancestor.
       "music of <place>" genres themselves always go there.
    4. The rest take the weighted majority family of their already-assigned neighbours
       (any edge type), up to ten rounds; what is left is Other.
    """
    names = family_names()
    other = len(names) - 1
    regional = names.index(REGIONAL)
    by_label: dict[str, list[str]] = defaultdict(list)
    for g in genre_ids:
        if labels.get(g):
            by_label[labels[g].casefold()].append(g)
    children: dict[str, list[str]] = defaultdict(list)
    for c, ps in dag_parents.items():
        for p in ps:
            children[p].append(c)
    fam: dict[str, int] = {}
    stats: dict = {}
    frontier: list[tuple[str, int]] = []
    for idx, (_, _, roots) in enumerate(FAMILIES):
        for root_label in roots:
            for g in by_label.get(root_label.casefold(), ()):
                if g not in fam or idx < fam[g]:
                    fam[g] = idx
                    frontier.append((g, idx))
    seeds = len(frontier)
    frontier = [(g, fam[g]) for g in dict.fromkeys(g for g, _ in frontier)]
    hops = {g: 0 for g, _ in frontier}
    level = 0
    while frontier:
        level += 1
        reached: dict[str, int] = {}
        for g, f in frontier:
            for c in children.get(g, ()):
                if c in fam:
                    continue
                if c not in reached or f < reached[c]:
                    reached[c] = f
        for c, f in sorted(reached.items()):
            fam[c] = f
            hops[c] = level
        frontier = sorted(reached.items())
    stats["root_seeds"] = seeds
    stats["max_hops"] = level - 1

    geo = {g for g in genre_ids if is_geographic(labels.get(g))}
    for g in geo:
        fam[g] = regional
    # Geographic ancestry: anything below a geographic genre that no family root reached.
    below_geo: set[str] = set()
    todo = list(geo)
    while todo:
        for c in children.get(todo.pop(), ()):
            if c not in below_geo:
                below_geo.add(c)
                todo.append(c)
    via_geography = 0
    for g in genre_ids:
        if g not in fam and g in below_geo:
            fam[g] = regional
            via_geography += 1
    stats["regional_by_geography"] = via_geography + len(geo)

    for _ in range(10):
        updates = {}
        for g in genre_ids:
            if g in fam:
                continue
            votes: dict[int, float] = defaultdict(float)
            for h, w in neighbours.get(g, ()):
                if h in fam:
                    votes[fam[h]] += w
            if votes:
                updates[g] = min(votes, key=lambda k: (-votes[k], k))
        if not updates:
            break
        fam.update(updates)
        stats["neighbour_rounds"] = stats.get("neighbour_rounds", 0) + 1
    stats["by_neighbours"] = sum(1 for g in genre_ids if g in fam and g not in hops
                                 and g not in geo and g not in below_geo)
    for g in genre_ids:
        fam.setdefault(g, other)
    return fam, stats


def genre_weight(score: float) -> float:
    """How much a genre says about an artist's family: its centrality (genre-to-genre links plus
    a share of its artists), log scaled so a huge genre does not drown the specific ones."""
    return math.log1p(max(score, 0.0))


def artist_family(votes: list[tuple[int, float]], other: int) -> int | None:
    """Family of an artist from its genres: `votes` holds (family index, genre weight) per genre.
    The family with the largest total weight wins (ties: the earlier listed family). The Other
    family only wins when no genre has a real family. None when there are no votes."""
    total: dict[int, float] = defaultdict(float)
    for fam, w in votes:
        total[fam] += w
    real = {f: w for f, w in total.items() if f != other}
    pool = real or total
    if not pool:
        return None
    return min(pool, key=lambda f: (-pool[f], f))
