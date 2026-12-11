"""Merge the three sources into one typed graph and write out/.

Edge direction convention: `from` is the older / parent / influencer, `to` is the
newer / child / influenced. Each source states its relations the other way round
in places, so every mapping below spells the flip out.
"""
from __future__ import annotations

import json
import re
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote

from . import dates, dump, genre_dates
from .checks import check_graph
from .http import CACHE_DIR

OUT = Path(__file__).resolve().parent.parent / "out"
WD = "http://www.wikidata.org/entity/"
DBR = "http://dbpedia.org/resource/"

GENRE_EDGE_TYPES = ("subclass", "stylistic_origin", "derivative", "subgenre", "fusion")
# (source, property) -> (edge type, flip). flip=True means the source states
# "to <rel> from", so from/to are swapped to get parent -> child.
DBPEDIA_MAP = {
    "http://dbpedia.org/ontology/stylisticOrigin": ("stylistic_origin", True),
    "http://dbpedia.org/ontology/derivative": ("derivative", False),
    "http://dbpedia.org/ontology/musicSubgenre": ("subgenre", False),
    "http://dbpedia.org/ontology/musicFusionGenre": ("fusion", False),
}
# MusicBrainz genre-genre link types (l_genre_genre -> link -> link_type), read from the dump:
#   subgenre       entity0 "has subgenre" entity1      -> entity0 is the parent
#   influenced by  entity0 "has influences of" entity1 -> entity1 is the influencer
#   fusion of      entity0 "is a fusion of" entity1     -> entity1 is a parent of the fusion genre
# value: (edge type, True when `from` is entity1)
MB_RELATION_MAP = {
    "subgenre": ("subgenre", False),
    "influenced by": ("influence", True),
    "fusion of": ("fusion", True),
}
DBPEDIA_PROP_NAME = {k: "dbo:" + k.rsplit("/", 1)[1] for k in DBPEDIA_MAP}


SECTION_RE = re.compile(r"^(?P<page>.+?)__(?P<section>.+?)__\d+$")


def wp_title_from_dbpedia(iri: str) -> str:
    return unquote(iri.removeprefix(DBR)).replace("_", " ")


def split_section(title: str) -> tuple[str, str | None]:
    """DBpedia also mints resources for infobox sections, named
    'Page__Section__1' (here with underscores already turned into spaces: 'Page  Section  1').
    Returns (page title, section name), or (title, None) for ordinary resources."""
    m = SECTION_RE.match(title.replace("  ", "__"))
    if not m:
        return title, None
    return m["page"].strip(), m["section"].strip()


class Graph:
    def __init__(self) -> None:
        self.nodes: dict[str, dict] = {}
        self.edges: dict[tuple[str, str, str], dict] = {}
        self.by_qid: dict[str, str] = {}
        self.by_mbid: dict[str, str] = {}
        self.by_title: dict[str, str] = {}
        self.dropped = defaultdict(int)

    def add_node(self, node_id: str, kind: str, source: str, **attrs) -> dict:
        node = self.nodes.get(node_id)
        if node is None:
            node = {"id": node_id, "type": kind, "sources": []}
            self.nodes[node_id] = node
        if source not in node["sources"]:
            node["sources"].append(source)
        for k, v in attrs.items():
            if v not in (None, "") and k not in node:
                node[k] = v
        return node

    def add_edge(self, etype: str, frm: str, to: str, source: str, prop: str) -> None:
        if frm == to:
            self.dropped["self_loop"] += 1
            return
        edge = self.edges.setdefault((etype, frm, to), {
            "from": frm, "to": to, "type": etype, "sources": [], "provenance": []})
        if source not in edge["sources"]:
            edge["sources"].append(source)
        prov = {"source": source, "property": prop}
        if prov not in edge["provenance"]:
            edge["provenance"].append(prov)


def _cache_span(source: str) -> dict:
    mtimes = [p.stat().st_mtime for p in (CACHE_DIR / source).glob("*.json")]
    if not mtimes:
        return {}
    iso = lambda t: datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d")
    return {"first": iso(min(mtimes)), "last": iso(max(mtimes)), "responses": len(mtimes)}


# --- genres ------------------------------------------------------------------

