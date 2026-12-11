import re
import unittest

from pipeline import origin_wiki, wikipedia

from tests import fakes

U = fakes.uri
DETROIT = {"label": "Detroit", "lat": 42.33, "lon": -83.05, "city": True, "country": "Q30"}
WINDSOR = {"label": "Windsor", "lat": 42.31, "lon": -83.04, "city": True, "country": "Q16"}
CHICAGO = {"label": "Chicago", "lat": 41.88, "lon": -87.63, "city": True, "country": "Q30"}
MICHIGAN = {"label": "Michigan", "lat": 44.3, "lon": -84.5, "city": False, "country": "Q30"}


def box(origins):
    return f"{{{{Infobox music genre\n| cultural_origins = {origins}\n| stylistic_origins = [[Funk]]\n}}}}"


class Lookup(unittest.TestCase):
    def test_redirects_and_title_normalisation_are_followed_and_the_answer_is_keyed_by_the_ask(self):
        wp = fakes.MediaWiki({"Hip-hop": ("Q8", "text")}, redirects={"Hip hop": "Hip-hop"})
        got = wikipedia.lookup(wp, ["Hip hop", "hip hop", "Hip-hop"], lead=True)
        self.assertEqual(got, {"Hip hop": {"qid": "Q8", "text": "text"},
                               "hip hop": {"qid": "Q8", "text": "text"},
                               "Hip-hop": {"qid": "Q8", "text": "text"}})

    def test_a_title_without_an_article_is_absent_and_a_page_without_an_item_has_none(self):
        wp = fakes.MediaWiki({"Lonely": (None, "x")})
        got = wikipedia.lookup(wp, ["Lonely", "Nope"])
        self.assertEqual(got, {"Lonely": {"qid": None, "text": None}})

    def test_titles_go_in_batches_of_fifty(self):
        titles = [f"T{i}" for i in range(120)]
        wp = fakes.MediaWiki({t: ("Q1", "x") for t in titles})
        self.assertEqual(len(wikipedia.lookup(wp, titles, lead=True)), 120)
        self.assertEqual(len(wp.requests), 3)
        self.assertTrue(all(r["rvsection"] == "0" for r in wp.requests))


class InfoboxLinks(unittest.TestCase):
    def test_genres_with_a_linked_cultural_origins_line_are_listed_with_their_links(self):
        wp = fakes.MediaWiki({"Techno": ("Q1", box("[[Detroit]], [[Michigan]]")),
                              "Folk": ("Q2", box("Ancient, unknown")),
                              "Bare": ("Q3", "no infobox")})
        got = origin_wiki.infobox_links(wp, {"Q1": "Techno", "Q2": "Folk", "Q3": "Bare", "Q4": "Gone"})
        self.assertEqual(got, {"Q1": ["Detroit", "Michigan"]})


class PickCity(unittest.TestCase):
    where = {"Q12439": DETROIT, "Q1166": MICHIGAN, "Q1297": CHICAGO, "Q16": WINDSOR}

    def test_first_city_in_the_line_wins_and_regions_are_skipped(self):
        city, why = origin_wiki.pick_city(["Q1166", "Q12439"], self.where)
        self.assertEqual((city["label"], why), ("Detroit", "ok"))

    def test_a_second_city_nearby_does_not_make_it_ambiguous(self):
        city, why = origin_wiki.pick_city(["Q12439", "Q16"], self.where)
        self.assertEqual((city["label"], why), ("Detroit", "ok"))

    def test_a_city_in_another_country_than_the_genre_comes_from_is_refused(self):
        self.assertEqual(origin_wiki.pick_city(["Q12439"], self.where, {"Q145"}), (None, "other_country"))
        self.assertEqual(origin_wiki.pick_city(["Q12439"], self.where, {"Q30"})[1], "ok")
        self.assertEqual(origin_wiki.pick_city(["Q12439"], self.where, set())[1], "ok")  # country unknown

    def test_cities_far_apart_are_ambiguous(self):
        self.assertEqual(origin_wiki.pick_city(["Q12439", "Q1297"], self.where), (None, "ambiguous"))

    def test_no_city_link_or_unknown_places_give_nothing(self):
        self.assertEqual(origin_wiki.pick_city(["Q1166"], self.where), (None, "no_city_link"))
        self.assertEqual(origin_wiki.pick_city(["Q999"], self.where), (None, "no_city_link"))
        self.assertEqual(origin_wiki.pick_city([], self.where), (None, "no_city_link"))


class ResolveTitles(unittest.TestCase):
    def test_exact_titles_come_from_wikidata_and_the_rest_from_wikipedia_redirects(self):
        def sitelinks(query):
            known = {"Detroit": "Q12439", "New York City": "Q60"}
            return [{"item": U(q), "title": t} for t, q in known.items() if f'"{t}"@en' in query]

        wd = fakes.Sparql((r"schema:about \?item", sitelinks))
        wp = fakes.MediaWiki({"New York City": ("Q60", "")}, redirects={"NYC": "New York City"})
        got = origin_wiki.resolve_titles(wd, wp, ["Detroit", "NYC", "Atlantis", "Detroit"])
        self.assertEqual(got, {"Detroit": "Q12439", "NYC": "Q60"})
        self.assertEqual(wp.requests[0]["titles"], "Atlantis|NYC")  # Detroit was never asked of Wikipedia

    def test_a_title_with_quotes_and_accents_is_sent_as_a_valid_literal(self):
        seen = []
        wd = fakes.Sparql((r"schema:about \?item", lambda q: seen.append(q) or []))
        origin_wiki.resolve_titles(wd, fakes.MediaWiki({}), ['Say "Hi"', "Zürich"])
        self.assertIn('"Say \\"Hi\\""@en', seen[0])
        self.assertIn('"Zürich"@en', seen[0])


class Cities(unittest.TestCase):
    def test_city_per_genre_and_a_count_of_what_became_of_the_rest(self):
        wp = fakes.MediaWiki({
            "Techno": ("Q1", box("[[Detroit]], [[Michigan]]")),
            "Chicago blues": ("Q2", box("[[Chicago]] and [[Detroit]]")),
            "Folk": ("Q3", box("[[Michigan]]")),
            "Plain": ("Q4", box("Somewhere"))})

        def sitelinks(q):
            known = {"Detroit": "Q12439", "Michigan": "Q1166", "Chicago": "Q1297"}
            return [{"item": U(i), "title": t} for t, i in known.items() if f'"{t}"@en' in q]

        wd = fakes.Sparql(
            (r"schema:about \?item", sitelinks),
            (r"wdt:P625", lambda q: [{"p": U(i), "label": p["label"], "country": U(p["country"]),
                                      "coord": f"Point({p['lon']} {p['lat']})"}
                                     for i, p in {"Q12439": DETROIT, "Q1166": MICHIGAN, "Q1297": CHICAGO}.items()
                                     if i in fakes.values(q)]),
            (r"P279\*", lambda q: [{"p": U(i)} for i in ("Q12439", "Q1297") if i in fakes.values(q)]))
        got, stats = origin_wiki.cities(wd, wp, {"Q1": "Techno", "Q2": "Chicago blues", "Q3": "Folk", "Q4": "Plain"},
                                     {"Q1": {"Q30"}})
        self.assertEqual(got, {"Q1": {"via": 2, "label": "Detroit", "lat": 42.33, "lon": -83.05}})
        self.assertEqual(stats, {"with_field": 3, "ok": 1, "no_city_link": 1, "ambiguous": 1,
                                 "other_country": 0})


if __name__ == "__main__":
    unittest.main()
