"""Assemble the web bundle (arrays only; files are written by `output.py`)."""
from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass, field

import numpy as np

from .. import genre_dates, hierarchy
from . import families as fam_mod
from . import layout, select, years

SEED = 20261211
Z_SPAN = 500.0  # z runs from -Z_SPAN / 2 to +Z_SPAN / 2
NO_PARENT, NO_DEPTH = -1, 255

NODE_KINDS = ("genre", "artist")
EDGE_TYPES = ("subclass", "subgenre", "stylistic_origin", "derivative", "fusion",
              "genre_influence", "artist_influence", "artist_genre")
EDGE_TYPE_INDEX = {t: i for i, t in enumerate(EDGE_TYPES)}
HIERARCHY = ("subclass", "subgenre")
# Spring strength per genre edge type in the layout and the weight of a neighbour vote.
EDGE_WEIGHT = {"subclass": 1.0, "subgenre": 1.0, "stylistic_origin": 0.7, "derivative": 0.5,
               "fusion": 0.5, "genre_influence": 0.3}
TREE_BOOST = 1.5
CROSS_FAMILY = 0.3
NODE_FLAG_NO_GENRE_EDGE = 1
EDGE_FLAG_TREE = 1


@dataclass
class Bundle:
    ids: list[str]
    mbids: list[str | None]
    labels: list[str]
    n_genres: int
    cols: dict[str, np.ndarray]
    edges: np.ndarray            # (E, 2) uint32 node indices, older -> newer
    edge_type: np.ndarray
    edge_sources: np.ndarray
    edge_flags: np.ndarray
    family_names: list[str]
    family_hues: list[int]
    family_roots: list[list[str]]
    report: dict = field(default_factory=dict)


def artist_score(sitelinks: int | None, release_groups: int, influence_degree: int = 0) -> float:
    """Notability of an artist from what can be computed offline: Wikipedia footprint (sitelinks),
    size of the discography on MusicBrainz (Album, EP and Single release groups) and the number of
    influence links in the bundle. Ranks the artists and admits the extra candidates."""
    return (0.55 * math.log1p(sitelinks or 0) / math.log1p(400)
            + 0.25 * math.log1p(release_groups) / math.log1p(500)
            + 0.2 * math.log1p(influence_degree) / math.log1p(80))


def _log_scale(values: np.ndarray) -> np.ndarray:
    v = np.log1p(np.maximum(values, 0).astype(np.float64))
    return (v / v.max() if len(v) and v.max() > 0 else v).astype(np.float32)


def _tree_depths(tree: dict[str, str], in_hierarchy: set[str]) -> dict[str, int]:
    """Depth in the spanning tree (a root is 0) for every genre in the hierarchy."""
    depth: dict[str, int] = {}
    for g in sorted(in_hierarchy):
        chain, v = [], g
        while v not in depth and v in tree:
            chain.append(v)
            v = tree[v]
        depth.setdefault(v, 0)
        d = depth[v]
        for c in reversed(chain):
            d += 1
            depth[c] = d
    return depth


def _components(nodes: list[int], pairs: np.ndarray) -> dict[int, int]:
    """Connected components over node indices; the id of a component is its smallest member."""
    adj: dict[int, list[int]] = defaultdict(list)
    for a, b in pairs:
        adj[int(a)].append(int(b))
        adj[int(b)].append(int(a))
    comp: dict[int, int] = {}
    for root in sorted(nodes):
        if root in comp:
            continue
        comp[root] = root
        todo = [root]
        while todo:
            for nb in adj[todo.pop()]:
                if nb not in comp:
                    comp[nb] = root
                    todo.append(nb)
    return comp


