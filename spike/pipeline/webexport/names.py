"""Artist name normalisation: a port of `normaliseName` in app/src/you/normalize.ts.

The alias table is keyed by this string, so the two must agree character for character; the shared
cases in tests/fixtures/normalize_cases.json are asserted on both sides (see tests/test_names.py
and app/scripts/normalize-crosscheck.mjs). Change one, change the other."""
from __future__ import annotations

import re
import unicodedata

# Letters that Unicode decomposition leaves alone but that people write without the stroke or ligature.
FOLD = {"ø": "o", "æ": "ae", "œ": "oe", "ß": "ss", "đ": "d", "ð": "d", "þ": "th", "ł": "l",
        "ı": "i", "ħ": "h"}
_COMBINING = re.compile("[̀-ͯ]")
_DROPPED = re.compile("['’‘`´.]")
# JavaScript's \s: Python's str.isspace differs (it counts \x1c-\x1f, not ﻿).
_JS_SPACE = frozenset("\t\n\v\f\r       　﻿"
                      + "".join(chr(c) for c in range(0x2000, 0x200B)))
_SPACE_RUN = re.compile("[" + "".join(sorted(_JS_SPACE)) + "]+")


def _js_trim(s: str) -> str:
    return s.strip("".join(sorted(_JS_SPACE)))


def _letters_digits_or_space(s: str) -> str:
    """JavaScript `s.replace(/[^\\p{L}\\p{N}\\s]+/gu, ' ')`."""
    out: list[str] = []
    for ch in s:
        keep = ch in _JS_SPACE or unicodedata.category(ch)[0] in ("L", "N")
        out.append(ch if keep else " ")
    return "".join(out)


def normalise_name(raw: str) -> str:
    s = unicodedata.normalize("NFKD", raw)
    s = _COMBINING.sub("", s).lower()
    s = "".join(FOLD.get(c, c) for c in s)
    s = s.replace("&", " and ")
    s = _DROPPED.sub("", s)
    s = _letters_digits_or_space(s)
    s = _js_trim(_SPACE_RUN.sub(" ", s))
    if s == "":
        return _js_trim(_SPACE_RUN.sub(" ", unicodedata.normalize("NFKD", raw).lower()))
    if s.startswith("the ") and len(s) > 4:
        s = s[4:]
    return s
