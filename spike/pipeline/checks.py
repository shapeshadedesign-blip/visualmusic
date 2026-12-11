"""Sanity assertions run on every build and again on the written graph.json."""
from __future__ import annotations

ALLOWED = {
    "subclass": ("genre", "genre"), "stylistic_origin": ("genre", "genre"),
    "derivative": ("genre", "genre"), "subgenre": ("genre", "genre"),
    "fusion": ("genre", "genre"), "influence": None,  # genre->genre or artist->artist
    "artist_genre": ("genre", "artist"),
}


def check_graph(nodes, edges) -> None:
    """`nodes` is a dict id -> node or a list of nodes; `edges` a list of edges."""
    check_musicbrainz_direction(nodes, edges)
    node_list = list(nodes.values()) if isinstance(nodes, dict) else list(nodes)
    ids = [n["id"] for n in node_list]
    assert len(ids) == len(set(ids)), "duplicate node ids"
    kind = {n["id"]: n["type"] for n in node_list}
    assert set(kind.values()) <= {"genre", "artist"}, "unknown node type"
    for n in node_list:
        if n.get("date_source") == "musicbrainz:artists":
            assert 1860 <= n["date_year"] <= 2027, f"implausible artist-derived date on {n['id']}"
            assert n.get("date_support", 0) >= 2, f"artist-derived date without support {n['id']}"
        if n["type"] == "artist":
            if n.get("first_release_year") is not None:
                assert 1860 <= n["first_release_year"] <= 2027, f"implausible release year {n['id']}"
            if n.get("begin_year") is not None:
                assert 1000 <= n["begin_year"] <= 2027, f"implausible begin year {n['id']}"
    seen = set()
    for e in edges:
        assert e["from"] in kind, f"edge from missing node {e['from']}"
        assert e["to"] in kind, f"edge to missing node {e['to']}"
        assert e["from"] != e["to"], f"self loop {e['from']}"
        assert e["type"] in ALLOWED, f"unknown edge type {e['type']}"
        key = (e["type"], e["from"], e["to"])
        assert key not in seen, f"duplicate edge {key}"
        seen.add(key)
        assert e["sources"] and e["provenance"], f"edge without provenance {key}"
        want = ALLOWED[e["type"]]
        pair = (kind[e["from"]], kind[e["to"]])
        if want is None:
            assert pair[0] == pair[1], f"influence edge across node kinds {key}"
        else:
            assert pair == want, f"{e['type']} edge has endpoint kinds {pair}"


# (edge type, older/parent label, newer/child label) as labelled by Wikidata. Each must exist
# as a MusicBrainz edge in that direction and not the other way round.
MB_DIRECTION_CASES = (
    ("subgenre", "punk rock", "pop-punk"),
    ("influence", "garage rock", "punk rock"),
    ("fusion", "hardcore punk", "grindcore"),
)


def check_musicbrainz_direction(nodes, edges) -> None:
    """Known cases for the direction of the MusicBrainz genre relations. Skipped when the graph
    holds no MusicBrainz genre edge (built without the dump)."""
    node_list = list(nodes.values()) if isinstance(nodes, dict) else list(nodes)
    mb = {(e["type"], e["from"], e["to"]) for e in edges if "musicbrainz" in e["sources"]}
    if not mb:
        return
    ids: dict[str, list[str]] = {}
    for n in node_list:
        if n["type"] == "genre" and n.get("label"):
            ids.setdefault(n["label"].casefold(), []).append(n["id"])
    one = lambda label: ids[label][0]
    for etype, parent, child in MB_DIRECTION_CASES:
        p, c = one(parent), one(child)
        assert (etype, p, c) in mb, f"MusicBrainz {etype} {parent} > {child} missing or reversed"
        assert (etype, c, p) not in mb, f"MusicBrainz {etype} {child} > {parent} present"
    # rock music is an ancestor of punk rock through the hierarchy edges, and not the reverse.
    children: dict[str, set[str]] = {}
    for e in edges:
        if e["type"] in ("subclass", "subgenre"):
            children.setdefault(e["from"], set()).add(e["to"])
    def reaches(a: str, b: str) -> bool:
        seen, todo = {a}, [a]
        while todo:
            for w in children.get(todo.pop(), ()):
                if w == b:
                    return True
                if w not in seen:
                    seen.add(w)
                    todo.append(w)
        return False
    rock, punk = one("rock music"), one("punk rock")
    assert reaches(rock, punk), "rock music is not an ancestor of punk rock"
    assert not reaches(punk, rock), "punk rock reaches rock music"
