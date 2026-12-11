import tempfile
import unittest
from pathlib import Path
from unittest import mock

import duckdb
import numpy as np

from pipeline import build as graph_build, dump
from pipeline.webexport import aliases, bundle, families, pool, select


def parquet(directory: Path, name: str, columns: list[str], rows: list[tuple]) -> None:
    con = duckdb.connect()
    con.execute(f"CREATE TABLE t({', '.join(columns)})")
    con.executemany(f"INSERT INTO t VALUES ({', '.join('?' for _ in columns)})", rows)
    con.execute(f"COPY t TO '{directory / (name + '.parquet')}' (FORMAT parquet)")


class OccupationFilter(unittest.TestCase):
    def artists(self, **kw):
        return {k: dict(id=k, type="artist", mbid=k, **v) for k, v in kw.items()}

    def kept(self, artists, graph_ids=("g",)):
        edges = [{"type": "artist_genre", "from": "g", "to": a} for a in artists]
        return select.select_artists(artists, set(graph_ids), edges)

    def test_person_with_a_genre_but_no_musician_occupation_and_no_release_is_dropped(self):
        a = self.artists(poet={"musician": True, "mb_artist_type": 1},
                         singer={"musician": True, "mb_artist_type": 1, "occupation_musician": True})
        kept, report = self.kept(a)
        self.assertEqual(kept, {"singer"})
        self.assertEqual(report["dropped_genre_edge_but_not_a_musician"], 1)

    def test_person_with_a_genre_and_a_release_stays_even_without_the_occupation_flag(self):
        a = self.artists(actor={"musician": True, "mb_artist_type": 1, "first_release_year": 1983},
                         other={"musician": True, "mb_artist_type": 1, "occupation_musician": True})
        kept, _ = self.kept(a)
        self.assertEqual(kept, {"actor", "other"})

    def test_orchestra_and_group_with_a_genre_stay_without_an_occupation(self):
        a = self.artists(orchestra={"musician": True, "mb_artist_type": 5, "occupation_musician": None},
                         band={"musician": True, "mb_artist_type": 2, "occupation_musician": True},
                         choir={"musician": True, "mb_artist_type": 6, "occupation_musician": None})
        kept, _ = self.kept(a)
        self.assertEqual(kept, {"orchestra", "band", "choir"})

    def test_a_graph_that_does_not_record_occupations_keeps_the_old_rule(self):
        a = self.artists(poet={"musician": True, "mb_artist_type": 1})
        kept, _ = self.kept({k: {x: y for x, y in v.items() if x != "occupation_musician"} for k, v in a.items()})
        self.assertEqual(kept, {"poet"})


class ArtistFamily(unittest.TestCase):
    OTHER = 13

    def test_the_family_with_most_central_genres_wins_over_one_deep_tag(self):
        rock, metal = 9, 1
        votes = [(rock, families.genre_weight(2500)), (rock, families.genre_weight(1000)),
                 (rock, families.genre_weight(800)), (metal, families.genre_weight(120))]
        self.assertEqual(families.artist_family(votes, self.OTHER), rock)

    def test_a_tie_goes_to_the_earlier_listed_family(self):
        self.assertEqual(families.artist_family([(10, 1.0), (4, 1.0)], self.OTHER), 4)

    def test_other_only_wins_when_nothing_has_a_real_family(self):
        self.assertEqual(families.artist_family([(self.OTHER, 9.0), (7, 0.1)], self.OTHER), 7)
        self.assertEqual(families.artist_family([(self.OTHER, 1.0)], self.OTHER), self.OTHER)

    def test_no_genres_means_no_family(self):
        self.assertIsNone(families.artist_family([], self.OTHER))

    def test_weight_grows_with_centrality_but_sublinearly(self):
        self.assertLess(families.genre_weight(10), families.genre_weight(1000))
        self.assertLess(families.genre_weight(1000), 100 * families.genre_weight(10))


