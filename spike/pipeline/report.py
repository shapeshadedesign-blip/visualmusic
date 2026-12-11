"""Compute coverage numbers with DuckDB over out/*.parquet and write REPORT.md.

Reads only files in out/ (plus report_notes.md for the hand-written interpretation),
so `python -m pipeline.report` regenerates the report without any fetching.
"""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import date
from pathlib import Path

import duckdb

from . import hierarchy
from .notes import NOTES
from .checks import check_graph

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out"
GENRE_TYPES = ("subclass", "stylistic_origin", "derivative", "subgenre", "fusion", "influence")
# `influence` also links artists, so genre edges are selected by the kind of the source node.
GENRE_EDGE = f"""type IN {GENRE_TYPES} AND "from" LIKE 'genre:%'"""
# Edge type as reported: influence is split by the kind of node it joins.
REPORT_TYPE = """CASE WHEN type = 'influence' THEN
    CASE WHEN "from" LIKE 'artist:%' THEN 'influence (artist)' ELSE 'influence (genre)' END
    ELSE type END"""
THRESHOLDS = {"genres": 1500, "share": 0.90, "artists": 5000, "dated_share": 0.50}
MB_TYPE_LABEL = {"subgenre": "subgenre", "influenced by": "influence (genre)", "fusion of": "fusion"}
MB_RELATION_TYPE = {"subgenre": "subgenre", "influenced by": "influence", "fusion of": "fusion"}
# Relative to the project root, so the generated report carries no absolute (home-directory) path.
RERUN = 'cd spike && uv run python -m pipeline'


class UnionFind:
    def __init__(self) -> None:
        self.parent: dict[str, str] = {}

    def find(self, x: str) -> str:
        self.parent.setdefault(x, x)
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: str, b: str) -> None:
        self.parent[self.find(a)] = self.find(b)

    def sizes(self) -> list[int]:
        count: dict[str, int] = defaultdict(int)
        for x in list(self.parent):
            count[self.find(x)] += 1
        return sorted(count.values(), reverse=True)


def components(edge_pairs, node_ids=None) -> dict:
    uf = UnionFind()
    for a, b in edge_pairs:
        uf.union(a, b)
    in_edges = len(uf.parent)
    sizes = uf.sizes()
    n_all = len(set(node_ids)) if node_ids is not None else in_edges
    return {"with_edge": in_edges, "components": len(sizes), "largest": sizes[0] if sizes else 0,
            "share": (sizes[0] / in_edges) if in_edges else 0.0,
            "all_nodes": n_all, "components_incl_isolated": len(sizes) + (n_all - in_edges),
            "top_sizes": sizes[:5]}


def largest_component_members(edge_pairs) -> set[str]:
    uf = UnionFind()
    for a, b in edge_pairs:
        uf.union(a, b)
    count: dict[str, int] = defaultdict(int)
    for x in list(uf.parent):
        count[uf.find(x)] += 1
    if not count:
        return set()
    top = max(count, key=count.get)
    return {x for x in list(uf.parent) if uf.find(x) == top}


def mb_relation_overlap(rows) -> dict:
    """For MusicBrainz genre edges: how many genre pairs (and directed pairs) are new versus
    already held by Wikidata or DBpedia, per edge type."""
    und: dict[tuple, set] = defaultdict(set)
    directed: dict[tuple, set] = defaultdict(set)
    for a, b, _, sources in rows:
        und[tuple(sorted((a, b)))].update(sources)
        directed[(a, b)].update(sources)
    out: dict = {"by_type": {}, "pairs": {"new": 0, "known": 0}, "directed": {"new": 0, "known": 0}}
    mb_pairs, mb_directed = set(), set()
    for a, b, t, sources in rows:
        if "musicbrainz" not in sources:
            continue
        k = tuple(sorted((a, b)))
        mb_pairs.add(k)
        mb_directed.add((a, b))
        row = out["by_type"].setdefault(t, {"edges": 0, "pair_new": 0, "pair_known": 0,
                                            "same_edge_known": 0, "reverse_known": 0})
        row["edges"] += 1
        others = und[k] - {"musicbrainz"}
        row["pair_known" if others else "pair_new"] += 1
        if (directed[(a, b)] - {"musicbrainz"}):
            row["same_edge_known"] += 1
        if (directed.get((b, a), set()) - {"musicbrainz"}):
            row["reverse_known"] += 1
    for k in mb_pairs:
        out["pairs"]["known" if und[k] - {"musicbrainz"} else "new"] += 1
    for k in mb_directed:
        out["directed"]["known" if directed[k] - {"musicbrainz"} else "new"] += 1
    return out


def md_table(headers: list[str], rows: list[list]) -> str:
    esc = lambda v: str(v).replace("|", "\\|")
    lines = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    lines += ["| " + " | ".join(esc(c) for c in r) + " |" for r in rows]
    return "\n".join(lines)


def pct(n: float, d: float) -> str:
    return f"{100 * n / d:.1f}%" if d else "n/a"


