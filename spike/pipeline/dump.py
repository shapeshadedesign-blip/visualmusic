"""MusicBrainz core dump tables: convert the extracted text files to Parquet, derive the
small tables the build needs, and read them back.

    python -I pipeline/dump.py convert   # raw text -> data/parquet, row-count check, meta file

The raw files are untrusted data: they are only ever read by DuckDB `read_csv` as plain text
with every column declared, never executed. Column order comes from the MusicBrainz schema
(`admin/sql/CreateTables.sql`, schema sequence 31 in the dump used); DuckDB's strict CSV
parsing rejects a row with the wrong number of columns, so a schema change fails loudly.
"""
from __future__ import annotations

import json
import subprocess
import sys
import time
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "mbdump" / "mbdump"
PARQUET = ROOT / "data" / "parquet"
META = ROOT / "data" / "mbdump_meta.json"
LOGS = ROOT / "data" / "logs"

# Release events earlier than the first sound recordings or later than next year are data errors.
MIN_RELEASE_YEAR, MAX_RELEASE_YEAR = 1860, 2027
# MusicBrainz release group primary types that count as a body of work for dating.
DATING_TYPES = ("Album", "EP", "Single")

_LINK = [("id", "INTEGER"), ("link", "INTEGER"), ("entity0", "INTEGER"), ("entity1", "INTEGER"),
         ("edits_pending", "INTEGER"), ("last_updated", "VARCHAR"), ("link_order", "INTEGER"),
         ("entity0_credit", "VARCHAR"), ("entity1_credit", "VARCHAR")]