def add_wikidata_genres(g: Graph, wd: dict, facts: dict) -> dict[str, list[tuple[int, str, str]]]:
    """Returns date candidates per node id: (year, precision, source field)."""
    cand: dict[str, list] = defaultdict(list)
    for row in wd["genres"]["items"]:
        q = row["g"].removeprefix(WD)
        node = g.add_node(f"genre:wd:{q}", "genre", "wikidata", qid=q, label=row.get("label"),
                          wp_title=row.get("title"))
        g.by_qid[q] = node["id"]
        if row.get("title"):
            g.by_title.setdefault(row["title"], node["id"])
    for row in wd["genres"]["mbids"]:
        node = g.nodes[g.by_qid[row["g"].removeprefix(WD)]]
        node.setdefault("mbid", row["mb"])
        g.by_mbid.setdefault(row["mb"], node["id"])
    for row in wd["genres"]["dates"]:
        got = dates.from_wikidata_time(row["t"], row["prec"])
        if got:
            cand[g.by_qid[row["g"].removeprefix(WD)]].append((*got, f"wikidata:{row['prop']}"))
    for row in wd["genres"]["periods"]:
        got = dates.from_century_label(row["period"])
        if got:
            cand[g.by_qid[row["g"].removeprefix(WD)]].append((*got, "wikidata:P2348"))
    kinds = {"P279": "subclass", "P737": "influence"}
    for row in wd["genres"]["edges"]:
        if row["h_is_genre"] != "true":
            g.dropped["wikidata_edge_to_non_genre"] += 1
            continue
        child, parent = g.by_qid[row["g"].removeprefix(WD)], g.by_qid[row["h"].removeprefix(WD)]
        # "child subclass of parent" and "child influenced by parent": parent -> child.
        g.add_edge(kinds[row["prop"]], parent, child, "wikidata", row["prop"])
    facts["wikidata_genre_items"] = len(wd["genres"]["items"])
    facts["wikidata_date_prop_counts"] = wd["genres"]["date_prop_counts"]
    return cand


def add_musicbrainz_genres(g: Graph, mb: dict, facts: dict) -> None:
    by_name: dict[str, list[str]] = defaultdict(list)
    for node in g.nodes.values():
        if node["type"] == "genre" and node.get("label"):
            by_name[node["label"].casefold()].append(node["id"])
    method = defaultdict(int)
    for row in mb["genres"]:
        target = g.by_mbid.get(row["id"])
        how = "mbid"
        if target is None:
            candidates = [n for n in by_name.get(row["name"].casefold(), [])
                          if "mbid" not in g.nodes[n]]
            if len(candidates) == 1:
                target, how = candidates[0], "name"
        if target is None:
            how = "new"
            target = f"genre:mb:{row['id']}"
        node = g.add_node(target, "genre", "musicbrainz", label=row["name"], mbid=row["id"])
        g.by_mbid.setdefault(row["id"], node["id"])
        method[how] += 1
    facts["musicbrainz_genre_match"] = dict(method)
    facts["musicbrainz_genres_total"] = len(mb["genres"])


def add_musicbrainz_relations(g: Graph, rels: list[dict], facts: dict) -> None:
    """Genre-to-genre relations from the dump, joined to genre nodes by MusicBrainz genre ID."""
    stats = {"rows": len(rels), "by_type": defaultdict(int), "added_by_type": defaultdict(int),
             "unresolved_by_type": defaultdict(int), "unknown_type": 0}
    before = len(g.edges)
    for row in rels:
        mapped = MB_RELATION_MAP.get(row["type"])
        if mapped is None:
            stats["unknown_type"] += 1
            continue
        etype, from_second = mapped
        stats["by_type"][row["type"]] += 1
        a, b = g.by_mbid.get(row["gid0"]), g.by_mbid.get(row["gid1"])
        if a is None or b is None:
            stats["unresolved_by_type"][row["type"]] += 1
            continue
        frm, to = (b, a) if from_second else (a, b)
        had = (etype, frm, to) in g.edges
        g.add_edge(etype, frm, to, "musicbrainz", f"mb:l_genre_genre:{row['type']}")
        if not had and frm != to:
            stats["added_by_type"][row["type"]] += 1
    stats["edges_before"], stats["edges_after"] = before, len(g.edges)
    facts["musicbrainz_relations"] = {k: dict(v) if isinstance(v, defaultdict) else v
                                      for k, v in stats.items()}


