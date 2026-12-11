"""Genre hierarchy and cross-link statistics over the merged graph.

Hierarchy edges are the parent -> child types `subclass` (Wikidata subclass of) and
`subgenre` (DBpedia musicSubgenre and MusicBrainz "has subgenre", the latter read from the
core dump).
"""
from __future__ import annotations

from collections import defaultdict

HIERARCHY_TYPES = ("subclass", "subgenre")
CROSS_TYPES = ("stylistic_origin", "derivative", "fusion", "influence")


def _scc(nodes: list[str], adj: dict[str, set[str]]) -> list[list[str]]:
    """Tarjan's algorithm, iterative so deep chains cannot hit the recursion limit."""
    index, low, on, stack, out, counter = {}, {}, set(), [], [], [0]
    for root in nodes:
        if root in index:
            continue
        work = [(root, iter(sorted(adj.get(root, ()))))]
        index[root] = low[root] = counter[0]
        counter[0] += 1
        stack.append(root)
        on.add(root)
        while work:
            v, it = work[-1]
            advanced = False
            for w in it:
                if w not in index:
                    index[w] = low[w] = counter[0]
                    counter[0] += 1
                    stack.append(w)
                    on.add(w)
                    work.append((w, iter(sorted(adj.get(w, ())))))
                    advanced = True
                    break
                if w in on:
                    low[v] = min(low[v], index[w])
            if advanced:
                continue
            work.pop()
            if work:
                low[work[-1][0]] = min(low[work[-1][0]], low[v])
            if low[v] == index[v]:
                comp = []
                while True:
                    w = stack.pop()
                    on.discard(w)
                    comp.append(w)
                    if w == v:
                        break
                out.append(comp)
    return out


def _reaches(adj: dict[str, set[str]], start: str, target: str) -> bool:
    seen, todo = {start}, [start]
    while todo:
        v = todo.pop()
        if v == target:
            return True
        for w in adj.get(v, ()):
            if w not in seen:
                seen.add(w)
                todo.append(w)
    return False


def _descendants(adj: dict[str, set[str]], v: str) -> set[str]:
    seen, todo = set(), [v]
    while todo:
        for w in adj.get(todo.pop(), ()):
            if w not in seen:
                seen.add(w)
                todo.append(w)
    return seen