def tiny_graph():
    genres = {"rock": "rock music", "pop_rock": "pop rock", "hard": "hard rock", "metal": "heavy metal music",
              "trad": "traditional heavy metal", "pop": "pop music", "glam": "glam rock"}
    nodes = [{"id": f"g:{k}", "type": "genre", "label": v, "sources": ["wikidata"]} for k, v in genres.items()]
    edge = lambda t, a, b: {"type": t, "from": f"g:{a}", "to": f"g:{b}", "sources": ["wikidata"]}
    edges = [edge("subclass", "rock", "pop_rock"), edge("subclass", "rock", "hard"), edge("subclass", "rock", "glam"),
             edge("subclass", "metal", "trad"), edge("subclass", "pop", "pop_rock"),
             edge("stylistic_origin", "rock", "metal")]

    def artist(key, genre_keys, **kw):
        nodes.append({"id": f"a:{key}", "type": "artist", "mbid": key, "label": key, "sources": ["wikidata"],
                      "musician": True, "occupation_musician": True, "sitelinks": 50, **kw})
        edges.extend({"type": "artist_genre", "from": f"g:{g}", "to": f"a:{key}", "sources": ["wikidata"]}
                     for g in genre_keys)
    artist("queen", ["rock", "pop_rock", "hard", "glam", "metal", "trad"])
    artist("metalhead", ["metal", "trad"])
    artist("nogenre", [], first_release_year=1990)
    return {"nodes": nodes, "edges": edges}


class BundleArtists(unittest.TestCase):
    def build(self, **kw):
        return bundle.build(tiny_graph(), {}, iterations=20, **kw)

    def family_of(self, b, artist_id):
        return b.family_names[int(b.cols["family"][b.ids.index(artist_id)])]

    def test_a_mostly_rock_artist_is_rock_not_the_family_of_its_deepest_genre(self):
        b = self.build()
        self.assertEqual(self.family_of(b, "a:queen"), "Rock and punk")
        self.assertEqual(self.family_of(b, "a:metalhead"), "Metal")

    def test_the_primary_genre_lies_inside_the_winning_family(self):
        b = self.build()
        k = b.ids.index("a:queen")
        anchor = int(b.cols["anchor"][k])
        self.assertEqual(b.cols["family"][anchor], b.cols["family"][k])

    def test_artist_without_a_genre_or_neighbour_is_other_and_has_no_anchor(self):
        b = self.build()
        k = b.ids.index("a:nogenre") if "a:nogenre" in b.ids else None
        self.assertIsNone(k)  # no genre edge and no influence edge: not in the bundle

    def test_copying_the_previous_layout_keeps_every_genre_where_it_was(self):
        first = self.build()
        previous = {first.ids[i]: (float(first.cols["x"][i]), float(first.cols["y"][i])) for i in range(first.n_genres)}
        again = self.build(previous=previous)
        self.assertTrue(again.report["genre_cloud"]["copied_from_previous_bundle"])
        for g, (x, y) in previous.items():
            k = again.ids.index(g)
            self.assertEqual((float(again.cols["x"][k]), float(again.cols["y"][k])), (x, y))

    def test_artists_are_placed_near_their_primary_genre(self):
        b = self.build()
        for a in ("a:queen", "a:metalhead"):
            k = b.ids.index(a)
            g = int(b.cols["anchor"][k])
            d = np.hypot(b.cols["x"][k] - b.cols["x"][g], b.cols["y"][k] - b.cols["y"][g])
            self.assertLess(d, 60)


class SeveralMusicBrainzIds(unittest.TestCase):
    def test_the_musicbrainz_id_with_most_release_groups_is_the_artist(self):
        act = {"a": {"release_groups": 3}, "b": {"release_groups": 40}, "c": {}}
        self.assertEqual(graph_build.pick_mbid({"a", "b", "c"}, act), "b")

    def test_ties_and_unknown_ids_go_by_sorted_id(self):
        self.assertEqual(graph_build.pick_mbid({"z", "m"}, {}), "m")

    def wd(self, attrs):
        W = "http://www.wikidata.org/entity/"
        return {"notable": [{"a": W + q, "m": "mb1", "s": str(s)} for q, s in
                            (("Q25820", 91), ("Q633", 80))],
                "artist_edges": [],
                "artist_attrs": [{"a": W + q, "kind": k, "v": v} for q, k, v in attrs]}

    def test_two_items_sharing_an_id_take_name_and_flags_from_the_one_with_music_evidence(self):
        g = graph_build.Graph()
        g.by_qid["Q83270"] = "genre:wd:Q83270"
        g.add_node("genre:wd:Q83270", "genre", "wikidata", label="rock music")
        wd = self.wd([("Q25820", "label", "Thomas Young"), ("Q633", "label", "Neil Young"),
                      ("Q633", "genre", "http://www.wikidata.org/entity/Q83270"), ("Q633", "musician", "occupation")])
        facts: dict = {}
        graph_build.add_artists(g, wd, facts, {})
        node = g.nodes["artist:mb:mb1"]
        self.assertEqual((node["label"], node["qid"]), ("Neil Young", "Q633"))
        self.assertTrue(node["occupation_musician"])
        self.assertEqual(facts["artist_universe"]["items_collapsed_into_another"], 1)


