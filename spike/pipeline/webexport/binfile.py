"""Typed columns packed into one little-endian file, each column 4-byte aligned so a browser
can view it with `new Float32Array(buffer, byteOffset, length)` without copying."""
from __future__ import annotations

import numpy as np

DTYPES = {"float32": "<f4", "int32": "<i4", "uint32": "<u4", "int16": "<i2", "uint16": "<u2",
          "uint8": "u1"}


def pack(columns: list[tuple[str, str, np.ndarray, str]], shape_note: dict | None = None
         ) -> tuple[bytes, list[dict]]:
    """columns: (name, dtype name, array, description). Returns (file bytes, manifest entries
    with byte offsets into the file). 2-D arrays are stored row-major and flattened."""
    out = bytearray()
    entries = []
    for name, dtype, arr, description in columns:
        data = np.ascontiguousarray(arr, dtype=DTYPES[dtype])
        out += b"\0" * (-len(out) % 4)
        entries.append({"name": name, "dtype": dtype, "byteOffset": len(out),
                        "length": int(data.size), "shape": list(data.shape),
                        "description": description})
        out += data.tobytes()
    out += b"\0" * (-len(out) % 4)
    return bytes(out), entries


def unpack(blob: bytes, entry: dict) -> np.ndarray:
    count = entry["length"]
    arr = np.frombuffer(blob, dtype=DTYPES[entry["dtype"]], count=count, offset=entry["byteOffset"])
    return arr.reshape(entry["shape"])