def add_artist_activity(g: Graph, activity: dict[str, dict], facts: dict) -> dict[str, dict]:
    """Attach MusicBrainz begin/end years and first release year to existing artist nodes
    (matched on MBID). Returns node id -> activity for the genre dating."""
    found: dict[str, dict] = {}
    from_mb = 0
    for node in g.nodes.values():
        if node["type"] != "artist":
            continue
        act = activity.get(node["mbid"])
        if act is None:
            continue
        found[node["id"]] = act
        name = act.get("name")
        if name and not node.get("label"):
            # Wikidata keeps the name of many famous artists as a language-neutral (mul) label
            # and no English one; the MusicBrainz name is the same string.
            node["label"], node["label_source"] = name, "musicbrainz"
            from_mb += 1
        elif name and name != node["label"]:
            node["mb_name"] = name
        for key, field in (("begin_year", "begin"), ("end_year", "end"),
                           ("first_release_year", "first_release"), ("mb_artist_type", "type")):
            value = act.get(field)
            if value is None:
                continue
            if key in ("begin_year", "end_year") and not 1000 <= value <= 2027:
                g.dropped["artist_year_implausible"] += 1
                continue
            node[key] = value
    artists = sum(1 for n in g.nodes.values() if n["type"] == "artist")
    facts["artist_activity"] = {
        "artists": artists, "matched": len(found),
        "with_begin": sum(1 for a in found.values() if a["begin"] is not None),
        "with_first_release": sum(1 for a in found.values() if a["first_release"] is not None),
        "labels_from_musicbrainz": from_mb}
    return found


def mb_genre_date_candidates(g: Graph, found: dict[str, dict], facts: dict
                             ) -> tuple[dict[str, list], dict, dict]:
    """Date genres from the career starts of their artists (see genre_dates). Genres that
    carry another source's date keep it; this source ranks last."""
    artist_genres: dict[str, list[str]] = defaultdict(list)
    for (etype, frm, to) in g.edges:
        if etype == "artist_genre":
            artist_genres[frm].append(to)
    starts, reasons = genre_dates.genre_starts(artist_genres, {k: v for k, v in found.items()})
    cand: dict[str, list] = {}
    naive, supported = {}, {}
    for gid, ys in starts.items():
        n, s = genre_dates.genre_date(ys)
        naive[gid] = n
        if s is not None:
            supported[gid] = s
            cand[gid] = [(s, "year", "musicbrainz:artists")]
            g.nodes[gid]["date_support"] = sum(1 for y in ys if s <= y <= s + genre_dates.WINDOW)
    facts["genre_dating"] = {
        "genres_with_artist": len(artist_genres), "genres_with_any_start": len(starts),
        "genres_naive": sum(1 for v in naive.values() if v is not None),
        "genres_supported": len(supported), "artist_resolution": reasons,
        "min_support": genre_dates.MIN_SUPPORT, "window": genre_dates.WINDOW}
    return cand, naive, supported


