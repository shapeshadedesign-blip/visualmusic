"""In-memory stand-ins for the remote services the origin sources read: no network, and the
queries they receive are kept so a test can check what was asked."""
import re

ENT = "http://www.wikidata.org/entity/"


def uri(qid):
    return ENT + qid


class Sparql:
    """A SPARQL endpoint. `handlers` is a list of (regex, function(query) -> rows); the first regex
    found in the query decides the answer, and a query nobody handles fails the test loudly."""

    def __init__(self, *handlers):
        self.handlers = handlers
        self.queries = []

    def get(self, url, params=None, data=None, accept=None):
        query = (params or data)["query"]
        self.queries.append(query)
        for pattern, answer in self.handlers:
            if re.search(pattern, query):
                rows = answer(query)
                return {"results": {"bindings": [
                    {k: {"type": "literal", "value": v} for k, v in r.items()} for r in rows]}}
        raise AssertionError(f"unexpected query: {query}")


def values(query, pattern=r"wd:(Q\d+)"):
    return set(re.findall(pattern, query))


class MediaWiki:
    """The MediaWiki query API. `pages` maps a title to (wikidata id, lead wikitext); `redirects`
    maps a title to the title it redirects to."""

    def __init__(self, pages, redirects=None):
        self.pages = pages
        self.redirects = redirects or {}
        self.requests = []

    def get(self, url, params=None, data=None, accept=None):
        self.requests.append(params)
        asked = params["titles"].split("|")
        assert len(asked) <= 50
        normalized, redirects, found = [], [], []
        for t in asked:
            title = (t[:1].upper() + t[1:]).replace("_", " ")
            if title != t:
                normalized.append({"from": t, "to": title})
            if title in self.redirects:
                redirects.append({"from": title, "to": self.redirects[title]})
                title = self.redirects[title]
            if title in self.pages:
                qid, text = self.pages[title]
                page = {"title": title, "pageprops": {"wikibase_item": qid} if qid else {}}
                if "revisions" in params["prop"]:
                    page["revisions"] = [{"slots": {"main": {"content": text}}}]
                found.append(page)
            else:
                found.append({"title": title, "missing": True})
        query = {"pages": found}
        if normalized:
            query["normalized"] = normalized
        if redirects:
            query["redirects"] = redirects
        return {"query": query}
