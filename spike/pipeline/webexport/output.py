"""Write the bundle to disk: nodes.bin, edges.bin, labels.json, manifest.json, README.md."""
from __future__ import annotations

import gzip
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from . import binfile, bundle as bmod, checks, years

ATTRIBUTION = ("Contains data from MusicBrainz (CC0), Wikidata (CC0) and DBpedia and Wikipedia "
               "(CC BY-SA); the merged graph is shared under CC BY-SA.")

EDGE_LEGEND = {
    "subclass": "Wikidata subclass of. Parent genre to child genre (hierarchy).",
    "subgenre": "DBpedia musicSubgenre and MusicBrainz has subgenre. Parent to child (hierarchy).",
    "stylistic_origin": "DBpedia stylisticOrigin. The genre it grew out of, to the new genre.",
    "derivative": "DBpedia derivative. A genre to a form derived from it.",
    "fusion": "DBpedia musicFusionGenre and MusicBrainz fusion of. A parent genre to the fusion genre.",
    "genre_influence": "MusicBrainz has influences of and Wikidata influenced by, between genres. Influencer to influenced.",
    "artist_influence": "Wikidata influenced by (P737), between two musicians. Influencer to influenced.",
    "artist_genre": "Wikidata genre (P136). Genre to artist (the genre is the older end).",
}
NODE_COLUMNS = (
    ("x", "float32", "Map x, in map units; the 99th percentile genre distance from the centre is 1000."),
    ("y", "float32", "Map y, same units."),
    ("z", "float32", "Era axis, from year by a nonlinear map (see zMap); bounded by bbox."),
    ("size", "float32", "Notability 0..1, log scaled; comparable within a kind only."),
    ("year", "int16", "Display year, or -32768 for none; see yearKind for how reliable it is."),
    ("degree", "uint16", "Number of edges in this bundle that touch the node (clipped at 65535)."),
    ("family", "uint8", "Index into families. Artists inherit the family of their primary genre."),
    ("kind", "uint8", "0 genre, 1 artist. Genres come first, then artists."),
    ("yearKind", "uint8", "0 none, 1 source (Wikidata or DBpedia date), 2 artist-derived, 3 inferred."),
    ("flags", "uint8", "Bit 0: genre with no genre-to-genre edge (placed on the island)."),
    ("depth", "uint8", "Spanning-tree depth of a genre in the hierarchy (root 0), 255 for none."),
    ("parent", "int32", "Spanning-tree parent (node index) of a genre, -1 for none."),
    ("anchor", "int32", "Primary genre (node index) of an artist, -1 for none (and for every genre)."),
)


def _gz(data: bytes) -> int:
    return len(gzip.compress(data, 9, mtime=0))