class LabelFixes(unittest.TestCase):
    def test_a_listed_wikidata_label_typo_is_replaced_and_other_labels_are_untouched(self):
        W = "http://www.wikidata.org/entity/"
        wd = {"notable": [{"a": W + "Q29564107", "m": "mb1", "s": "127"}, {"a": W + "Q1", "m": "mb2", "s": "50"}],
              "artist_edges": [],
              "artist_attrs": [{"a": W + "Q29564107", "kind": "label", "v": "Billie Eillish"},
                               {"a": W + "Q1", "kind": "label", "v": "Pink"}]}
        g = graph_build.Graph()
        graph_build.add_artists(g, wd, {}, {})
        self.assertEqual(g.nodes["artist:mb:mb1"]["label"], "Billie Eilish")
        self.assertEqual(g.nodes["artist:mb:mb2"]["label"], "Pink")


class Aliases(unittest.TestCase):
    def test_alias_equal_to_another_artists_primary_name_is_dropped(self):
        table, rep = aliases.resolve({10: "Nirvana", 11: "Nirvana UK Band"}, [(11, "Nirvana", "wikidata")])
        self.assertEqual(table, {})
        self.assertEqual(rep["dropped_collides_with_other_primary"], 1)

    def test_alias_claimed_by_two_artists_is_dropped_for_both(self):
        table, rep = aliases.resolve({1: "A", 2: "B"}, [(1, "Pink", "wikidata"), (2, "pink", "musicbrainz")])
        self.assertEqual(table, {})
        self.assertEqual(rep["dropped_claimed_by_several_artists"], 1)

    def test_alias_that_normalises_to_the_artists_own_primary_key_is_not_stored(self):
        table, rep = aliases.resolve({1: "The Beatles"}, [(1, "Beatles", "wikidata"), (1, "THE BEATLES", "musicbrainz")])
        self.assertEqual(table, {})
        self.assertEqual(rep["dropped_same_as_primary"], 2)

    def test_resolves_the_spelling_cases_to_one_node_each(self):
        primary = {1: "Tupac Shakur", 2: "P!nk", 3: "Jorge Ben", 4: "Henryk Mikolaj Górecki", 5: "Art Blakey"}
        found = [(1, "2Pac", "wikidata"), (2, "Pink", "wikidata"), (3, "Jorge Ben Jor", "wikidata"),
                 (4, "Henryk Gorecki", "wikidata"), (5, "Art Blakey & The Jazz Messengers", "leader")]
        table, _ = aliases.resolve(primary, found)
        self.assertEqual(table, {"2pac": 1, "pink": 2, "jorge ben jor": 3, "henryk gorecki": 4,
                                 "art blakey and the jazz messengers": 5})

    def test_too_short_aliases_and_duplicates_are_dropped(self):
        table, rep = aliases.resolve({1: "Alpha"}, [(1, "X", "wikidata"), (1, "Alfa", "wikidata"), (1, "ALFA", "musicbrainz")])
        self.assertEqual(table, {"alfa": 1})
        self.assertEqual(rep["dropped_too_short"], 1)
        self.assertEqual(rep["dropped_duplicate"], 1)

    def test_an_artist_keeps_at_most_the_limit_strongest_aliases(self):
        found = [(1, f"Wiki {i}", "wikidata") for i in range(6)] + [(1, f"Credit {i}", "musicbrainz") for i in range(6)]
        table, rep = aliases.resolve({1: "Alpha"}, found)
        self.assertEqual(len(table), aliases.MAX_PER_ARTIST)
        self.assertEqual(sum(k.startswith("wiki") for k in table), 6)
        self.assertEqual(rep["dropped_over_per_artist_limit"], 4)

    def test_billing_strings_are_recognised(self):
        for name in ("Herbie Hancock, John Legend & P!nk", "Artist feat. Other", "A x B", "A / B", "A and B"):
            self.assertTrue(aliases.is_billing(name), name)
        for name in ("Jorge Benjor", "Tupac Shakur", "Alexander Hamilton Jr.", "Pink Martini"):
            self.assertFalse(aliases.is_billing(name), name)

    def test_document_is_sorted_columnar_and_aligned(self):
        doc = aliases.document({"b": 7, "a": 3}, {"key": "k", "sha256": {}}, {})
        self.assertEqual((doc["keys"], doc["nodes"], doc["count"]), (["a", "b"], [3, 7], 2))


