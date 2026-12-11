import json
import re
import tempfile
import unittest
from pathlib import Path

from pipeline import origins

ENT = "http://www.wikidata.org/entity/"


def row(g, prop, place, label, coord):
    r = {"g": ENT + g, "prop": prop, "place": ENT + place, "coord": coord}
    if label is not None:
        r["label"] = label
    return r


class FakeSource:
    """Answers the origins query from a table of rows, honouring its VALUES list."""

    def __init__(self, table):
        self.table = table
        self.queries = []

    def get(self, url, params=None, data=None, accept=None):
        query = (params or data)["query"]
        self.queries.append(query)
        wanted = set(re.findall(r"wd:(Q\d+)", query))
        prop = re.search(r"\?g wdt:(P\d+) \?place", query).group(1)
        rows = [r for r in self.table if r["g"].removeprefix(ENT) in wanted and r["prop"] == prop]
        return {"results": {"bindings": [
            {k: {"type": "literal", "value": v} for k, v in r.items()} for r in rows]}}


BUNDLE = {"counts": {"nodes": 8, "genres": 5, "artists": 3},
          "sha256": {"nodes.bin": "a" * 64, "labels.json": "b" * 64}}
LABELS = {"ids": ["genre:wd:Q1", "genre:mb:abc", "genre:wd:Q3", "genre:wd:Q2", "genre:wp:Foo",
                  "artist:mb:1", "artist:mb:2", "artist:mb:3"]}


class ParsePoint(unittest.TestCase):
    def test_wkt_point_is_lon_then_lat(self):
        self.assertEqual(origins.parse_point("Point(-90.07 29.95)"), (29.95, -90.07))

    def test_scientific_notation_and_spacing_are_accepted(self):
        self.assertEqual(origins.parse_point(" Point( 1e1  -2.5E1 ) "), (-25.0, 10.0))

    def test_text_that_is_not_a_point_is_rejected(self):
        for text in ("", "29.95 -90.07", "Point(1)", "LineString(1 2, 3 4)", "Point(nan 1)",
                     "Point(a b)"):
            self.assertIsNone(origins.parse_point(text), text)

    def test_latitude_or_longitude_out_of_range_is_rejected(self):
        self.assertIsNone(origins.parse_point("Point(10 90.5)"))
        self.assertIsNone(origins.parse_point("Point(180.1 10)"))
        self.assertEqual(origins.parse_point("Point(180 -90)"), (-90.0, 180.0))


class GenreNodes(unittest.TestCase):
    def test_only_wikidata_genres_are_mapped_to_their_node(self):
        self.assertEqual(origins.genre_nodes(LABELS), {"Q1": 0, "Q3": 2, "Q2": 3})


class Choose(unittest.TestCase):
    def test_formation_place_is_preferred_over_country(self):
        rows = [row("Q1", "P495", "Q30", "United States", "Point(-98 39)"),
                row("Q1", "P740", "Q34404", "New Orleans", "Point(-90.07 29.95)")]
        chosen, skipped = origins.choose(rows)
        self.assertEqual(chosen["Q1"], {"via": 0, "label": "New Orleans", "lat": 29.95, "lon": -90.07})
        self.assertEqual(sum(skipped.values()), 0)

    def test_country_is_used_when_there_is_no_formation_place(self):
        chosen, _ = origins.choose([row("Q1", "P495", "Q30", "United States", "Point(-98 39)")])
        self.assertEqual((chosen["Q1"]["via"], chosen["Q1"]["label"]), (1, "United States"))

    def test_lowest_place_id_wins_among_several_places(self):
        rows = [row("Q1", "P740", "Q90", "Paris", "Point(2.35 48.85)"),
                row("Q1", "P740", "Q9", "Lyon", "Point(4.83 45.76)"),
                row("Q1", "P740", "Q100", "Nice", "Point(7.26 43.7)")]
        chosen, _ = origins.choose(rows)
        self.assertEqual(chosen["Q1"]["label"], "Lyon")

    def test_place_ids_compare_as_numbers_not_text(self):
        rows = [row("Q1", "P740", "Q10", "Ten", "Point(1 1)"), row("Q1", "P740", "Q9", "Nine", "Point(2 2)")]
        self.assertEqual(origins.choose(rows)[0]["Q1"]["label"], "Nine")

    def test_bad_coordinate_is_skipped_and_counted_and_the_next_origin_is_used(self):
        rows = [row("Q1", "P740", "Q5", "Nowhere", "Point(10 95)"),
                row("Q1", "P495", "Q30", "Zürich", "Point(8.54 47.37)")]
        chosen, skipped = origins.choose(rows)
        self.assertEqual((chosen["Q1"]["via"], chosen["Q1"]["label"]), (1, "Zürich"))
        self.assertEqual(skipped["bad_coordinate"], 1)

    def test_place_without_english_label_is_skipped_and_counted(self):
        chosen, skipped = origins.choose([row("Q1", "P740", "Q5", None, "Point(1 1)"),
                                          row("Q2", "P740", "Q6", "  ", "Point(1 1)")])
        self.assertEqual(chosen, {})
        self.assertEqual(skipped["no_english_label"], 2)

    def test_unexpected_property_and_malformed_row_are_counted(self):
        bad = row("Q1", "P17", "Q5", "X", "Point(1 1)")
        broken = {"g": ENT + "Q1"}
        chosen, skipped = origins.choose([bad, broken])
        self.assertEqual(chosen, {})
        self.assertEqual((skipped["unknown_property"], skipped["malformed_row"]), (1, 1))