def compute(con: duckdb.DuckDBPyConnection) -> dict:
    q = lambda sql: con.execute(sql).fetchall()
    r: dict = {}
    r["nodes_by_type_source"] = q("""
        SELECT type, s AS source, count(*) FROM (SELECT type, unnest(sources) AS s FROM nodes)
        GROUP BY ALL ORDER BY ALL""")
    r["nodes_by_type"] = dict(q("SELECT type, count(*) FROM nodes GROUP BY type"))
    r["genre_source_combos"] = q("""
        SELECT array_to_string(list_sort(sources), '+') AS combo, count(*) FROM nodes
        WHERE type = 'genre' GROUP BY ALL ORDER BY 2 DESC""")
    r["edges_by_type"] = q(f"SELECT {REPORT_TYPE} AS t, count(*) FROM edges GROUP BY t ORDER BY 2 DESC")
    r["edges_by_source"] = q("""
        SELECT s, count(*) FROM (SELECT unnest(sources) AS s FROM edges) GROUP BY s ORDER BY 2 DESC""")
    r["edges_type_source"] = q(f"""
        SELECT t, s, count(*) FROM (SELECT {REPORT_TYPE} AS t, unnest(sources) AS s FROM edges)
        GROUP BY ALL ORDER BY ALL""")
    r["edges_total"] = q("SELECT count(*) FROM edges")[0][0]
    r["edge_both_sources"] = q(f"SELECT {REPORT_TYPE} AS t, count(*) FROM edges "
                               "WHERE len(sources) > 1 GROUP BY t ORDER BY 2 DESC")

    gg = q(f"""SELECT "from", "to", type, sources FROM edges WHERE {GENRE_EDGE}""")
    r["genre_pairs"] = pair_overlap(gg)
    r["type_matrix"] = type_matrix(gg)
    genre_ids = [x[0] for x in q("SELECT id FROM nodes WHERE type = 'genre'")]
    subsets = {"merged": lambda s: True,
               "wikidata only": lambda s: "wikidata" in s,
               "dbpedia only": lambda s: "dbpedia" in s,
               "musicbrainz only": lambda s: "musicbrainz" in s,
               "wikidata+dbpedia (before the dump relations)":
                   lambda s: "wikidata" in s or "dbpedia" in s}
    r["genre_components"] = {name: components([(a, b) for a, b, _, s in gg if keep(s)], genre_ids)
                             for name, keep in subsets.items()}
    hier = [(a, b) for a, b, t, _ in gg if t in ("subclass", "subgenre")]
    r["genre_components_hierarchy_only"] = components(hier, genre_ids)
    r["mb_relations"] = mb_relation_overlap(gg)
    r["mb_direction"] = []
    for mb_t, src, other_t in (("subgenre", "wikidata", "subclass"), ("subgenre", "dbpedia", "subgenre"),
                               ("fusion", "dbpedia", "fusion"), ("influence", "wikidata", "influence"),
                               ("influence", "dbpedia", "stylistic_origin")):
        same, rev = q(f"""
            SELECT count(*) FILTER (WHERE d."from" = m."from" AND d."to" = m."to"),
                   count(*) FILTER (WHERE d."from" = m."to" AND d."to" = m."from")
            FROM edges m JOIN edges d ON (d."from" = m."from" AND d."to" = m."to")
                                      OR (d."from" = m."to" AND d."to" = m."from")
            WHERE m.type = '{mb_t}' AND list_contains(m.sources, 'musicbrainz') AND m."from" LIKE 'genre:%'
              AND d.type = '{other_t}' AND list_contains(d.sources, '{src}') AND d."from" LIKE 'genre:%'""")[0]
        r["mb_direction"].append((mb_t, src, other_t, same, rev))
    mb_only = {x[0] for x in q("SELECT id FROM nodes WHERE type = 'genre' AND "
                               "list_sort(sources) = ['musicbrainz']")}
    with_edge = {x for a, b, _, _ in gg for x in (a, b)}
    big = largest_component_members([(a, b) for a, b, _, _ in gg])
    r["mb_only_genres"] = {"total": len(mb_only), "with_edge": len(mb_only & with_edge),
                           "in_largest": len(mb_only & big)}
    art = q("""SELECT "from", "to" FROM edges WHERE type = 'influence'
               AND "from" LIKE 'artist:%'""")
    r["artist_components"] = components(art)
    allp = q("""SELECT "from", "to" FROM edges""")
    r["full_components"] = components(allp, [x[0] for x in q("SELECT id FROM nodes")])

    # Dating
    r["genres_total"] = r["nodes_by_type"].get("genre", 0)
    r["genres_with_edge"] = r["genre_components"]["merged"]["with_edge"]
    r["date_by_source"] = q("""SELECT date_source, count(*) FROM nodes WHERE type='genre'
                               AND date_year IS NOT NULL GROUP BY 1 ORDER BY 2 DESC""")
    r["dated_total"] = q("SELECT count(*) FROM nodes WHERE type='genre' AND date_year IS NOT NULL")[0][0]
    wd_only = {"wikidata:P571"}
    wd_fields = {"wikidata:P571", "wikidata:P575", "wikidata:P580", "wikidata:P2348"}
    dated = q("""SELECT id, list_transform(dates, d -> d.source) AS srcs,
                        date_precision FROM nodes WHERE type='genre' AND dates IS NOT NULL""")
    edge_genres = {x for a, b, _, _ in gg for x in (a, b)}
    edge_genres_before = {x for a, b, _, srcs in gg if srcs != ["musicbrainz"] for x in (a, b)}
    def has(srcs, allowed):
        return any(s in allowed for s in srcs)
    wd_db = wd_fields | {"dbpedia:culturalOrigins"}
    cover = {"p571": 0, "wd_fields": 0, "wd_db": 0, "any": 0}
    cover_edge = dict(cover)
    r["genres_with_edge_before"] = len(edge_genres_before)
    r["wd_db_with_edge_before"] = 0
    for gid, srcs, _ in dated:
        for key, ok in (("p571", has(srcs, wd_only)), ("wd_fields", has(srcs, wd_fields)),
                        ("wd_db", has(srcs, wd_db)), ("any", True)):
            if ok:
                cover[key] += 1
                cover_edge[key] += gid in edge_genres
        if has(srcs, wd_db) and gid in edge_genres_before:
            r["wd_db_with_edge_before"] += 1
    r["date_cover"], r["date_cover_edge"] = cover, cover_edge
    r["date_precision"] = q("""SELECT date_precision, count(*) FROM nodes WHERE type='genre'
                               AND date_year IS NOT NULL GROUP BY 1 ORDER BY 2 DESC""")
    r["date_agreement"] = q("""
        WITH d AS (SELECT id, list_filter(dates, x -> x.source = 'wikidata:P571') AS w,
                          list_filter(dates, x -> x.source = 'dbpedia:culturalOrigins') AS b
                   FROM nodes WHERE type='genre' AND dates IS NOT NULL)
        SELECT count(*), count(*) FILTER (WHERE abs(w[1].year - b[1].year) <= 10),
               count(*) FILTER (WHERE abs(w[1].year - b[1].year) <= 25)
        FROM d WHERE len(w) > 0 AND len(b) > 0""")[0]
    r["date_by_era"] = q("""SELECT (floor(date_year / 50) * 50)::INT AS half_century, count(*) FROM nodes
                            WHERE type='genre' AND date_year IS NOT NULL AND date_year >= 1500
                            GROUP BY 1 ORDER BY 1""")

    # Artists
    r["artists_total"] = r["nodes_by_type"].get("artist", 0)
    r["artists_influence"] = q("""SELECT count(DISTINCT x) FROM (
        SELECT "from" AS x FROM edges WHERE type='influence' AND "from" LIKE 'artist:%'
        UNION ALL SELECT "to" FROM edges WHERE type='influence' AND "to" LIKE 'artist:%')""")[0][0]
    r["artist_degree_hist"] = q("""
        WITH deg AS (SELECT x, count(DISTINCT y) AS d FROM (
            SELECT "from" AS x, "to" AS y FROM edges WHERE type='influence' AND "from" LIKE 'artist:%'
            UNION ALL SELECT "to", "from" FROM edges WHERE type='influence' AND "to" LIKE 'artist:%')
            GROUP BY x)
        SELECT count(*) FILTER (WHERE d >= 1), count(*) FILTER (WHERE d >= 2),
               count(*) FILTER (WHERE d >= 5), count(*) FILTER (WHERE d >= 10) FROM deg""")[0]
    # Influence edges whose two ends are both flagged as musicians (genre, musical-group
    # instance or musician occupation in Wikidata): the figure the artist verdict rests on.
    r["musician_influence"] = q("""
        WITH m AS (SELECT e."from" AS a, e."to" AS b FROM edges e
                   JOIN nodes f ON f.id = e."from" JOIN nodes t ON t.id = e."to"
                   WHERE e.type = 'influence' AND f.type = 'artist' AND f.musician AND t.musician)
        SELECT (SELECT count(DISTINCT x) FROM (SELECT a AS x FROM m UNION ALL SELECT b FROM m)),
               (SELECT count(*) FROM m),
               (SELECT count(*) FROM nodes WHERE type = 'artist' AND musician)""")[0]
    r["nonmusician_examples"] = [x[0] for x in q("""
        WITH a AS (SELECT DISTINCT x FROM (SELECT "from" AS x FROM edges WHERE type='influence' AND "from" LIKE 'artist:%'
                   UNION ALL SELECT "to" FROM edges WHERE type='influence' AND "to" LIKE 'artist:%'))
        SELECT n.label FROM a JOIN nodes n ON n.id = a.x WHERE NOT n.musician AND n.label IS NOT NULL
        ORDER BY n.sitelinks DESC NULLS LAST LIMIT 6""")]
    r["artists_with_genre"] = q("""SELECT count(DISTINCT "to") FROM edges WHERE type='artist_genre'""")[0][0]
    r["genres_with_artist"] = q("""SELECT count(DISTINCT "from") FROM edges WHERE type='artist_genre'""")[0][0]
    r["top_genres"] = q(f"""
        WITH e AS (SELECT "from" AS x, "to" AS y, type FROM edges WHERE {GENRE_EDGE}
                   UNION ALL SELECT "to", "from", type FROM edges WHERE {GENRE_EDGE}),
        deg AS (SELECT x, count(DISTINCT y) AS degree,
                       count(DISTINCT y) FILTER (WHERE type IN ('subclass','subgenre','derivative',
                                                                'fusion','stylistic_origin')) AS tree_degree
                FROM e GROUP BY x)
        SELECT n.label, deg.degree, n.date_year::INT, array_to_string(n.sources, '+'), n.id
        FROM deg JOIN nodes n ON n.id = deg.x ORDER BY deg.degree DESC, n.id LIMIT 20""")
    r["top_artists"] = q("""
        WITH e AS (SELECT "from" AS x, "to" AS y, 1 AS out_ FROM edges WHERE type='influence' AND "from" LIKE 'artist:%'
                   UNION ALL SELECT "to", "from", 0 FROM edges WHERE type='influence' AND "to" LIKE 'artist:%'),
        deg AS (SELECT x, count(DISTINCT y) AS degree, sum(out_) AS influenced FROM e GROUP BY x)
        SELECT n.label, deg.degree, deg.influenced, n.sitelinks, n.id
        FROM deg JOIN nodes n ON n.id = deg.x ORDER BY deg.degree DESC, n.id LIMIT 20""")
    return r


