import unittest

from pipeline import infobox


def lead(origins: str, rest: str = "| stylistic_origins = [[Funk]]") -> str:
    return ("Intro text.\n{{Infobox music genre\n| name = Test\n"
            f"| cultural_origins = {origins}\n{rest}\n| instruments = [[Synthesizer]]\n}}\n'''Test''' is a genre.")


class CulturalOriginLinks(unittest.TestCase):
    def test_places_are_listed_in_reading_order_and_only_the_field_is_read(self):
        text = lead("Mid-1980s, [[Detroit]], [[Michigan]], U.S.")
        self.assertEqual(infobox.cultural_origin_links(text), ["Detroit", "Michigan"])

    def test_piped_link_gives_its_target_not_its_label(self):
        self.assertEqual(infobox.cultural_origin_links(lead("[[Washington (state)|Washington]]")),
                         ["Washington (state)"])

    def test_section_anchor_and_underscores_and_first_letter_case_are_normalised(self):
        text = lead("[[new_orleans#History|here]]")
        self.assertEqual(infobox.cultural_origin_links(text), ["New orleans"])

    def test_field_spanning_lines_and_with_a_template_is_read_to_the_next_parameter(self):
        text = lead("{{circa|1950}}, [[Rio de Janeiro]],\n[[Brazil]]")
        self.assertEqual(infobox.cultural_origin_links(text), ["Rio de Janeiro", "Brazil"])

    def test_pipe_inside_a_link_or_template_does_not_end_the_field(self):
        text = lead("{{nowrap|[[Seoul|Seoul city]]}}, [[South Korea|Korea]]")
        self.assertEqual(infobox.cultural_origin_links(text), ["Seoul", "South Korea"])

    def test_comments_footnotes_and_file_links_are_ignored(self):
        text = lead("<!-- [[Paris]] --> [[Lyon]]<ref name=a>see [[Nice]]</ref><ref name=b />"
                    " [[File:Map.png|thumb]] [[Category:Music]]")
        self.assertEqual(infobox.cultural_origin_links(text), ["Lyon"])

    def test_repeated_link_is_listed_once_and_accents_survive(self):
        self.assertEqual(infobox.cultural_origin_links(lead("[[Zürich]], [[São Paulo]], [[Zürich]]")),
                         ["Zürich", "São Paulo"])

    def test_two_parameters_on_one_line_are_split(self):
        text = "{{Infobox music genre | cultural_origins = [[Lagos]] | stylistic_origins = [[Highlife]] }}"
        self.assertEqual(infobox.cultural_origin_links(text), ["Lagos"])

    def test_no_field_or_an_empty_one_has_no_links(self):
        self.assertEqual(infobox.cultural_origin_links("{{Infobox music genre | name = X }}"), [])
        self.assertEqual(infobox.cultural_origin_links(lead("")), [])
        self.assertEqual(infobox.cultural_origin_links(lead("Late 19th century, New Orleans, U.S.")), [])

    def test_the_field_name_may_use_a_space(self):
        self.assertEqual(infobox.cultural_origin_links("{{Infobox\n| cultural origins = [[Bristol]]\n}}"),
                         ["Bristol"])


if __name__ == "__main__":
    unittest.main()
