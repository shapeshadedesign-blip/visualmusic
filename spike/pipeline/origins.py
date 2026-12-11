"""python -m pipeline.origins [--bundle DIR] [--out FILE] [--offline] [--refresh]

Where each genre began: the place of its location of formation (P740) or, failing that, its
country of origin (P495), with the place's English label and coordinate (P625), from Wikidata.
Writes origins.json next to the bundle it was built for. Read-only SELECTs, batched by VALUES,
at most 5 in parallel; responses are cached like the rest of the spike."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import sparql, wikidata
from .http import Source

FORMAT, FORMAT_VERSION = "music-visual-origins", 1
ATTRIBUTION = "Origins from Wikidata (CC0)."
BATCH = 200
WORKERS = 5
# Lower index wins: the place a genre formed in beats the country it comes from.
PROPS = ("P740", "P495")
GENRE_ID = re.compile(r"genre:wd:(Q\d+)$")
WKT_POINT = re.compile(r"^Point\(\s*(-?[\d.]+(?:[eE][-+]?\d+)?)\s+(-?[\d.]+(?:[eE][-+]?\d+)?)\s*\)$")

SPIKE = Path(__file__).resolve().parents[1]
DEFAULT_BUNDLE = SPIKE.parent / "app" / "public" / "data"


def parse_point(wkt: str) -> tuple[float, float] | None:
    """Wikidata writes a coordinate as WKT `Point(lon lat)`. Returns (lat, lon), or None when the
    text is not a point or a value is not finite or outside the globe."""
    m = WKT_POINT.match(wkt.strip())
    if not m:
        return None
    try:
        lon, lat = float(m.group(1)), float(m.group(2))
    except ValueError:
        return None
    if not (math.isfinite(lat) and math.isfinite(lon)) or not -90 <= lat <= 90 or not -180 <= lon <= 180:
        return None
    return lat, lon


def genre_nodes(labels: dict) -> dict[str, int]:
    """Wikidata genre id -> node index, for the genres whose stable id is a Wikidata item."""
    out: dict[str, int] = {}
    for node, ident in enumerate(labels["ids"]):
        m = GENRE_ID.match(ident)
        if m:
            out[m.group(1)] = node
    return out


def _query(prop: str, qids: list[str]) -> str:
    # One property per query: a UNION of both made Wikidata plan the coordinate join first and
    # time out (502 after 60 s) even for five genres; separately each answers in well under a second.
    values = " ".join(f"wd:{q}" for q in qids)
    return (f"SELECT ?g ?prop ?place ?label ?coord WHERE {{ VALUES ?g {{ {values} }} "
            f"?g wdt:{prop} ?place . ?place wdt:P625 ?coord . "
            'OPTIONAL { ?place rdfs:label ?label FILTER(LANG(?label) = "en") } '
            f'BIND("{prop}" AS ?prop) }}')


def fetch_rows(src: Source, qids: list[str]) -> list[dict[str, str]]:
    """Every (genre, property, place, label, coordinate) row for the genres, in query batches."""
    jobs = [(prop, batch) for batch in sparql.chunks(sorted(qids), BATCH) for prop in PROPS]
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        pages = list(pool.map(lambda j: sparql.run(src, wikidata.ENDPOINT, _query(*j)), jobs))
    return [row for page in pages for row in page]


def choose(rows: list[dict[str, str]]) -> tuple[dict[str, dict], dict[str, int]]:
    """One origin per genre: P740 before P495, then the lowest place QID. Rows that cannot be used
    are counted by reason in the second result, never silently dropped."""
    skipped = {"bad_coordinate": 0, "no_english_label": 0, "unknown_property": 0, "malformed_row": 0}
    best: dict[str, tuple] = {}
    for row in rows:
        try:
            g = wikidata.qid(row["g"])
            place_qid = wikidata.qid(row["place"])
            prop = row["prop"]
            coord = row["coord"]
        except KeyError:
            skipped["malformed_row"] += 1
            continue
        if prop not in PROPS:
            skipped["unknown_property"] += 1
            continue
        point = parse_point(coord)
        if point is None:
            skipped["bad_coordinate"] += 1
            continue
        label = (row.get("label") or "").strip()
        if not label:
            skipped["no_english_label"] += 1
            continue
        key = (PROPS.index(prop), int(place_qid[1:]) if place_qid[1:].isdigit() else math.inf,
               point)
        if g not in best or key < best[g][0]:
            best[g] = (key, label, point)
    chosen = {g: {"via": key[0], "label": label, "lat": point[0], "lon": point[1]}
              for g, (key, label, point) in best.items()}
    return chosen, skipped


def assemble(chosen: dict[str, dict], node_of: dict[str, int], bundle: dict) -> dict:
    nodes = sorted(node_of[g] for g in chosen if g in node_of)
    by_node = {node_of[g]: chosen[g] for g in chosen if g in node_of}
    places: dict[str, int] = {}
    cols: dict[str, list] = {"nodes": nodes, "lat": [], "lon": [], "place": [], "via": []}
    for n in nodes:
        o = by_node[n]
        cols["lat"].append(round(o["lat"], 3))
        cols["lon"].append(round(o["lon"], 3))
        cols["place"].append(places.setdefault(o["label"], len(places)))
        cols["via"].append(o["via"])
    return {"format": FORMAT, "formatVersion": FORMAT_VERSION, "attribution": ATTRIBUTION,
            "bundle": bundle, "places": list(places), "genres": cols}


def bundle_fingerprint(bundle_dir: Path) -> tuple[dict, dict]:
    """The bundle's counts and the hashes of the two files node indices depend on. The files on
    disk must match manifest.json, otherwise the indices written here would point at other nodes."""
    manifest = json.loads((bundle_dir / "manifest.json").read_text())
    files = {f["name"]: f["sha256"] for f in manifest["files"]}
    sha = {}
    for name in ("nodes.bin", "labels.json"):
        digest = hashlib.sha256((bundle_dir / name).read_bytes()).hexdigest()
        if digest != files[name]:
            raise SystemExit(f"{name} does not match manifest.json: rebuild the bundle or the manifest")
        sha[name] = digest
    c = manifest["counts"]
    counts = {"nodes": c["nodes"], "genres": c["genres"], "artists": c["artists"]}
    labels = json.loads((bundle_dir / "labels.json").read_text())
    if len(labels["ids"]) != counts["nodes"]:
        raise SystemExit("labels.json and manifest.json disagree on the node count")
    return {"counts": counts, "sha256": sha}, labels


def check(doc: dict) -> None:
    g, n_genres = doc["genres"], doc["bundle"]["counts"]["genres"]
    n = len(g["nodes"])
    if any(len(g[k]) != n for k in ("lat", "lon", "place", "via")):
        raise ValueError("origins arrays have different lengths")
    if any(a >= b for a, b in zip(g["nodes"], g["nodes"][1:])) or (n and g["nodes"][0] < 0):
        raise ValueError("origin nodes are not ascending and unique")
    if n and g["nodes"][-1] >= n_genres:
        raise ValueError("an origin node is not a genre")
    if not all(-90 <= v <= 90 for v in g["lat"]) or not all(-180 <= v <= 180 for v in g["lon"]):
        raise ValueError("a coordinate is out of range")
    if not all(0 <= p < len(doc["places"]) for p in g["place"]) or not set(g["via"]) <= {0, 1}:
        raise ValueError("a place index or via is invalid")


def main() -> int:
    ap = argparse.ArgumentParser(prog="pipeline.origins")
    ap.add_argument("--bundle", type=Path, default=DEFAULT_BUNDLE)
    ap.add_argument("--out", type=Path, default=None, help="default: <bundle>/origins.json")
    ap.add_argument("--offline", action="store_true", help="use cache only; a cache miss is an error")
    ap.add_argument("--refresh", action="store_true", help="ignore the cache and refetch")
    args = ap.parse_args()

    bundle, labels = bundle_fingerprint(args.bundle)
    node_of = genre_nodes(labels)
    src = wikidata.new_source(args.offline, args.refresh)
    rows = fetch_rows(src, list(node_of))
    chosen, skipped = choose(rows)
    doc = assemble(chosen, node_of, bundle)
    check(doc)
    out = args.out or args.bundle / "origins.json"
    out.write_bytes(json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode())

    via = doc["genres"]["via"]
    print(json.dumps({"wikidataGenres": len(node_of), "rows": len(rows),
                      "withFormationPlace": via.count(0), "countryOnly": via.count(1),
                      "withNeither": len(node_of) - len(via), "places": len(doc["places"]),
                      "skippedRows": skipped, "requests": src.stats}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
