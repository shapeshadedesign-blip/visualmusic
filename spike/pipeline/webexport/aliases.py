"""Alternative names for the artists of the bundle, keyed the way the app's matcher keys names.

The table is a separate optional file (`aliases.json`): the main labels stay the primary names. It maps a
normalised alias (see `names.normalise_name`, a port of app/src/you/normalize.ts) to one artist node.

Sources, all open (no MusicBrainz tags or ratings, nothing from AllMusic, Rate Your Music or Last.fm):
  wikidata   English and language-neutral aliases of the artist's item (fetched by small queries, cached)
  musicbrainz  the MusicBrainz name when it differs from the label and the names of other MusicBrainz ids
             that Wikidata attaches to the same item
  credit     names credited to the artist on at least two MusicBrainz credits; billing strings that name
             several artists or carry a qualifier, and a single word standing for a longer name (a surname),
             are skipped
  leader     "<Leader> & The <Band>" artists on MusicBrainz, resolved to the bundle artist named like the
             leader (Art Blakey & The Jazz Messengers -> Art Blakey)

Precision over recall: an alias that equals another artist's primary name is dropped, and an alias that
two different artists claim is dropped for both.
"""
from __future__ import annotations

import json
import re
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .. import dump, sparql, wikidata
from ..http import CacheMiss, Source
from .names import normalise_name

FORMAT = "music-visual-aliases"
FORMAT_VERSION = 1
MAX_PER_ARTIST = 8
MIN_CREDITS = 2
MIN_ALIAS_CHARS = 2
BATCH = 250
# A credited name that bills several artists ("A & B", "A feat. B", "A, B"), places the artist in a band
# ("A of B") or carries a qualifier ("A (d)") is not an alias of the artist.
BILLING = re.compile(r"(?:,|;|/|\+|[()]| & | and | feat\.?| ft\.?| featuring | with | vs\.? | x | presents "
                     r"| pres\. | of | from )", re.IGNORECASE)
# "Art Blakey & The Jazz Messengers", "Bob Marley and the Wailers", "Prince & His Band".
LEADER_BAND = re.compile(r"^(?P<leader>.+?) (?:&|and|\+) (?:the|his|her|their|los|las|les|le|la|el) .+$",
                         re.IGNORECASE)
LEADER_MIN_RELEASE_GROUPS = 5
# Strongest source first; an artist keeps at most MAX_PER_ARTIST aliases in this order.
SOURCE_ORDER = ("wikidata", "musicbrainz", "credit", "leader")


def resolve(primary: dict[int, str], found: list[tuple[int, str, str]]) -> tuple[dict[str, int], dict]:
    """Alias key -> node index, plus a report.

    `primary` maps every artist node to its label; `found` lists (node, alias, source). Returns only
    aliases that survive: not empty or too short, not the artist's own key, not another artist's
    primary key, not claimed by two artists, and at most MAX_PER_ARTIST per artist."""
    primary_keys: dict[str, set[int]] = defaultdict(set)
    for node, label in primary.items():
        primary_keys[normalise_name(label)].add(node)
    report: Counter = Counter()
    claims: dict[str, dict[int, str]] = defaultdict(dict)
    for node, alias, source in found:
        key = normalise_name(alias)
        report[f"candidates_{source}"] += 1
        if len(key) < MIN_ALIAS_CHARS:
            report["dropped_too_short"] += 1
        elif primary_keys.get(key, set()) == {node}:
            report["dropped_same_as_primary"] += 1
        elif key in primary_keys:
            report["dropped_collides_with_other_primary"] += 1
        elif node in claims[key]:
            report["dropped_duplicate"] += 1
        else:
            claims[key][node] = source
    table: dict[str, int] = {}
    per_node: dict[int, list[tuple[int, str]]] = defaultdict(list)
    for key in sorted(k for k, v in claims.items() if v):
        if len(claims[key]) > 1:
            report["dropped_claimed_by_several_artists"] += 1
            continue
        (node, source), = claims[key].items()
        per_node[node].append((SOURCE_ORDER.index(source), key))
    for node, rows in per_node.items():
        for _, key in sorted(rows)[:MAX_PER_ARTIST]:
            table[key] = node
        report["dropped_over_per_artist_limit"] += max(0, len(rows) - MAX_PER_ARTIST)
    report["kept"] = len(table)
    sources = Counter()
    for key, node in table.items():
        sources[claims[key][node]] += 1
    report.update({f"kept_{s}": n for s, n in sources.items()})
    return table, dict(report)


def is_billing(name: str) -> bool:
    return bool(BILLING.search(name))


# --- gathering ---------------------------------------------------------------------------------

