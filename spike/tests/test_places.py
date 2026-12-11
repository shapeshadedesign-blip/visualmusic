import unittest

from pipeline import places

from tests import fakes

U = fakes.uri


def wikidata(located, cities, titles=()):
    return fakes.Sparql(
        (r"wdt:P625", lambda q: [r for r in located if r["p"].removeprefix(fakes.ENT) in fakes.values(q)]),
        (r"P279\*", lambda q: [{"p": U(p)} for p in cities if p in fakes.values(q)]),
        (r"schema:about \?g", lambda q: [r for r in titles if r["g"].removeprefix(fakes.ENT) in fakes.values(q)]))


def located(qid, label, coord, country=None, pop=None):
    r = {"p": U(qid), "coord": coord}
    if pop:
        r["pop"] = pop
    if label is not None:
        r["label"] = label
    if country:
        r["country"] = U(country)
    return r


class Distance(unittest.TestCase):
    def test_detroit_to_chicago_is_about_380_km(self):
        self.assertAlmostEqual(places.distance_km((42.33, -83.05), (41.88, -87.63)), 382, delta=5)

    def test_same_point_is_zero_and_the_antimeridian_is_crossed_the_short_way(self):
        self.assertEqual(places.distance_km((10, 20), (10, 20)), 0)
        self.assertLess(places.distance_km((0, 179.9), (0, -179.9)), 30)


class Places(unittest.TestCase):
    def test_label_coordinate_country_and_city_flag_come_back(self):
        src = wikidata([located("Q12439", "Detroit", "Point(-83.05 42.33)", "Q30", "639111"),
                        located("Q12439", "Detroit", "Point(-83.05 42.33)", "Q30", "713777"),
                        located("Q1166", "Michigan", "Point(-84.5 44.3)", "Q30")], cities=["Q12439"])
        got = places.places(src, ["Q12439", "Q1166"])
        self.assertEqual(got["Q12439"], {"label": "Detroit", "lat": 42.33, "lon": -83.05, "city": True,
                                         "country": "Q30", "population": 713777})
        self.assertFalse(got["Q1166"]["city"])
        self.assertEqual(got["Q1166"]["population"], 0)

    def test_items_without_a_label_or_a_usable_coordinate_are_left_out(self):
        src = wikidata([located("Q1", None, "Point(1 1)"), located("Q2", "Nowhere", "Point(1 95)"),
                        located("Q3", "Fine", "Point(1 1)")], cities=[])
        self.assertEqual(set(places.places(src, ["Q1", "Q2", "Q3"])), {"Q3"})
        self.assertIsNone(places.places(src, ["Q3"])["Q3"]["country"])

    def test_an_item_with_several_coordinates_gets_the_same_one_whatever_the_row_order(self):
        rows = [located("Q1", "Twin", "Point(5 5)", "Q2"), located("Q1", "Twin", "Point(3 3)", "Q2")]
        a = places.places(wikidata(rows, []), ["Q1"])
        b = places.places(wikidata(rows[::-1], []), ["Q1"])
        self.assertEqual(a, b)
        self.assertEqual(a["Q1"]["lon"], 3)

    def test_large_inputs_are_sent_in_batches(self):
        qids = [f"Q{i}" for i in range(1, 451)]
        src = wikidata([located(q, "X", "Point(1 1)") for q in qids], [])
        self.assertEqual(len(places.places(src, qids)), 450)
        self.assertEqual(len(src.queries), 6)  # three batches, each asked for coordinates and types


class GenreTitles(unittest.TestCase):
    def test_title_of_each_genre_with_an_english_article(self):
        src = wikidata([], [], titles=[{"g": U("Q1"), "title": "Detroit techno"}])
        self.assertEqual(places.genre_titles(src, ["Q1", "Q2"]), {"Q1": "Detroit techno"})


if __name__ == "__main__":
    unittest.main()
