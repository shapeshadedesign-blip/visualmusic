"""Which albums an artist shows, in what order, and the "start here" list of a genre. Pure functions."""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field

from .titles import normalise_title, secondary_guess
from .urls import PLATFORMS

ALBUMS_PER_ARTIST = 6
START_PER_ARTIST = 2
START_PER_GENRE = 6
NO_YEAR_SORT = 10_000  # an undated album sorts after every dated one


@dataclass(frozen=True)
class Group:
    """A MusicBrainz release group credited to an artist, with what its releases and URL
    relationships say about it."""
    gid: str
    title: str
    primary_type: str                 # "Album" or "EP"
    year: int | None = None
    ids: dict[str, str] = field(default_factory=dict)   # platform -> id (see urls.PLATFORMS)
    barcode: str | None = None

    @property
    def has_link(self) -> bool:
        return any(self.ids.get(p) for p in PLATFORMS)

    @property
    def flagged(self) -> bool:
        return secondary_guess(self.title) is not None


def rank_key(g: Group) -> tuple:
    """Plain albums before suspected live or compilation ones, then groups with a streaming link,
    then earliest first-release year, then title; the id makes the order total."""
    return (g.flagged, not g.has_link, g.year if g.year is not None else NO_YEAR_SORT,
            g.title.casefold(), g.gid)


def top_albums(groups: list[Group], limit: int = ALBUMS_PER_ARTIST) -> list[Group]:
    """Albums, or EPs when the artist has no album at all; ranked; one per normalised title."""
    pool = [g for g in groups if g.primary_type == "Album"] or \
           [g for g in groups if g.primary_type == "EP"]
    chosen: list[Group] = []
    seen: set[str] = set()
    for g in sorted(pool, key=rank_key):
        key = normalise_title(g.title)
        if key in seen:
            continue
        seen.add(key)
        chosen.append(g)
        if len(chosen) == limit:
            break
    return chosen


def _year_order(g: Group) -> tuple:
    return (g.year if g.year is not None else NO_YEAR_SORT, g.title.casefold(), g.gid)


def start_here(artists_by_notability: list[list[Group]], per_artist: int = START_PER_ARTIST,
               limit: int = START_PER_GENRE) -> list[Group]:
    """A genre's tour: walk its example artists, most notable first, take each artist's earliest
    albums (at most `per_artist`, skipping suspected live or compilation ones unless that is all
    there is), stop at `limit`, and list the result from early to late."""
    picked: list[Group] = []
    seen_gids: set[str] = set()
    seen_titles: set[str] = set()
    for ranked in artists_by_notability:
        plain = [g for g in ranked if not g.flagged] or ranked
        taken = 0
        for g in sorted(plain, key=_year_order):
            key = normalise_title(g.title)
            if g.gid in seen_gids or key in seen_titles:
                continue
            picked.append(g)
            seen_gids.add(g.gid)
            seen_titles.add(key)
            taken += 1
            if taken == per_artist or len(picked) == limit:
                break
        if len(picked) == limit:
            break
    return sorted(picked, key=_year_order)


def pick_id(counts: Counter[str]) -> str | None:
    """The most common id; ties go to the smaller string so reruns agree."""
    if not counts:
        return None
    return min(counts, key=lambda k: (-counts[k], k))


def clean_barcode(raw: str | None) -> str | None:
    """A UPC-A (12 digits) or EAN-13 with a valid GS1 check digit, else None. An EAN-13 with a
    leading zero is the same code as the UPC-A without it and is returned in that form."""
    if not raw:
        return None
    code = re.sub(r"[\s-]", "", raw)
    if not code.isascii() or not code.isdigit():
        return None
    if len(code) == 14 and code[0] == "0":
        code = code[1:]
    if len(code) not in (12, 13) or not any(c != "0" for c in code):
        return None
    digits = [int(c) for c in code]
    # Weights alternate 3, 1 from the digit next to the check digit.
    total = sum(d * (3 if i % 2 == 0 else 1) for i, d in enumerate(reversed(digits[:-1])))
    if (10 - total % 10) % 10 != digits[-1]:
        return None
    return code[1:] if len(code) == 13 and code[0] == "0" else code


def pick_barcode(candidates: list[tuple[str | None, int | None]]) -> str | None:
    """candidates: (raw barcode, first release date as yyyymmdd or None) per release of one group.
    The most common valid barcode wins; ties go to the one on the earliest release, then the smaller code."""
    count: Counter[str] = Counter()
    earliest: dict[str, int] = {}
    for raw, ymd in candidates:
        code = clean_barcode(raw)
        if code is None:
            continue
        count[code] += 1
        earliest[code] = min(earliest.get(code, 10 ** 9), ymd if ymd is not None else 10 ** 9)
    if not count:
        return None
    return min(count, key=lambda c: (-count[c], earliest[c], c))