# table -> (all columns in file order, columns kept in Parquet)
SCHEMA: dict[str, tuple[list[tuple[str, str]], list[str]]] = {
    "genre": ([("id", "INTEGER"), ("gid", "UUID"), ("name", "VARCHAR"), ("comment", "VARCHAR"),
               ("edits_pending", "INTEGER"), ("last_updated", "VARCHAR")],
              ["id", "gid", "name", "comment"]),
    "l_genre_genre": (_LINK, ["id", "link", "entity0", "entity1"]),
    "link": ([("id", "INTEGER"), ("link_type", "INTEGER"),
              ("begin_date_year", "SMALLINT"), ("begin_date_month", "SMALLINT"),
              ("begin_date_day", "SMALLINT"), ("end_date_year", "SMALLINT"),
              ("end_date_month", "SMALLINT"), ("end_date_day", "SMALLINT"),
              ("attribute_count", "INTEGER"), ("created", "VARCHAR"), ("ended", "VARCHAR")],
             ["id", "link_type"]),
    "link_type": ([("id", "INTEGER"), ("parent", "INTEGER"), ("child_order", "INTEGER"),
                   ("gid", "UUID"), ("entity_type0", "VARCHAR"), ("entity_type1", "VARCHAR"),
                   ("name", "VARCHAR"), ("description", "VARCHAR"), ("link_phrase", "VARCHAR"),
                   ("reverse_link_phrase", "VARCHAR"), ("long_link_phrase", "VARCHAR"),
                   ("last_updated", "VARCHAR"), ("is_deprecated", "VARCHAR"),
                   ("has_dates", "VARCHAR"), ("entity0_cardinality", "SMALLINT"),
                   ("entity1_cardinality", "SMALLINT")],
                  ["id", "gid", "entity_type0", "entity_type1", "name", "link_phrase",
                   "reverse_link_phrase", "long_link_phrase", "is_deprecated"]),
    "artist": ([("id", "INTEGER"), ("gid", "UUID"), ("name", "VARCHAR"), ("sort_name", "VARCHAR"),
                ("begin_date_year", "SMALLINT"), ("begin_date_month", "SMALLINT"),
                ("begin_date_day", "SMALLINT"), ("end_date_year", "SMALLINT"),
                ("end_date_month", "SMALLINT"), ("end_date_day", "SMALLINT"),
                ("type", "INTEGER"), ("area", "INTEGER"), ("gender", "INTEGER"),
                ("comment", "VARCHAR"), ("edits_pending", "INTEGER"), ("last_updated", "VARCHAR"),
                ("ended", "VARCHAR"), ("begin_area", "INTEGER"), ("end_area", "INTEGER")],
               ["id", "gid", "name", "begin_date_year", "begin_date_month", "begin_date_day",
                "end_date_year", "end_date_month", "end_date_day", "type", "ended"]),
    "artist_credit_name": ([("artist_credit", "INTEGER"), ("position", "SMALLINT"),
                            ("artist", "INTEGER"), ("name", "VARCHAR"), ("join_phrase", "VARCHAR")],
                           ["artist_credit", "position", "artist", "name"]),
    "release_group": ([("id", "INTEGER"), ("gid", "UUID"), ("name", "VARCHAR"),
                       ("artist_credit", "INTEGER"), ("type", "INTEGER"), ("comment", "VARCHAR"),
                       ("edits_pending", "INTEGER"), ("last_updated", "VARCHAR")],
                      ["id", "gid", "name", "artist_credit", "type"]),
    "release_group_primary_type": ([("id", "INTEGER"), ("name", "VARCHAR"), ("parent", "INTEGER"),
                                    ("child_order", "INTEGER"), ("description", "VARCHAR"),
                                    ("gid", "UUID")], ["id", "name"]),
    "release": ([("id", "INTEGER"), ("gid", "UUID"), ("name", "VARCHAR"),
                 ("artist_credit", "INTEGER"), ("release_group", "INTEGER"), ("status", "INTEGER"),
                 ("packaging", "INTEGER"), ("language", "INTEGER"), ("script", "INTEGER"),
                 ("barcode", "VARCHAR"), ("comment", "VARCHAR"), ("edits_pending", "INTEGER"),
                 ("quality", "SMALLINT"), ("last_updated", "VARCHAR")],
                ["id", "gid", "name", "artist_credit", "release_group", "status", "barcode"]),
    "release_country": ([("release", "INTEGER"), ("country", "INTEGER"), ("date_year", "SMALLINT"),
                         ("date_month", "SMALLINT"), ("date_day", "SMALLINT")],
                        ["release", "country", "date_year", "date_month", "date_day"]),
    "release_unknown_country": ([("release", "INTEGER"), ("date_year", "SMALLINT"),
                                 ("date_month", "SMALLINT"), ("date_day", "SMALLINT")],
                                ["release", "date_year", "date_month", "date_day"]),
    "url": ([("id", "INTEGER"), ("gid", "UUID"), ("url", "VARCHAR"), ("edits_pending", "INTEGER"),
             ("last_updated", "VARCHAR")], ["id", "gid", "url"]),
    "l_release_url": (_LINK, ["id", "link", "entity0", "entity1"]),
    "l_release_group_url": (_LINK, ["id", "link", "entity0", "entity1"]),
}
URL_TABLES = ("url", "l_release_url", "l_release_group_url")
# Tables built from the kept ones; small enough to read on every build.
DERIVED = ("release_group_first_release", "artist_activity")


def _read_csv(path: Path, columns: list[tuple[str, str]]) -> str:
    cols = ", ".join(f"'{n}': '{t}'" for n, t in columns)
    return (f"read_csv('{path}', delim='\t', quote='', escape='', header=false, "
            f"nullstr='\\N', columns={{{cols}}}, max_line_size=8388608)")


def _line_count(path: Path) -> int:
    out = subprocess.run(["wc", "-l", str(path)], capture_output=True, text=True, check=True)
    return int(out.stdout.split()[0])


