import unittest

import numpy as np

from pipeline.webexport import binfile, checks, families, layout, select, years


class Years(unittest.TestCase):
    def test_undated_child_is_never_earlier_than_its_latest_dated_parent(self):
        got = years.infer_years(["c"], {"p1": 1950, "p2": 1990},
                                {"c": [("p1", "subclass"), ("p2", "subclass")]}, {}, {})
        self.assertGreaterEqual(got["c"], 1991)

    def test_median_of_parents_plus_offset_when_no_strong_bound_applies(self):
        got = years.infer_years(["c"], {"a": 1960, "b": 1970, "d": 1980},
                                {"c": [("a", "weak"), ("b", "weak"), ("d", "weak")]}, {}, {})
        self.assertEqual(got["c"], 1970 + years.OFFSET)

    def test_inferred_year_chains_through_rounds(self):
        got = years.infer_years(["c", "d"], {"p": 1950},
                                {"c": [("p", "subclass")], "d": [("c", "subclass")]}, {}, {})
        self.assertGreater(got["d"], got["c"])

    def test_genre_with_only_dated_children_is_placed_before_them(self):
        got = years.infer_years(["g"], {"k": 1980}, {}, {"g": ["k"]}, {})
        self.assertEqual(got["g"], 1980 - years.OFFSET)

    def test_artist_years_are_the_last_resort(self):
        got = years.infer_years(["g"], {}, {}, {}, {"g": [1970, 1974, 1990]})
        self.assertEqual(got["g"], 1974)

    def test_genre_without_any_evidence_stays_undated(self):
        self.assertEqual(years.infer_years(["g"], {}, {}, {}, {}), {})

    def test_source_dated_genre_is_not_overwritten(self):
        got = years.infer_years(["g"], {"g": 1900, "p": 1990}, {"g": [("p", "subclass")]}, {}, {})
        self.assertNotIn("g", got)

    def test_year_kind_marks_artist_derived_dates(self):
        self.assertEqual(years.source_year({"date_year": 1975, "date_source": "musicbrainz:artists"}),
                         (1975, years.KIND_ARTIST))
        self.assertEqual(years.source_year({"date_year": 1975, "date_source": "wikidata:P571"}),
                         (1975, years.KIND_SOURCE))
        self.assertEqual(years.source_year({}), (None, years.KIND_NONE))

    def test_z_mapping_is_monotonic_bounded_and_compresses_before_1900(self):
        ts = [years.year_to_t(y) for y in (-100, 500, 1500, 1900, 1950, 2025, 2100)]
        self.assertEqual(ts, sorted(ts))
        self.assertEqual((ts[0], ts[-1]), (0.0, 1.0))
        self.assertLess(years.year_to_t(1900) - years.year_to_t(500), 0.2)
        self.assertGreater(years.year_to_t(2000) - years.year_to_t(1950), 0.3)


class Families(unittest.TestCase):
    def assign(self, labels, parents, neighbours=None):
        ids = list(labels)
        return families.assign_families(ids, labels, parents, neighbours or {})[0]

    def test_genre_goes_to_nearest_non_geographic_ancestor_through_geography(self):
        labels = {"r": "rock music", "m": "music of Brazil", "c": "samba rock"}
        got = self.assign(labels, {"m": ["r"], "c": ["m"]})
        self.assertEqual(families.family_names()[got["c"]], "Rock and punk")

    def test_genre_with_only_geographic_ancestors_is_regional(self):
        labels = {"x": "regional music", "m": "music of Peru", "c": "huayno"}
        got = self.assign(labels, {"m": ["x"], "c": ["m"]})
        self.assertEqual(families.family_names()[got["c"]], families.REGIONAL)
        self.assertEqual(families.family_names()[got["m"]], families.REGIONAL)

    def test_nearer_family_beats_a_farther_one(self):
        labels = {"p": "pop music", "l": "Latin music", "a": "x", "c": "y"}
        got = self.assign(labels, {"a": ["l"], "c": ["a", "p"]})
        # c is 2 hops from Latin and 1 hop from pop
        self.assertEqual(families.family_names()[got["c"]], "Pop")

    def test_equal_distance_goes_to_the_earlier_listed_family(self):
        labels = {"p": "pop music", "l": "Latin music", "c": "Latin pop"}
        got = self.assign(labels, {"c": ["p", "l"]})
        self.assertEqual(families.family_names()[got["c"]], "Latin")

    def test_unreached_genre_takes_the_majority_family_of_its_neighbours(self):
        labels = {"j": "jazz", "k": "blues", "g": "odd"}
        got = self.assign(labels, {}, {"g": [("j", 1.0), ("k", 0.3)]})
        self.assertEqual(families.family_names()[got["g"]], "Jazz and blues")

    def test_genre_with_no_hint_is_other(self):
        got = self.assign({"g": "spoken word"}, {})
        self.assertEqual(families.family_names()[got["g"]], families.OTHER)

    def test_hues_are_distinct_and_in_range(self):
        hues = families.family_hues()
        self.assertEqual(len(hues), len(families.FAMILIES))
        self.assertEqual(len(set(hues)), len(hues))
        self.assertTrue(all(0 <= h < 360 for h in hues))


