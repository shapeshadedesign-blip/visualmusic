"""Reads the "Cultural origins" field of a Wikipedia music genre infobox out of lead wikitext."""
from __future__ import annotations

import re

FIELD = re.compile(r"\|\s*cultural[ _]origins\s*=", re.I)
COMMENT = re.compile(r"<!--.*?-->", re.S)
REF = re.compile(r"<ref\b[^>]*?/>|<ref\b[^>]*>.*?</ref\s*>", re.S | re.I)
LINK = re.compile(r"\[\[([^\[\]|#]+)(?:#[^\[\]|]*)?(?:\|[^\[\]]*)?\]\]")
NAMESPACE = re.compile(r"^(?:file|image|category|wikipedia|template|help|special|talk)\s*:", re.I)


def field_value(wikitext: str) -> str | None:
    """The raw text of `cultural_origins`, up to the next infobox parameter or the end of the box.
    Links and templates inside the value are skipped over whole, so their own `|` does not end it."""
    m = FIELD.search(wikitext)
    if not m:
        return None
    text = wikitext[m.end():]
    depth_link = depth_tpl = 0
    i = 0
    while i < len(text):
        two = text[i:i + 2]
        if two == "[[":
            depth_link += 1
            i += 2
        elif two == "]]":
            depth_link = max(0, depth_link - 1)
            i += 2
        elif two == "{{":
            depth_tpl += 1
            i += 2
        elif two == "}}":
            if depth_tpl == 0:
                break
            depth_tpl -= 1
            i += 2
        elif text[i] == "|" and depth_link == 0 and depth_tpl == 0:
            break
        else:
            i += 1
    return text[:i]


def linked_titles(value: str) -> list[str]:
    """Article titles linked from the value, in reading order, without duplicates. Comments and
    footnotes are dropped first; links to files, categories and other namespaces are ignored."""
    value = REF.sub("", COMMENT.sub("", value))
    seen: list[str] = []
    for m in LINK.finditer(value):
        title = re.sub(r"\s+", " ", m.group(1).replace("_", " ")).strip()
        title = title[:1].upper() + title[1:]  # titles are case-sensitive except for the first letter
        if title and not NAMESPACE.match(title) and title not in seen:
            seen.append(title)
    return seen


def cultural_origin_links(wikitext: str) -> list[str]:
    value = field_value(wikitext)
    return linked_titles(value) if value else []
