"""Sanity assertions on the bundle: run on the arrays before writing and on the files after."""
from __future__ import annotations

import numpy as np

from . import years

YEAR_MIN, YEAR_MAX = years.FLOOR_YEAR, years.MAX_YEAR


def check_arrays(ids: list[str], n_genres: int, cols: dict[str, np.ndarray], edges: np.ndarray,
                 edge_type: np.ndarray, edge_sources: np.ndarray, edge_flags: np.ndarray,
                 n_families: int, n_edge_types: int) -> None:
    n = len(ids)
    assert len(set(ids)) == n, "duplicate node ids"
    for name, arr in cols.items():
        assert len(arr) == n, f"column {name} has {len(arr)} rows, expected {n}"
    for name in ("x", "y", "z", "size"):
        assert np.isfinite(cols[name]).all(), f"non-finite values in {name}"
    assert ((cols["size"] >= 0) & (cols["size"] <= 1)).all(), "size outside 0..1"
    assert (cols["family"] < n_families).all(), "family index out of range"
    assert (cols["kind"][:n_genres] == 0).all() and (cols["kind"][n_genres:] == 1).all(), \
        "genres must come first"
    dated = cols["year"] != years.NO_YEAR
    assert ((cols["year"][dated] >= YEAR_MIN) & (cols["year"][dated] <= YEAR_MAX)).all(), \
        "year outside the sensible range"
    assert ((cols["yearKind"] == years.KIND_NONE) == ~dated).all(), "year kind disagrees with year"
    assert (cols["yearKind"] <= years.KIND_INFERRED).all(), "unknown year kind"
    parent = cols["parent"]
    has_parent = parent >= 0
    assert (parent[has_parent] < n_genres).all(), "tree parent is not a genre"
    assert (cols["depth"][has_parent] != 255).all(), "tree parent without a depth"
    assert (parent[n_genres:] == -1).all(), "artist with a tree parent"
    assert ((cols["anchor"][n_genres:] >= -1) & (cols["anchor"][n_genres:] < n_genres)).all(), \
        "artist anchor is not a genre"
    assert (cols["anchor"][:n_genres] == -1).all(), "genre with an anchor"
    for g in np.where(has_parent)[0]:  # a parent chain ends: depth strictly increases down it
        assert cols["depth"][g] == cols["depth"][parent[g]] + 1, f"depth of {ids[g]} is not parent + 1"
    assert edges.shape == (len(edge_type), 2)
    assert (edges < n).all(), "edge references a missing node"
    assert (edges[:, 0] != edges[:, 1]).all(), "self loop"
    assert (edge_type < n_edge_types).all(), "unknown edge type"
    assert (edge_sources >= 1).all(), "edge without a source"
    pair = edges.astype(np.int64)
    key = (edge_type.astype(np.int64) * n + pair[:, 0]) * n + pair[:, 1]
    assert len(np.unique(key)) == len(key), "duplicate edge"
    tree = edge_flags & 1 == 1
    assert len(np.unique(pair[tree, 1])) == int(tree.sum()), "two tree edges into one genre"
    assert int(tree.sum()) == int(has_parent.sum()), "tree edges and tree parents disagree"