def pair_overlap(rows) -> dict:
    """Undirected and directed pair overlap between sources over genre-genre edges."""
    und: dict[tuple, set] = defaultdict(set)
    directed: dict[tuple, set] = defaultdict(set)
    for a, b, _, sources in rows:
        for s in sources:
            und[tuple(sorted((a, b)))].add(s)
            directed[(a, b)].add(s)
    def tally(m):
        c: dict[str, int] = defaultdict(int)
        for srcs in m.values():
            c["+".join(sorted(srcs))] += 1
        return dict(sorted(c.items(), key=lambda kv: -kv[1]))
    return {"undirected": tally(und), "directed": tally(directed),
            "undirected_total": len(und)}


def type_matrix(rows) -> dict:
    """Pairs (undirected) present as a Wikidata type and as a DBpedia type."""
    by_pair: dict[tuple, dict[str, set]] = defaultdict(lambda: defaultdict(set))
    for a, b, t, sources in rows:
        for s in sources:
            by_pair[tuple(sorted((a, b)))][s].add(t)
    m: dict[tuple, int] = defaultdict(int)
    for srcs in by_pair.values():
        for tw in srcs.get("wikidata", ()):
            for td in srcs.get("dbpedia", ()):
                m[(tw, td)] += 1
    return dict(m)



def _mb(n: float) -> str:
    if n < 1e6:
        return f"{n / 1e3:,.0f} kB"
    return f"{n / 1e6:,.0f} MB" if n < 1e9 else f"{n / 1e9:,.2f} GB"