class ArtistFilter(unittest.TestCase):
    def artists(self, **kw):
        return {k: dict(id=k, type="artist", mbid=k, **v) for k, v in kw.items()}

    def test_keeps_artist_with_genre_and_drops_unlinked_one(self):
        a = self.artists(a={"musician": True}, b={"musician": True})
        kept, rep = select.select_artists(a, {"g"}, [{"type": "artist_genre", "from": "g", "to": "a"}])
        self.assertEqual(kept, {"a"})
        self.assertEqual(rep["dropped_flagged_musician_without_edge"], 1)

    def test_influence_between_flagged_musicians_with_releases_keeps_both(self):
        a = self.artists(a={"musician": True, "first_release_year": 1970},
                         b={"musician": True, "first_release_year": 1980})
        kept, _ = select.select_artists(a, set(), [{"type": "influence", "from": "a", "to": "b"}])
        self.assertEqual(kept, {"a", "b"})

    def test_philosopher_on_an_influence_edge_is_dropped(self):
        a = self.artists(a={"musician": True, "first_release_year": 1970}, philosopher={})
        kept, rep = select.select_artists(a, set(), [{"type": "influence", "from": "philosopher", "to": "a"}])
        self.assertEqual(kept, set())
        self.assertEqual(rep["dropped_on_influence_edge"], 2)

    def test_flagged_musician_without_any_release_is_not_enough(self):
        a = self.artists(a={"musician": True}, b={"musician": True, "first_release_year": 1980})
        kept, _ = select.select_artists(a, set(), [{"type": "influence", "from": "a", "to": "b"}])
        self.assertEqual(kept, set())

    def test_character_without_genre_is_dropped_even_if_flagged(self):
        a = self.artists(a={"musician": True, "mb_artist_type": 4, "first_release_year": 1990},
                         b={"musician": True, "first_release_year": 1980})
        kept, _ = select.select_artists(a, set(), [{"type": "influence", "from": "a", "to": "b"}])
        self.assertEqual(kept, set())


class Layout(unittest.TestCase):
    def test_force_layout_is_deterministic_and_finite(self):
        def run():
            rng = np.random.default_rng(3)
            fam = rng.integers(0, 3, 60)
            start = layout.seed_positions(fam, np.full(60, -1), [0, 1, 2], 2, rng)
            edges = np.array([[i, (i + 1) % 60] for i in range(60)])
            return layout.force_layout(start, edges, np.ones(60, np.float32), fam, 3, iterations=20)
        a, b = run(), run()
        self.assertTrue(np.isfinite(a).all())
        np.testing.assert_array_equal(a, b)

    def test_phyllotaxis_points_stay_inside_the_disc_and_do_not_coincide(self):
        pts = layout.phyllotaxis(200, 30.0)
        self.assertLessEqual(float(np.hypot(pts[:, 0], pts[:, 1]).max()), 30.0)
        self.assertEqual(len({tuple(np.round(p, 6)) for p in pts}), 200)

    def test_disc_grows_with_the_number_of_artists(self):
        self.assertLess(layout.disc_radius(1), layout.disc_radius(100))

    def test_separate_pushes_overlapping_nodes_apart(self):
        pos = np.array([[0, 0], [1, 0], [100, 100]], np.float32)
        out = layout.separate(pos, 10.0)
        self.assertGreater(float(np.hypot(*(out[0] - out[1]))), 9.0)

    def test_normalise_sets_the_99th_percentile_radius(self):
        pos = np.random.default_rng(1).normal(0, 5, (500, 2)).astype(np.float32) + 40
        r = np.hypot(*layout.normalise(pos).T)
        self.assertAlmostEqual(float(np.percentile(r, 99)), layout.RADIUS, delta=1.0)


