import json
import re
import tempfile
import unittest
from pathlib import Path

import numpy as np

from pipeline import origin_artists as oa
from pipeline.webexport import binfile

from tests import fakes

U = fakes.uri


def city(label, lat, lon, country="Q30", is_city=True, population=0):
    return {"label": label, "lat": lat, "lon": lon, "city": is_city, "country": country,
            "population": population}


WHERE = {"Q12439": city("Detroit", 42.33, -83.05, population=630000), "Q1": city("Belleville", 42.2, -83.48),
         "Q2": city("Inkster", 42.29, -83.31), "Q84": city("London", 51.51, -0.13, "Q145"),
         "Q1297": city("Chicago", 41.88, -87.63), "Q60": city("New York City", 40.71, -74.0),
         "Q1166": city("Michigan", 44.3, -84.5, is_city=False)}


class PickCity(unittest.TestCase):
    def test_early_artists_from_one_city_name_it_and_nearby_towns_count_as_the_city(self):
        got, why = oa.pick_city(["Q12439", "Q1", "Q2", "Q1297"], WHERE)
        self.assertEqual(why, "ok")
        self.assertEqual((got["label"], got["votes"], got["of"]), ("Detroit", 3, 4))

    def test_the_cluster_is_named_for_its_most_voted_place_then_its_largest(self):
        self.assertEqual(oa.pick_city(["Q1", "Q1", "Q12439"], WHERE)[0]["label"], "Belleville")
        self.assertEqual(oa.pick_city(["Q1", "Q12439", "Q2"], WHERE)[0]["label"], "Detroit")

    def test_too_few_located_artists_give_nothing_and_places_that_are_not_cities_do_not_vote(self):
        self.assertEqual(oa.pick_city(["Q12439", "Q12439"], WHERE), (None, "too_few_artists"))
        self.assertEqual(oa.pick_city(["Q12439", "Q12439", "Q1166", "Q1166"], WHERE), (None, "too_few_artists"))
        self.assertEqual(oa.pick_city(["Q12439", "Q12439", "Q12439", "Q999"], WHERE)[1], "ok")

    def test_a_city_must_hold_half_the_votes(self):
        voters = ["Q84"] * 3 + ["Q12439", "Q1297", "Q60", "Q60"]
        self.assertEqual(oa.pick_city(voters, WHERE), (None, "no_agreement"))  # 3 of 7 is under half
        self.assertEqual(oa.pick_city(["Q84"] * 3 + ["Q12439", "Q1297", "Q60"], WHERE)[1], "ok")  # 3 of 6

    def test_only_the_earliest_eight_artists_vote(self):
        voters = ["Q12439"] * 4 + ["Q60"] * 4 + ["Q84"] * 20
        self.assertEqual(oa.pick_city(voters, WHERE)[1], "tie")

    def test_a_tie_for_first_is_refused(self):
        self.assertEqual(oa.pick_city(["Q12439"] * 3 + ["Q60"] * 3, WHERE), (None, "tie"))

    def test_a_global_city_does_not_win_a_genre_from_another_country(self):
        voters = ["Q84", "Q84", "Q84", "Q12439"]
        self.assertEqual(oa.pick_city(voters, WHERE, {"Q30"}), (None, "other_country"))
        self.assertEqual(oa.pick_city(voters, WHERE, {"Q145"})[1], "ok")
        self.assertEqual(oa.pick_city(voters, WHERE, None)[1], "ok")  # no known country: no check

    def test_the_same_artists_in_any_order_of_equal_votes_give_the_same_answer(self):
        a = oa.pick_city(["Q1", "Q12439", "Q2"], WHERE)
        b = oa.pick_city(["Q2", "Q12439", "Q1"], WHERE)
        self.assertEqual(a[0]["label"], b[0]["label"])