def render_dump_section(r: dict, facts: dict) -> str:
    """The MusicBrainz core-dump results: what was streamed, kept and joined, and what it changed."""
    dump = facts.get("musicbrainz_dump")
    if not dump:
        return ("## MusicBrainz dump results\n\nNot run: `data/parquet/` is missing, so the graph "
                "was built without the dump tables.\n")
    L: list[str] = []
    w = L.append
    st = dump["stream"]
    w("## MusicBrainz dump results\n")
    w(f"- Dump folder: `{st['folder']}` (the folder named by `LATEST`, the same one the earlier report listed). "
      f"File: `mbdump.tar.bz2`, {st['bytes']:,} bytes, CC0 core data, streamed once and never stored "
      f"(`pipeline/stream_dump.sh`: curl, tee into `shasum -a 256`, `bzip2 -dc`, `tar -x` of {len(st['members'])} named members).")
    w(f"- Checksum: streamed SHA-256 `{st['sha256_streamed']}` against `SHA256SUMS` "
      f"`{st['sha256_expected']}`: **{'match' if st['sha256_streamed'] == st['sha256_expected'] else 'MISMATCH'}**. "
      f"Attempts needed: {st['attempts']}.")
    w(f"- Extraction time: {st['seconds'] // 60} min {st['seconds'] % 60} s wall time for download, "
      f"decompression and extraction together (single-threaded `bzip2`; no `lbzip2` or `pbzip2` installed). "
      f"Schema sequence in the dump: {dump.get('schema_sequence')}.")
    w("- Members kept: " + ", ".join(f"`{m}`" for m in st["members"]) + ". Nothing else was extracted "
      "(no recordings, tracks, mediums or tag tables). `release_group_meta` was in the brief but is only in "
      "the CC BY-NC-SA derived dump, so first release dates are **rebuilt** from `release_country` and "
      "`release_unknown_country`: the earliest dated release event per release group, events outside "
      f"{dump['limits']['min_year']} to {dump['limits']['max_year']} ignored. `artist_credit_name` was added "
      "to the brief because release groups reach artists only through it.")
    w("")
    tabs = dump["tables"]
    rows = [[n, f"{t['rows']:,}", _mb(t["raw_bytes"]), _mb(t["parquet_bytes"])] for n, t in tabs.items()]
    raw_total = sum(t["raw_bytes"] for t in tabs.values())
    pq_total = sum(t["parquet_bytes"] for t in tabs.values())
    der = dump.get("derived", {})
    rows += [[f"{n} (derived)", f"{t['rows']:,}", "", _mb(t["parquet_bytes"])] for n, t in der.items()]
    rows.append(["**total**", "", _mb(raw_total), _mb(pq_total + sum(t["parquet_bytes"] for t in der.values()))])
    w("Disk used per kept table. Raw is the extracted text file (deleted after conversion); Parquet "
      "keeps only the columns the build or album matching needs, zstd compressed, in `data/parquet/`. "
      "Row counts were checked equal to the raw files' line counts.\n")
    w(md_table(["Table", "Rows", "Raw text", "Parquet"], rows))
    w("")

    mr = facts["musicbrainz_relations"]
    ov = r["mb_relations"]
    w("### Genre relations\n")
    lt = dump["link_types"]
    w("Direction, read from `link_type` and tested on known cases. For `entity0 <type> entity1`:\n")
    w(md_table(["Link type", "Long phrase (entity0 ... entity1)", "Edge `from` (older)", "Edge `to`", "Imported as"], [
        [k, f"{lt[k]['long_phrase']}", {"subgenre": "entity0", "influenced by": "entity1", "fusion of": "entity1"}[k],
         {"subgenre": "entity1", "influenced by": "entity0", "fusion of": "entity0"}[k],
         MB_TYPE_LABEL[k]] for k in ("subgenre", "influenced by", "fusion of") if k in lt]))
    w("\nChecks that run on every build (`pipeline/checks.py`): punk rock > pop-punk (subgenre), garage rock > "
      "punk rock (influence), hardcore punk > grindcore (fusion parent to fusion genre), and rock music is an "
      "ancestor of punk rock through the hierarchy edges and not the reverse.\n")
    w("Independent check of the direction: for pairs MusicBrainz shares with another source's relation, how "
      "many point the same way (parent to child) and how many the opposite way:\n")
    w(md_table(["MusicBrainz type", "Other source", "Other type", "Same direction", "Opposite"],
               [[a, b, c, f"{d:,}", f"{e:,}"] for a, b, c, d, e in r["mb_direction"]]))
    w("")
    rows = []
    for k in ("subgenre", "influenced by", "fusion of"):
        t = MB_RELATION_TYPE[k]
        o = ov["by_type"].get(t, {})
        rows.append([k, f"{mr['by_type'].get(k, 0):,}", f"{mr['unresolved_by_type'].get(k, 0):,}",
                     f"{mr['added_by_type'].get(k, 0):,}", f"{o.get('pair_new', 0):,}", f"{o.get('pair_known', 0):,}"])
    rows.append(["all", f"{sum(mr['by_type'].values()):,}", f"{sum(mr['unresolved_by_type'].values()):,}",
                 f"{sum(mr['added_by_type'].values()):,}", f"{ov['pairs']['new']:,}", f"{ov['pairs']['known']:,}"])
    w(md_table(["Type", "Relations in dump", "Endpoint not in the graph", "Edges added", "Pairs new",
                "Pairs also in Wikidata or DBpedia"], rows))
    w(f"\nThe statistics page listed 3,555; the dump holds {mr['rows']:,}. "
      f"{sum(mr['unresolved_by_type'].values()):,} relations had an endpoint outside the genre nodes (the "
      f"{facts.get('musicbrainz_genres_total', 0):,}-genre API list used for node creation). As unordered genre pairs, "
      f"{ov['pairs']['new']:,} are new and {ov['pairs']['known']:,} were already held by Wikidata or DBpedia "
      f"(by direction: {ov['directed']['new']:,} new, {ov['directed']['known']:,} known). "
      f"{mr['edges_after'] - mr['edges_before']:,} edges were added to the graph (an edge MusicBrainz shares with "
      "another source only adds provenance).\n")
    mo = r["mb_only_genres"]
    w(f"MusicBrainz-only genres (in no other source): {mo['total']:,}; now with at least one edge "
      f"{mo['with_edge']:,}, in the largest component {mo['in_largest']:,}.\n")

    hb, ha = r["hierarchy_before"], r["hierarchy"]
    gc = r["genre_components"]
    cb, ca = gc["wikidata+dbpedia (before the dump relations)"], gc["merged"]
    f = lambda v: f"{v:,}" if isinstance(v, int) else v
    share = lambda h: f"{100 * h['multi_parent'] / max(h['with_parent'], 1):.1f}% of genres with a parent"
    w("### Change in connectivity and hierarchy\n")
    w("Before is the same graph with the MusicBrainz dump relations removed.\n")
    w(md_table(["Measure", "Before", "After"], [
        ["Genres with an edge", f(cb["with_edge"]), f(ca["with_edge"])],
        ["Components (genres with an edge)", f(cb["components"]), f(ca["components"])],
        ["Largest component share", f"{cb['share']*100:.2f}%", f"{ca['share']*100:.2f}%"],
        ["Components including isolated genres", f(cb["components_incl_isolated"]), f(ca["components_incl_isolated"])],
        ["Orphans (no edge of any type)", f(hb["orphans"]), f(ha["orphans"])],
        ["Hierarchy pairs (subclass + subgenre)", f(hb["hier_pairs"]), f(ha["hier_pairs"])],
        ["Genres in the hierarchy", f(hb["in_hierarchy"]), f(ha["in_hierarchy"])],
        ["Roots (no parent, at least one child)", f(hb["roots_with_children"]), f(ha["roots_with_children"])],
        ["Maximum depth (longest path)", hb["max_depth"], ha["max_depth"]],
        ["Genres with 2+ parents", f"{hb['multi_parent']:,} ({share(hb)})", f"{ha['multi_parent']:,} ({share(ha)})"],
        ["Cycles", len(hb["cycles"]), len(ha["cycles"])],
        ["Spanning tree: genres left ambiguous", hb["tree_rule"]["ambiguous"], ha["tree_rule"]["ambiguous"]],
    ]))
    w("")

    gd = facts["genre_dating"]
    c, ce = r["date_cover"], r["date_cover_edge"]
    ge, gt = r["genres_with_edge"], r["genres_total"]
    w("### Dating gain\n")
    w(f"Artist records come from `artist` (begin and end year), the first release year per artist from the "
      f"rebuilt release group dates over Album, EP and Single release groups, joined through "
      f"`artist_credit_name`. {facts['artist_activity']['matched']:,} of the {facts['artist_activity']['artists']:,} "
      f"artist nodes matched a dump artist by MBID; {facts['artist_activity']['with_begin']:,} have a begin "
      f"year and {facts['artist_activity']['with_first_release']:,} a first release year. A genre's date comes "
      f"from the career starts of the artists linked to it by Wikidata `P136`.\n")
    w("Guarding against reissues and errors:\n")
    w(f"- The first release of a release group is the earliest dated event over all its releases, so a "
      f"later reissue or remaster cannot move it; only Album, EP and Single groups count (no compilations or "
      f"broadcasts). Release years outside {dump['limits']['min_year']} to {dump['limits']['max_year']} are dropped.")
    w("- A person's begin date is a birth date, so it is never used as a career start; it only rejects a first "
      "release before age 10. A group's begin date is its formation; a release more than 2 years before it "
      "is treated as one side being wrong and the later year is used.")
    w(f"- One artist cannot date a genre: the date is the earliest career start that has at least "
      f"{gd['min_support']} artists starting within {gd['window']} years of it, and genres with a single "
      f"artist stay undated. The naive earliest year is kept only for the comparison below.")
    reasons = gd["artist_resolution"]
    w("- Artist-genre links resolved as: " + ", ".join(f"{k.replace('_', ' ')} {v:,}" for k, v in
                                                       sorted(reasons.items(), key=lambda kv: -kv[1])) + ".\n")
    only_mb = dict(r["date_by_source"]).get("musicbrainz:artists", 0)
    w(md_table(["Measure", "Before", "After"], [
        ["Genres with a date (all genres)", f"{c['wd_db']:,} ({pct(c['wd_db'], gt)})", f"{c['any']:,} ({pct(c['any'], gt)})"],
        ["Genres with a date (genres with an edge)",
         f"{r['wd_db_with_edge_before']:,} of {r['genres_with_edge_before']:,} ({pct(r['wd_db_with_edge_before'], r['genres_with_edge_before'])})",
         f"{ce['any']:,} of {ge:,} ({pct(ce['any'], ge)})"],
    ]))
    w(f"\n**{only_mb:,} more genres get a date** (dated by no other source; {gd['genres_with_any_start']:,} genres "
      f"have at least one artist with a usable career start, {gd['genres_supported']:,} pass the support rule, "
      f"{gd['genres_naive'] - gd['genres_supported']:,} are held back by it).\n")
    ev = gd["evaluation"]
    rows = []
    for key, v in ev.items():
        n = v["n"]
        rows.append([key, f"{n:,}", v["median_diff"] if v["median_diff"] is not None else "",
                     f"{v['within_10']:,} ({pct(v['within_10'], n)})", f"{v['within_25']:,} ({pct(v['within_25'], n)})",
                     f"{v['later_by_more_than_10']:,}", f"{v['earlier_by_more_than_10']:,}"])
    w("Comparison with the existing dates where both exist (difference = artist-derived year minus reference year):\n")
    w(md_table(["Artist-derived vs reference", "Genres", "Median difference (years)", "Within 10 years",
                "Within 25 years", "More than 10 later", "More than 10 earlier"], rows))
    sw = ev["supported vs wikidata:P571"]
    w(f"\nA genre usually exists before its first notable artist is credited with it, so a late bias is expected. "
      f"Against Wikidata P571 the supported artist-derived year is more than 10 years later for {sw['later_by_more_than_10']:,} "
      f"genres and more than 10 years earlier for {sw['earlier_by_more_than_10']:,}, with a median difference of "
      f"{sw['median_diff']} years: the bias is small on the median, but the spread is wide (about two thirds "
      f"within 10 years). The dates rank after Wikidata and DBpedia and are labelled `musicbrainz:artists`, "
      f"with a `date_support` count on the node.\n")
    w("Tables kept for album matching later: `release` (barcode, release group), `release_group` with "
      "`release_group_first_release`, `artist_credit_name`, `url`, `l_release_url` and `l_release_group_url` "
      "(joined to relationship names through `link` and `link_type`).\n")
    return "\n".join(L)


