"""Turn the groups read from MusicBrainz into the album table, artist lists and genre lists."""
from __future__ import annotations

from dataclasses import dataclass

from . import pick, selection
from .titles import secondary_guess
from .urls import PLATFORMS


@dataclass
class Result:
    albums: list[pick.Group]              # the album table; an album index is a position here
    artist_albums: list[list[int]]        # artist slot -> album indices, in rank order
    genre_albums: dict[int, list[int]]    # genre node -> album indices, early to late
    coverage: dict


def assemble(sel: selection.Selection, per_slot: dict[int, list[pick.Group]]) -> Result:
    albums: list[pick.Group] = []
    index: dict[str, int] = {}
    ranked: dict[int, list[pick.Group]] = {}
    artist_albums: list[list[int]] = []
    for slot in range(len(sel.mbids)):
        top = pick.top_albums(per_slot.get(slot, []))
        ranked[slot] = top
        row = []
        for g in top:
            if g.gid not in index:
                index[g.gid] = len(albums)
                albums.append(g)
            row.append(index[g.gid])
        artist_albums.append(row)

    genre_albums: dict[int, list[int]] = {}
    for genre, slots in sel.genre_artists.items():
        tour = pick.start_here([ranked[s] for s in slots if ranked[s]])
        if tour:
            genre_albums[genre] = [index[g.gid] for g in tour]
    return Result(albums, artist_albums, genre_albums, coverage(sel, albums, artist_albums, genre_albums))


def coverage(sel: selection.Selection, albums: list[pick.Group], artist_albums: list[list[int]],
             genre_albums: dict[int, list[int]]) -> dict:
    n = len(albums)
    share = lambda k: round(k / n, 4) if n else None
    with_ids = {p: sum(1 for g in albums if p in g.ids) for p in PLATFORMS}
    guesses: dict[str, int] = {}
    for g in albums:
        c = secondary_guess(g.title)
        if c:
            guesses[c] = guesses.get(c, 0) + 1
    return {
        "artists": len(sel.mbids),
        "artistsWithAlbums": sum(1 for a in artist_albums if a),
        "artistsWithEpsOnly": sum(1 for a in artist_albums if a and albums[a[0]].primary_type == "EP"),
        "albums": n,
        "albumLinks": sum(len(a) for a in artist_albums),
        "genresWithExampleArtists": len(sel.genre_artists),
        "genresWithStartHere": len(genre_albums),
        "withBarcode": sum(1 for g in albums if g.barcode),
        "withBarcodeShare": share(sum(1 for g in albums if g.barcode)),
        "withYear": sum(1 for g in albums if g.year is not None),
        "withPlatformId": with_ids,
        "withPlatformIdShare": {p: share(k) for p, k in with_ids.items()},
        "withNoPlatformId": sum(1 for g in albums if not g.ids),
        "withNoPlatformIdShare": share(sum(1 for g in albums if not g.ids)),
        "needAppleLookupByBarcode": sum(1 for g in albums if "apple" not in g.ids and g.barcode),
        "noAppleIdAndNoBarcode": sum(1 for g in albums if "apple" not in g.ids and not g.barcode),
        "titleGuessedSecondaryType": guesses,
    }
