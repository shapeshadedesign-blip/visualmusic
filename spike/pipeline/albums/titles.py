"""Title normalisation for de-duplication, and the live, compilation, soundtrack and remix title heuristic.

MusicBrainz release group secondary types (Live, Compilation, ...) were not extracted, so the
type is guessed from the title. A match only demotes an album in the ranking; it never removes one."""
from __future__ import annotations

import re
import unicodedata

# Words that mark an edition of the same album, not a different album.
_EDITION = (r"deluxe|remaster(?:ed)?|expanded|anniversary|edition|bonus|reissue|re-issue|"
            r"special|collector'?s|legacy|mono|stereo")
_BRACKETED_EDITION = re.compile(rf"\s*[\(\[][^\)\]]*\b(?:{_EDITION})\b[^\)\]]*[\)\]]", re.IGNORECASE)
_DASHED_EDITION = re.compile(rf"(?:\s+[-–—]|\s*:)\s*(?:\d{{4}}\s+)?(?:{_EDITION})\b.*$", re.IGNORECASE)
_APOSTROPHE = re.compile(r"['‘’`´]")
_NON_WORD = re.compile(r"[\W_]+")


def normalise_title(title: str) -> str:
    """Key under which two release groups count as the same album: accents, case, punctuation,
    '&' versus 'and' and edition qualifiers such as '(Deluxe Edition)' or ' - Remastered 2009'
    do not matter. Other brackets, for example '(Part 2)' or '(Live)', are kept."""
    t = unicodedata.normalize("NFKC", title)
    t = _BRACKETED_EDITION.sub("", t)
    t = _DASHED_EDITION.sub("", t)
    t = _APOSTROPHE.sub("", t).replace("&", " and ")
    t = "".join(c for c in unicodedata.normalize("NFKD", t.casefold()) if not unicodedata.combining(c))
    key = _NON_WORD.sub(" ", t).strip()
    return key or title.casefold().strip()


# Category -> regular expressions, case-insensitive, matched anywhere in the title.
PATTERNS: dict[str, tuple[str, ...]] = {
    "live": (
        r"\blive (?:at|in|from|on|@|aux|en|au|im|bei)\b",
        r"^live\s*[:,]",
        r"\blive:",
        r"^live[!.]?$",
        r"\blive[!.]*\)?$",
        r"[\(\[\-:]\s*live\b",
        r"\brecorded [\W]?live\b",
        r"\bin concert\b",
        r"\bunplugged\b",
        r"\blive (?:album|recording|recordings|session|sessions|set|sets|performance|bootleg)\b",
        r"\b(?:bbc|peel|radio) sessions?\b",
        r"\blive\s+(?:'\d\d|\d{4})\b",
    ),
    "compilation": (
        r"\bgreatest (?:hits|beats|moments|performances)\b",
        r"\b(?:the )?(?:very )?best of\b",
        r"\bthe very best\b",
        r"^(?:the )?best(?:\s*[“\"‘(\[:\-\u2013]|\s*$)",
        r"\bbest (?:hits|remixes|selection)\b",
        r"\bcomplete best\b",
        r"\b(?:biggest|top|all[- ]time) hits\b",
        r"^(?:the )?hits$",
        r"\bcollections?\b",
        r"\banthology\b",
        r"\bretrospective\b",
        r"\bthe essential\b",
        r"\bcomplete (?:studio )?(?:albums|recordings|works|singles)\b",
        r"\bthe singles\b",
        r"\bb-?sides\b",
        r"\brarities\b",
        r"\bbox ?set\b",
    ),
    "soundtrack": (
        r"\boriginal (?:motion picture |television series |tv |cast |game |film |series )?"
        r"(?:soundtrack|score|recording)\b",
        r"\bmusic from the (?:motion picture|film|series)\b",
    ),
    "remix": (
        r"\bremix(?:es)?\b",
    ),
}
_COMPILED = {k: re.compile("|".join(f"(?:{p})" for p in v), re.IGNORECASE) for k, v in PATTERNS.items()}


def secondary_guess(title: str) -> str | None:
    """The first category in PATTERNS (live, compilation, soundtrack, remix) whose patterns match."""
    for category, pattern in _COMPILED.items():
        if pattern.search(title):
            return category
    return None