def convert(delete_raw: bool = False, only_missing: bool = False) -> dict:
    """Raw text -> Parquet for every kept table, checking row counts against the line
    counts of the raw files. Returns (and writes) the meta record."""
    PARQUET.mkdir(parents=True, exist_ok=True)
    meta = json.loads(META.read_text()) if META.exists() else {}
    tables = meta.setdefault("tables", {})
    con = duckdb.connect()
    for name, (columns, keep) in SCHEMA.items():
        src, dst = RAW / name, PARQUET / f"{name}.parquet"
        if not src.exists():
            if name in tables:
                continue
            raise SystemExit(f"missing raw file {src}")
        if only_missing and dst.exists() and name in tables:
            continue
        t0 = time.monotonic()
        con.execute(f"COPY (SELECT {', '.join(keep)} FROM {_read_csv(src, columns)}) "
                    f"TO '{dst}' (FORMAT parquet, COMPRESSION zstd)")
        rows = con.execute(f"SELECT count(*) FROM read_parquet('{dst}')").fetchone()[0]
        lines = _line_count(src)
        if rows != lines:
            raise SystemExit(f"{name}: {rows} parquet rows but {lines} lines in the raw file")
        tables[name] = {"raw_bytes": src.stat().st_size, "rows": rows, "lines": lines,
                        "parquet_bytes": dst.stat().st_size, "seconds": round(time.monotonic() - t0, 1)}
        print(f"{name}: {rows:,} rows, raw {tables[name]['raw_bytes']:,} B -> parquet "
              f"{tables[name]['parquet_bytes']:,} B")
    derive(con, meta)
    meta["limits"] = {"min_year": MIN_RELEASE_YEAR, "max_year": MAX_RELEASE_YEAR}
    meta["link_types"] = link_types()
    meta["stream"] = stream_record()
    seq = RAW.parent / "SCHEMA_SEQUENCE"
    if seq.exists():
        meta["schema_sequence"] = seq.read_text().strip()
    META.write_text(json.dumps(meta, indent=1, sort_keys=True))
    if delete_raw:
        for name in SCHEMA:
            (RAW / name).unlink(missing_ok=True)
    return meta


def derive(con: duckdb.DuckDBPyConnection, meta: dict) -> None:
    """release_group_first_release: earliest release event per release group, rebuilt from
    release_country and release_unknown_country (release_group_meta is in the CC BY-NC-SA
    derived dump and is not used). artist_activity: one row per artist with begin and end
    year and the first release year over Album, EP and Single release groups."""
    p = lambda n: f"read_parquet('{PARQUET / (n + '.parquet')}')"
    lo, hi = MIN_RELEASE_YEAR, MAX_RELEASE_YEAR
    types = ", ".join(f"'{t}'" for t in DATING_TYPES)
    con.execute(f"""
        COPY (
          WITH ev AS (
            SELECT release, date_year::INTEGER AS date_year, coalesce(date_month, 0)::INTEGER AS m, coalesce(date_day, 0)::INTEGER AS d
            FROM {p('release_country')} WHERE date_year BETWEEN {lo} AND {hi}
            UNION ALL
            SELECT release, date_year::INTEGER, coalesce(date_month, 0)::INTEGER, coalesce(date_day, 0)::INTEGER
            FROM {p('release_unknown_country')} WHERE date_year BETWEEN {lo} AND {hi}),
          first AS (
            SELECT r.release_group AS rg, min(ev.date_year * 10000 + ev.m * 100 + ev.d) AS ymd,
                   count(*) AS dated_events
            FROM {p('release')} r JOIN ev ON ev.release = r.id GROUP BY r.release_group)
          SELECT g.id, g.gid, g.name, g.artist_credit, t.name AS primary_type,
                 (f.ymd // 10000)::SMALLINT AS first_year,
                 NULLIF((f.ymd // 100) % 100, 0)::SMALLINT AS first_month,
                 NULLIF(f.ymd % 100, 0)::SMALLINT AS first_day, f.dated_events
          FROM first f JOIN {p('release_group')} g ON g.id = f.rg
          LEFT JOIN {p('release_group_primary_type')} t ON t.id = g.type
        ) TO '{PARQUET / 'release_group_first_release.parquet'}' (FORMAT parquet, COMPRESSION zstd)""")
    con.execute(f"""
        COPY (
          WITH rg AS (
            SELECT acn.artist, min(f.first_year) AS first_release_year, count(*) AS release_groups
            FROM {p('release_group_first_release')} f
            JOIN {p('artist_credit_name')} acn ON acn.artist_credit = f.artist_credit
            WHERE f.primary_type IN ({types}) GROUP BY acn.artist)
          SELECT a.gid, a.id, a.name, a.type, a.begin_date_year, a.end_date_year,
                 rg.first_release_year, coalesce(rg.release_groups, 0) AS release_groups
          FROM {p('artist')} a LEFT JOIN rg ON rg.artist = a.id
        ) TO '{PARQUET / 'artist_activity.parquet'}' (FORMAT parquet, COMPRESSION zstd)""")
    for name in DERIVED:
        dst = PARQUET / f"{name}.parquet"
        rows = con.execute(f"SELECT count(*) FROM read_parquet('{dst}')").fetchone()[0]
        meta.setdefault("derived", {})[name] = {"rows": rows, "parquet_bytes": dst.stat().st_size}
        print(f"derived {name}: {rows:,} rows")