class AliasSources(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        parquet(d, "artist", ["id INTEGER", "gid VARCHAR", "name VARCHAR"], [(1, "m1", "Jorge Ben"), (2, "m2", "Other")])
        parquet(d, "artist_credit_name", ["artist_credit INTEGER", "artist INTEGER", "name VARCHAR"],
                [(10, 1, "Jorge Ben"), (11, 1, "Jorge Benjor"), (12, 1, "Jorge Benjor"), (13, 1, "Jorge Ben & Toquinho"),
                 (14, 1, "Jorge Ben & Toquinho"), (15, 1, "Typo Once"), (16, 2, "Other Name"), (17, 2, "Other Name")])
        parquet(d, "artist_activity", ["gid VARCHAR", "name VARCHAR", "release_groups BIGINT"],
                [("L1", "Art Blakey & The Jazz Messengers", 162), ("L2", "Art Blakey & The Jazz Messengers (cover)", 1),
                 ("L3", "Smith & Wesson", 40), ("L4", "Bob Marley and the Wailers", 90)])
        self.patch = mock.patch.object(dump, "PARQUET", d)
        self.patch.start()
        self.addCleanup(self.patch.stop)
        self.addCleanup(self.tmp.cleanup)

    def test_credited_names_need_two_credits_and_must_not_bill_several_artists(self):
        nodes = {5: {"mbid": "m1", "label": "Jorge Ben", "mb_name": "Jorge Ben Jor"}}
        got = {(a, src) for _, a, src in aliases.musicbrainz_aliases(nodes, {})}
        self.assertEqual(got, {("Jorge Ben Jor", "musicbrainz"), ("Jorge Benjor", "credit")})

    def test_a_credit_that_is_only_a_surname_is_not_an_alias_of_a_longer_name(self):
        parquet(Path(self.tmp.name), "artist_credit_name", ["artist_credit INTEGER", "artist INTEGER", "name VARCHAR"],
                [(10, 1, "Ben"), (11, 1, "Ben"), (12, 1, "Jorge Benjor"), (13, 1, "Jorge Benjor"),
                 (14, 1, "Jorge Ben (d)"), (15, 1, "Jorge Ben (d)"), (16, 1, "Jorge of Band"), (17, 1, "Jorge of Band")])
        got = {a for _, a, _ in aliases.musicbrainz_aliases({5: {"mbid": "m1", "label": "Jorge Ben"}}, {})}
        self.assertEqual(got, {"Jorge Benjor"})

    def test_a_single_word_credit_stays_when_the_label_is_a_single_word(self):
        parquet(Path(self.tmp.name), "artist_credit_name", ["artist_credit INTEGER", "artist INTEGER", "name VARCHAR"],
                [(16, 2, "Otherside"), (17, 2, "Otherside")])
        got = {a for _, a, _ in aliases.musicbrainz_aliases({5: {"mbid": "m2", "label": "Other"}}, {})}
        self.assertEqual(got, {"Otherside"})

    def test_names_of_the_other_musicbrainz_ids_of_an_item_are_aliases(self):
        nodes = {5: {"mbid": "m1", "mbid_alt": ["m9"]}}
        got = {a for _, a, _ in aliases.musicbrainz_aliases(nodes, {"m9": {"name": "Ben Jor"}})}
        self.assertIn("Ben Jor", got)

    def test_a_band_named_after_its_leader_resolves_to_the_leader_only_when_the_leader_is_unique_and_the_band_real(self):
        got = aliases.leader_aliases({"art blakey": 7, "bob marley": 8})
        self.assertEqual(sorted(got), [(7, "Art Blakey & The Jazz Messengers", "leader"),
                                       (8, "Bob Marley and the Wailers", "leader")])


class ExtraArtists(unittest.TestCase):
    W = "http://www.wikidata.org/entity/"
    GRAPH = {"nodes": [{"id": "genre:wd:Q1", "type": "genre", "qid": "Q1", "label": "rock music"},
                       {"id": "artist:mb:known", "type": "artist", "qid": "Q9", "mbid": "known"}], "edges": []}

    def rows(self, *items):
        return [{"a": self.W + q, "m": m, "s": str(s), "g": self.W + g} for q, m, s, g in items]

    def test_candidates_need_a_release_group_a_real_name_and_a_genre_of_the_graph(self):
        rows = self.rows(("Q10", "m10", 5, "Q1"), ("Q11", "m11", 6, "Q1"), ("Q12", "m12", 7, "Q1"),
                         ("Q13", "m13", 8, "Q404"), ("Q9", "known", 9, "Q1"), ("Q14", "m14", 9, "Q1"))
        act = {"m10": {"name": "Real Band", "type": 2, "release_groups": 12, "begin": 1999, "end": None, "first_release": 2001},
               "m11": {"name": "No Records", "type": 1, "release_groups": 0},
               "m12": {"name": "Various Artists", "type": 3, "release_groups": 900},
               "m13": {"name": "Odd Genre", "type": 2, "release_groups": 4},
               "m14": {"name": "Fictional", "type": 4, "release_groups": 4}}
        nodes, edges, rep = pool.candidates(rows, self.GRAPH, act)
        self.assertEqual([n["label"] for n in nodes], ["Real Band"])
        self.assertEqual(nodes[0]["label_source"], "musicbrainz")
        self.assertEqual([(e["from"], e["to"]) for e in edges], [("genre:wd:Q1", "artist:mb:m10")])
        self.assertEqual((rep["already_in_graph"], rep["no_release_group"], rep["placeholder_or_character"],
                          rep["no_genre_in_graph"]), (1, 1, 2, 1))

    def test_two_wikidata_genres_that_share_a_graph_node_give_one_edge(self):
        graph = {**self.GRAPH, "nodes": [*self.GRAPH["nodes"], {"id": "genre:wd:Q1", "type": "genre", "qid": "Q2"}]}
        rows = self.rows(("Q10", "m10", 5, "Q1"), ("Q10", "m10", 5, "Q2"))
        act = {"m10": {"name": "Real Band", "type": 2, "release_groups": 12}}
        _, edges, _ = pool.candidates(rows, graph, act)
        self.assertEqual(len(edges), 1)

    def test_two_items_with_one_musicbrainz_id_become_one_artist_with_both_genres(self):
        graph = {**self.GRAPH, "nodes": [*self.GRAPH["nodes"], {"id": "genre:wd:Q3", "type": "genre", "qid": "Q3"}]}
        rows = self.rows(("Q10", "m10", 8, "Q1"), ("Q11", "m10", 1, "Q1"), ("Q11", "m10", 1, "Q3"))
        act = {"m10": {"name": "Real Band", "type": 2, "release_groups": 12}}
        nodes, edges, _ = pool.candidates(rows, graph, act)
        self.assertEqual([(n["qid"], n["sitelinks"]) for n in nodes], [("Q10", 8)])
        self.assertEqual(sorted(e["from"] for e in edges), ["genre:wd:Q1", "genre:wd:Q3"])

    def test_an_item_with_two_musicbrainz_ids_takes_the_one_with_the_larger_discography(self):
        rows = self.rows(("Q10", "ma", 5, "Q1"), ("Q10", "mb", 5, "Q1"))
        act = {"ma": {"name": "Alias Entry", "type": 1, "release_groups": 1},
               "mb": {"name": "The Artist", "type": 1, "release_groups": 30}}
        nodes, _, _ = pool.candidates(rows, self.GRAPH, act)
        self.assertEqual((nodes[0]["mbid"], nodes[0]["mbid_alt"]), ("mb", ["ma"]))

    def test_admission_keeps_the_most_notable_and_their_edges_only(self):
        nodes = [{"id": f"artist:mb:{k}", "mbid": k, "sitelinks": s} for k, s in (("a", 5), ("b", 9), ("c", 5))]
        edges = [{"to": n["id"], "from": "g"} for n in nodes]
        act = {"a": {"release_groups": 2}, "b": {"release_groups": 2}, "c": {"release_groups": 80}}
        top, kept = pool.admit(nodes, edges, act, 2)
        self.assertEqual([n["mbid"] for n in top], ["c", "b"])  # most notable first
        self.assertEqual({e["to"] for e in kept}, {"artist:mb:b", "artist:mb:c"})

    def test_merge_leaves_the_input_graph_alone(self):
        merged = pool.merge(self.GRAPH, [{"id": "x"}], [{"to": "x"}])
        self.assertEqual((len(self.GRAPH["nodes"]), len(merged["nodes"])), (2, 3))
        self.assertEqual(len(self.GRAPH["edges"]), 0)


if __name__ == "__main__":
    unittest.main()
