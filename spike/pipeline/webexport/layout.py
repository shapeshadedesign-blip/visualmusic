"""Deterministic layout of the genre graph and of the artists around it (numpy only).

Genres: a Fruchterman-Reingold style force layout seeded by family sectors, with a pull of
every genre towards its family's centroid so families stay recognisable regions, followed by
a short overlap-removal pass so labels have room. Artists: phyllotaxis discs around their
primary genre. The map is scaled so the 99th percentile of genre distances from the centre
is `RADIUS`.
"""
from __future__ import annotations

import math

import numpy as np

RADIUS = 1000.0
GOLDEN_ANGLE = math.pi * (3 - math.sqrt(5))
CHUNK = 384


def seed_positions(family: np.ndarray, depth: np.ndarray, ring: list[int], other: int,
                   rng: np.random.Generator) -> np.ndarray:
    """Start positions: each family gets an angular sector sized by sqrt of its genre count,
    in `ring` order; shallow tree depth sits near the centre, deep depth near the rim.
    `depth` is -1 for a genre with no place in the hierarchy (it starts mid-way).
    Genres of the `other` family start near the centre."""
    n = len(family)
    count = np.bincount(family, minlength=other + 1).astype(np.float64)
    width = np.sqrt(np.maximum(count[ring], 1))
    start = np.concatenate([[0.0], np.cumsum(width)])[:-1] / width.sum() * 2 * math.pi
    span = width / width.sum() * 2 * math.pi
    lo, sp = np.zeros(other + 1), np.zeros(other + 1)
    lo[ring], sp[ring] = start, span
    ang = lo[family] + sp[family] * rng.uniform(0.08, 0.92, n)
    d = np.where(depth < 0, 0.55, np.minimum(depth, 7) / 7 * 0.7 + 0.2)
    rad = RADIUS * d * (0.85 + 0.3 * rng.random(n))
    rad = np.where(family == other, RADIUS * 0.25 * rng.random(n), rad)
    return np.stack([rad * np.cos(ang), rad * np.sin(ang)], axis=1).astype(np.float32)


def force_layout(pos: np.ndarray, edges: np.ndarray, weight: np.ndarray, family: np.ndarray,
                 n_families: int, iterations: int = 150, cohesion: float = 1.2,
                 gravity: float = 0.08) -> np.ndarray:
    """Fruchterman-Reingold with weighted spring edges, a pull towards family centroids and a weak
    gravity towards the origin (keeps small components from drifting away).
    `edges` is (E, 2) of node indices. Returns new positions (float32)."""
    n = len(pos)
    pos = pos.astype(np.float32).copy()
    k = np.float32(RADIUS * math.sqrt(math.pi / n))  # ideal spacing for a disc of radius RADIUS
    k2 = k * k
    u, v = edges[:, 0], edges[:, 1]
    w = weight.astype(np.float32)
    fam_count = np.maximum(np.bincount(family, minlength=n_families), 1).astype(np.float32)
    for it in range(iterations):
        temp = np.float32(RADIUS * 0.08 * (1 - it / iterations) ** 1.5 + 0.5)
        disp = np.zeros_like(pos)
        x, y = pos[:, 0], pos[:, 1]
        for a in range(0, n, CHUNK):
            dx = x[a:a + CHUNK, None] - x[None, :]
            dy = y[a:a + CHUNK, None] - y[None, :]
            f = k2 / (dx * dx + dy * dy + np.float32(0.01))
            disp[a:a + CHUNK, 0] = (dx * f).sum(axis=1)
            disp[a:a + CHUNK, 1] = (dy * f).sum(axis=1)
        delta = pos[u] - pos[v]
        dist = np.sqrt((delta * delta).sum(axis=1)) + np.float32(0.01)
        pull = (delta * (w * dist / k)[:, None])
        np.subtract.at(disp, u, pull)
        np.add.at(disp, v, pull)
        centroid = np.stack([np.bincount(family, weights=pos[:, c], minlength=n_families)
                             for c in range(2)], axis=1).astype(np.float32) / fam_count[:, None]
        disp += (centroid[family] - pos) * np.float32(cohesion)
        disp -= pos * np.float32(gravity)
        length = np.sqrt((disp * disp).sum(axis=1)) + np.float32(1e-6)
        pos += disp / length[:, None] * np.minimum(length, temp)[:, None]
    return pos


def separate(pos: np.ndarray, min_dist: float, iterations: int = 25) -> np.ndarray:
    """Push apart every pair closer than `min_dist` (a few passes; not a full solver)."""
    n = len(pos)
    pos = pos.astype(np.float32).copy()
    md = np.float32(min_dist)
    for _ in range(iterations):
        push = np.zeros_like(pos)
        x, y = pos[:, 0], pos[:, 1]
        for a in range(0, n, CHUNK):
            dx = x[a:a + CHUNK, None] - x[None, :]
            dy = y[a:a + CHUNK, None] - y[None, :]
            d = np.sqrt(dx * dx + dy * dy) + np.float32(1e-3)
            idx = np.arange(a, min(a + CHUNK, n))
            d[idx - a, idx] = np.float32(1e9)
            near = np.where(d < md, (md - d) / d * np.float32(0.5), np.float32(0))
            push[a:a + CHUNK, 0] = (dx * near).sum(axis=1)
            push[a:a + CHUNK, 1] = (dy * near).sum(axis=1)
        if not push.any():
            break
        pos += push
    return pos


def normalise(pos: np.ndarray) -> np.ndarray:
    """Centre on the median and scale so the 99th percentile radius is RADIUS."""
    pos = pos - np.median(pos, axis=0)
    r = np.sqrt((pos * pos).sum(axis=1))
    return (pos * (RADIUS / max(float(np.percentile(r, 99)), 1e-6))).astype(np.float32)


def disc_radius(n_artists: int) -> float:
    return min(48.0, 2.5 + 1.8 * math.sqrt(n_artists))


def phyllotaxis(count: int, radius: float) -> np.ndarray:
    """(count, 2) points on a sunflower spiral filling a disc: even and non-overlapping, the
    first points nearest the centre."""
    i = np.arange(count, dtype=np.float64)
    r = radius * np.sqrt((i + 0.5) / max(count, 1))
    return np.stack([r * np.cos(i * GOLDEN_ANGLE), r * np.sin(i * GOLDEN_ANGLE)], axis=1)


def island(count: int, centre: tuple[float, float], spacing: float) -> np.ndarray:
    """Positions for `count` genres in a separate disc, spaced about `spacing` apart."""
    radius = spacing * math.sqrt(count) * 0.62
    return phyllotaxis(count, radius) + np.asarray(centre)