def render(r: dict, facts: dict, meta: dict) -> str:
    t = THRESHOLDS
    gc = r["genre_components"]["merged"]
    verdict = {
        "tree": (r["genres_with_edge"] >= t["genres"] and gc["share"] >= t["share"]),
        "dates": (r["date_cover_edge"]["any"] / max(r["genres_with_edge"], 1) >= t["dated_share"]),
        "influence": r["musician_influence"][0] >= t["artists"],
    }
    go = lambda ok: "GO" if ok else "NO-GO"
    L: list[str] = []
    w = L.append
    w("# Data spike report: genre tree, genre dates, artist influence\n")
    w(f"Generated {date.today().isoformat()} from cached responses "
      f"(retrieval dates: " + ", ".join(f"{s} {v.get('first')} to {v.get('last')}"
                                         for s, v in meta["cache_span"].items() if v) + ").")
    w(f"Rerun end to end: `{RERUN}` (add `--offline` to prove it runs from the cache alone).\n")
    w("Edge direction everywhere: `from` is the older, parent or influencer node; `to` is the "
      "newer, child or influenced node. Source properties that state it the other way round "
      "(Wikidata subclass of and influenced by, DBpedia stylisticOrigin, MusicBrainz influenced by and fusion of) are flipped on import.\n")

    w("## Verdicts\n")
    mb_state = facts.get("musicbrainz", {})
    w(md_table(["Question", "Call", "Evidence", "Threshold"], [
        ["Connected genre tree", go(verdict["tree"]),
         f"{r['genres_with_edge']:,} genres with an edge; {gc['share']*100:.1f}% of them in the "
         f"largest component ({gc['largest']:,} of {gc['with_edge']:,}); {r['genres_total']:,} genre "
         f"nodes in total",
         f">= {t['genres']:,} genres, >= {t['share']*100:.0f}% in one component"],
        ["Genre dating", go(verdict["dates"]),
         f"{r['date_cover_edge']['any']:,} of {r['genres_with_edge']:,} connected genres have a date "
         f"({pct(r['date_cover_edge']['any'], r['genres_with_edge'])}; "
         f"{pct(r['wd_db_with_edge_before'], r['genres_with_edge_before'])} before the MusicBrainz dump); "
         f"Wikidata P571 alone: {pct(r['date_cover_edge']['p571'], r['genres_with_edge'])}",
         f">= {t['dated_share']*100:.0f}% of connected genres dated (my threshold, none was given)"],
        ["Artist influence", go(verdict["influence"]),
         f"{r['musician_influence'][0]:,} artists with an influence edge to another musician "
         f"({r['musician_influence'][1]:,} such edges); {r['artists_influence']:,} before the musician "
         f"filter ({r['artist_degree_hist'][1]:,} with two or more neighbours, "
         f"{r['artist_degree_hist'][2]:,} with five or more)",
         f">= {t['artists']:,} artists"],
    ]))
    w("")

    w("## Nodes\n")
    w(f"{sum(r['nodes_by_type'].values()):,} nodes: {r['genres_total']:,} genres and "
      f"{r['artists_total']:,} artists.\n")
    w(md_table(["Type", "Source", "Nodes"], [[a, b, f"{c:,}"] for a, b, c in r["nodes_by_type_source"]]))
    w("\nA node counts under every source that supplied it, so rows add up to more than the total. "
      "Genre nodes by which sources contain them:\n")
    w(md_table(["Sources", "Genres"], [[a, f"{b:,}"] for a, b in r["genre_source_combos"]]))
    mbm = facts.get("musicbrainz_genre_match", {})
    dbm = facts.get("dbpedia_genre_match", {})
    w(f"\nJoin methods. MusicBrainz genres ({facts.get('musicbrainz_genres_total', 0):,}): "
      f"{mbm.get('mbid', 0):,} joined on the MusicBrainz genre ID held by Wikidata (P8052), "
      f"{mbm.get('name', 0):,} more on an unambiguous exact name, {mbm.get('new', 0):,} unmatched "
      f"(kept as their own nodes; the dump relations connect some of them, see the MusicBrainz dump results). "
      f"DBpedia genres: "
      f"{dbm.get('qid', 0):,} joined on the Wikidata ID in owl:sameAs, {dbm.get('title', 0):,} more "
      f"on the English Wikipedia title, {dbm.get('section_page', 0):,} more by folding DBpedia infobox-section "
      f"resources (IRIs like `Heavy_metal_music__Heavy_metal__1`, {facts.get('dbpedia_section_resources', 0):,} "
      f"in all) into their page's genre, {dbm.get('new', 0) + dbm.get('new_section', 0):,} DBpedia-only.\n")

    w("## Edges\n")
    w(f"{r['edges_total']:,} edges.\n")
    types = [x[0] for x in r["edges_by_type"]]
    srcs = sorted({x[1] for x in r["edges_type_source"]})
    cell = {(a, b): c for a, b, c in r["edges_type_source"]}
    rows = [[ty, *[f"{cell.get((ty, s), 0):,}" for s in srcs],
             f"{dict(r['edges_by_type'])[ty]:,}", f"{dict(r['edge_both_sources']).get(ty, 0):,}"]
            for ty in types]
    w(md_table(["Type", *srcs, "Distinct edges", "In 2+ sources"], rows))
    w("\n`artist_genre` is a seventh type added beyond the six asked for (artist to genre, "
      "Wikidata P136): it ties artists to the genre tree so artists can serve as examples of a "
      "genre. Per-source columns count an edge once for each source that has it.\n")
    drop = facts.get("dropped", {})
    w(f"Dropped on import: {drop.get('wikidata_edge_to_non_genre', 0):,} Wikidata subclass or "
      f"influenced-by edges whose far end is not an instance of music genre; "
      f"{facts.get('dbpedia_edges_to_non_genre_dropped', 0):,} DBpedia edges whose far end is not a "
      f"music genre; {drop.get('self_loop', 0):,} self loops; "
      f"{drop.get('dbpedia_edge_unresolved', 0):,} unresolved DBpedia endpoints.\n")

    w("## Overlap between sources (genre to genre)\n")
    po = r["genre_pairs"]
    w(f"{po['undirected_total']:,} distinct genre pairs (direction and type ignored), counting the "
      "MusicBrainz dump relations as a third source.\n")
    w(md_table(["Sources holding the pair", "Pairs"], [[k, f"{v:,}"] for k, v in po["undirected"].items()]))
    w("\nSame count with direction kept (parent to child):\n")
    w(md_table(["Sources holding the edge", "Directed pairs"], [[k, f"{v:,}"] for k, v in po["directed"].items()]))
    if r["type_matrix"]:
        wt = sorted({a for a, _ in r["type_matrix"]})
        dt = sorted({b for _, b in r["type_matrix"]})
        w("\nPairs present in both sources, by Wikidata type (rows) and DBpedia type (columns):\n")
        w(md_table(["Wikidata \\ DBpedia", *dt],
                   [[a, *[f"{r['type_matrix'].get((a, b), 0):,}" for b in dt]] for a in wt]))
    w("")

    w("## Connectivity of the genre graph\n")
    rows = []
    for name, c in r["genre_components"].items():
        rows.append([name, f"{c['with_edge']:,}", f"{c['components']:,}", f"{c['largest']:,}",
                     f"{c['share']*100:.1f}%", f"{c['components_incl_isolated']:,}"])
    h = r["genre_components_hierarchy_only"]
    rows.append(["merged, subclass+subgenre only", f"{h['with_edge']:,}", f"{h['components']:,}",
                 f"{h['largest']:,}", f"{h['share']*100:.1f}%", f"{h['components_incl_isolated']:,}"])
    w(md_table(["Edge set", "Genres with an edge", "Components", "Largest", "Share in largest",
                "Components incl. isolated genres"], rows))
    ac = r["artist_components"]
    fc = r["full_components"]
    w(f"\nLargest five component sizes (merged genre graph): {gc['top_sizes']}.\n")
    w(f"Artist influence graph: {ac['with_edge']:,} artists in {ac['components']:,} components, "
      f"largest {ac['largest']:,} ({ac['share']*100:.1f}%). Whole graph (genres and artists, all "
      f"edges): {fc['components_incl_isolated']:,} components, largest {fc['largest']:,} "
      f"({pct(fc['largest'], fc['all_nodes'])} of all nodes).\n")

    w(hierarchy.render(r["hierarchy"], md_table))

    w("## Genre dates\n")
    c, ce = r["date_cover"], r["date_cover_edge"]
    ge = r["genres_with_edge"]
    pc = facts.get("wikidata_date_prop_counts", {})
    w(f"Candidate date fields found on Wikidata genre items (genres carrying each): "
      + ", ".join(f"{k} {v:,}" for k, v in pc.items()) + ". "
      "MusicBrainz genres carry no dates. DBpedia has the infobox field `dbp:culturalOrigins`, which "
      "holds a year, decade or century for about a fifth of genres; its text is parsed "
      "(year, decade, century) by `pipeline/dates.py`.\n")
    w(md_table(["Coverage step", "All genres", "Genres with an edge"], [
        [f"Wikidata inception (P571) only", f"{c['p571']:,} ({pct(c['p571'], r['genres_total'])})",
         f"{ce['p571']:,} ({pct(ce['p571'], ge)})"],
        ["+ other Wikidata fields (P575, P580, P2348)", f"{c['wd_fields']:,} ({pct(c['wd_fields'], r['genres_total'])})",
         f"{ce['wd_fields']:,} ({pct(ce['wd_fields'], ge)})"],
        ["+ DBpedia culturalOrigins", f"{c['wd_db']:,} ({pct(c['wd_db'], r['genres_total'])})",
         f"{ce['wd_db']:,} ({pct(ce['wd_db'], ge)})"],
        ["+ MusicBrainz artist career starts (derived, ranked last)",
         f"{c['any']:,} ({pct(c['any'], r['genres_total'])})", f"{ce['any']:,} ({pct(ce['any'], ge)})"],
    ]))
    w(f"\nHeadline date by source field (first available in that order): "
      + ", ".join(f"{a} {b:,}" for a, b in r["date_by_source"]) + ".")
    w("Precision of the headline date: " + ", ".join(f"{a} {b:,}" for a, b in r["date_precision"]) + ".")
    n, within10, within25 = r["date_agreement"]
    w(f"\nWhere Wikidata P571 and DBpedia both give a date ({n:,} genres) they agree within 10 years "
      f"for {within10:,} ({pct(within10, n)}) and within 25 years for {within25:,} ({pct(within25, n)}).\n")
    w("Dated genres by half-century of the headline date (1500 onwards):\n")
    w(md_table(["From", "Genres"], [[a, f"{b:,}"] for a, b in r["date_by_era"]]))
    w("")

    w("## Artists\n")
    w(f"{r['artists_total']:,} artist nodes: every Wikidata artist with a MusicBrainz ID and at least "
      f"{facts.get('artist_universe', {}).get('notable_rows_sitelinks_ge', 10)} sitelinks "
      f"({facts.get('artist_universe', {}).get('notable_artists', 0):,}), plus every artist on a Wikidata "
      f"influenced-by (P737) edge whose both ends have a MusicBrainz ID. Sitelink count is the notability "
      f"proxy.\n")
    d = r["artist_degree_hist"]
    w(f"Artists with at least one influence edge: **{r['artists_influence']:,}** "
      f"(>= 2 neighbours: {d[1]:,}; >= 5: {d[2]:,}; >= 10: {d[3]:,}). This is inflated by "
      f"non-musicians who hold a MusicBrainz ID: the best-sitelinked ones on an influence edge are "
      + ", ".join(r["nonmusician_examples"]) + ". Flagging as a musician anyone with a Wikidata music "
      f"genre, a musician occupation or an instance of musical group ({r['musician_influence'][2]:,} "
      f"artist nodes qualify), **{r['musician_influence'][0]:,}** artists have an influence edge to "
      f"another musician ({r['musician_influence'][1]:,} edges). "
      f"Artists with a genre edge: {r['artists_with_genre']:,}; genres with at least one artist: "
      f"{r['genres_with_artist']:,}.\n")
    probe = facts.get("dbpedia_influence_probe", {})
    if probe:
        w(f"DBpedia as an artist influence source: no. `dbo:influencedBy` has {probe['influencedBy_all']:,} "
          f"pairs in total, but {probe['influencedBy_musician_both_ends']:,} have a musician or band at "
          f"both ends, {probe['influencedBy_musician_either_end']:,} at either end, and "
          f"{probe['influencedBy_with_music_genre']:,} have a music genre on the source. Musicians in DBpedia "
          f"({probe['musicians_total']:,} typed dbo:MusicalArtist) carry influence only as raw infobox text "
          f"(`dbp:influences`, {probe['dbp_influences_on_musicians']:,} rows). The "
          f"`dbo:influencedBy` pairs are philosophers, economists, programming languages and species.\n")

    w("## Twenty best-connected genres\n")
    w("Degree is the number of distinct neighbouring genres over all genre-to-genre edge types.\n")
    w(md_table(["#", "Genre", "Degree", "Date", "Sources"],
               [[i + 1, a or b, c, d or "", e] for i, (a, c, d, e, b) in enumerate(r["top_genres"])]))
    w("\n## Twenty best-connected artists\n")
    w("Degree is the number of distinct artists linked by an influence edge in either direction.\n")
    w(md_table(["#", "Artist", "Degree", "Influenced (out)", "Sitelinks"],
               [[i + 1, a or b, c, int(d), e if e is not None else ""]
                for i, (a, c, d, e, b) in enumerate(r["top_artists"])]))

    w("")
    w(render_dump_section(r, facts))
    w("## MusicBrainz genre relationships (what the spike first found)\n")
    if mb_state:
        dumps, probe_rows, stats = mb_state["dumps"], mb_state["probe"], mb_state["stats"]
        w(f"- Statistics page: {stats.get('genre_genre_total'):,} genre-to-genre relationships "
          f"(`{stats.get('segment')}`).")
        w(f"- Web API: not reachable. `/ws/2/genre/all` lists {facts['musicbrainz_genres_total']:,} genres "
          f"(id and name only). A genre lookup with `inc=genre-rels` returned zero relations for "
          f"{len(probe_rows)} of {len(probe_rows)} well-connected probe genres ("
          + ", ".join(p["name"] for p in probe_rows) + "); the response holds only "
          f"{', '.join(probe_rows[0]['keys'])}. The API documentation says `genre-rels` loads only "
          "genre-to-genre relations, and the genre resource does not serve them. The relations appear on "
          "each genre's HTML page, which this spike does not scrape. They are now read from the dump instead.")
        core = dumps["tables_in_core_dump"]
        w(f"- Database dump: yes, and in the CC0 core dump. `lib/MusicBrainz/Server/Constants.pm` lists "
          f"`l_genre_genre` (plus `genre`, `link`, `link_type`) in `@CORE_TABLE_LIST`: "
          + ", ".join(f"{k} {'yes' if v else 'no'}" for k, v in core.items())
          + f"; none are in the CC BY-NC-SA derived dump.")
        w(f"- File: `mbdump.tar.bz2` in `https://data.metabrainz.org/pub/musicbrainz/data/fullexport/"
          f"{dumps['dump_dir']}/`, listed at **{dumps['files'].get('mbdump.tar.bz2')}** (one bzip2 tar of all core "
          f"tables; over the 100 MB limit, so the first run did not fetch it; the owner approved one stream of it for "
          f"the run described under MusicBrainz dump results). Relationship type names come from "
          f"`link_type` joined through `link`.")
        w(f"- No JSON dump covers genres: `json-dumps` offers only {', '.join(dumps['json_dumps'])}.")
    w("")

    w("## Reproducibility and checks\n")
    w("- Every raw response is cached under `cache/<source>/<sha256 of method, URL and parameters>.json` "
      "with its fetch time; cached entries never expire on their own (delete the folder or pass `--refresh`).")
    w("- Limits: Wikidata at most 5 parallel queries and a 60 s client timeout; DBpedia and MusicBrainz "
      "one request at a time, one second apart; DBpedia pages of 5,000 rows against its 10,000 cap; "
      "User-Agent `visual-music-spike/0.1` with no contact details.")
    w("- Sanity assertions (`pipeline/checks.py`) run on every build and again on the written "
      "`out/graph.json`: unique node IDs, no edge to a missing node, no self loops, no duplicate edges, "
      "known edge types with the right endpoint kinds, provenance on every edge.")
    w("- MusicBrainz dump tables live in `data/parquet/` (written by `python -I pipeline/dump.py convert`, "
      "after `pipeline/stream_dump.sh <folder>` extracted the named members into `data/mbdump/`); the build reads "
      "them like a cached source, so `uv run python -m pipeline --offline` needs no network. Without "
      "`data/parquet/` the build skips the dump relations and the artist-derived dates. The raw text files were "
      "deleted after the row counts matched; rerunning the stream is not needed unless the dump is refreshed.")
    w("- The dump checks also run on every build: the direction of the MusicBrainz relations is asserted on "
      "known cases, and artist-derived dates must be plausible years with at least two supporting artists.")
    st = meta.get("sources", {})
    w("- Source status this run: " + ", ".join(f"{k} {v['state']}" for k, v in st.items()) + ".")
    return "\n".join(L) + "\n"


