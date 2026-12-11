"""Write albums.json, albums.manifest.json and the albums section of the bundle README."""
from __future__ import annotations

import gzip
import hashlib
import json
from pathlib import Path

from .. import dump
from . import checks, pick, selection, titles
from .build import Result
from .urls import PLATFORMS

FORMAT, FORMAT_VERSION = "music-visual-albums", 1
ATTRIBUTION = ("Album data from MusicBrainz core data (CC0). Platform ids are used only to link out. "
               "Covers come from the Cover Art Archive by release group id at runtime.")
README_BEGIN, README_END = "<!-- albums:begin -->", "<!-- albums:end -->"


def _csr(rows: list[list[int]]) -> tuple[list[int], list[int]]:
    start, flat = [0], []
    for row in rows:
        flat += row
        start.append(len(flat))
    return start, flat


def columns(r: Result) -> dict[str, list]:
    a = r.albums
    num = lambda g, p: int(g.ids[p]) if p in g.ids else None
    return {
        "mbid": [g.gid for g in a],
        "title": [g.title for g in a],
        "year": [g.year for g in a],
        "upc": [g.barcode for g in a],
        "spotify": [g.ids.get("spotify") for g in a],
        "apple": [num(g, "apple") for g in a],
        "tidal": [num(g, "tidal") for g in a],
        "youtube": [g.ids.get("youtube") for g in a],
    }


