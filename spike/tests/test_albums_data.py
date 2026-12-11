import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import duckdb
import numpy as np

from pipeline import dump
from pipeline.albums import build, checks, output, pick, selection, source
from pipeline.webexport import binfile

SPOTIFY_ID = "4aawyAB9vmqN3uQ7FjRGTy"
OLAK = "OLAK5uy_nGrcVU3yJkfK1d0pjyQrZ4xgM3xqjLuLs"


def g(gid, title, year=None, ids=None, ptype="Album", barcode=None):
    return pick.Group(gid=gid, title=title, primary_type=ptype, year=year, ids=ids or {}, barcode=barcode)


def write_parquet(directory: Path, name: str, columns: list[str], rows: list[tuple]) -> None:
    con = duckdb.connect()
    con.execute(f"CREATE TABLE t({', '.join(columns)})")
    con.executemany(f"INSERT INTO t VALUES ({', '.join('?' for _ in columns)})", rows)
    con.execute(f"COPY t TO '{directory / (name + '.parquet')}' (FORMAT parquet)")


A1, A2, A3 = ("00000000-0000-0000-0000-00000000000%d" % i for i in (1, 2, 3))
RG1, RG2, RG3, RG4 = ("10000000-0000-0000-0000-00000000000%d" % i for i in (1, 2, 3, 4))