def musicbrainz_aliases(nodes: dict[int, dict], activity: dict[str, dict]) -> list[tuple[int, str, str]]:
    """(node, alias, source) from the graph node and the dump: source "musicbrainz" for the MusicBrainz
    name and the names of the item's other ids, "credit" for credited names. `nodes` maps node index to
    the graph node; `activity` must hold the MusicBrainz name of every id it is asked about."""
    import duckdb
    found: list[tuple[int, str, str]] = []
    owner: dict[str, int] = {}
    for k, n in nodes.items():
        owner[n["mbid"]] = k
        if n.get("mb_name"):
            found.append((k, n["mb_name"], "musicbrainz"))
        for alt in n.get("mbid_alt") or ():
            owner[alt] = k
            name = (activity.get(alt) or {}).get("name")
            if name:
                found.append((k, name, "musicbrainz"))
    con = duckdb.connect()
    rows = con.execute(
        f"""SELECT a.gid::VARCHAR, c.name, count(DISTINCT c.artist_credit) AS n
            FROM read_parquet('{dump.PARQUET / 'artist_credit_name.parquet'}') c
            JOIN read_parquet('{dump.PARQUET / 'artist.parquet'}') a ON a.id = c.artist
            WHERE a.gid::VARCHAR IN (SELECT unnest(?)) AND c.name <> a.name
            GROUP BY a.gid, c.name HAVING count(DISTINCT c.artist_credit) >= {MIN_CREDITS}""",
        [list(owner)]).fetchall()
    words = lambda text: len(normalise_name(text).split())
    for gid, name, _ in rows:
        node = owner[gid]
        if is_billing(name) or (words(name) == 1 and words(nodes[node].get("label") or "") > 1):
            continue
        found.append((node, name, "credit"))
    return found


def leader_aliases(person_by_key: dict[str, int]) -> list[tuple[int, str, str]]:
    """(node, name, "leader") for MusicBrainz artists named "<Leader> & The <Band>" whose leader is
    the label of exactly one person in the bundle (`person_by_key`: normalised label -> node)."""
    import duckdb
    rows = duckdb.connect().execute(
        f"""SELECT name FROM read_parquet('{dump.PARQUET / 'artist_activity.parquet'}')
            WHERE release_groups >= {LEADER_MIN_RELEASE_GROUPS}
              AND regexp_matches(name, ' (&|and|\\+) (the|his|her|their|los|las|les|le|la|el) ', 'i')""").fetchall()
    found = []
    for (name,) in rows:
        m = LEADER_BAND.match(name)
        node = person_by_key.get(normalise_name(m["leader"])) if m else None
        if node is not None:
            found.append((node, name, "leader"))
    return found


def fetch_wikidata_aliases(src: Source, qids: list[str]) -> dict[str, list[str]]:
    """qid -> English and language-neutral aliases, plus the language-neutral label, batched by VALUES."""
    def run_batch(batch: list[str]) -> list[dict[str, str]]:
        values = " ".join(f"wd:{q}" for q in batch)
        return sparql.run(src, wikidata.ENDPOINT, f"""
            SELECT DISTINCT ?a ?v WHERE {{
              VALUES ?a {{ {values} }}
              {{ ?a skos:altLabel ?v FILTER(LANG(?v) IN ("en", "mul")) }}
              UNION {{ ?a rdfs:label ?v FILTER(LANG(?v) = "mul") }}
            }}""")

    def one(batch: list[str]) -> list[dict[str, str]]:
        try:
            return run_batch(batch)
        except RuntimeError as exc:
            if "timed out" not in str(exc) or len(batch) < 2:
                raise
            mid = len(batch) // 2
            return one(batch[:mid]) + one(batch[mid:])

    with ThreadPoolExecutor(max_workers=wikidata.WORKERS) as pool:
        parts = list(pool.map(one, list(sparql.chunks(sorted(qids), BATCH))))
    out: dict[str, list[str]] = defaultdict(list)
    for rows in parts:
        for r in rows:
            out[wikidata.qid(r["a"])].append(r["v"])
    return {q: sorted(set(v)) for q, v in out.items()}


def read_wikidata_aliases(qids: list[str]) -> dict[str, list[str]] | None:
    """The same from the cache alone; None when any batch is missing."""
    try:
        return fetch_wikidata_aliases(wikidata.new_source(offline=True, refresh=False), qids)
    except CacheMiss:
        return None


# --- file ---------------------------------------------------------------------------------------

def document(table: dict[str, int], bundle: dict, report: dict) -> dict:
    """The aliases.json content: columnar, sorted by key, so a binary search or a Map works and the
    file diffs well. `bundle` is the fingerprint of the bundle the node indices belong to."""
    keys = sorted(table)
    return {
        "format": FORMAT, "formatVersion": FORMAT_VERSION, "bundle": bundle,
        "normalisation": "Keys are the output of normaliseName in app/src/you/normalize.ts; look a "
                         "name up after normalising it the same way. `nodes[i]` is the artist node "
                         "of alias `keys[i]`.",
        "count": len(keys), "keys": keys, "nodes": [table[k] for k in keys], "report": report}


def dumps(doc: dict) -> bytes:
    return json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode()


def main(argv: list[str]) -> int:
    """python -m pipeline.webexport.aliases lookup DIR NAME...: show what a name resolves to."""
    if len(argv) < 3 or argv[0] != "lookup":
        print(main.__doc__)
        return 2
    d = Path(argv[1])
    doc = json.loads((d / "aliases.json").read_text())
    labels = json.loads((d / "labels.json").read_text())["labels"]
    index = dict(zip(doc["keys"], doc["nodes"]))
    for name in argv[2:]:
        node = index.get(normalise_name(name))
        print(f"{name!r} -> {labels[node] if node is not None else None}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
