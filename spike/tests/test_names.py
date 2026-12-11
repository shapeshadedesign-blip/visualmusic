import json
import unittest
from pathlib import Path

from pipeline.webexport.names import normalise_name

FIXTURE = Path(__file__).parent / "fixtures" / "normalize_cases.json"


class NormaliseName(unittest.TestCase):
    """The expected keys were written by the app's normaliseName (app/scripts/normalize-crosscheck.mjs
    --write) and are asserted on the TypeScript side by the same script without --write."""

    def test_python_port_gives_the_keys_the_app_gives_for_every_fixture_case(self):
        cases = json.loads(FIXTURE.read_text())
        self.assertGreater(len(cases), 100)
        wrong = [(raw, key, normalise_name(raw)) for raw, key in cases if normalise_name(raw) != key]
        self.assertEqual(wrong, [], "Python and TypeScript normalisation differ")

    def test_fixture_covers_the_tricky_classes(self):
        raws = {raw for raw, _ in json.loads(FIXTURE.read_text())}
        for needed in ("Björk", "Bjørk", "The The", "P!nk", "Run-D.M.C.", "!!!", "   ", "Fela Kuti",
                       "Fela​Kuti", "宇多田ヒカル", "İstanbul", "Simon & Garfunkel"):
            self.assertIn(needed, raws)

    def test_the_cases_the_alias_work_depends_on(self):
        self.assertEqual(normalise_name("P!nk"), "p nk")
        self.assertEqual(normalise_name("Pink"), "pink")
        self.assertEqual(normalise_name("Art Blakey & The Jazz Messengers"), "art blakey and the jazz messengers")
        self.assertEqual(normalise_name("Henryk Gorecki"), normalise_name("Henryk Górecki"))
