import unittest

from pipeline import dates


class FromText(unittest.TestCase):
    def test_plain_year_is_year_precision(self):
        self.assertEqual(dates.from_text("1997"), (1997, "year"))

    def test_float_value_is_decade_precision(self):
        self.assertEqual(dates.from_text("1990.0"), (1990, "decade"))

    def test_negative_float_is_folded_to_positive_decade(self):
        self.assertEqual(dates.from_text("-1960.0"), (1960, "decade"))

    def test_bare_century_number(self):
        self.assertEqual(dates.from_text("20"), (1950, "century"))

    def test_late_century_with_place_text(self):
        self.assertEqual(dates.from_text("Late 19th century, Paris, France"), (1885, "century"))

    def test_written_out_century(self):
        self.assertEqual(dates.from_text("Early twentieth century"), (1915, "century"))

    def test_decade_in_prose(self):
        self.assertEqual(dates.from_text("mid-1960s, São Paulo"), (1960, "decade"))

    def test_place_only_text_has_no_date(self):
        self.assertIsNone(dates.from_text("Brazilian colonial period, região de São Paulo"))

    def test_empty_text_has_no_date(self):
        self.assertIsNone(dates.from_text(""))

    def test_number_outside_plausible_range_has_no_date(self):
        self.assertIsNone(dates.from_text("3"))


class FromWikidataTime(unittest.TestCase):
    def test_year_precision(self):
        self.assertEqual(dates.from_wikidata_time("1960-01-01T00:00:00Z", "9"), (1960, "year"))

    def test_negative_year(self):
        self.assertEqual(dates.from_wikidata_time("-0500-01-01T00:00:00Z", "9"), (-500, "year"))

    def test_millennium_precision_is_rejected(self):
        self.assertIsNone(dates.from_wikidata_time("1001-01-01T00:00:00Z", "6"))

    def test_unknown_value_placeholder_is_rejected(self):
        self.assertIsNone(dates.from_wikidata_time("http://www.wikidata.org/.well-known/genid/x", "9"))


class Best(unittest.TestCase):
    def test_finer_precision_beats_earlier_year(self):
        self.assertEqual(dates.best([(1850, "century"), (1960, "year")]), (1960, "year"))

    def test_empty_gives_none(self):
        self.assertIsNone(dates.best([]))


if __name__ == "__main__":
    unittest.main()
