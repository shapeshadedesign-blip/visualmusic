"""Turn the date-like values found on genre items into (year, precision) candidates.

Precision, finest first: year, decade, century. A candidate is only an estimate of
when a genre emerged; `source` records which field it came from.
"""
from __future__ import annotations

import re

PRECISION_RANK = {"year": 0, "decade": 1, "century": 2}
# Wikidata time precision codes: 9 year, 8 decade, 7 century, 6 millennium.
WIKIDATA_PRECISION = {9: "year", 10: "year", 11: "year", 12: "year", 13: "year", 14: "year",
                      8: "decade", 7: "century"}
ORDINAL_WORDS = {"sixteenth": 16, "seventeenth": 17, "eighteenth": 18, "nineteenth": 19,
                 "twentieth": 20, "twenty-first": 21}
MODIFIER_OFFSET = {"early": 15, "mid": 50, "middle": 50, "late": 85}


def from_wikidata_time(value: str, precision: str | int) -> tuple[int, str] | None:
    """'1960-01-01T00:00:00Z' + precision 9 -> (1960, 'year'). None when the value is
    unusable (unknown-value placeholders, coarser than a century)."""
    m = re.match(r"^(-?\d{1,6})-\d\d-\d\d", value)
    prec = WIKIDATA_PRECISION.get(int(precision))
    if not m or prec is None:
        return None
    return int(m.group(1)), prec


def from_century_label(label: str) -> tuple[int, str] | None:
    """'20th century' -> (1950, 'century'); '1960s' -> (1960, 'decade')."""
    return from_text(label)


def from_text(text: str) -> tuple[int, str] | None:
    """Free text such as 'Late 19th century, Paris', 'mid-1960s', '1990.0' or '20'."""
    s = text.strip().lower()
    if not s:
        return None
    if re.fullmatch(r"-?\d+(\.0+)?", s):
        n = abs(int(float(s)))
        if 1000 <= n <= 2100:
            # Floats and negatives in the DBpedia dump come from "1990s"-style values.
            return n, ("decade" if s.endswith(".0") or s.startswith("-") else "year")
        if 15 <= n <= 21:
            return (n - 1) * 100 + 50, "century"
        return None
    m = re.search(r"\b(1[0-9]{3}|20[0-2][0-9])(s?)\b", s)
    if m:
        return int(m.group(1)), ("decade" if m.group(2) else "year")
    m = re.search(r"\b(?:(early|mid|middle|late)[ -])?(\d{1,2})(?:st|nd|rd|th) century", s)
    century = int(m.group(2)) if m else None
    if m is None:
        m = re.search(r"\b(?:(early|mid|middle|late)[ -])?(" + "|".join(ORDINAL_WORDS) +
                      r") century", s)
        century = ORDINAL_WORDS[m.group(2)] if m else None
    if m is None or century is None or not 15 <= century <= 21:
        return None
    offset = MODIFIER_OFFSET.get(m.group(1) or "", 50)
    return (century - 1) * 100 + offset, "century"


def best(candidates: list[tuple[int, str]]) -> tuple[int, str] | None:
    """Finest precision wins; the earliest year breaks ties."""
    if not candidates:
        return None
    return min(candidates, key=lambda c: (PRECISION_RANK[c[1]], c[0]))