class FetchRows(unittest.TestCase):
    def test_genres_are_queried_in_batches_per_property_and_every_row_comes_back(self):
        qids = [f"Q{i}" for i in range(1, 451)]
        table = [row(q, "P740", "Q5", "Rome", "Point(12.5 41.9)") for q in qids]
        table += [row(q, "P495", "Q38", "Italy", "Point(12.6 42.8)") for q in qids[:10]]
        src = FakeSource(table)
        rows = origins.fetch_rows(src, qids)
        self.assertEqual(len(src.queries), 6)  # 3 batches of at most 200, two properties each
        self.assertEqual(len(rows), 460)
        self.assertEqual({r["prop"] for r in rows}, {"P740", "P495"})
        self.assertTrue(all(q.startswith("SELECT") for q in src.queries))


class Assemble(unittest.TestCase):
    def doc(self):
        table = [row("Q1", "P740", "Q34404", "New Orleans", "Point(-90.0712 29.9511)"),
                 row("Q1", "P495", "Q30", "United States", "Point(-98 39)"),
                 row("Q3", "P495", "Q30", "United States", "Point(-98 39)"),
                 row("Q2", "P740", "Q5", "Paris", "Point(2.3522 48.8566)"),
                 row("Q9", "P740", "Q5", "Elsewhere", "Point(0 0)")]  # not a genre in the bundle
        chosen, _ = origins.choose(origins.fetch_rows(FakeSource(table), ["Q1", "Q2", "Q3"]))
        return origins.assemble(chosen, origins.genre_nodes(LABELS), BUNDLE)

    def test_schema_and_parallel_arrays(self):
        doc = self.doc()
        self.assertEqual(set(doc), {"format", "formatVersion", "attribution", "bundle", "places", "genres"})
        self.assertEqual((doc["format"], doc["formatVersion"]), ("music-visual-origins", 1))
        self.assertEqual(doc["attribution"], origins.ATTRIBUTION)
        self.assertIn("Wikidata (CC0)", doc["attribution"])
        self.assertIn("Wikipedia (CC BY-SA)", doc["attribution"])
        self.assertEqual(doc["bundle"], BUNDLE)
        g = doc["genres"]
        self.assertEqual(set(g), {"nodes", "lat", "lon", "place", "via"})
        self.assertEqual({len(v) for v in g.values()}, {3})
        origins.check(doc)

    def test_nodes_are_ascending_and_places_are_in_order_of_first_use(self):
        doc = self.doc()
        g = doc["genres"]
        self.assertEqual(g["nodes"], [0, 2, 3])
        self.assertEqual(doc["places"], ["New Orleans", "United States", "Paris"])
        self.assertEqual(g["place"], [0, 1, 2])
        self.assertEqual(g["via"], [0, 1, 0])

    def test_coordinates_are_rounded_to_three_decimals(self):
        g = self.doc()["genres"]
        self.assertEqual((g["lat"][0], g["lon"][0]), (29.951, -90.071))

    def test_a_genre_outside_the_bundle_is_not_written(self):
        self.assertNotIn("Elsewhere", self.doc()["places"])

    def test_check_rejects_a_broken_document(self):
        for edit in (lambda g: g["lat"].pop(), lambda g: g["nodes"].reverse(),
                     lambda g: g["nodes"].__setitem__(2, 5), lambda g: g["lat"].__setitem__(0, 91),
                     lambda g: g["place"].__setitem__(0, 3), lambda g: g["via"].__setitem__(0, 4), lambda g: g["via"].__setitem__(0, -1)):
            doc = self.doc()
            edit(doc["genres"])
            with self.assertRaises(ValueError):
                origins.check(doc)