def write(r: Result, sel: selection.Selection, bundle_dir: Path, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    cols = columns(r)
    checks.check_albums(cols)
    a_start, a_flat = _csr(r.artist_albums)
    g_nodes = sorted(r.genre_albums)
    g_start, g_flat = _csr([r.genre_albums[g] for g in g_nodes])
    artists = {"firstNode": sel.first_node, "start": a_start, "albums": a_flat}
    genres = {"nodes": g_nodes, "start": g_start, "albums": g_flat}
    n_genres = sel.fingerprint["counts"]["genres"]
    checks.check_lists(len(r.albums), artists, genres, len(sel.mbids), sel.first_node, n_genres, cols["title"])
    checks.check_result(r, sel)

    blob = json.dumps({"format": FORMAT, "formatVersion": FORMAT_VERSION, "bundleKey": sel.fingerprint["key"],
                       "albums": cols, "artists": artists, "genres": genres},
                      ensure_ascii=False, separators=(",", ":")).encode()
    (out_dir / "albums.json").write_bytes(blob)
    meta = dump.meta()
    manifest = {
        "format": FORMAT, "formatVersion": FORMAT_VERSION,
        "attribution": ATTRIBUTION,
        "bundle": sel.fingerprint,
        "nodeOrder": {
            "artistFirstNode": sel.first_node, "artistSlots": len(sel.mbids),
            "note": "Artist slot i is bundle node artistFirstNode + i (the artists the bundle ranks most "
                    "notable). Genre nodes are bundle node indices. Rebuild when bundle.sha256 or "
                    "bundle.key no longer matches manifest.json."},
        "source": {"musicbrainzDump": meta["stream"]["folder"], "schemaSequence": meta.get("schema_sequence")},
        "limits": {"albumsPerArtist": pick.ALBUMS_PER_ARTIST, "startHerePerGenre": pick.START_PER_GENRE,
                   "startHerePerArtist": pick.START_PER_ARTIST},
        "columns": list(cols),
        "counts": {"albums": len(r.albums), "artistsWithAlbums": r.coverage["artistsWithAlbums"],
                   "genresWithStartHere": len(r.genre_albums)},
        "coverage": r.coverage,
        "files": [{"name": "albums.json", "bytes": len(blob), "gzipBytes": len(gzip.compress(blob, 9, mtime=0)),
                   "sha256": hashlib.sha256(blob).hexdigest()}],
    }
    (out_dir / "albums.manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False) + "\n")
    checks.verify(out_dir, bundle_dir)
    update_readme(bundle_dir / "README.md", manifest)
    return manifest


def update_readme(path: Path, m: dict) -> None:
    """Replace the albums section (between the markers) or append it; the rest of the file is untouched."""
    text = path.read_text()
    section = f"{README_BEGIN}\n{readme_section(m)}\n{README_END}\n"
    if README_BEGIN in text:
        head, rest = text.split(README_BEGIN, 1)
        tail = rest.split(README_END, 1)[1].lstrip("\n") if README_END in rest else ""
        text = head + section + (("\n" + tail) if tail else "")
    else:
        text = text.rstrip("\n") + "\n\n" + section
    path.write_text(text)


def _pct(x: float | None) -> str:
    return "n/a" if x is None else f"{100 * x:.1f}%"


def readme_section(m: dict) -> str:
    c, f = m["coverage"], m["files"][0]
    pf = c["withPlatformIdShare"]
    live = "\n".join(f"  - `{p}`" for p in titles.PATTERNS["live"])
    comp = "\n".join(f"  - `{p}`" for p in titles.PATTERNS["compilation"])
    guessed = ", ".join(f"{v:,} {k}" for k, v in c["titleGuessedSecondaryType"].items()) or "none"
    ost = "\n".join(f"  - `{p}`" for p in titles.PATTERNS["soundtrack"] + titles.PATTERNS["remix"])
    return f"""## Albums (listening data)

Album data comes from MusicBrainz core data (CC0). Spotify, Apple, Tidal and YouTube ids are kept only so the
app can link out to those services; no other platform data is stored. Cover art is not shipped: it comes from the
Cover Art Archive by release group id at runtime. Written by
`cd spike && uv run python -m pipeline.albums` (offline, reads the MusicBrainz tables in `spike/data/parquet/`;
the output is identical on every rerun). Rerunning `pipeline.webexport` rewrites this whole README, so rerun the
albums step afterwards to restore this section.

Files (`albums.manifest.json` is the machine-readable form; read it first):

| File | Bytes | Gzip bytes |
|---|---|---|
| albums/albums.json | {f['bytes']:,} | {f['gzipBytes']:,} |

Also `albums/albums.manifest.json` (counts, coverage, the bundle fingerprint and the checksum of `albums.json`).

### Which bundle they belong to

Album lists are keyed by bundle node index, so they are only valid for the bundle they were built from.
`albums.manifest.json` has `bundle.key` (a short hash over the three bundle file checksums) and `bundle.sha256`
(`nodes.bin`, `edges.bin`, `labels.json`). If these differ from `manifest.files[].sha256` of the bundle in use, the
album data is stale: do not show it, rebuild it. `albums.json` repeats the key as `bundleKey`.

### Format of albums.json

One JSON object (`format` "{m['format']}", `formatVersion` {m['formatVersion']}):

- `albums`: the album table, one array per column, all the same length; an album index is a position in these
  arrays. Columns: `mbid` (MusicBrainz release group id; the Cover Art Archive serves art for it), `title`,
  `year` (first release year or null), `upc` (12 digit UPC or 13 digit EAN, or null), `spotify` (22 character
  album id or null), `apple` (Apple Music or iTunes album id as a number, or null), `tidal` (album id as a
  number, or null), `youtube` (YouTube Music or YouTube auto-generated album playlist id, `OLAK5uy_...`, or null).
- `artists`: `firstNode`, `start`, `albums`. Artist slot `i` is bundle node `firstNode + i`, the
  {m['nodeOrder']['artistSlots']:,} most notable artists. Its album indices are
  `albums[start[i] : start[i + 1]]`, best first (see ranking); an empty range means no albums.
- `genres`: `nodes`, `start`, `albums`. For the k-th genre node `nodes[k]` (a bundle node index, ascending)
  the "start here" album indices are `albums[start[k] : start[k + 1]]`, ordered early to late. Genres not in
  `nodes` have no example artists among the artists above.

To open an album: Spotify `https://open.spotify.com/album/<spotify>`; Apple Music
`https://music.apple.com/<storefront>/album/<apple>` (the visitor's storefront; the slug is optional); Tidal
`https://tidal.com/album/<tidal>`; YouTube Music `https://music.youtube.com/playlist?list=<youtube>`. For an
album with no Apple id and a `upc`, the app can look the id up by UPC at click time (keyless iTunes lookup).
Cover art: `https://coverartarchive.org/release-group/<mbid>/front` at runtime (not shipped here).

### Rules

- Artists: the first {m['nodeOrder']['artistSlots']:,} artist nodes of the bundle (it orders artists by notability, most
  notable first). Release groups are those credited to the artist through MusicBrainz `artist_credit_name`; a
  credit naming several artists counts for each of them.
- Type: primary type Album; an artist with no Album at all falls back to EP ({c['artistsWithEpsOnly']:,} artists do).
- Ranking, best first: not guessed to be live, compilation, soundtrack or remix (see heuristic); has at least one
  of the four platform ids; earliest first-release year (rebuilt from release events as in the spike; undated
  last); title; release group id. At most {m['limits']['albumsPerArtist']} per artist.
- De-duplication: two groups of one artist with the same normalised title count as one and the better-ranked one
  stays. Normalisation ignores case, accents, punctuation and "&" versus "and", and drops edition qualifiers
  such as "(Deluxe Edition)", "[Remastered]" or " - Remastered 2009". "(Part 2)" or "(Live)" are kept.
- Barcode: of the group's releases, the most common valid barcode (12 or 13 digits, GS1 check digit correct; a
  leading-zero EAN-13 is stored as the UPC), ties to the earlier release. Invalid ones are ignored.
- Platform ids: from URL relationships on the release group and on its releases, link types "streaming" and
  "free streaming" (all four platforms) and "purchase for download" (Apple only in practice; the other stores are
  not extracted). Release groups in MusicBrainz carry none of these types, so ids come from releases. Several ids
  on one group: the most common, ties to the smaller. Patterns: `open.spotify.com/album/<id>` (also
  `intl-xx/` and `embed/` forms), `music.apple.com/<cc>/album/<slug>/<id>`, `itunes.apple.com/<cc>/album/<slug>/id<id>`,
  the slug-less and `geo.` forms, `viewAlbum?id=<id>`, `tidal.com/album/<id>`, `tidal.com/browse/album/<id>`,
  `listen.tidal.com/album/<id>`, `store.tidal.com/<cc>/album/<id>`, `tidal.com/<cc>/store/album/<id>`, and
  `list=OLAK5uy_...` on `music.youtube.com` or `www.youtube.com` (`playlist` or `watch`). Tracks, videos, artists,
  podcasts, audiobooks and ordinary YouTube playlists are ignored.
- Start here, per genre with example artists (artists with a Wikidata genre edge to it, among the artists
  above): walk them most notable first, take each artist's earliest {m['limits']['startHerePerArtist']} albums (from the
  artist's list; guessed secondary types skipped unless that is all there is), up to
  {m['limits']['startHerePerGenre']}, one album per normalised title, then sort the result early to late.

### Live and compilation albums may slip in

MusicBrainz `release_group_secondary_type` (Live, Compilation, Soundtrack, Remix, ...) was not extracted, so the
type is guessed from the title. A match demotes an album (it appears only after the plain ones) and keeps it out of
start-here lists when anything else is available; it never removes one, so such albums can still show up, and
live albums with ordinary titles will not be caught. Case-insensitive patterns:

- live:
{live}
- compilation:
{comp}
- soundtrack and remix:
{ost}

In this build the patterns match {guessed} (of {c['albums']:,} albums).

### Coverage (this build)

{c['artistsWithAlbums']:,} of {c['artists']:,} artists have at least one album; {c['albums']:,} albums in total; {c['genresWithStartHere']:,}
of {c['genresWithExampleArtists']:,} genres with example artists have a start-here list.
Share of albums with: UPC/EAN {_pct(c['withBarcodeShare'])}, Spotify id {_pct(pf['spotify'])}, Apple id {_pct(pf['apple'])},
Tidal id {_pct(pf['tidal'])}, YouTube id {_pct(pf['youtube'])}; with no platform id at all {_pct(c['withNoPlatformIdShare'])}.
{c['needAppleLookupByBarcode']:,} albums have no Apple id but a barcode (a runtime lookup by UPC can find one).
"""