class ReadGroups(unittest.TestCase):
    """The SQL, against a small set of Parquet tables shaped like the MusicBrainz extract."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        w = lambda *a: write_parquet(d, *a)
        w("artist", ["id INTEGER", "gid VARCHAR"], [(1, A1), (2, A2), (3, A3)])
        # credit 10 is artist 1 alone; credit 11 is artists 1 and 2 together; credit 12 is artist 3
        w("artist_credit_name", ["artist_credit INTEGER", "artist INTEGER"], [(10, 1), (11, 1), (11, 2), (12, 3)])
        w("release_group_primary_type", ["id INTEGER", "name VARCHAR"], [(1, "Album"), (2, "Single"), (3, "EP")])
        w("release_group", ["id INTEGER", "gid VARCHAR", "name VARCHAR", "artist_credit INTEGER", "type INTEGER"],
          [(100, RG1, "Solo Album", 10, 1), (101, RG2, "Joint Album", 11, 1), (102, RG3, "A Single", 10, 2),
           (103, RG4, "Other Artist Album", 12, 1)])
        w("release_group_first_release", ["id INTEGER", "first_year INTEGER"], [(100, 1999), (101, 2005)])
        w("release", ["id INTEGER", "release_group INTEGER", "barcode VARCHAR"],
          [(1000, 100, "036000291452"), (1001, 100, "4006381333931"), (1002, 100, "4006381333931"), (1003, 101, None),
           (1004, 102, "036000291452"), (1005, 103, None)])
        w("release_country", ["release INTEGER", "date_year SMALLINT", "date_month SMALLINT", "date_day SMALLINT"],
          [(1000, 1999, 5, 1), (1001, 2010, None, None)])
        w("release_unknown_country", ["release INTEGER", "date_year SMALLINT", "date_month SMALLINT", "date_day SMALLINT"],
          [(1003, 2005, None, None)])
        w("link_type", ["id INTEGER", "entity_type0 VARCHAR", "entity_type1 VARCHAR", "name VARCHAR"],
          [(85, "release", "url", "free streaming"), (980, "release", "url", "streaming"),
           (74, "release", "url", "purchase for download"), (76, "release", "url", "discogs"),
           (94, "release_group", "url", "review"), (353, "release_group", "url", "streaming")])
        w("link", ["id INTEGER", "link_type INTEGER"], [(1, 85), (2, 980), (3, 74), (4, 76), (5, 94), (6, 353)])
        w("url", ["id INTEGER", "url VARCHAR"],
          [(1, f"https://open.spotify.com/album/{SPOTIFY_ID}"), (2, "https://tidal.com/album/79914998"),
           (3, "https://itunes.apple.com/us/album/x/id1441164426"), (4, f"https://open.spotify.com/album/{'a' * 22}"),
           (5, "https://music.apple.com/us/album/x/555555555"), (6, "https://tidal.com/album/42"),
           (7, "https://open.spotify.com/track/" + SPOTIFY_ID)])
        w("l_release_url", ["id INTEGER", "link INTEGER", "entity0 INTEGER", "entity1 INTEGER"],
          [(1, 1, 1000, 1), (2, 1, 1001, 1), (3, 2, 1001, 2), (4, 3, 1002, 3),
           (5, 4, 1000, 4),                      # discogs link: wrong type, ignored
           (6, 1, 1003, 7)])                     # a track URL: recognised as nothing
        w("l_release_group_url", ["id INTEGER", "link INTEGER", "entity0 INTEGER", "entity1 INTEGER"],
          [(1, 5, 100, 5),                       # a review link: wrong type, ignored
           (2, 6, 101, 6)])                      # a streaming link on the release group itself
        patcher = mock.patch.object(dump, "PARQUET", d)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.tmp.cleanup)
        self.per_slot, self.stats = source.read_groups([A1, A2, A3])

    def test_album_groups_are_credited_to_each_artist_of_a_joint_credit(self):
        self.assertEqual([x.title for x in sorted(self.per_slot[0], key=lambda x: x.title)], ["Joint Album", "Solo Album"])
        self.assertEqual([x.title for x in self.per_slot[1]], ["Joint Album"])
        self.assertEqual([x.title for x in self.per_slot[2]], ["Other Artist Album"])

    def test_singles_are_not_candidates(self):
        self.assertNotIn("A Single", [x.title for x in self.per_slot[0]])

    def test_year_comes_from_the_first_release_table_and_is_none_when_missing(self):
        years = {x.title: x.year for x in self.per_slot[0] + self.per_slot[2]}
        self.assertEqual(years, {"Solo Album": 1999, "Joint Album": 2005, "Other Artist Album": None})

    def test_ids_come_from_streaming_and_download_link_types_on_releases_and_groups(self):
        solo = next(x for x in self.per_slot[0] if x.title == "Solo Album")
        self.assertEqual(solo.ids, {"spotify": SPOTIFY_ID, "tidal": "79914998", "apple": "1441164426"})
        joint = next(x for x in self.per_slot[0] if x.title == "Joint Album")
        self.assertEqual(joint.ids, {"tidal": "42"})

    def test_links_of_other_types_and_non_album_urls_add_nothing(self):
        solo = next(x for x in self.per_slot[0] if x.title == "Solo Album")
        self.assertNotEqual(solo.ids["spotify"], "a" * 22)
        self.assertNotEqual(solo.ids.get("apple"), "555555555")
        self.assertEqual(self.per_slot[2][0].ids, {})

    def test_barcode_is_the_most_common_valid_one_of_the_groups_releases(self):
        solo = next(x for x in self.per_slot[0] if x.title == "Solo Album")
        self.assertEqual(solo.barcode, "4006381333931")
        self.assertIsNone(self.per_slot[2][0].barcode)

    def test_the_single_s_barcode_does_not_leak_into_the_album(self):
        self.assertEqual(self.stats["candidate_groups"], 3)


def tiny_bundle(directory: Path, n_genres=3, n_artists=4, sizes=None, edges=((0, 3), (0, 4), (1, 5), (2, 6))) -> None:
    n = n_genres + n_artists
    sizes = sizes if sizes is not None else [0.9, 0.5, 0.2] + [1.0, 0.8, 0.5, 0.1]
    kind = [0] * n_genres + [1] * n_artists
    node_blob, node_cols = binfile.pack([("size", "float32", np.array(sizes, dtype=np.float32), ""),
                                         ("kind", "uint8", np.array(kind, dtype=np.uint8), "")])
    e = np.array(edges, dtype=np.uint32)
    edge_blob, edge_cols = binfile.pack([("pairs", "uint32", e, ""), ("type", "uint8", np.zeros(len(e), np.uint8), "")])
    mbids = [None] * n_genres + [f"20000000-0000-0000-0000-{i:012d}" for i in range(n_artists)]
    ids = [f"genre:wd:Q{i}" for i in range(n_genres)] + [f"artist:mb:{m}" for m in mbids[n_genres:]]
    labels = json.dumps({"ids": ids, "mbids": mbids, "labels": [f"n{i}" for i in range(n)]}).encode()
    blobs = {"nodes.bin": node_blob, "edges.bin": edge_blob, "labels.json": labels}
    files = []
    for name, blob in blobs.items():
        (directory / name).write_bytes(blob)
        files.append({"name": name, "sha256": hashlib.sha256(blob).hexdigest(),
                      "columns": node_cols if name == "nodes.bin" else edge_cols if name == "edges.bin" else None})
    manifest = {"format": "music-visual-bundle", "formatVersion": 1, "generatedAt": "t", "seed": 1,
                "counts": {"nodes": n, "genres": n_genres, "artists": n_artists},
                "edgeTypes": [{"index": 0, "name": "artist_genre"}], "files": files}
    (directory / "manifest.json").write_text(json.dumps(manifest))
    (directory / "README.md").write_text("# Bundle\n\nBody.\n")


class Selection(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)

    def test_takes_the_first_artists_in_bundle_order_and_maps_genres_to_artist_slots(self):
        tiny_bundle(self.dir)
        sel = selection.load(self.dir, limit=3)
        self.assertEqual((sel.first_node, len(sel.mbids)), (3, 3))
        self.assertEqual(sel.genre_artists, {0: [0, 1], 1: [2]})   # genre 2's artist (node 6) is outside the limit

    def test_fingerprint_names_the_three_files(self):
        tiny_bundle(self.dir)
        fp = selection.load(self.dir).fingerprint
        self.assertEqual(set(fp["sha256"]), {"nodes.bin", "edges.bin", "labels.json"})
        self.assertEqual(fp["counts"], {"nodes": 7, "genres": 3, "artists": 4})

    def test_a_bundle_that_differs_from_its_manifest_is_refused(self):
        tiny_bundle(self.dir)
        (self.dir / "labels.json").write_bytes((self.dir / "labels.json").read_bytes() + b" ")
        with self.assertRaises(SystemExit):
            selection.load(self.dir)

    def test_artists_not_ordered_by_notability_are_refused(self):
        tiny_bundle(self.dir, sizes=[0.9, 0.5, 0.2, 0.1, 0.8, 0.5, 0.1])
        with self.assertRaises(AssertionError):
            selection.load(self.dir)


def fake_selection() -> selection.Selection:
    return selection.Selection(first_node=3, mbids=["m0", "m1", "m2"], names=["a", "b", "c"],
                               genre_artists={0: [0, 1], 1: [2]},
                               fingerprint={"counts": {"genres": 3}, "key": "k"})


class Assemble(unittest.TestCase):
    def setUp(self):
        shared = g("00000000-0000-0000-0000-0000000000aa", "Shared", 1980, {"spotify": SPOTIFY_ID})
        self.per_slot = {
            0: [shared, g("00000000-0000-0000-0000-0000000000a1", "Solo A", 1970)],
            1: [shared, g("00000000-0000-0000-0000-0000000000b1", "Solo B", 1990, {"apple": "7"})],
        }
        self.result = build.assemble(fake_selection(), self.per_slot)

    def test_a_shared_release_group_is_one_row_referenced_by_both_artists(self):
        a, b = self.result.artist_albums[0], self.result.artist_albums[1]
        self.assertEqual(len(self.result.albums), 3)
        self.assertEqual(set(a) & set(b), {self.result.albums.index(next(x for x in self.result.albums if x.title == "Shared"))})

    def test_artist_without_groups_gets_an_empty_list_and_genre_without_albums_no_list(self):
        self.assertEqual(self.result.artist_albums[2], [])
        self.assertNotIn(1, self.result.genre_albums)

    def test_genre_list_is_early_to_late_and_only_from_its_artists(self):
        row = self.result.genre_albums[0]
        years = [self.result.albums[i].year for i in row]
        self.assertEqual(years, sorted(years))
        checks.check_result(self.result, fake_selection())

    def test_coverage_counts(self):
        c = self.result.coverage
        self.assertEqual((c["albums"], c["artistsWithAlbums"], c["genresWithStartHere"]), (3, 2, 1))
        self.assertEqual(c["withPlatformId"], {"spotify": 1, "apple": 1, "tidal": 0, "youtube": 0})
        self.assertEqual(c["withNoPlatformId"], 1)


def tiny_columns(n=2):
    return {"mbid": [f"00000000-0000-0000-0000-{i:012d}" for i in range(n)], "title": [f"T{i}" for i in range(n)],
            "year": [1999] * n, "upc": ["036000291452"] + [None] * (n - 1), "spotify": [SPOTIFY_ID] + [None] * (n - 1),
            "apple": [1441164426] + [None] * (n - 1), "tidal": [None] * n, "youtube": [OLAK] + [None] * (n - 1)}


class Checks(unittest.TestCase):
    def test_valid_columns_pass(self):
        checks.check_albums(tiny_columns())

    def test_each_kind_of_bad_value_is_caught(self):
        bad = {"year": 1700, "upc": "123", "spotify": "short", "apple": "12", "tidal": 0, "youtube": "PLx", "mbid": "nope"}
        for column, value in bad.items():
            cols = tiny_columns()
            cols[column][0] = value
            with self.assertRaises(AssertionError, msg=column):
                checks.check_albums(cols)

    def test_duplicate_release_group_in_the_table_is_caught(self):
        cols = tiny_columns()
        cols["mbid"][1] = cols["mbid"][0]
        with self.assertRaises(AssertionError):
            checks.check_albums(cols)

    def lists(self, **override):
        artists = {"firstNode": 3, "start": [0, 2, 2], "albums": [0, 1]}
        genres = {"nodes": [0], "start": [0, 1], "albums": [1]}
        artists.update(override.get("artists", {}))
        genres.update(override.get("genres", {}))
        return artists, genres

    def run_lists(self, artists, genres, titles_=("A", "B")):
        checks.check_lists(2, artists, genres, 2, 3, 3, list(titles_))

    def test_valid_lists_pass(self):
        self.run_lists(*self.lists())

    def test_album_index_out_of_range_is_caught(self):
        with self.assertRaises(AssertionError):
            self.run_lists(*self.lists(artists={"albums": [0, 5]}))
        with self.assertRaises(AssertionError):
            self.run_lists(*self.lists(genres={"albums": [9]}))

    def test_same_album_twice_for_one_artist_is_caught(self):
        with self.assertRaises(AssertionError):
            self.run_lists(*self.lists(artists={"albums": [1, 1]}))

    def test_two_albums_with_one_normalised_title_for_one_artist_are_caught(self):
        with self.assertRaises(AssertionError):
            self.run_lists(*self.lists(), titles_=("Abbey Road", "Abbey Road (Remastered)"))

    def test_more_than_six_albums_for_an_artist_is_caught(self):
        with self.assertRaises(AssertionError):
            checks.check_lists(7, {"firstNode": 3, "start": [0, 7], "albums": list(range(7))},
                               {"nodes": [], "start": [0], "albums": []}, 1, 3, 3, [f"T{i}" for i in range(7)])

    def test_genre_node_that_is_not_a_genre_is_caught(self):
        with self.assertRaises(AssertionError):
            self.run_lists(*self.lists(genres={"nodes": [3]}))

    def test_offsets_that_do_not_span_the_list_are_caught(self):
        with self.assertRaises(AssertionError):
            self.run_lists(*self.lists(artists={"start": [0, 1, 1]}))


class WriteAndRead(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.bundle = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)
        tiny_bundle(self.bundle, n_artists=3, edges=((0, 3), (0, 4), (1, 5)))
        self.sel = selection.load(self.bundle)
        # tiny_bundle's artist 2 (node 5) belongs to genre 1; the three artists hold six release groups.
        self.per_slot = {s: [g(f"00000000-0000-0000-0000-{s:011d}{i}", f"Album {s}{i}", 1970 + i, {"spotify": SPOTIFY_ID}, barcode="036000291452")
                             for i in range(2)] for s in range(3)}
        self.result = build.assemble(self.sel, self.per_slot)
        meta = {"stream": {"folder": "20261210-162346"}, "schema_sequence": "31"}
        patcher = mock.patch.object(dump, "meta", return_value=meta)
        patcher.start()
        self.addCleanup(patcher.stop)

    def write(self):
        return output.write(self.result, self.sel, self.bundle, self.bundle / "albums")

    def test_output_is_identical_on_a_rerun(self):
        self.write()
        first = {p.name: p.read_bytes() for p in [*(self.bundle / "albums").iterdir(), self.bundle / "README.md"]}
        self.write()
        second = {p.name: p.read_bytes() for p in [*(self.bundle / "albums").iterdir(), self.bundle / "README.md"]}
        self.assertEqual(first, second)

    def test_manifest_names_the_bundle_it_was_built_for(self):
        m = self.write()
        self.assertEqual(m["bundle"]["sha256"], self.sel.fingerprint["sha256"])
        self.assertEqual(m["nodeOrder"], {**m["nodeOrder"], "artistFirstNode": 3, "artistSlots": 3})
        data = json.loads((self.bundle / "albums" / "albums.json").read_text())
        self.assertEqual(data["bundleKey"], m["bundle"]["key"])

    def test_stale_albums_are_detected_when_the_bundle_changes(self):
        self.write()
        (self.bundle / "labels.json").write_bytes((self.bundle / "labels.json").read_bytes())
        manifest = json.loads((self.bundle / "manifest.json").read_text())
        for f in manifest["files"]:
            if f["name"] == "edges.bin":
                f["sha256"] = "0" * 64
        (self.bundle / "manifest.json").write_text(json.dumps(manifest))
        with self.assertRaises(AssertionError):
            checks.verify(self.bundle / "albums", self.bundle)

    def test_readme_section_is_appended_once_and_the_rest_is_left_alone(self):
        self.write()
        self.write()
        text = (self.bundle / "README.md").read_text()
        self.assertTrue(text.startswith("# Bundle\n\nBody.\n\n"))
        self.assertEqual(text.count(output.README_BEGIN), 1)
        self.assertEqual(text.count(output.README_END), 1)

    def test_readme_text_after_the_section_survives_a_rewrite(self):
        self.write()
        path = self.bundle / "README.md"
        path.write_text(path.read_text() + "\n## Later section\n")
        self.write()
        self.assertTrue(path.read_text().rstrip().endswith("## Later section"))


if __name__ == "__main__":
    unittest.main()