class FetchArtistPlaces(unittest.TestCase):
    def test_formation_place_beats_birthplace_and_the_lowest_item_wins(self):
        table = {"P740": [("m1", "Q5"), ("m2", "Q9"), ("m2", "Q7")],
                 "P19": [("m1", "Q1"), ("m3", "Q3"), ("m4", "Qx")]}

        def answer(q):
            prop = re.search(r"\?a wdt:(P\d+) \?place", q).group(1)
            asked = set(re.findall(r'"([^"]+)"', q))
            return [{"mb": mb, "place": U(p)} for mb, p in table[prop] if mb in asked]

        src = fakes.Sparql((r"wdt:P434", answer))
        got = oa.fetch_artist_places(src, ["m1", "m2", "m3", "m4", "m5"])
        self.assertEqual(got, {"m1": "Q5", "m2": "Q7", "m3": "Q3"})

    def test_artists_are_sent_in_batches_of_200_for_each_property(self):
        src = fakes.Sparql((r"wdt:P434", lambda q: []))
        oa.fetch_artist_places(src, [f"id{i}" for i in range(450)])
        self.assertEqual(len(src.queries), 6)


class GenreArtists(unittest.TestCase):
    def test_dated_artists_of_each_genre_come_earliest_first_with_their_musicbrainz_ids(self):
        # nodes: 0,1 genres; 2,3,4 artists. Artist 4 has no year.
        nodes = [("year", "int16", np.array([0, 0, 1990, 1965, -32768]), "")]
        edges = [("pairs", "uint32", np.array([[0, 2], [0, 3], [0, 4], [1, 2], [0, 1]]), ""),
                 ("type", "uint8", np.array([7, 7, 7, 7, 0]), "")]
        nb, ncols = binfile.pack(nodes)
        eb, ecols = binfile.pack(edges)
        manifest = {"files": [{"name": "nodes.bin", "columns": ncols}, {"name": "edges.bin", "columns": ecols}],
                    "edgeTypes": [{"index": 0, "name": "subclass"}, {"index": 7, "name": "artist_genre"}]}
        labels = {"mbids": [None, None, "mb-a", "mb-b", "mb-c"]}
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "nodes.bin").write_bytes(nb)
            (Path(tmp) / "edges.bin").write_bytes(eb)
            got = oa.genre_artists(Path(tmp), manifest, labels)
        self.assertEqual(got, {0: [(1965, "mb-b"), (1990, "mb-a")], 1: [(1990, "mb-a")]})


class Cities(unittest.TestCase):
    def test_a_city_for_each_genre_that_has_agreement_and_the_reason_for_the_rest(self):
        places_of = {"a1": "Q12439", "a2": "Q1", "a3": "Q2", "b1": "Q84", "b2": "Q84", "b3": "Q84"}
        coords = {q: w for q, w in WHERE.items()}

        def artist_places(q):
            asked = set(re.findall(r'"([^"]+)"', q))
            prop = re.search(r"\?a wdt:(P\d+) \?place", q).group(1)
            return [{"mb": m, "place": U(p)} for m, p in places_of.items() if m in asked and prop == "P740"]

        def located(q):
            return [{"p": U(i), "label": w["label"], "coord": f"Point({w['lon']} {w['lat']})",
                     "country": U(w["country"]), "pop": str(w["population"])} for i, w in coords.items() if i in fakes.values(q)]

        wd = fakes.Sparql((r"wdt:P434", artist_places), (r"wdt:P625", located),
                          (r"P279\*", lambda q: [{"p": U(i)} for i, w in coords.items()
                                                 if w["city"] and i in fakes.values(q)]))
        by_genre = {"Q100": [(1980, "a1"), (1981, "a2"), (1982, "a3")],
                    "Q200": [(1960, "b1"), (1961, "b2"), (1962, "b3")],
                    "Q300": [(1999, "a1")]}
        got, stats = oa.cities(wd, by_genre, {"Q200": {"Q30"}})
        self.assertEqual(set(got), {"Q100"})
        self.assertEqual((got["Q100"]["via"], got["Q100"]["label"]), (3, "Detroit"))
        self.assertEqual(stats, {"ok": 1, "too_few_artists": 1, "no_agreement": 0, "tie": 0, "other_country": 1})


if __name__ == "__main__":
    unittest.main()
