"""Sanity assertions on the album data: run on the built result before writing and on the files
read back afterwards."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

from . import pick, selection
from .build import Result
from .titles import normalise_title

YEAR_MIN, YEAR_MAX = 1860, 2027   # the release-event window of pipeline/dump.py
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
SPOTIFY = re.compile(r"[A-Za-z0-9]{22}")
YOUTUBE = re.compile(r"OLAK5uy_[A-Za-z0-9_-]{20,40}")


def check_albums(columns: dict[str, list]) -> None:
    """The album table as written: one list per column, all the same length."""
    n = len(columns["mbid"])
    for name, col in columns.items():
        assert len(col) == n, f"album column {name} has {len(col)} rows, expected {n}"
    assert len(set(columns["mbid"])) == n, "duplicate release group ids in the album table"
    assert all(UUID.fullmatch(m) for m in columns["mbid"]), "album id is not a lower-case UUID"
    assert all(isinstance(t, str) and t for t in columns["title"]), "empty album title"
    assert all(y is None or YEAR_MIN <= y <= YEAR_MAX for y in columns["year"]), "album year out of range"
    assert all(b is None or (b.isdigit() and len(b) in (12, 13) and pick.clean_barcode(b) == b)
               for b in columns["upc"]), "malformed barcode"
    assert all(s is None or SPOTIFY.fullmatch(s) for s in columns["spotify"]), "malformed Spotify id"
    assert all(a is None or (isinstance(a, int) and a > 0) for a in columns["apple"]), "malformed Apple id"
    assert all(t is None or (isinstance(t, int) and t > 0) for t in columns["tidal"]), "malformed Tidal id"
    assert all(y is None or YOUTUBE.fullmatch(y) for y in columns["youtube"]), "malformed YouTube id"


def check_lists(n_albums: int, artists: dict, genres: dict, n_slots: int, first_node: int,
                n_genres: int, titles: list[str]) -> None:
    start, flat = artists["start"], artists["albums"]
    assert artists["firstNode"] == first_node and len(start) == n_slots + 1, "artist offsets have the wrong size"
    assert start[0] == 0 and start[-1] == len(flat), "artist offsets do not span the album list"
    assert all(a <= b for a, b in zip(start, start[1:])), "artist offsets decrease"
    assert all(0 <= i < n_albums for i in flat), "artist album index out of range"
    for slot in range(n_slots):
        row = flat[start[slot]:start[slot + 1]]
        assert len(row) <= pick.ALBUMS_PER_ARTIST, f"artist slot {slot} has more than {pick.ALBUMS_PER_ARTIST} albums"
        assert len(set(row)) == len(row), f"artist slot {slot} lists an album twice"
        keys = [normalise_title(titles[i]) for i in row]
        assert len(set(keys)) == len(keys), f"artist slot {slot} lists a title twice"
    nodes, gstart, gflat = genres["nodes"], genres["start"], genres["albums"]
    assert len(gstart) == len(nodes) + 1 and gstart[0] == 0 and gstart[-1] == len(gflat), \
        "genre offsets do not span the album list"
    assert nodes == sorted(set(nodes)) and all(0 <= g < n_genres for g in nodes), "genre node out of range"
    assert all(0 <= i < n_albums for i in gflat), "genre album index out of range"
    for k in range(len(nodes)):
        row = gflat[gstart[k]:gstart[k + 1]]
        assert 1 <= len(row) <= pick.START_PER_GENRE, f"genre node {nodes[k]} has {len(row)} albums"
        assert len(set(row)) == len(row), f"genre node {nodes[k]} lists an album twice"


def check_result(r: Result, sel: selection.Selection) -> None:
    assert len(r.artist_albums) == len(sel.mbids), "one album list per artist slot"
    assert set(r.genre_albums) <= set(sel.genre_artists), "start-here list for a genre without example artists"
    for genre, row in r.genre_albums.items():
        pool = {i for slot in sel.genre_artists[genre] for i in r.artist_albums[slot]}
        assert set(row) <= pool, f"genre node {genre} lists an album from outside its example artists"


def verify(out_dir: Path, bundle_dir: Path) -> None:
    """Read the written files back: checksums, the bundle fingerprint against the bundle now on
    disk, and the same assertions on the stored arrays."""
    m = json.loads((out_dir / "albums.manifest.json").read_text())
    for f in m["files"]:
        blob = (out_dir / f["name"]).read_bytes()
        assert len(blob) == f["bytes"], f"{f['name']} size differs from its manifest"
        assert hashlib.sha256(blob).hexdigest() == f["sha256"], f"{f['name']} checksum differs"
    data = json.loads((out_dir / "albums.json").read_text())
    bundle = json.loads((bundle_dir / "manifest.json").read_text())
    want = {f["name"]: f["sha256"] for f in bundle["files"] if f["name"] in selection.BUNDLE_FILES}
    assert m["bundle"]["sha256"] == want, "albums were built for a different bundle than the one on disk"
    assert data["bundleKey"] == m["bundle"]["key"], "albums.json and its manifest name different bundles"
    columns = data["albums"]
    check_albums(columns)
    n_genres = bundle["counts"]["genres"]
    assert m["nodeOrder"]["artistFirstNode"] == n_genres == data["artists"]["firstNode"], "artist nodes must follow the genres"
    check_lists(len(columns["mbid"]), data["artists"], data["genres"], m["nodeOrder"]["artistSlots"],
                n_genres, n_genres, columns["title"])
    assert m["counts"]["albums"] == len(columns["mbid"]), "album count differs from its manifest"