def without_source(nodes: list[dict], edges: list[dict], source: str) -> tuple[list[dict], list[dict]]:
    """The graph as it would be without one source's genre edges and artist-derived dates."""
    kept = [{**e, "sources": [x for x in e["sources"] if x != source]} for e in edges]
    kept = [e for e in kept if e["sources"]]
    plain = []
    for n in nodes:
        if n.get("date_source") == f"{source}:artists":
            n = {k: v for k, v in n.items() if k not in ("date_year", "date_source")}
        plain.append(n)
    return plain, kept


def write_report() -> None:
    graph = json.loads((OUT / "graph.json").read_text())
    check_graph(graph["nodes"], graph["edges"])
    facts = json.loads((OUT / "facts.json").read_text())
    con = duckdb.connect()
    con.execute(f"CREATE VIEW nodes AS SELECT * FROM read_parquet('{OUT / 'nodes.parquet'}')")
    con.execute(f"CREATE VIEW edges AS SELECT * FROM read_parquet('{OUT / 'edges.parquet'}')")
    results = compute(con)
    results["hierarchy"] = hierarchy.analyse(graph["nodes"], graph["edges"])
    results["hierarchy_before"] = hierarchy.analyse(*without_source(graph["nodes"], graph["edges"],
                                                                    "musicbrainz"))
    text = render(results, facts, graph["meta"])
    text += NOTES
    (ROOT / "REPORT.md").write_text(text)
    print(f"report -> {ROOT / 'REPORT.md'}")


if __name__ == "__main__":
    write_report()