def evaluate_mb_dates(g: Graph, naive: dict, supported: dict, facts: dict) -> None:
    """Compare artist-derived genre dates with the Wikidata and DBpedia dates where both exist."""
    def reference(node: dict, source: str) -> int | None:
        picks = [(d["year"], d["precision"]) for d in node.get("dates", []) if d["source"] == source]
        best = dates.best([(y, p) for y, p in picks])
        return best[0] if best else None
    out: dict = {}
    for label, year_by_genre in (("earliest", naive), ("supported", supported)):
        for ref_source in ("wikidata:P571", "dbpedia:culturalOrigins"):
            diffs = sorted(year - ref for gid, year in year_by_genre.items() if year is not None
                           and (ref := reference(g.nodes[gid], ref_source)) is not None)
            n = len(diffs)
            out[f"{label} vs {ref_source}"] = {
                "n": n, "median_diff": diffs[n // 2] if n else None,
                "within_10": sum(1 for d in diffs if abs(d) <= 10),
                "within_25": sum(1 for d in diffs if abs(d) <= 25),
                "later_by_more_than_10": sum(1 for d in diffs if d > 10),
                "earlier_by_more_than_10": sum(1 for d in diffs if d < -10)}
    facts["genre_dating"]["evaluation"] = out


def add_dbpedia_genres(g: Graph, db: dict, facts: dict) -> dict[str, list]:
    cand: dict[str, list] = defaultdict(list)
    qids_by_iri: dict[str, list[str]] = defaultdict(list)
    labels: dict[str, str] = {}
    for row in db["nodes"]:
        labels.setdefault(row["g"], row.get("label"))
        if row.get("q"):
            qids_by_iri[row["g"]].append(row["q"].removeprefix(WD))
        else:
            qids_by_iri.setdefault(row["g"], [])
    iri_to_node: dict[str, str] = {}
    method = defaultdict(int)
    for iri in sorted(labels):
        title = wp_title_from_dbpedia(iri)
        page, section = split_section(title)
        qids = sorted(qids_by_iri[iri])
        target = next((g.by_qid[q] for q in qids if q in g.by_qid), None)
        how = "qid"
        if target is None:
            target, how = g.by_title.get(title), "title"
        if target is None and section is not None and not page.startswith("List of "):
            # A section resource stands for its page's genre (the page of a list is not one).
            target, how = g.by_title.get(page), "section_page"
        if section is not None:
            title = section if page.startswith("List of ") else page
            if target is None:
                how = "new_section"
        if target is None:
            how = "new"
            target = f"genre:wd:{qids[0]}" if qids else f"genre:wp:{title}"
            if qids:
                g.by_qid[qids[0]] = target
        node = g.add_node(target, "genre", "dbpedia", label=labels[iri] or title, wp_title=title,
                          qid=qids[0] if qids else None)
        g.by_title.setdefault(title, node["id"])
        iri_to_node[iri] = node["id"]
        method[how] += 1
    facts["dbpedia_genre_match"] = dict(method)
    facts["dbpedia_section_resources"] = sum(1 for i in labels if split_section(wp_title_from_dbpedia(i))[1])
    for row in db["edges"]:
        etype, flip = DBPEDIA_MAP[row["p"]]
        a, b = iri_to_node.get(row["a"]), iri_to_node.get(row["b"])
        if a is None or b is None:
            g.dropped["dbpedia_edge_unresolved"] += 1
            continue
        frm, to = (b, a) if flip else (a, b)
        g.add_edge(etype, frm, to, "dbpedia", DBPEDIA_PROP_NAME[row["p"]])
    facts["dbpedia_edges_to_non_genre_dropped"] = db["dropped_non_genre"]
    for row in db["origins"]:
        node_id = iri_to_node.get(row["g"])
        got = dates.from_text(row["o"])
        if node_id and got:
            cand[node_id].append((*got, "dbpedia:culturalOrigins"))
    return cand


def assign_dates(g: Graph, *candidate_maps: dict[str, list]) -> None:
    order = ["wikidata:P571", "wikidata:P575", "wikidata:P580", "wikidata:P2348",
             "dbpedia:culturalOrigins", "musicbrainz:artists"]
    merged: dict[str, list] = defaultdict(list)
    for m in candidate_maps:
        for node_id, items in m.items():
            merged[node_id].extend(items)
    for node_id, items in merged.items():
        node = g.nodes[node_id]
        node["dates"] = [{"year": y, "precision": p, "source": s} for y, p, s in sorted(set(items))]
        # First field in priority order that has a candidate decides the headline date.
        for source in order:
            pick = dates.best([(y, p) for y, p, s in items if s == source])
            if pick:
                node["date_year"], node["date_precision"], node["date_source"] = (*pick, source)
                break


# --- artists -----------------------------------------------------------------

# English Wikidata labels with a typo, by item; each was checked against the MusicBrainz name. A rule would also
# rewrite the many labels that differ legitimately (initials, transliterations), so the few typos are listed.
LABEL_FIXES = {"Q29564107": "Billie Eilish", "Q99479445": "ENHYPEN", "Q18710983": "Nina Sublatti"}


def pick_mbid(mbids: set[str], activity: dict[str, dict]) -> str:
    """One Wikidata item can carry several MusicBrainz ids (an artist and its alias entries, or
    a duplicate that was never merged). The one with the most release groups is the real artist;
    ties and ids the dump does not know go by the sorted id, so the choice is stable."""
    return min(sorted(mbids), key=lambda m: (-((activity.get(m) or {}).get("release_groups") or 0), m))


def add_artists(g: Graph, wd: dict, facts: dict, activity: dict[str, dict] | None = None) -> None:
    activity = activity or {}
    mbid_of: dict[str, set[str]] = defaultdict(set)
    sitelinks: dict[str, int] = {}
    for row in wd["notable"]:
        q = row["a"].removeprefix(WD)
        mbid_of[q].add(row["m"])
        sitelinks[q] = int(row["s"])
    for row in wd["artist_edges"]:
        mbid_of[row["a"].removeprefix(WD)].add(row["ma"])
        mbid_of[row["b"].removeprefix(WD)].add(row["mb"])
    attrs: dict[str, dict] = defaultdict(lambda: {"genres": set()})
    for row in wd["artist_attrs"]:
        q = row["a"].removeprefix(WD)
        if row["kind"] == "label":
            attrs[q].setdefault("label", row["v"])
        elif row["kind"] == "musician":
            attrs[q]["musician"] = True
        elif row["kind"] == "sitelinks":
            sitelinks.setdefault(q, int(row["v"]))
        else:
            attrs[q]["genres"].add(row["v"].removeprefix(WD))
    artist_of_qid: dict[str, str] = {}
    several = 0
    # Two Wikidata items can carry the same MusicBrainz id: a duplicate item, or a wrong link (the item
    # of a physicist holding the id of a rock musician). They collapse into one artist whose name and
    # sitelinks come from the item with music evidence (a music genre, then a musician occupation), then
    # the most sitelinks (ties: the lower QID), not from whichever QID sorts first; genres and flags are
    # the union of the items.
    group: dict[str, list[str]] = defaultdict(list)
    for q in sorted(mbid_of):
        group[pick_mbid(mbid_of[q], activity)].append(q)
    collapsed = 0
    for first in sorted(group):
        qs = group[first]
        q = min(qs, key=lambda x: (not attrs[x]["genres"], not attrs[x].get("musician"),
                                   -(sitelinks.get(x) or 0), x))
        others = sorted(set().union(*(mbid_of[x] for x in qs)) - {first})
        several += bool(others)
        collapsed += len(qs) - 1
        node_id = f"artist:mb:{first}"
        occupation = any(attrs[x].get("musician") for x in qs)
        node = g.add_node(node_id, "artist", "wikidata", qid=q, mbid=first, mbid_alt=others or None,
                          label=LABEL_FIXES.get(q, attrs[q].get("label")), sitelinks=sitelinks.get(q),
                          musician=bool(occupation or any(attrs[x]["genres"] for x in qs)),
                          occupation_musician=True if occupation else None)
        for x in qs:
            artist_of_qid[x] = node["id"]
    n_genre_edges = 0
    for q, a in attrs.items():
        for genre_q in sorted(a["genres"]):
            if q in artist_of_qid and genre_q in g.by_qid:
                g.add_edge("artist_genre", g.by_qid[genre_q], artist_of_qid[q], "wikidata", "P136")
                n_genre_edges += 1
    for row in wd["artist_edges"]:
        # "a influenced by b": b -> a.
        g.add_edge("influence", artist_of_qid[row["b"].removeprefix(WD)],
                   artist_of_qid[row["a"].removeprefix(WD)], "wikidata", "P737")
    facts["artist_universe"] = {
        "notable_rows_sitelinks_ge": 10, "notable_artists": len({r["a"] for r in wd["notable"]}),
        "influence_edge_rows": len(wd["artist_edges"]), "artist_nodes": len(artist_of_qid),
        "with_several_mbids": several, "items_collapsed_into_another": collapsed}


# --- output ------------------------------------------------------------------

def write_outputs(g: Graph, facts: dict, status: dict, out: Path = OUT) -> None:
    out.mkdir(parents=True, exist_ok=True)
    nodes = sorted(g.nodes.values(), key=lambda n: n["id"])
    edges = sorted(g.edges.values(), key=lambda e: (e["type"], e["from"], e["to"]))
    meta = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "edge_direction": "from = older/parent/influencer, to = newer/child/influenced",
        "edge_types": [*GENRE_EDGE_TYPES, "influence", "artist_genre"],
        "sources": status,
        "cache_span": {s: _cache_span(s) for s in ("wikidata", "dbpedia", "musicbrainz")},
        "licence_note": "Wikidata CC0; DBpedia and Wikipedia-derived data CC BY-SA; "
                        "MusicBrainz core data CC0. No MusicBrainz tags or ratings included.",
        "counts": {"nodes": len(nodes), "edges": len(edges)},
    }
    (out / "graph.json").write_text(
        json.dumps({"meta": meta, "nodes": nodes, "edges": edges}, ensure_ascii=False,
                   separators=(",", ":")))
    # Genre-only subgraph for the static viewer (the full file is ~25 MB).
    genre_ids = {n["id"] for n in nodes if n["type"] == "genre"}
    genre_edges = [e for e in edges if e["from"] in genre_ids and e["to"] in genre_ids
                   and e["type"] != "artist_genre"]
    (out / "graph_genres.json").write_text(json.dumps(
        {"meta": meta, "nodes": [n for n in nodes if n["id"] in genre_ids], "edges": genre_edges},
        ensure_ascii=False, separators=(",", ":")))
    facts["dropped"] = dict(g.dropped)
    (out / "facts.json").write_text(json.dumps(facts, indent=1, ensure_ascii=False, sort_keys=True))
    _write_parquet(nodes, edges, out)