def analyse(nodes: list[dict], edges: list[dict]) -> dict:
    label = {n["id"]: n.get("label") or n["id"] for n in nodes if n["type"] == "genre"}
    year = {n["id"]: n.get("date_year") for n in nodes if n["type"] == "genre"}
    genre_edges = [e for e in edges if e["from"] in label and e["to"] in label
                   and e["type"] != "artist_genre"]
    hier = [e for e in genre_edges if e["type"] in HIERARCHY_TYPES]
    h: dict = {"label": label}

    # Support for a parent -> child pair: sources across hierarchy and stylistic-origin edges.
    support: dict[tuple[str, str], set[str]] = defaultdict(set)
    for e in genre_edges:
        if e["type"] in (*HIERARCHY_TYPES, "stylistic_origin"):
            support[(e["from"], e["to"])].update(e["sources"])
    pair_sources: dict[tuple[str, str], set[str]] = defaultdict(set)
    for e in hier:
        pair_sources[(e["from"], e["to"])].update(e["sources"])

    parents: dict[str, set[str]] = defaultdict(set)
    children: dict[str, set[str]] = defaultdict(set)
    for (p, c) in pair_sources:
        parents[c].add(p)
        children[p].add(c)
    in_hier = set(parents) | set(children)
    has_any_edge = {x for e in genre_edges for x in (e["from"], e["to"])}

    h["genres"] = len(label)
    h["hier_pairs"] = len(pair_sources)
    h["hier_by_type"] = {t: sum(1 for e in hier if e["type"] == t) for t in HIERARCHY_TYPES}
    h["in_hierarchy"] = len(in_hier)
    h["orphans"] = len(label) - len(has_any_edge)
    h["no_hierarchy_edge_but_other_edges"] = len(has_any_edge - in_hier)
    multi = [c for c, p in parents.items() if len(p) >= 2]
    h["with_parent"] = len(parents)
    h["multi_parent"] = len(multi)
    h["parent_count_hist"] = dict(sorted(defaultdict(int, {
        k: sum(1 for p in parents.values() if len(p) == k)
        for k in range(1, 1 + max((len(p) for p in parents.values()), default=0))}).items()))

    # Cycles: strongly connected components larger than one node.
    sccs = [c for c in _scc(sorted(in_hier), children) if len(c) > 1]
    h["cycles"] = [{"size": len(c), "members": sorted(label[x] for x in c)[:6]}
                   for c in sorted(sccs, key=len, reverse=True)]
    in_scc = {x: i for i, c in enumerate(sccs) for x in c}
    # Break cycles: re-add the edges inside a cycle in priority order (most sources first,
    # then an older parent before a newer child, then id) and refuse any that closes a loop.
    dag: dict[str, set[str]] = defaultdict(set)
    inner = []
    for (p, c) in sorted(pair_sources):
        if in_scc.get(p) is not None and in_scc.get(p) == in_scc.get(c):
            inner.append((p, c))
        else:
            dag[p].add(c)
    def priority(pc):
        p, c = pc
        consistent = year.get(p) is None or year.get(c) is None or year[p] <= year[c]
        return (-len(pair_sources[pc]), not consistent, pc)
    dropped = []
    for pc in sorted(inner, key=priority):
        p, c = pc
        if _reaches(dag, c, p):
            dropped.append(pc)
        else:
            dag[p].add(c)
    h["cycle_edges_dropped"] = [(label[p], label[c]) for p, c in dropped]
    h["cycle_edges_total"] = len(inner)
    dparents: dict[str, set[str]] = defaultdict(set)
    for p, cs in dag.items():
        for c in cs:
            dparents[c].add(p)

    roots = sorted(x for x in in_hier if not dparents.get(x))
    h["roots"] = len(roots)

    # Longest-path depth from any root (memoised over the DAG, iterative).
    depth: dict[str, int] = {}
    order, seen = [], set()
    for start in sorted(in_hier):
        if start in seen:
            continue
        stack = [(start, iter(sorted(dag.get(start, ()))))]
        seen.add(start)
        while stack:
            v, it = stack[-1]
            for w in it:
                if w not in seen:
                    seen.add(w)
                    stack.append((w, iter(sorted(dag.get(w, ())))))
                    break
            else:
                order.append(v)
                stack.pop()
    best_parent: dict[str, str] = {}
    for v in reversed(order):  # reverse post-order: parents before children
        depth.setdefault(v, 0)
        for c in sorted(dag.get(v, ())):
            if depth.get(c, -1) < depth[v] + 1:
                depth[c] = depth[v] + 1
                best_parent[c] = v
    h["max_depth"] = max(depth.values(), default=0)
    h["depth_hist"] = dict(sorted(defaultdict(int, {
        d: sum(1 for x in depth.values() if x == d) for d in set(depth.values())}).items()))

    # Shortest-path depth: less sensitive than the longest path to a single wrong edge.
    shallow = {r: 0 for r in roots}
    todo = list(roots)
    while todo:
        nxt = []
        for v in todo:
            for c in dag.get(v, ()):
                if c not in shallow:
                    shallow[c] = shallow[v] + 1
                    nxt.append(c)
        todo = nxt
    h["min_depth_hist"] = dict(sorted(defaultdict(int, {
        d: sum(1 for x in shallow.values() if x == d) for d in set(shallow.values())}).items()))
    h["min_depth_max"] = max(shallow.values(), default=0)

    desc = {x: _descendants(dag, x) for x in in_hier}
    h["families"] = [(label[r], len(desc[r]), r) for r in
                     sorted(roots, key=lambda r: (-len(desc[r]), r))[:15]]
    h["roots_with_children"] = sum(1 for r in roots if dag.get(r))

    # Chains: the deepest genres, one chain each, preferring distinct roots first.
    def chain(v):
        out = [v]
        while out[-1] in best_parent:
            out.append(best_parent[out[-1]])
        return out[::-1]
    deepest = sorted(depth, key=lambda x: (-depth[x], x))
    picked, used_roots = [], set()
    for v in deepest:
        c = chain(v)
        if c[0] not in used_roots:
            used_roots.add(c[0])
            picked.append(c)
        if len(picked) == 10:
            break
    for v in deepest:
        if len(picked) == 10:
            break
        c = chain(v)
        if c not in picked:
            picked.append(c)
    h["chains"] = [" > ".join(label[x] for x in c) for c in picked]

    # Cross-links that are not parent-child.
    cross = {}
    hier_pairs_undirected = {frozenset(pc) for pc in pair_sources}
    for t in CROSS_TYPES:
        es = [e for e in genre_edges if e["type"] == t]
        touched = {x for e in es for x in (e["from"], e["to"])}
        by_source: dict[str, int] = defaultdict(int)
        for e in es:
            for s in e["sources"]:
                by_source[s] += 1
        cross[t] = {"edges": len(es), "touched": len(touched),
                    "as_source": len({e["from"] for e in es}), "as_target": len({e["to"] for e in es}),
                    "also_hier_pair": sum(1 for e in es if frozenset((e["from"], e["to"])) in hier_pairs_undirected),
                    "by_source": dict(by_source)}
    h["cross"] = cross
    union_touched = {x for e in genre_edges if e["type"] in CROSS_TYPES for x in (e["from"], e["to"])}
    h["cross_touched_total"] = len(union_touched)
    h["cross_only_genres"] = len(union_touched - in_hier)

    # Fusion genres with two or more fusion parents (DBpedia: parent lists its fusion genre).
    fparents: dict[str, set[str]] = defaultdict(set)
    for e in genre_edges:
        if e["type"] == "fusion":
            fparents[e["to"]].add(e["from"])
    multi_fusion = [(c, ps) for c, ps in fparents.items() if len(ps) >= 2]
    h["fusion_multi_count"] = len(multi_fusion)
    h["fusion_total"] = len(fparents)
    top = sorted(multi_fusion, key=lambda cp: (-len(cp[1]), label[cp[0]]))[:10]
    h["fusion_examples"] = [(label[c], sorted(label[p] for p in ps)) for c, ps in top]

    # Spanning-tree rule.
    tree = {}
    stats = {"single_parent": 0, "multi_parent": 0, "reduced_to_one_by_transitivity": 0,
             "resolved_by_sources": 0, "resolved_by_descendants": 0,
             "resolved_by_date": 0, "ambiguous": 0}
    ancestors_memo: dict[str, set[str]] = {}
    def ancestors(v):
        if v not in ancestors_memo:
            acc, todo = set(), [v]
            while todo:
                for p in dparents.get(todo.pop(), ()):
                    if p not in acc:
                        acc.add(p)
                        todo.append(p)
            ancestors_memo[v] = acc
        return ancestors_memo[v]
    ambiguous_examples = []
    for c in sorted(dparents):
        ps = sorted(dparents[c])
        if len(ps) == 1:
            tree[c] = ps[0]
            stats["single_parent"] += 1
            continue
        stats["multi_parent"] += 1
        # 1. A parent that is an ancestor of another parent is implied; drop it.
        cand = [p for p in ps if not any(p in ancestors(q) for q in ps if q != p)]
        if len(cand) == 1:
            stats["reduced_to_one_by_transitivity"] += 1
            tree[c] = cand[0]
            continue
        # 2. Most sources behind the parent -> child pair.
        top_s = max(len(support[(p, c)]) for p in cand)
        cand = [p for p in cand if len(support[(p, c)]) == top_s]
        if len(cand) == 1:
            stats["resolved_by_sources"] += 1
            tree[c] = cand[0]
            continue
        # 3. Parent with the most descendants (the more established family).
        top_d = max(len(desc[p]) for p in cand)
        cand = [p for p in cand if len(desc[p]) == top_d]
        if len(cand) == 1:
            stats["resolved_by_descendants"] += 1
            tree[c] = cand[0]
            continue
        # 4. Earliest dated parent.
        dated = [p for p in cand if year.get(p) is not None]
        if dated:
            top_y = min(year[p] for p in dated)
            narrowed = [p for p in dated if year[p] == top_y]
            if len(narrowed) == 1:
                stats["resolved_by_date"] += 1
                tree[c] = narrowed[0]
                continue
        # Still tied: pick by id so the output is stable, and count it as ambiguous.
        stats["ambiguous"] += 1
        tree[c] = sorted(cand)[0]
        if len(ambiguous_examples) < 8:
            ambiguous_examples.append((label[c], sorted(label[p] for p in cand)))
    h["tree_rule"] = stats
    h["ambiguous_examples"] = ambiguous_examples
    def td(v):
        d = 0
        while v in tree:
            v = tree[v]
            d += 1
        return d
    h["tree_max_depth"] = max((td(c) for c in tree), default=0)
    h["tree_nodes"] = len(set(tree) | set(tree.values()))
    # Structures the web export reads: child -> chosen parent, and child -> every parent after
    # cycle breaking (ids, not labels).
    h["tree"] = dict(tree)
    h["dag_parents"] = {c: sorted(ps) for c, ps in dparents.items()}
    return h


