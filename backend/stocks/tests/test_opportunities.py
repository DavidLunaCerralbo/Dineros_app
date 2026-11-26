import json
from pathlib import Path

from django.test import SimpleTestCase

from stocks.opportunities import find_opportunities


def row(symbol, from_high=None, pe=None, ok=True):
    return {"symbol": symbol, "from_52w_high": from_high, "pe": pe, "ok": ok}


class OpportunityTests(SimpleTestCase):
    def test_flags_drop_from_high_at_or_beyond_threshold(self):
        out = find_opportunities([row("A", -0.25), row("B", -0.15), row("C", -0.10)], min_drop=0.15, max_pe=None)
        self.assertEqual([o["symbol"] for o in out], ["A", "B"])
        self.assertEqual(out[0]["reasons"], [{"kind": "drop", "value": -0.25}])

    def test_flags_low_positive_pe_only(self):
        out = find_opportunities([row("A", pe=9), row("B", pe=-4), row("C", pe=30), row("D")], min_drop=None, max_pe=12)
        self.assertEqual([o["symbol"] for o in out], ["A"])

    def test_rows_meeting_both_criteria_come_first(self):
        rows = [row("DROP", -0.40), row("BOTH", -0.20, pe=10), row("PE", -0.01, pe=8)]
        out = find_opportunities(rows, min_drop=0.15, max_pe=12)
        self.assertEqual([o["symbol"] for o in out], ["BOTH", "DROP", "PE"])
        self.assertEqual([r["kind"] for r in out[0]["reasons"]], ["drop", "pe"])

    def test_skips_rows_without_price_data(self):
        self.assertEqual(find_opportunities([row("A", -0.5, ok=False)], min_drop=0.1, max_pe=None), [])

    def test_pe_only_matches_sorted_by_lowest_pe(self):
        rows = [row("HI", -0.01, pe=14), row("LO", -0.05, pe=6)]
        out = find_opportunities(rows, min_drop=0.15, max_pe=15)
        self.assertEqual([o["symbol"] for o in out], ["LO", "HI"])
        rows = [row("HI", -0.05, pe=14), row("LO", -0.01, pe=6)]
        self.assertEqual([o["symbol"] for o in find_opportunities(rows, 0.15, 15)], ["LO", "HI"])

    def test_in_zone_exige_los_dos(self):
        rows = [row("BOTH", -0.20, pe=10), row("DROP", -0.40, pe=30), row("PE", -0.01, pe=8)]
        out = {o["symbol"]: o for o in find_opportunities(rows, min_drop=0.15, max_pe=12)}
        self.assertEqual(set(out), {"BOTH", "DROP", "PE"})
        self.assertTrue(out["BOTH"]["in_zone"])
        self.assertFalse(out["DROP"]["in_zone"])
        self.assertFalse(out["PE"]["in_zone"])

    def test_in_zone_con_un_solo_umbral(self):
        rows = [row("A", -0.25, pe=30), row("B", -0.05, pe=5)]
        out = find_opportunities(rows, min_drop=0.15, max_pe=None)
        self.assertEqual([o["symbol"] for o in out], ["A"])
        self.assertTrue(out[0]["in_zone"])
        self.assertEqual(find_opportunities(rows, min_drop=None, max_pe=None), [])

    def test_find_opportunities_keeps_spark(self):
        r = {**row("A", -0.25), "spark_3m": [1.0, 2.0]}
        out = find_opportunities([r], min_drop=0.15, max_pe=None)
        self.assertEqual(out[0]["spark_3m"], [1.0, 2.0])


ZONE_CASES = Path(__file__).parent / "fixtures" / "zone_cases.json"


class SharedZoneCasesTests(SimpleTestCase):
    """Los mismos casos los lee el cliente (ZoneMark.test.tsx): la regla de zona no puede divergir."""

    def test_casos_compartidos_con_el_cliente(self):
        cases = json.loads(ZONE_CASES.read_text())
        self.assertGreaterEqual(len(cases), 8)
        for case in cases:
            with self.subTest(case["name"]):
                fila = {**case["row"], "ok": True}
                out = find_opportunities([fila], case["min_drop"], case["max_pe"])
                if not case["reasons"]:
                    self.assertEqual(out, [])
                    self.assertFalse(case["in_zone"])
                    continue
                self.assertEqual(len(out), 1)
                self.assertEqual([r["kind"] for r in out[0]["reasons"]], case["reasons"])
                self.assertEqual(out[0]["in_zone"], case["in_zone"])
