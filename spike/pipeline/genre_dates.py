"""Date a genre from the careers of its notable artists (MusicBrainz begin years and
first release years).

An artist's career start is only a proxy: a genre exists before its first notable act is
credited with it, so these dates run late and are ranked after Wikidata and DBpedia dates.
Pure functions; the build feeds them rows from the dump tables.
"""
from __future__ import annotations

from collections import defaultdict

MIN_YEAR, MAX_YEAR = 1860, 2027
# MusicBrainz artist type ids: 1 Person, 2 Group, 5 Orchestra, 6 Choir (checked against known
# artists in the dump: The Beatles is a group, David Bowie a person). For a person the begin
# date is a birth date, so only a group's begin date says when a career started.
GROUP_TYPES = {2, 5, 6}
# A person's first release cannot come before this age; younger means a wrong date.
MIN_AGE_AT_FIRST_RELEASE = 10
# A release this many years before the formation of a group is a data error on one side.
GROUP_RELEASE_SLACK = 2
# A genre date needs this many artists starting within WINDOW years of the earliest one.
MIN_SUPPORT, WINDOW = 2, 10


def _ok(year: int | None) -> bool:
    return year is not None and MIN_YEAR <= year <= MAX_YEAR


def career_start(a: dict) -> tuple[int | None, str]:
    """(year, reason) for one artist; year is None when nothing trustworthy remains.
    `a` has begin, end, type, first_release (first release year over album, EP and single
    release groups, rebuilt from release events)."""
    begin, first, kind = a.get("begin"), a.get("first_release"), a.get("type")
    first = first if _ok(first) else None
    if kind in GROUP_TYPES:
        begin = begin if _ok(begin) else None
        if begin is None:
            return first, "group_release_only" if first else "none"
        if first is None:
            return begin, "group_begin_only"
        if first < begin - GROUP_RELEASE_SLACK:
            # One of the two is wrong; the later one avoids dating a genre too early.
            return begin, "group_release_before_formation"
        return min(begin, first), "group_both"
    if first is None:
        return None, "none"
    if begin is not None and first - begin < MIN_AGE_AT_FIRST_RELEASE:
        return None, "person_release_before_age_10"
    return first, "person_release"


def genre_date(starts: list[int]) -> tuple[int | None, int | None]:
    """(naive earliest, supported earliest). Supported: the earliest start year with at least
    MIN_SUPPORT artists starting within WINDOW years of it, so one misdated artist cannot
    date a genre alone."""
    if not starts:
        return None, None
    ys = sorted(starts)
    for i, y in enumerate(ys):
        if sum(1 for z in ys[i:] if z <= y + WINDOW) >= MIN_SUPPORT:
            return ys[0], y
    return ys[0], None


def genre_starts(artist_genres: dict[str, list[str]], activity: dict[str, dict]
                 ) -> tuple[dict[str, list[int]], dict[str, int]]:
    """genre id -> career start years of its artists; plus how each artist was resolved."""
    reasons: dict[str, int] = defaultdict(int)
    starts: dict[str, list[int]] = defaultdict(list)
    for genre_id, artist_ids in artist_genres.items():
        for artist_id in artist_ids:
            act = activity.get(artist_id)
            if act is None:
                reasons["artist_not_in_dump"] += 1
                continue
            year, why = career_start(act)
            reasons[why] += 1
            if year is not None:
                starts[genre_id].append(year)
    return starts, dict(reasons)
