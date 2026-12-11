"""Layout preview as a PNG (numpy rasteriser, no plotting library): genres as discs in their
family colour, genre links as faint lines, artists as faint dots, family numbers at the
family centroids. `view` is "xy" (the map) or "xz" (side view: the era axis is vertical)."""
from __future__ import annotations

import colorsys
import struct
import zlib
from pathlib import Path

import numpy as np

from .bundle import EDGE_TYPE_INDEX, Bundle

DIGITS = {
    "0": ("01110", "10001", "10011", "10101", "11001", "10001", "01110"),
    "1": ("00100", "01100", "00100", "00100", "00100", "00100", "01110"),
    "2": ("01110", "10001", "00001", "00010", "00100", "01000", "11111"),
    "3": ("11110", "00001", "00001", "01110", "00001", "00001", "11110"),
    "4": ("00010", "00110", "01010", "10010", "11111", "00010", "00010"),
    "5": ("11111", "10000", "11110", "00001", "00001", "10001", "01110"),
    "6": ("00110", "01000", "10000", "11110", "10001", "10001", "01110"),
    "7": ("11111", "00001", "00010", "00100", "01000", "01000", "01000"),
    "8": ("01110", "10001", "10001", "01110", "10001", "10001", "01110"),
    "9": ("01110", "10001", "10001", "01111", "00001", "00010", "01100"),
}


def _rgb(hue: float | None) -> np.ndarray:
    if hue is None:
        return np.array([0.62, 0.62, 0.62], np.float32)
    return np.array(colorsys.hls_to_rgb(hue / 360, 0.62, 0.85), np.float32)


def write_png(path: Path, rgb: np.ndarray) -> None:
    h, w, _ = rgb.shape
    raw = b"".join(b"\0" + rgb[y].tobytes() for y in range(h))
    def chunk(tag: bytes, data: bytes) -> bytes:
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def render(b: Bundle, path: Path, view: str = "xy", width: int = 2400) -> None:
    x, y, z = b.cols["x"], b.cols["y"], b.cols["z"]
    u, v = (x, -y) if view == "xy" else (x, -z * 2.0)
    pad = 40
    lo = np.array([u.min(), v.min()])
    span = np.array([u.max() - u.min(), v.max() - v.min()])
    scale = (width - 2 * pad) / span[0]
    height = int(span[1] * scale) + 2 * pad
    px = ((u - lo[0]) * scale + pad).astype(np.float32)
    py = ((v - lo[1]) * scale + pad).astype(np.float32)
    colours = np.stack([_rgb(h) for h in b.family_hues] + [_rgb(None)])
    node_rgb = colours[b.cols["family"]]
    acc = np.zeros((height, width, 3), np.float32)
    G = b.n_genres

    # genre-to-genre links, sampled along the segment, in the colour of the older end
    is_link = b.edge_type < EDGE_TYPE_INDEX["artist_influence"]
    a, c = b.edges[is_link, 0].astype(np.int64), b.edges[is_link, 1].astype(np.int64)
    length = np.hypot(px[a] - px[c], py[a] - py[c])
    count = np.maximum((length / 1.5).astype(np.int64), 2)
    seg = np.repeat(np.arange(len(a)), count)
    t = (np.arange(count.sum()) - np.repeat(np.cumsum(count) - count, count)) / np.repeat(count - 1, count)
    sx = (px[a][seg] * (1 - t) + px[c][seg] * t).astype(np.int64)
    sy = (py[a][seg] * (1 - t) + py[c][seg] * t).astype(np.int64)
    for ch in range(3):
        np.add.at(acc[:, :, ch], (sy, sx), node_rgb[a][seg, ch] * 0.07)

    # artists: one faint pixel each
    ax, ay = px[G:].astype(np.int64), py[G:].astype(np.int64)
    for ch in range(3):
        np.add.at(acc[:, :, ch], (ay, ax), node_rgb[G:, ch] * 0.5)
    np.clip(acc, 0, 1, out=acc)

    # genres: discs, radius from size
    radius = 1.5 + 4.5 * b.cols["size"][:G]
    for i in np.argsort(b.cols["size"][:G]):
        r = radius[i]
        x0, y0 = int(px[i]), int(py[i])
        ri = int(np.ceil(r))
        ys, xs = np.ogrid[-ri:ri + 1, -ri:ri + 1]
        mask = (xs * xs + ys * ys) <= r * r
        sl = (slice(max(y0 - ri, 0), y0 + ri + 1), slice(max(x0 - ri, 0), x0 + ri + 1))
        m = mask[sl[0].start - (y0 - ri):mask.shape[0] - ((y0 + ri + 1) - sl[0].stop),
                 sl[1].start - (x0 - ri):mask.shape[1] - ((x0 + ri + 1) - sl[1].stop)]
        region = acc[sl]
        region[m] = node_rgb[i] * 0.95

    # family numbers at the centroid of each family's genres
    for f in range(len(colours)):
        sel = np.where(b.cols["family"][:G] == f)[0]
        sel = sel[(b.cols["flags"][sel] & 1) == 0]
        if len(sel) == 0:
            continue
        cx, cy = int(np.median(px[sel])), int(np.median(py[sel]))
        text, s = str(f), 5
        for k, chr_ in enumerate(text):
            for row, bits in enumerate(DIGITS[chr_]):
                for col, bit in enumerate(bits):
                    if bit == "1":
                        yy, xx = cy + row * s - 3 * s, cx + (k * 6 + col) * s - 5 * s
                        acc[max(yy, 0):yy + s, max(xx, 0):xx + s] = 1.0
    write_png(path, (acc * 255).astype(np.uint8))