MEMBERS = [f"mbdump/{n}" for n in SCHEMA] + ["SCHEMA_SEQUENCE"]


def stream_record() -> dict:
    """What `stream_dump.sh` logged: folder, checksums, attempts, wall time, size."""
    log = (ROOT / "data" / "stream.log").read_text()
    sums = (LOGS / "SHA256SUMS").read_text().splitlines()
    want = next(line.split()[0] for line in sums if line.rstrip().endswith("mbdump.tar.bz2"))
    return {
        "folder": (LOGS / "folder.txt").read_text().strip(),
        "bytes": int((LOGS / "content_length.txt").read_text()),
        "sha256_expected": want, "sha256_streamed": (LOGS / "sha_match.txt").read_text().strip(),
        "seconds": int((LOGS / "seconds.txt").read_text()),
        "attempts": log.count(" start "), "members": MEMBERS}


def link_types() -> dict:
    con = duckdb.connect()
    p = lambda n: f"read_parquet('{PARQUET / (n + '.parquet')}')"
    rows = con.execute(f"""
        SELECT lt.name, lt.link_phrase, lt.reverse_link_phrase, lt.long_link_phrase, count(*)
        FROM {p('l_genre_genre')} l JOIN {p('link')} k ON k.id = l.link
        JOIN {p('link_type')} lt ON lt.id = k.link_type GROUP BY ALL ORDER BY 5 DESC""").fetchall()
    return {n: {"phrase": a, "reverse_phrase": b, "long_phrase": c, "count": k} for n, a, b, c, k in rows}


def available() -> bool:
    return META.exists() and all((PARQUET / f"{n}.parquet").exists() for n in (*SCHEMA, *DERIVED))


def meta() -> dict:
    return json.loads(META.read_text())


def genre_relations() -> list[dict]:
    """Typed genre-to-genre relations as stored: entity0 is the first genre in the link
    phrase ("<entity0> <link_phrase> <entity1>"), entity1 the second."""
    con = duckdb.connect()
    p = lambda n: f"read_parquet('{PARQUET / (n + '.parquet')}')"
    rows = con.execute(f"""
        SELECT lt.name, lt.link_phrase, lt.reverse_link_phrase, lt.long_link_phrase,
               g0.gid::VARCHAR, g0.name, g1.gid::VARCHAR, g1.name
        FROM {p('l_genre_genre')} l
        JOIN {p('link')} k ON k.id = l.link JOIN {p('link_type')} lt ON lt.id = k.link_type
        JOIN {p('genre')} g0 ON g0.id = l.entity0 JOIN {p('genre')} g1 ON g1.id = l.entity1
        ORDER BY l.id""").fetchall()
    keys = ("type", "phrase", "reverse_phrase", "long_phrase", "gid0", "name0", "gid1", "name1")
    return [dict(zip(keys, r)) for r in rows]


def artist_activity() -> dict[str, dict]:
    """gid -> name, begin/end year, artist type id, first release year, release group count."""
    con = duckdb.connect()
    rows = con.execute(f"""SELECT gid::VARCHAR, begin_date_year, end_date_year, type,
                                  first_release_year, release_groups, name
                           FROM read_parquet('{PARQUET / 'artist_activity.parquet'}')""").fetchall()
    return {g: {"begin": b, "end": e, "type": t, "first_release": f, "release_groups": n, "name": nm}
            for g, b, e, t, f, n, nm in rows}


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "convert"
    if cmd == "convert":
        convert(delete_raw="--delete-raw" in sys.argv, only_missing="--only-missing" in sys.argv)
    else:
        raise SystemExit(f"unknown command {cmd}")