def _write_parquet(nodes: list[dict], edges: list[dict], out: Path) -> None:
    import duckdb
    tmp_nodes, tmp_edges = out / "_nodes.ndjson", out / "_edges.ndjson"
    tmp_nodes.write_text("\n".join(json.dumps(n, ensure_ascii=False) for n in nodes))
    tmp_edges.write_text("\n".join(json.dumps(e, ensure_ascii=False) for e in edges))
    con = duckdb.connect()
    # sample_size=-1 so rare keys (e.g. mbid on few genres) are not missed by inference.
    for name, src in (("nodes", tmp_nodes), ("edges", tmp_edges)):
        con.execute(f"COPY (SELECT * FROM read_json_auto('{src}', format='newline_delimited', "
                    f"sample_size=-1)) TO '{out / (name + '.parquet')}' (FORMAT parquet)")
    tmp_nodes.unlink()
    tmp_edges.unlink()


def build_all(raw: dict, status: dict, out: Path = OUT, report: bool = True) -> int:
    """`out` and `report=False` let a trial build write somewhere else and leave REPORT.md alone."""
    from .report import write_report
    g = Graph()
    facts: dict = {"sources_present": sorted(raw)}
    wd_dates: dict = {}
    db_dates: dict = {}
    if "wikidata" in raw:
        wd_dates = add_wikidata_genres(g, raw["wikidata"], facts)
    if "musicbrainz" in raw:
        add_musicbrainz_genres(g, raw["musicbrainz"], facts)
        facts["musicbrainz"] = {k: raw["musicbrainz"][k] for k in ("probe", "stats", "dumps")}
    if "dbpedia" in raw:
        db_dates = add_dbpedia_genres(g, raw["dbpedia"], facts)
        facts["dbpedia_influence_probe"] = raw["dbpedia"]["influence_probe"]
    has_dump = dump.available()
    facts["musicbrainz_dump"] = dump.meta() if has_dump else None
    if has_dump and "musicbrainz" in raw:
        add_musicbrainz_relations(g, dump.genre_relations(), facts)
    activity = dump.artist_activity() if has_dump else {}
    if "wikidata" in raw:
        add_artists(g, raw["wikidata"], facts, activity)
    mb_dates: dict = {}
    naive: dict = {}
    supported: dict = {}
    if has_dump and "wikidata" in raw:
        found = add_artist_activity(g, activity, facts)
        mb_dates, naive, supported = mb_genre_date_candidates(g, found, facts)
    assign_dates(g, wd_dates, db_dates, mb_dates)
    if "genre_dating" in facts:
        evaluate_mb_dates(g, naive, supported, facts)
    check_graph(g.nodes, list(g.edges.values()))
    write_outputs(g, facts, status, out)
    if report:
        write_report()
    print(f"graph: {len(g.nodes)} nodes, {len(g.edges)} edges -> {out / 'graph.json'}")
    return 0