class BinFile(unittest.TestCase):
    def test_columns_round_trip_little_endian_and_four_byte_aligned(self):
        cols = [("a", "uint8", np.array([1, 2, 3], np.uint8), ""),
                ("b", "float32", np.array([1.5, -2.0], np.float32), ""),
                ("c", "int16", np.array([-32768, 7], np.int16), ""),
                ("d", "uint32", np.array([[1, 2], [3, 4]], np.uint32), "")]
        blob, entries = binfile.pack(cols)
        self.assertTrue(all(e["byteOffset"] % 4 == 0 for e in entries))
        for (name, _, arr, _), e in zip(cols, entries):
            np.testing.assert_array_equal(binfile.unpack(blob, e), arr)
        self.assertEqual(blob[entries[1]["byteOffset"]:entries[1]["byteOffset"] + 4], b"\x00\x00\xc0\x3f")


class Checks(unittest.TestCase):
    def good(self):
        cols = {"x": np.zeros(3, np.float32), "y": np.zeros(3, np.float32), "z": np.zeros(3, np.float32),
                "size": np.array([1, .5, .2], np.float32), "year": np.array([1950, years.NO_YEAR, 1990], np.int16),
                "family": np.zeros(3, np.uint8), "kind": np.array([0, 0, 1], np.uint8),
                "yearKind": np.array([1, 0, 2], np.uint8), "flags": np.zeros(3, np.uint8),
                "parent": np.array([-1, 0, -1], np.int32), "depth": np.array([0, 1, 255], np.uint8),
                "anchor": np.array([-1, -1, 0], np.int32), "degree": np.ones(3, np.uint16)}
        return dict(ids=["a", "b", "c"], n_genres=2, cols=cols,
                    edges=np.array([[0, 1], [0, 2]], np.uint32), edge_type=np.array([0, 7], np.uint8),
                    edge_sources=np.array([1, 1], np.uint8), edge_flags=np.array([1, 0], np.uint8),
                    n_families=2, n_edge_types=8)

    def test_valid_bundle_passes(self):
        checks.check_arrays(**self.good())

    def test_edge_to_a_missing_node_fails(self):
        g = self.good()
        g["edges"] = np.array([[0, 9], [0, 2]], np.uint32)
        with self.assertRaisesRegex(AssertionError, "missing node"):
            checks.check_arrays(**g)

    def test_duplicate_ids_fail(self):
        g = self.good()
        g["ids"] = ["a", "a", "c"]
        with self.assertRaisesRegex(AssertionError, "duplicate node ids"):
            checks.check_arrays(**g)

    def test_non_finite_position_fails(self):
        g = self.good()
        g["cols"]["x"][1] = np.nan
        with self.assertRaisesRegex(AssertionError, "non-finite"):
            checks.check_arrays(**g)

    def test_family_out_of_range_fails(self):
        g = self.good()
        g["cols"]["family"][0] = 5
        with self.assertRaisesRegex(AssertionError, "family index"):
            checks.check_arrays(**g)

    def test_year_out_of_range_fails(self):
        g = self.good()
        g["cols"]["year"][0] = 3000
        with self.assertRaisesRegex(AssertionError, "year outside"):
            checks.check_arrays(**g)


if __name__ == "__main__":
    unittest.main()
