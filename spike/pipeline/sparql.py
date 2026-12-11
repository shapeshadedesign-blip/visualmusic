"""SPARQL helpers shared by the Wikidata and DBpedia fetchers."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from .http import Source

# Longer queries go as POST form data; the endpoints accept both and it is still
# a read-only query.
MAX_GET_URL_QUERY = 3500


def run(source: Source, endpoint: str, query: str) -> list[dict[str, str]]:
    """Run a SELECT and return rows as {variable: lexical value}."""
    q = " ".join(query.split())
    if len(q) > MAX_GET_URL_QUERY:
        body = source.get(endpoint, data={"query": q},
                          accept="application/sparql-results+json")
    else:
        body = source.get(endpoint, params={"query": q},
                          accept="application/sparql-results+json")
    return [{k: v["value"] for k, v in row.items()} for row in body["results"]["bindings"]]


def scalar(source: Source, endpoint: str, query: str) -> int:
    return int(run(source, endpoint, query)[0]["n"])


def paged(source: Source, endpoint: str, template: str, total: int, page_size: int,
          workers: int = 1) -> list[dict[str, str]]:
    """Fetch `total` rows with LIMIT/OFFSET. `template` must hold the literal tokens {limit} and
    {offset} and end in an ORDER BY over a unique key so page boundaries are stable."""
    offsets = list(range(0, max(total, 1), page_size))

    def one(offset: int) -> list[dict[str, str]]:
        query = template.replace("{limit}", str(page_size)).replace("{offset}", str(offset))
        return run(source, endpoint, query)

    if workers > 1:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            pages = list(pool.map(one, offsets))
    else:
        pages = [one(o) for o in offsets]
    return [row for page in pages for row in page]


def chunks(items: list, size: int):
    for i in range(0, len(items), size):
        yield items[i:i + size]
