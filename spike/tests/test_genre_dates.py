import unittest

from pipeline import genre_dates as gd


def act(begin=None, first=None, kind=1):
    return {"begin": begin, "end": None, "type": kind, "first_release": first}


class CareerStart(unittest.TestCase):
    def test_person_birth_date_is_not_a_career_start(self):
        self.assertEqual(gd.career_start(act(begin=1947, first=1969)), (1969, "person_release"))

    def test_person_without_a_release_is_undated(self):
        self.assertEqual(gd.career_start(act(begin=1947)), (None, "none"))

    def test_person_release_before_age_ten_is_rejected(self):
        self.assertEqual(gd.career_start(act(begin=1960, first=1965)),
                         (None, "person_release_before_age_10"))

    def test_group_uses_the_earlier_of_formation_and_first_release(self):
        self.assertEqual(gd.career_start(act(begin=1960, first=1963, kind=2)), (1960, "group_both"))

    def test_group_release_long_before_formation_falls_back_to_formation(self):
        self.assertEqual(gd.career_start(act(begin=1990, first=1975, kind=2)),
                         (1990, "group_release_before_formation"))

    def test_release_before_first_recordings_is_ignored(self):
        self.assertEqual(gd.career_start(act(first=1850, kind=2)), (None, "none"))


class GenreDate(unittest.TestCase):
    def test_single_artist_gives_no_supported_date(self):
        self.assertEqual(gd.genre_date([1975]), (1975, None))

    def test_lone_early_outlier_is_skipped(self):
        self.assertEqual(gd.genre_date([1905, 1975, 1977, 1980]), (1905, 1975))

    def test_two_close_artists_support_the_earliest(self):
        self.assertEqual(gd.genre_date([1980, 1984]), (1980, 1980))

    def test_no_artists(self):
        self.assertEqual(gd.genre_date([]), (None, None))