def write(b: bmod.Bundle, out_dir: Path, source_meta: dict, extra: dict) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    n, g = len(b.ids), b.n_genres
    checks.check_arrays(b.ids, g, b.cols, b.edges, b.edge_type, b.edge_sources, b.edge_flags,
                        len(b.family_names), len(bmod.EDGE_TYPES))
    node_cols = [(name, dt, b.cols[name], desc) for name, dt, desc in NODE_COLUMNS]
    nodes_blob, node_entries = binfile.pack(node_cols)
    edge_blob, edge_entries = binfile.pack([
        ("pairs", "uint32", b.edges, "Node index pairs (from, to), older to newer, flattened row-major."),
        ("type", "uint8", b.edge_type, "Index into edgeTypes."),
        ("sources", "uint8", b.edge_sources, "How many source datasets state the edge (1 to 3)."),
        ("flags", "uint8", b.edge_flags, "Bit 0: edge belongs to the genre spanning tree."),
    ])
    labels = json.dumps({"ids": b.ids, "mbids": b.mbids, "labels": b.labels},
                        ensure_ascii=False, separators=(",", ":")).encode()
    files = {"nodes.bin": nodes_blob, "edges.bin": edge_blob, "labels.json": labels}
    for name, blob in files.items():
        (out_dir / name).write_bytes(blob)

    x, y, z = b.cols["x"], b.cols["y"], b.cols["z"]
    fam_rows = []
    for i, name in enumerate(b.family_names):
        sel = b.cols["family"][:g] == i
        sel &= (b.cols["flags"][:g] & 1) == 0
        fam_rows.append({
            "index": i, "name": name, "hue": b.family_hues[i] if i < len(b.family_hues) else None,
            "rootGenres": b.family_roots[i],
            "genres": int((b.cols["family"][:g] == i).sum()),
            "artists": int((b.cols["family"][g:] == i).sum()),
            "centroid": [round(float(np.median(x[:g][sel])), 1), round(float(np.median(y[:g][sel])), 1)]
            if sel.any() else None})
    counts_by_year_kind = {}
    for kind_idx, kind_name in enumerate(bmod.NODE_KINDS):
        sel = b.cols["kind"] == kind_idx
        counts_by_year_kind[kind_name] = {
            years.KIND_NAMES[k]: int((b.cols["yearKind"][sel] == k).sum()) for k in range(4)}
    edge_counts = {t: int((b.edge_type == i).sum()) for i, t in enumerate(bmod.EDGE_TYPES)}
    manifest = {
        "format": "music-visual-bundle", "formatVersion": 1, "byteOrder": "little",
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "attribution": ATTRIBUTION,
        "source": source_meta,
        "seed": b.report["seed"],
        "counts": {"nodes": n, "genres": g, "artists": n - g, "edges": len(b.edge_type),
                   "genreNodesWithNoGenreEdge": int((b.cols["flags"][:g] & 1).sum())},
        "nodeKinds": list(bmod.NODE_KINDS),
        "edgeTypes": [{"index": i, "name": t, "count": edge_counts[t], "description": EDGE_LEGEND[t]}
                      for i, t in enumerate(bmod.EDGE_TYPES)],
        "edgeDirection": "from = older / parent / influencer, to = newer / child / influenced "
                         "(artist_genre: from is the genre, to the artist)",
        "yearKinds": [{"index": i, "name": k} for i, k in enumerate(years.KIND_NAMES)],
        "yearCoverage": counts_by_year_kind,
        "noYear": years.NO_YEAR,
        "families": fam_rows,
        "bbox": {"min": [float(x.min()), float(y.min()), float(z.min())],
                 "max": [float(x.max()), float(y.max()), float(z.max())],
                 "genreCloudRadius": 1000.0,
                 "note": "x and y span the genre cloud (radius about 1000) and the island of "
                         "genres with no genre edge to its right; z is the era axis."},
        "zMap": {"floorYear": years.FLOOR_YEAR, "preYear": years.PRE_YEAR, "postYear": years.POST_YEAR,
                 "preShare": years.PRE_SHARE, "span": bmod.Z_SPAN,
                 "formula": "t = preShare * ((y - floor) / (pre - floor))^2 for y < pre, else "
                            "preShare + (1 - preShare) * (y - pre) / (post - pre); y is clamped "
                            "to [floor, post]; z = (t - 0.5) * span. Undated genres use the "
                            "year of 1960; an undated artist takes the z of its anchor genre."},
        "files": [], "labels": {"file": "labels.json", "columns": ["ids", "mbids", "labels"],
                                "note": "JSON object of three arrays in node order; mbids hold null for none."},
        "report": extra,
    }
    for name, blob, entries, rows in (("nodes.bin", nodes_blob, node_entries, n),
                                      ("edges.bin", edge_blob, edge_entries, len(b.edge_type)),
                                      ("labels.json", labels, None, n)):
        manifest["files"].append({"name": name, "bytes": len(blob), "gzipBytes": _gz(blob),
                                  "sha256": hashlib.sha256(blob).hexdigest(), "rows": rows,
                                  **({"columns": entries} if entries else {})})
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False))
    (out_dir / "README.md").write_text(readme(manifest))
    verify(out_dir)
    return manifest


def verify(out_dir: Path) -> None:
    """Read the files back through the manifest and run the same assertions."""
    m = json.loads((out_dir / "manifest.json").read_text())
    for f in m["files"]:
        blob = (out_dir / f["name"]).read_bytes()
        assert len(blob) == f["bytes"], f"{f['name']} size differs from the manifest"
        assert hashlib.sha256(blob).hexdigest() == f["sha256"], f"{f['name']} checksum differs"
    files = {f["name"]: f for f in m["files"]}
    nb = (out_dir / "nodes.bin").read_bytes()
    eb = (out_dir / "edges.bin").read_bytes()
    cols = {c["name"]: binfile.unpack(nb, c) for c in files["nodes.bin"]["columns"]}
    ecols = {c["name"]: binfile.unpack(eb, c) for c in files["edges.bin"]["columns"]}
    lab = json.loads((out_dir / "labels.json").read_text())
    n = m["counts"]["nodes"]
    assert all(len(lab[k]) == n for k in ("ids", "mbids", "labels")), "labels not in node order"
    checks.check_arrays(lab["ids"], m["counts"]["genres"], cols, ecols["pairs"], ecols["type"],
                        ecols["sources"], ecols["flags"], len(m["families"]), len(m["edgeTypes"]))
    assert len(ecols["type"]) == m["counts"]["edges"]


