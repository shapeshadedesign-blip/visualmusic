"""English Wikipedia through the MediaWiki API: the lead section (where the infobox is) of articles
and the Wikidata item each title belongs to. Read-only GETs, 50 titles to a request, one at a time
(Wikimedia asks for serial requests); responses are cached under cache/wikipedia."""
from __future__ import annotations

from . import sparql
from .http import Source

ENDPOINT = "https://en.wikipedia.org/w/api.php"
BATCH = 50


def new_source(offline: bool, refresh: bool) -> Source:
    return Source("wikipedia", min_interval_s=0.3, max_parallel=1, offline=offline, refresh=refresh)


def _params(titles: list[str], lead: bool) -> dict:
    p = {"action": "query", "format": "json", "formatversion": "2", "redirects": "1",
         "titles": "|".join(titles)}
    if lead:
        p.update(prop="revisions|pageprops", rvprop="content", rvslots="main", rvsection="0",
                 ppprop="wikibase_item")
    else:
        p.update(prop="pageprops", ppprop="wikibase_item")
    return p


def lookup(src: Source, titles: list[str], lead: bool = False) -> dict[str, dict]:
    """For each requested title: {"qid": Wikidata id or None, "text": lead wikitext or None}.
    Redirects and title normalisation are followed, and the answer is keyed by the title as asked.
    A title with no article is absent from the result."""
    out: dict[str, dict] = {}
    for batch in sparql.chunks(sorted(set(titles)), BATCH):
        body = src.get(ENDPOINT, params=_params(batch, lead))
        query = body.get("query", {})
        landed = {t: t for t in batch}
        # normalized ("a_b" -> "A b") and redirects ("Hip hop" -> "Hip-hop") each map a title to the next.
        for hop in (query.get("normalized", []), query.get("redirects", [])):
            step = {m["from"]: m["to"] for m in hop}
            landed = {asked: step.get(t, t) for asked, t in landed.items()}
        pages = {p["title"]: p for p in query.get("pages", []) if not p.get("missing") and not p.get("invalid")}
        for asked, title in landed.items():
            page = pages.get(title)
            if page is None:
                continue
            revs = page.get("revisions") or []
            text = revs[0]["slots"]["main"].get("content") if revs else None
            out[asked] = {"qid": (page.get("pageprops") or {}).get("wikibase_item"), "text": text}
    return out
