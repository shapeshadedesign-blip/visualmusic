import unittest
from collections import defaultdict

from pipeline.build import Graph, add_musicbrainz_relations
from pipeline.checks import check_musicbrainz_direction


def rel(kind, gid0, gid1):
    return {"type": kind, "gid0": gid0, "gid1": gid1, "name0": "", "name1": ""}


def graph():
    g = Graph()
    for gid, label in (("a", "punk rock"), ("b", "pop-punk"), ("c", "garage rock"),
                       ("d", "hardcore punk"), ("e", "grindcore"), ("f", "rock music")):
        node = g.add_node(f"genre:{gid}", "genre", "wikidata", label=label, mbid=gid)
        g.by_mbid[gid] = node["id"]
    return g


class Direction(unittest.TestCase):
    def test_subgenre_points_from_entity0_to_entity1(self):
        g = graph()
        add_musicbrainz_relations(g, [rel("subgenre", "a", "b")], {})
        self.assertIn(("subgenre", "genre:a", "genre:b"), g.edges)

    def test_influenced_by_points_from_entity1_to_entity0(self):
        g = graph()
        add_musicbrainz_relations(g, [rel("influenced by", "a", "c")], {})
        self.assertIn(("influence", "genre:c", "genre:a"), g.edges)

    def test_fusion_of_points_from_parent_to_fusion_genre(self):
        g = graph()
        add_musicbrainz_relations(g, [rel("fusion of", "e", "d")], {})
        self.assertIn(("fusion", "genre:d", "genre:e"), g.edges)

    def test_unresolved_endpoint_is_counted_not_added(self):
        g, facts = graph(), {}
        add_musicbrainz_relations(g, [rel("subgenre", "a", "zzz")], facts)
        self.assertEqual(facts["musicbrainz_relations"]["unresolved_by_type"], {"subgenre": 1})
        self.assertEqual(len(g.edges), 0)

    def test_edge_already_held_by_another_source_only_gains_provenance(self):
        g = graph()
        g.add_edge("subgenre", "genre:a", "genre:b", "dbpedia", "dbo:musicSubgenre")
        facts: dict = {}
        add_musicbrainz_relations(g, [rel("subgenre", "a", "b")], facts)
        self.assertEqual(g.edges[("subgenre", "genre:a", "genre:b")]["sources"], ["dbpedia", "musicbrainz"])
        self.assertEqual(facts["musicbrainz_relations"]["added_by_type"], {})


class KnownCases(unittest.TestCase):
    def test_reversed_relation_fails_the_check(self):
        g = graph()
        add_musicbrainz_relations(g, [rel("subgenre", "b", "a"), rel("influenced by", "c", "a"),
                                      rel("fusion of", "d", "e")], {})
        g.add_edge("subclass", "genre:f", "genre:a", "wikidata", "P279")
        with self.assertRaises(AssertionError):
            check_musicbrainz_direction(g.nodes, list(g.edges.values()))

    def test_correct_relations_pass_the_check(self):
        g = graph()
        add_musicbrainz_relations(g, [rel("subgenre", "a", "b"), rel("influenced by", "a", "c"),
                                      rel("fusion of", "e", "d")], {})
        g.add_edge("subclass", "genre:f", "genre:a", "wikidata", "P279")
        check_musicbrainz_direction(g.nodes, list(g.edges.values()))


if __name__ == "__main__":
    unittest.main()
