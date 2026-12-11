"""Read the web bundle (app/public/data) to find the artists to build albums for, the genres they
exemplify, and a fingerprint of the bundle the node indices belong to."""
from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ..webexport import binfile

BUNDLE_FILES = ("nodes.bin", "edges.bin", "labels.json")
ARTIST_LIMIT = 5000


@dataclass(frozen=True)
class Selection:
    first_node: int                        # node index of artist slot 0; slot i is node first_node + i
    mbids: list[str]                       # slot -> MusicBrainz artist id
    names: list[str]                       # slot -> artist label, for reports
    genre_artists: dict[int, list[int]]    # genre node -> artist slots, most notable first
    fingerprint: dict


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load(bundle_dir: Path, limit: int = ARTIST_LIMIT) -> Selection:
    manifest = json.loads((bundle_dir / "manifest.json").read_text())
    files = {f["name"]: f for f in manifest["files"]}
    sums = {name: _sha(bundle_dir / name) for name in BUNDLE_FILES}
    for name, digest in sums.items():
        if digest != files[name]["sha256"]:
            raise SystemExit(f"{name} does not match manifest.json: rebuild the bundle or the manifest")

    counts = manifest["counts"]
    n_genres, n_artists = counts["genres"], counts["artists"]
    slots = min(limit, n_artists)
    nodes = (bundle_dir / "nodes.bin").read_bytes()
    cols = {c["name"]: binfile.unpack(nodes, c) for c in files["nodes.bin"]["columns"]}
    assert (cols["kind"][:n_genres] == 0).all() and (cols["kind"][n_genres:] == 1).all(), \
        "bundle order changed: genres must come first, then artists"
    size = cols["size"][n_genres:]
    assert (np.diff(size) <= 0).all(), "artists are not ordered by notability, most notable first"

    labels = json.loads((bundle_dir / "labels.json").read_text())
    first = n_genres
    mbids = labels["mbids"][first:first + slots]
    assert all(mbids) and len(set(mbids)) == slots, "an artist node has no MusicBrainz id, or one repeats"
    for slot in range(slots):
        assert labels["ids"][first + slot] == f"artist:mb:{mbids[slot]}", "labels ids and mbids disagree"

    edge_type = next(t["index"] for t in manifest["edgeTypes"] if t["name"] == "artist_genre")
    edges = (bundle_dir / "edges.bin").read_bytes()
    ecols = {c["name"]: binfile.unpack(edges, c) for c in files["edges.bin"]["columns"]}
    pairs = ecols["pairs"].reshape(-1, 2)[ecols["type"] == edge_type]
    by_genre: dict[int, set[int]] = defaultdict(set)
    for genre, artist in pairs.tolist():
        assert genre < n_genres <= artist, "artist_genre edge must run from a genre to an artist"
        if artist < first + slots:
            by_genre[genre].add(artist - first)
    genre_artists = {g: sorted(s) for g, s in sorted(by_genre.items())}  # slot order is notability order

    fingerprint = {
        "manifest": "manifest.json", "format": manifest["format"],
        "formatVersion": manifest["formatVersion"], "generatedAt": manifest["generatedAt"],
        "seed": manifest["seed"],
        "counts": {"nodes": counts["nodes"], "genres": n_genres, "artists": n_artists},
        "sha256": sums,
        "key": hashlib.sha256("\n".join(f"{n}:{sums[n]}" for n in BUNDLE_FILES).encode()).hexdigest()[:16],
    }
    return Selection(first, list(mbids), labels["labels"][first:first + slots], genre_artists, fingerprint)