def build(graph: dict, release_groups: dict[str, int] | None = None, seed: int = SEED,
          iterations: int = 150, previous: dict[str, tuple[float, float]] | None = None) -> Bundle:
    """`previous` maps genre ids to the (x, y) of an earlier bundle. When it holds every genre, the
    genre layout is copied instead of recomputed, so the genres do not move when only the artists
    change; artists are always placed again."""
    nodes = {n["id"]: n for n in graph["nodes"]}
    edges = graph["edges"]
    genre_ids_all = sorted(i for i, n in nodes.items() if n["type"] == "genre")
    genre_set = set(genre_ids_all)
    artists_all = {i: n for i, n in nodes.items() if n["type"] == "artist"}
    rng = np.random.default_rng(seed)
    report: dict = {"seed": seed, "layout_iterations": iterations}

    # --- selection -------------------------------------------------------------------------
    kept_artists, artist_report = select.select_artists(artists_all, genre_set, edges)
    report["artists"] = artist_report
    gg = []  # genre-genre edges as (from, to, bundle type)
    for e in edges:
        if e["from"] in genre_set and e["to"] in genre_set:
            t = "genre_influence" if e["type"] == "influence" else e["type"]
            if t in EDGE_WEIGHT:
                gg.append((e, t))
    connected = {x for e, _ in gg for x in (e["from"], e["to"])}
    artist_genres: dict[str, list[str]] = defaultdict(list)
    genre_artists: dict[str, list[str]] = defaultdict(list)
    for e in edges:
        if e["type"] == "artist_genre" and e["to"] in kept_artists and e["from"] in genre_set:
            artist_genres[e["to"]].append(e["from"])
            genre_artists[e["from"]].append(e["to"])
    report["genres"] = {"total": len(genre_ids_all), "with_genre_edge": len(connected),
                        "isolated": len(genre_ids_all) - len(connected)}

    # --- hierarchy, families ---------------------------------------------------------------
    h = hierarchy.analyse(graph["nodes"], edges)
    tree: dict[str, str] = h["tree"]
    dag_parents: dict[str, list[str]] = h["dag_parents"]
    in_hierarchy = set(dag_parents) | {p for ps in dag_parents.values() for p in ps}
    tdepth = _tree_depths(tree, in_hierarchy)
    labels_by_id = {g: nodes[g].get("label") or g for g in genre_ids_all}
    neighbours: dict[str, list[tuple[str, float]]] = defaultdict(list)
    for e, t in gg:
        w = EDGE_WEIGHT[t]
        neighbours[e["from"]].append((e["to"], w))
        neighbours[e["to"]].append((e["from"], w))
    family_of, fam_stats = fam_mod.assign_families(genre_ids_all, labels_by_id, dag_parents, neighbours)
    report["families"] = fam_stats

    # --- years -----------------------------------------------------------------------------
    source: dict[str, int] = {}
    kind_of: dict[str, int] = {}
    for g in genre_ids_all:
        y, k = years.source_year(nodes[g])
        if y is not None:
            source[g], kind_of[g] = years.clamp(y), k
    geo = {g for g in genre_ids_all if fam_mod.is_geographic(labels_by_id[g])}
    preds: dict[str, list[tuple[str, str]]] = defaultdict(list)
    succs: dict[str, list[str]] = defaultdict(list)
    for e, t in gg:
        if e["from"] in geo or e["to"] in geo:
            continue
        preds[e["to"]].append((e["from"], t if t in years.STRONG else "weak"))
        succs[e["from"]].append(e["to"])
    artist_year: dict[str, int] = {}
    reasons: dict[str, int] = defaultdict(int)
    for a in kept_artists:
        n = artists_all[a]
        y, reason = genre_dates.career_start({"begin": n.get("begin_year"), "end": n.get("end_year"),
                                              "type": n.get("mb_artist_type"),
                                              "first_release": n.get("first_release_year")})
        reasons[reason] += 1
        if y is not None:
            artist_year[a] = years.clamp(y)
    genre_artist_years: dict[str, list[int]] = defaultdict(list)
    for a, gs in artist_genres.items():
        if a in artist_year:
            for g in gs:
                genre_artist_years[g].append(artist_year[a])
    inferred = years.infer_years(genre_ids_all, source, preds, succs, genre_artist_years)
    report["artist_year_reasons"] = dict(reasons)

    # --- node order and per-node columns ---------------------------------------------------
    gdeg: dict[str, set[str]] = defaultdict(set)
    for e, _ in gg:
        gdeg[e["from"]].add(e["to"])
        gdeg[e["to"]].add(e["from"])
    score = {g: len(gdeg[g]) + 0.3 * len(genre_artists[g]) for g in genre_ids_all}
    genre_order = sorted(genre_ids_all, key=lambda g: (-score[g], g))
    infl_deg: dict[str, int] = defaultdict(int)
    for e in edges:
        if e["type"] == "influence" and e["from"] in kept_artists and e["to"] in kept_artists:
            infl_deg[e["from"]] += 1
            infl_deg[e["to"]] += 1
    rg = release_groups or {}

    ascore = {a: artist_score(artists_all[a].get("sitelinks"), rg.get(artists_all[a]["mbid"], 0),
                              infl_deg.get(a, 0)) for a in kept_artists}
    artist_order = sorted(kept_artists, key=lambda a: (-ascore[a], a))
    order = genre_order + artist_order
    idx = {i: k for k, i in enumerate(order)}
    G, N = len(genre_order), len(order)

    kind = np.zeros(N, np.uint8)
    kind[G:] = 1
    family = np.full(N, len(fam_mod.family_names()) - 1, np.uint8)
    year = np.full(N, years.NO_YEAR, np.int16)
    ykind = np.zeros(N, np.uint8)
    for g in genre_order:
        k = idx[g]
        family[k] = family_of[g]
        if g in source:
            year[k], ykind[k] = source[g], kind_of[g]
        elif g in inferred:
            year[k], ykind[k] = inferred[g], years.KIND_INFERRED
    for a in artist_order:
        if a in artist_year:
            year[idx[a]], ykind[idx[a]] = artist_year[a], years.KIND_ARTIST

    parent = np.full(N, NO_PARENT, np.int32)
    depth = np.full(N, NO_DEPTH, np.uint8)
    for g in genre_order:
        k = idx[g]
        if g in tree:
            parent[k] = idx[tree[g]]
        if g in in_hierarchy:
            depth[k] = min(tdepth.get(g, 0), 254)
    flags = np.zeros(N, np.uint8)
    for g in genre_order:
        if g not in connected:
            flags[idx[g]] |= NODE_FLAG_NO_GENRE_EDGE

    # --- primary genre and family for artists ----------------------------------------------
    # The family follows all of the artist's genres, weighted by how central each genre is, so a
    # band that is mostly rock is not coloured by one deep metal tag. The primary genre (where the
    # artist is drawn) is the deepest, rarest genre inside that family.
    other = len(fam_mod.family_names()) - 1
    gweight = {g: fam_mod.genre_weight(score[g]) for g in genre_ids_all}
    anchor = np.full(N, -1, np.int32)
    moved_family = 0
    deepest = lambda g: (-tdepth.get(g, -1), len(genre_artists[g]), g)
    for a in artist_order:
        gs = artist_genres.get(a)
        if not gs:
            continue
        win = fam_mod.artist_family([(family_of[g], gweight[g]) for g in gs], other)
        best = min([g for g in gs if family_of[g] == win] or gs, key=deepest)
        anchor[idx[a]] = idx[best]
        family[idx[a]] = win
        moved_family += family_of[min(gs, key=deepest)] != win
    report["artists"]["family_differs_from_deepest_genre"] = moved_family
    # Artists with no genre take the majority family of influence neighbours that have one.
    infl_nb: dict[str, set[str]] = defaultdict(set)
    for e in edges:
        if e["type"] == "influence" and e["from"] in kept_artists and e["to"] in kept_artists:
            infl_nb[e["from"]].add(e["to"])
            infl_nb[e["to"]].add(e["from"])
    for a in artist_order:
        if anchor[idx[a]] >= 0:
            continue
        votes: dict[int, int] = defaultdict(int)
        for b in infl_nb.get(a, ()):
            if anchor[idx[b]] >= 0:
                votes[int(family[idx[b]])] += 1
        if votes:
            family[idx[a]] = min(votes, key=lambda f: (-votes[f], f))
        else:
            family[idx[a]] = other

    # --- edges -----------------------------------------------------------------------------
    rows = []  # (type index, from idx, to idx, sources, flags)
    tree_flagged: set[tuple[str, str]] = set()
    for e, t in sorted(gg, key=lambda et: (EDGE_TYPE_INDEX[et[1]], et[0]["from"], et[0]["to"])):
        f = 0
        pair = (e["from"], e["to"])
        if t in HIERARCHY and tree.get(e["to"]) == e["from"] and pair not in tree_flagged:
            f = EDGE_FLAG_TREE
            tree_flagged.add(pair)
        rows.append((EDGE_TYPE_INDEX[t], idx[e["from"]], idx[e["to"]], len(e["sources"]), f))
    # subclass sorts before subgenre, so a pair held by both is flagged on its subclass edge.
    for e in edges:
        if e["type"] == "influence" and e["from"] in kept_artists and e["to"] in kept_artists:
            rows.append((EDGE_TYPE_INDEX["artist_influence"], idx[e["from"]], idx[e["to"]],
                         len(e["sources"]), 0))
        elif e["type"] == "artist_genre" and e["to"] in kept_artists and e["from"] in genre_set:
            rows.append((EDGE_TYPE_INDEX["artist_genre"], idx[e["from"]], idx[e["to"]],
                         len(e["sources"]), 0))
    rows.sort()
    arr = np.array(rows, dtype=np.int64).reshape(-1, 5)
    edge_pairs = arr[:, 1:3].astype(np.uint32)
    edge_type = arr[:, 0].astype(np.uint8)
    edge_sources = np.minimum(arr[:, 3], 255).astype(np.uint8)
    edge_flags = arr[:, 4].astype(np.uint8)

    degree = np.zeros(N, np.int64)
    np.add.at(degree, edge_pairs.ravel(), 1)

    # --- sizes -----------------------------------------------------------------------------
    size = np.zeros(N, np.float32)
    size[:G] = _log_scale(np.array([score[g] for g in genre_order]))
    size[G:] = _log_scale(np.array([ascore[a] for a in artist_order]) * 100)

    # --- layout ----------------------------------------------------------------------------
    pos = np.zeros((N, 2), np.float32)
    if previous is not None and all(g in previous for g in genre_order):
        for g in genre_order:
            pos[idx[g]] = previous[g]
        report["genre_cloud"] = {"copied_from_previous_bundle": True}
    else:
        is_gg = edge_type < EDGE_TYPE_INDEX["artist_influence"]
        gg_pairs = edge_pairs[is_gg].astype(np.int64)
        comp = _components([idx[g] for g in genre_order if g in connected], gg_pairs)
        sizes_c = defaultdict(int)
        for c in comp.values():
            sizes_c[c] += 1
        giant_id = min(sizes_c, key=lambda c: (-sizes_c[c], c))
        conn = np.array(sorted(k for k, c in comp.items() if c == giant_id), dtype=np.int64)
        local = {int(k): j for j, k in enumerate(conn)}
        in_giant = np.array([comp[int(a)] == giant_id for a in gg_pairs[:, 0]])
        w = np.array([EDGE_WEIGHT[EDGE_TYPES[t]] for t in edge_type[is_gg]], dtype=np.float32)
        w *= 1 + 0.15 * (edge_sources[is_gg].astype(np.float32) - 1)
        w *= np.where(edge_flags[is_gg] & EDGE_FLAG_TREE, TREE_BOOST, 1.0).astype(np.float32)
        cross = (family[gg_pairs[:, 0]] != family[gg_pairs[:, 1]]) & (family[gg_pairs[:, 0]] != other) \
            & (family[gg_pairs[:, 1]] != other)
        w *= np.where(cross, CROSS_FAMILY, 1.0).astype(np.float32)  # families stay regions
        gg_local = np.array([[local[int(a)], local[int(b)]] for a, b in gg_pairs[in_giant]], dtype=np.int64)
        ldepth = np.array([int(depth[k]) if depth[k] != NO_DEPTH else -1 for k in conn])
        lfam = family[conn].astype(np.int64)
        ring = fam_mod.ring_angle_order()
        start = layout.seed_positions(lfam, ldepth, ring, other, rng)
        pos_c = layout.force_layout(start, gg_local, w[in_giant], lfam, other + 1, iterations)
        spacing = layout.RADIUS * math.sqrt(math.pi / len(conn))
        pos_c = layout.separate(pos_c, spacing * 0.7)
        pos_c = layout.normalise(pos_c)
        pos[conn] = pos_c
        # Small components (a handful of genres) sit as satellites just outside the cloud, in the
        # direction of their family, rather than being flung out by the repulsion.
        fam_dir = {f: math.atan2(float(np.median(pos_c[lfam == f, 1])), float(np.median(pos_c[lfam == f, 0])))
                   for f in range(other + 1) if (lfam == f).any()}
        members_of: dict[int, list[int]] = defaultdict(list)
        for k, c in sorted(comp.items()):
            if c != giant_id:
                members_of[c].append(k)
        used: dict[int, int] = defaultdict(int)
        for c in sorted(members_of, key=lambda c: (-len(members_of[c]), c)):
            ks = members_of[c]
            f = int(np.bincount(family[ks]).argmax())
            slot = used[f]
            used[f] += 1
            ang = fam_dir.get(f, 0.0) + (0.14 if slot % 2 else -0.14) * ((slot + 1) // 2)
            rad = layout.RADIUS * 1.2
            centre = (rad * math.cos(ang), rad * math.sin(ang))
            pos[ks] = layout.phyllotaxis(len(ks), spacing * math.sqrt(len(ks)) * 0.8) + np.asarray(centre)
        iso = np.array([idx[g] for g in genre_order if g not in connected], dtype=np.int64)
        if len(iso):
            radius = spacing * math.sqrt(len(iso)) * 0.62
            pos[iso] = layout.island(len(iso), (layout.RADIUS * 1.35 + radius, 0.0), spacing)
        report["genre_cloud"] = {"giant_component": int(len(conn)), "satellite_components": len(members_of),
                                 "satellite_genres": sum(len(v) for v in members_of.values()),
                                 "isolated_island": int(len(iso))}

    # --- artists around their genre --------------------------------------------------------
    by_anchor: dict[int, list[int]] = defaultdict(list)
    for a in artist_order:
        k = idx[a]
        if anchor[k] >= 0:
            by_anchor[int(anchor[k])].append(k)
    for g_idx, members in by_anchor.items():  # members are already ordered by size
        offsets = layout.phyllotaxis(len(members), layout.disc_radius(len(members)))
        pos[members] = pos[g_idx] + offsets.astype(np.float32)
    nb_pos_rounds = 4
    placed = {idx[a] for a in artist_order if anchor[idx[a]] >= 0}
    loose = [a for a in artist_order if anchor[idx[a]] < 0]
    for _ in range(nb_pos_rounds):
        step = {}
        for a in loose:
            k = idx[a]
            if k in placed:
                continue
            ps = [pos[idx[b]] for b in sorted(infl_nb.get(a, ())) if idx[b] in placed]
            if ps:
                step[k] = np.mean(ps, axis=0)
        for k, p in step.items():
            pos[k] = p + rng.normal(0, 8.0, 2)
            placed.add(k)
    for a in loose:
        k = idx[a]
        if k not in placed:
            pos[k] = rng.normal(0, 60.0, 2)
    report["artists"]["placed_by_influence_neighbours"] = len(
        [a for a in loose if infl_nb.get(a)])

    # --- z ---------------------------------------------------------------------------------
    t_neutral = years.year_to_t(1960)
    t = np.full(N, t_neutral)
    have = year != years.NO_YEAR
    t[have] = [years.year_to_t(float(y)) for y in year[have]]
    for k in range(G, N):  # an undated artist rides at the era of its primary genre
        if not have[k] and anchor[k] >= 0 and have[anchor[k]]:
            t[k] = t[anchor[k]]
    z = ((t - 0.5) * Z_SPAN).astype(np.float32)

    cols = {"x": pos[:, 0], "y": pos[:, 1], "z": z, "size": size, "year": year, "family": family,
            "kind": kind, "yearKind": ykind, "flags": flags, "parent": parent, "depth": depth,
            "anchor": anchor, "degree": np.minimum(degree, 65535).astype(np.uint16)}
    names = fam_mod.family_names()
    return Bundle(
        ids=order, mbids=[nodes[i].get("mbid") for i in order],
        labels=[(nodes[i].get("label") or i) for i in order], n_genres=G, cols=cols,
        edges=edge_pairs, edge_type=edge_type, edge_sources=edge_sources, edge_flags=edge_flags,
        family_names=names, family_hues=fam_mod.family_hues(),
        family_roots=[list(f[2]) for f in fam_mod.FAMILIES] + [[]], report=report)