def _table(headers: list[str], rows: list[list]) -> str:
    out = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return "\n".join(out)


def readme(m: dict) -> str:
    sizes = _table(["File", "Bytes", "Gzip bytes", "Rows"],
                   [[f["name"], f"{f['bytes']:,}", f"{f['gzipBytes']:,}", f"{f['rows']:,}"]
                    for f in m["files"]])
    cols = lambda f: _table(["Column", "Type", "Offset", "Length", "Meaning"],
                            [[f"`{c['name']}`", c["dtype"], c["byteOffset"], f"{c['length']:,}", c["description"]]
                             for c in next(x for x in m["files"] if x["name"] == f)["columns"]])
    fams = _table(["Index", "Family", "Hue", "Genres", "Artists", "Root genres"],
                  [[f["index"], f["name"], "grey" if f["hue"] is None else f["hue"], f["genres"],
                    f["artists"], ", ".join(f["rootGenres"]) or "none (no family root)"]
                   for f in m["families"]])
    etypes = _table(["Index", "Type", "Edges", "Meaning"],
                    [[e["index"], f"`{e['name']}`", f"{e['count']:,}", e["description"]]
                     for e in m["edgeTypes"]])
    ycov = _table(["Kind of node", *[k["name"] for k in m["yearKinds"]]],
                  [[kind, *[f"{v:,}" for v in cov.values()]] for kind, cov in m["yearCoverage"].items()])
    c, z = m["counts"], m["zMap"]
    return f"""# Music Visual data bundle

{m['attribution']}

Written by `python -m pipeline.webexport` in `spike/`. Generated {m['generatedAt']}, seed {m['seed']}.
`manifest.json` is the machine-readable form of this page: read it first, then load the files it lists.

## Files

{sizes}

All numbers are little-endian. Every column starts at a multiple of 4 bytes, so a browser can view a
column without copying, for example
`new Float32Array(buffer, col.byteOffset, col.length)` (use `Int32Array`, `Uint16Array` and so on to
match `dtype`). `manifest.files[].sha256` identifies the content (use it as a cache key).

{c['nodes']:,} nodes ({c['genres']:,} genres first, then {c['artists']:,} artists) and {c['edges']:,} edges.
Within each kind, nodes are ordered by notability (descending), so the first N of a kind are the N most
notable. `labels.json` is `{{"ids": [...], "mbids": [...], "labels": [...]}}`, three arrays in node
order; `ids` are stable (`genre:wd:Q...`, `genre:mb:<mbid>`, `genre:wp:<title>`, `artist:mb:<mbid>`),
`mbids` hold `null` for a genre without a MusicBrainz id. Load it lazily: it is the largest file.

### nodes.bin

{cols('nodes.bin')}

### edges.bin

{cols('edges.bin')}

Edge direction: `from` is the older, parent or influencer end, `to` the newer, child or influenced end.
The exception is `artist_genre`, where `from` is the genre and `to` the artist. Edges are sorted by type,
then `from`, then `to`.

## Edge types

{etypes}

`edges.flags` bit 0 marks the genre spanning tree: one parent per genre, chosen by the spike's rule
(drop a parent that is an ancestor of another parent, then most sources, most descendants, earliest
date). A pair held by both `subclass` and `subgenre` is flagged once, on the `subclass` edge. The same
tree is in `nodes.parent` and `nodes.depth`.

## Families

Genres belong to the family of their nearest non-geographic ancestor (hops over all parent edges, ties
broken by the order of the list in `pipeline/webexport/families.py`). "music of <place>" genres and
genres that have only geographic ancestors go to Regional and world. Genres with no hierarchy edge take
the weighted majority family of their linked genres. Hues are suggestions, 0 to 360, stepped around
the map so that neighbours differ; Other has none (draw it grey).

{fams}

## Years

`nodes.year` is the display year. `yearKind` says how much to trust it: 1 source (Wikidata inception or
DBpedia origins), 2 artist-derived (a genre dated from the career starts of its artists, or an artist's
own career start: group formation or first release), 3 inferred (an undated genre placed after the
median of its dated parents and origins, never before the latest of them; failing that before its dated
children; failing that at the median year of its artists), 0 none. Coverage:

{ycov}

## Layout

Map units: the genre cloud has radius about 1000 around the origin; the genres with no genre edge sit on
a separate disc to its right (`flags` bit 0), so the renderer can hide or label them as a group.
`z` is the era: {z['formula']}

Bounding box: min {m['bbox']['min']}, max {m['bbox']['max']}.

## Licence

{m['attribution']}
"""