class Merge(unittest.TestCase):
    def o(self, via, label):
        return {"via": via, "label": label, "lat": 1.0, "lon": 2.0}

    def test_formation_place_beats_a_wikipedia_city_beats_an_artist_city_beats_the_country(self):
        country = {"Q1": self.o(1, "United States"), "Q2": self.o(1, "France"), "Q3": self.o(1, "Brazil"),
                   "Q4": self.o(1, "Chile")}
        formed = {"Q1": self.o(0, "New Orleans")}
        wiki = {"Q1": self.o(2, "Wiki city"), "Q2": self.o(2, "Lyon")}
        artists = {"Q1": self.o(3, "Artist city"), "Q2": self.o(3, "Paris"), "Q3": self.o(3, "Rio")}
        got = origins.merge(country, formed, wiki, artists)
        self.assertEqual({g: o["label"] for g, o in got.items()},
                         {"Q1": "New Orleans", "Q2": "Lyon", "Q3": "Rio", "Q4": "Chile"})

    def test_a_city_never_loses_to_the_country_whatever_the_argument_order(self):
        for order in ([{"Q1": self.o(1, "Country")}, {"Q1": self.o(3, "City")}],
                      [{"Q1": self.o(3, "City")}, {"Q1": self.o(1, "Country")}]):
            self.assertEqual(origins.merge(*order)["Q1"]["label"], "City")

    def test_the_same_kind_from_two_sources_keeps_the_first(self):
        got = origins.merge({"Q1": self.o(2, "A")}, {"Q1": self.o(2, "B")})
        self.assertEqual(got["Q1"]["label"], "A")

    def test_every_via_has_a_precision_rank(self):
        self.assertEqual(set(origins.PRECISION), {0, 1, 2, 3})


class CountriesOfOrigin(unittest.TestCase):
    def test_a_country_stands_for_itself_and_the_country_it_belongs_to(self):
        rows = [row("Q1", "P495", "Q21", "England", "Point(-1 52)"),
                row("Q1", "P740", "Q84", "London", "Point(0 51)"),
                row("Q2", "P495", "Q30", "United States", "Point(-98 39)")]
        where = {"Q21": {"country": "Q145"}, "Q30": {"country": "Q30"}}
        self.assertEqual(origins.countries_of_origin(rows, where),
                         {"Q1": {"Q21", "Q145"}, "Q2": {"Q30"}})

    def test_a_country_that_is_unknown_to_wikidata_stands_for_itself(self):
        rows = [row("Q1", "P495", "Q999", "Elsewhere", "Point(1 1)")]
        self.assertEqual(origins.countries_of_origin(rows, {}), {"Q1": {"Q999"}})


class BundleFingerprint(unittest.TestCase):
    def write_bundle(self, d: Path, tamper=False):
        import hashlib
        nodes, labels = b"nodes", json.dumps(LABELS).encode()
        manifest = {"counts": {"nodes": 8, "genres": 5, "artists": 3, "edges": 0},
                    "files": [{"name": "nodes.bin", "sha256": hashlib.sha256(nodes).hexdigest()},
                              {"name": "labels.json", "sha256": hashlib.sha256(labels).hexdigest()}]}
        (d / "manifest.json").write_text(json.dumps(manifest))
        (d / "nodes.bin").write_bytes(nodes + (b"x" if tamper else b""))
        (d / "labels.json").write_bytes(labels)

    def test_counts_and_hashes_come_from_the_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.write_bundle(Path(tmp))
            bundle, labels = origins.bundle_fingerprint(Path(tmp))
        self.assertEqual(bundle["counts"], {"nodes": 8, "genres": 5, "artists": 3})
        self.assertEqual(set(bundle["sha256"]), {"nodes.bin", "labels.json"})
        self.assertEqual(labels["ids"][0], "genre:wd:Q1")

    def test_files_that_do_not_match_the_manifest_stop_the_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.write_bundle(Path(tmp), tamper=True)
            with self.assertRaises(SystemExit):
                origins.bundle_fingerprint(Path(tmp))


if __name__ == "__main__":
    unittest.main()
