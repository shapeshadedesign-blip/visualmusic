"""Read the Album and EP release groups of a set of artists out of the MusicBrainz tables in
data/parquet (CC0 core data), with the platform ids and barcode of each group."""
from __future__ import annotations

from collections import Counter, defaultdict

import duckdb

from .. import dump
from . import pick, urls

# Relationship types that can carry a streaming or download URL (see README: link types used).
LINK_TYPES = ("free streaming", "streaming", "purchase for download")
PRIMARY_TYPES = ("Album", "EP")


def _p(name: str) -> str:
    return f"read_parquet('{dump.PARQUET / (name + '.parquet')}')"


def read_groups(mbids: list[str]) -> tuple[dict[int, list[pick.Group]], dict]:
    """slot (index into mbids) -> every Album/EP release group credited to that artist, as
    pick.Group. Also returns counts for the report. A credit with several artists counts for each."""
    con = duckdb.connect()
    con.execute("CREATE TEMP TABLE sel(slot INTEGER, gid UUID)")
    con.executemany("INSERT INTO sel VALUES (?, CAST(? AS UUID))", list(enumerate(mbids)))
    types = ", ".join(f"'{t}'" for t in PRIMARY_TYPES)
    con.execute(f"""
        CREATE TEMP TABLE cand AS
        SELECT DISTINCT s.slot, g.id AS rg
        FROM sel s JOIN {_p('artist')} a ON a.gid = s.gid
        JOIN {_p('artist_credit_name')} c ON c.artist = a.id
        JOIN {_p('release_group')} g ON g.artist_credit = c.artist_credit
        JOIN {_p('release_group_primary_type')} t ON t.id = g.type AND t.name IN ({types})""")
    con.execute(f"""
        CREATE TEMP TABLE rg AS
        SELECT g.id, g.gid::VARCHAR AS gid, g.name AS title, t.name AS ptype, f.first_year
        FROM {_p('release_group')} g JOIN {_p('release_group_primary_type')} t ON t.id = g.type
        LEFT JOIN {_p('release_group_first_release')} f ON f.id = g.id
        WHERE g.id IN (SELECT rg FROM cand)""")
    lo, hi = dump.MIN_RELEASE_YEAR, dump.MAX_RELEASE_YEAR
    con.execute(f"""
        CREATE TEMP TABLE rel AS
        SELECT r.id, r.release_group AS rg, r.barcode,
               min(ev.ymd) AS ymd
        FROM {_p('release')} r
        LEFT JOIN (
            SELECT release, date_year::INTEGER * 10000 + coalesce(date_month, 0)::INTEGER * 100 + coalesce(date_day, 0)::INTEGER AS ymd
            FROM {_p('release_country')} WHERE date_year BETWEEN {lo} AND {hi}
            UNION ALL
            SELECT release, date_year::INTEGER * 10000 + coalesce(date_month, 0)::INTEGER * 100 + coalesce(date_day, 0)::INTEGER
            FROM {_p('release_unknown_country')} WHERE date_year BETWEEN {lo} AND {hi}) ev
          ON ev.release = r.id
        WHERE r.release_group IN (SELECT id FROM rg)
        GROUP BY r.id, r.release_group, r.barcode""")
    names = ", ".join(f"'{n}'" for n in LINK_TYPES)
    hints = " OR ".join(f"u.url LIKE '%{h}%'" for h in urls.HOST_HINTS)
    url_rows: list[tuple[int, str]] = []
    for table, entity, key in (("l_release_url", "release", "r.rg"), ("l_release_group_url", "release_group", "l.entity0")):
        join = "JOIN rel r ON r.id = l.entity0" if entity == "release" else \
               "JOIN rg ON rg.id = l.entity0"
        url_rows += con.execute(f"""
            SELECT {key}, u.url
            FROM {_p(table)} l {join}
            JOIN {_p('link')} k ON k.id = l.link
            JOIN {_p('link_type')} lt ON lt.id = k.link_type
                 AND lt.entity_type0 = '{entity}' AND lt.entity_type1 = 'url' AND lt.name IN ({names})
            JOIN {_p('url')} u ON u.id = l.entity1
            WHERE {hints}""").fetchall()
    groups_rows = con.execute("SELECT id, gid, title, ptype, first_year FROM rg").fetchall()
    release_rows = con.execute("SELECT rg, barcode, ymd FROM rel").fetchall()
    credit_rows = con.execute("SELECT slot, rg FROM cand").fetchall()

    ids: dict[int, dict[str, Counter]] = defaultdict(lambda: defaultdict(Counter))
    seen_urls = 0
    for rg_id, url in url_rows:
        found = urls.extract(url)
        if found:
            ids[rg_id][found[0]][found[1]] += 1
            seen_urls += 1
    barcodes: dict[int, list[tuple[str | None, int | None]]] = defaultdict(list)
    for rg_id, barcode, ymd in release_rows:
        barcodes[rg_id].append((barcode, ymd))

    by_rg: dict[int, pick.Group] = {}
    for rg_id, gid, title, ptype, year in sorted(groups_rows):
        by_rg[rg_id] = pick.Group(
            gid=gid, title=title, primary_type=ptype, year=year,
            ids={p: v for p, c in sorted(ids[rg_id].items()) if (v := pick.pick_id(c))},
            barcode=pick.pick_barcode(barcodes[rg_id]))
    per_slot: dict[int, list[pick.Group]] = defaultdict(list)
    for slot, rg_id in sorted(credit_rows):
        per_slot[slot].append(by_rg[rg_id])
    stats = {"candidate_groups": len(by_rg), "releases": len(release_rows),
             "url_relationships_read": len(url_rows), "album_urls_recognised": seen_urls}
    return per_slot, stats