def render(h: dict, md_table) -> str:
    L: list[str] = []
    w = L.append
    w("## Genre hierarchy and cross-links\n")
    w(f"Hierarchy edges are parent to child over `subclass` (Wikidata subclass of) and `subgenre` "
      f"(DBpedia musicSubgenre and MusicBrainz has subgenre): {h['hier_pairs']:,} distinct parent-child pairs "
      f"({h['hier_by_type'].get('subclass', 0):,} subclass edges, {h['hier_by_type'].get('subgenre', 0):,} "
      f"subgenre edges, DBpedia and MusicBrainz together). "
      f"Of {h['genres']:,} genre nodes, {h['in_hierarchy']:,} sit in the hierarchy.\n")
    w("### Shape\n")
    cyc = h["cycles"]
    w(md_table(["Measure", "Value"], [
        ["Roots (no parent, at least one child)", f"{h['roots_with_children']:,}"],
        ["Maximum depth (longest path from a root, root = 0)", h["max_depth"]],
        ["Genres with a parent", f"{h['with_parent']:,}"],
        ["Genres with 2+ parents", f"{h['multi_parent']:,} ({100 * h['multi_parent'] / max(h['with_parent'], 1):.1f}% of genres with a parent; "
                                    f"{100 * h['multi_parent'] / h['genres']:.1f}% of all genres)"],
        ["Cycles (strongly connected groups)", f"{len(cyc)}" + (f", sizes {[c['size'] for c in cyc]}" if cyc else "")],
        ["Orphans (no edge of any type)", f"{h['orphans']:,}"],
        ["Genres with edges but none in the hierarchy", f"{h['no_hierarchy_edge_but_other_edges']:,} "
                                                          f"(only stylistic origin, derivative, fusion or influence)"],
    ]))
    w("\nDepth distribution. Longest path counts the deepest route to a genre and is inflated by "
      "wrong parent edges (one bad edge adds several levels: the deepest chains below cross unrelated regional genres); "
      "the shortest path from any root is the steadier view:\n")
    keys = sorted(set(h["depth_hist"]) | set(h["min_depth_hist"]))
    w(md_table(["Depth", "Genres by longest path", "Genres by shortest path"],
               [[d, f"{h['depth_hist'].get(d, 0):,}", f"{h['min_depth_hist'].get(d, 0):,}"] for d in keys]))
    w("\nNumber of parents per genre:\n")
    w(md_table(["Parents", "Genres"], [[k, f"{v:,}"] for k, v in h["parent_count_hist"].items()]))
    if cyc:
        w("\nCycles found: " + "; ".join(f"{c['size']} genres ({', '.join(c['members'])})" for c in cyc[:5]) + ". "
          f"Rule to break them: inside each cycle, re-add the edges in priority order (most sources first, "
          f"then a parent not dated after its child, then id) and refuse any edge that would close a loop. "
          f"That drops {len(h['cycle_edges_dropped'])} of the {h['cycle_edges_total']} edges inside cycles: "
          + "; ".join(f"{a} > {b}" for a, b in h["cycle_edges_dropped"][:8]) + ". "
          "All numbers above (roots, depth, families, tree rule) use the graph after this step.\n")
    else:
        w("\nNo cycles: the parent-child graph is already acyclic.\n")

    w("### Cross-links that are not parent-child\n")
    rows = []
    for t, c in h["cross"].items():
        rows.append([t, f"{c['edges']:,}", f"{c['touched']:,}", f"{c['as_source']:,}", f"{c['as_target']:,}",
                     f"{c['also_hier_pair']:,}", ", ".join(f"{k} {v:,}" for k, v in sorted(c["by_source"].items()))])
    w(md_table(["Type", "Edges", "Genres touched", "As source", "As target",
                "Also a parent-child pair", "By source"], rows))
    w(f"\nTogether the four types touch {h['cross_touched_total']:,} genres; {h['cross_only_genres']:,} of them "
      f"have no parent-child edge at all and would be placed only by these links.\n")

    w("### Fifteen largest root families\n")
    w("Descendants are unique genres reachable by parent-child edges; families overlap where a genre has "
      "parents in more than one family.\n")
    w(md_table(["#", "Root", "Descendants"], [[i + 1, a, f"{n:,}"] for i, (a, n, _) in enumerate(h["families"])]))
    w(f"\n{h['roots_with_children']:,} roots in total.\n")
    w("### Ten deepest chains (root to leaf)\n")
    for i, c in enumerate(h["chains"], 1):
        w(f"{i}. {c}")
    w("\n### Ten fusion genres with two or more parents\n")
    w(f"{h['fusion_multi_count']:,} of {h['fusion_total']:,} genres that have a fusion parent have two or more "
      f"(DBpedia musicFusionGenre, where the listing genre is the parent, and MusicBrainz fusion of, where the "
      f"linked genre is the parent; the MusicBrainz direction is tested in the build, the DBpedia one only by eye).\n")
    w(md_table(["Fusion genre", "Parents"], [[a, ", ".join(ps)] for a, ps in h["fusion_examples"]]))

    t = h["tree_rule"]
    w("\n### Picking one parent per genre (spanning tree)\n")
    w("Rule, applied in order to a genre with several parents after cycle breaking:\n")
    w("1. Drop any parent that is an ancestor of another of its parents (it is implied; the nearer parent is the more specific).")
    w("2. Keep the parent whose pair is backed by the most sources (hierarchy or stylistic-origin edges).")
    w("3. Keep the parent with the most descendants.")
    w("4. Keep the earliest-dated parent.")
    w("5. Anything still tied is ambiguous: it is placed by id for a stable output and flagged for a human.\n")
    w(md_table(["Outcome", "Genres"], [
        ["Single parent, no choice needed", f"{t['single_parent']:,}"],
        ["Several parents", f"{t['multi_parent']:,}"],
        ["... settled by rule 1 (transitive)", f"{t['reduced_to_one_by_transitivity']:,}"],
        ["... settled by rule 2 (sources)", f"{t['resolved_by_sources']:,}"],
        ["... settled by rule 3 (descendants)", f"{t['resolved_by_descendants']:,}"],
        ["... settled by rule 4 (date)", f"{t['resolved_by_date']:,}"],
        ["... left ambiguous", f"{t['ambiguous']:,}"],
    ]))
    w(f"\nThe resulting tree spans {h['tree_nodes']:,} genres with maximum depth {h['tree_max_depth']}. "
      + ("Examples left ambiguous: " + "; ".join(f"{a} (parents {', '.join(ps)})" for a, ps in h["ambiguous_examples"]) + "."
         if h["ambiguous_examples"] else ""))
    w("")
    return "\n".join(L)
