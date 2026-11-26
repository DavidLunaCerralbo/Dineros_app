from types import SimpleNamespace

from django.test import SimpleTestCase

from stocks.backtest_verdict import _summary, annotate, holds, is_watched, verdict


class VerdictTests(SimpleTestCase):
    def test_verdict_thresholds(self):
        self.assertEqual(verdict(None), "untested")
        self.assertEqual(verdict({"n": 29, "distinct": True, "edge": 0.01}), "few")
        self.assertEqual(verdict({"n": 30, "distinct": True, "edge": 0.01}), "wins")
        self.assertEqual(verdict({"n": 30, "distinct": True, "edge": -0.01}), "loses")
        self.assertEqual(verdict({"n": 30, "distinct": False, "edge": 0.01}), "same")
        self.assertEqual(verdict({"n": 30, "distinct": True, "edge": 0}), "same")
        self.assertEqual(verdict({"n": 30, "distinct": True, "edge": None}), "same")

    def test_few_periods(self):
        self.assertEqual(verdict({"n": 40, "blocks": 9, "distinct": False, "edge": 0.01}), "few_periods")
        self.assertEqual(verdict({"n": 10, "blocks": 3, "distinct": False, "edge": 0.01}), "few")
        self.assertEqual(verdict({"n": 40, "blocks": 20, "distinct": True, "edge": 0.01}), "wins")

    def test_sin_blocks_regla_vieja(self):
        self.assertEqual(verdict({"n": 40, "distinct": True, "edge": 0.01}), "wins")
        self.assertEqual(verdict({"n": 40, "blocks": None, "distinct": True, "edge": 0.01}), "wins")

    def test_summary_lleva_blocks(self):
        row = {"days": 20, "n": 40, "blocks": 12, "edge": 0.01, "edge_low": 0.0, "edge_high": 0.02, "distinct": False}
        result = {"horizons": [row], "cases_total": 40, "start": "2020-01-01", "end": "2025-01-01"}
        self.assertEqual(_summary(result)["blocks"], 12)
        old = {**result, "horizons": [{k: v for k, v in row.items() if k != "blocks"}]}
        self.assertIsNone(_summary(old)["blocks"])

    def test_pocos_periodos_no_se_vigila(self):
        result = {
            "horizons": [{"days": 20, "n": 40, "blocks": 9, "edge": 0.01, "edge_low": 0.001,
                          "edge_high": 0.02, "distinct": False}],
            "cases_total": 40, "start": "2020-01-01", "end": "2025-01-01",
        }
        self.assertFalse(is_watched(SimpleNamespace(watched=None, result=result)))
        self.assertTrue(is_watched(SimpleNamespace(watched=True, result=result)))


def hrow(n=40, blocks=25, edge=0.01):
    return {"days": 20, "n": n, "blocks": blocks, "mean": 0.0, "random_mean": 0.0, "edge": edge,
            "edge_low": None, "edge_high": None, "distinct": False}


class HoldsTests(SimpleTestCase):
    def test_holds(self):
        fit = {"edge": 0.01}
        self.assertEqual(holds(None), "unknown")
        self.assertEqual(holds(fit), "unknown")
        self.assertEqual(holds({**fit, "holdout": None}), "unknown")
        self.assertEqual(holds({**fit, "holdout": hrow(n=29)}), "unknown")
        self.assertEqual(holds({"edge": 0, "holdout": hrow()}), "unknown")
        self.assertEqual(holds({"edge": None, "holdout": hrow()}), "unknown")
        self.assertEqual(holds({**fit, "holdout": hrow(edge=None)}), "unknown")
        self.assertEqual(holds({**fit, "holdout": hrow(n=30, blocks=5, edge=0.002)}), "yes")
        self.assertEqual(holds({"edge": -0.01, "holdout": hrow(edge=-0.002)}), "yes")
        self.assertEqual(holds({**fit, "holdout": hrow(edge=-0.002)}), "no")
        self.assertEqual(holds({**fit, "holdout": hrow(edge=0)}), "no")

    def test_summary_lleva_reservado(self):
        row = hrow(n=100, edge=0.02)
        result = {"horizons": [row], "cases_total": 100, "start": "2016-01-01", "end": "2026-01-01"}
        self.assertIsNone(_summary({**result, "holdout": None})["holdout"])
        self.assertIsNone(_summary(result)["holdout"])
        res_row = hrow(n=50, edge=-0.01)
        got = _summary({**result, "holdout": {"years": 3, "start": "a", "end": "b", "horizons": [res_row]}})
        self.assertEqual(got["holdout"], res_row)

    def test_vigilada_exige_que_se_mantenga(self):
        base = {"n": 100, "blocks": 30, "edge": 0.01, "distinct": True}
        saved = SimpleNamespace(watched=None, result=None)
        self.assertFalse(is_watched(saved, {**base, "holdout": hrow(edge=-0.01)}))
        self.assertTrue(is_watched(saved, {**base, "holdout": hrow(n=10)}))
        self.assertTrue(is_watched(saved, {**base, "holdout": hrow(edge=0.01)}))
        manual = SimpleNamespace(watched=True, result=None)
        self.assertTrue(is_watched(manual, {**base, "holdout": hrow(edge=-0.01)}))


def _row(days, n=40, blocks=25, edge=0.01, distinct=True):
    return {"days": days, "n": n, "blocks": blocks, "edge": edge, "edge_low": 0.0, "edge_high": 0.02, "distinct": distinct}


def _result():
    return {
        "horizons": [_row(5), _row(20, edge=-0.01), _row(60, n=10)],
        "holdout": {"years": 3, "start": "2023-01-01", "end": "2026-01-01",
                    "horizons": [_row(5, edge=0.002), _row(20, edge=0.002)]},
        "by_sector": [{"key": "tech", "name": "Tech", "symbols": 2, "horizons": [_row(5), _row(20, blocks=3)]}],
        "by_industry": [{"key": "chips", "name": "Chips", "symbols": 1, "horizons": [_row(5, distinct=False)]}],
        "cases_total": 90, "start": "2020-01-01", "end": "2026-01-01",
    }


class AnnotateTests(SimpleTestCase):
    def test_annotate_pone_verdict_en_cada_fila(self):
        out = annotate(_result())
        self.assertEqual([r["verdict"] for r in out["horizons"]], ["wins", "loses", "few"])
        self.assertEqual([r["verdict"] for r in out["holdout"]["horizons"]], ["wins", "wins"])
        self.assertEqual([r["verdict"] for r in out["by_sector"][0]["horizons"]], ["wins", "few_periods"])
        self.assertEqual([r["verdict"] for r in out["by_industry"][0]["horizons"]], ["same"])

    def test_annotate_holds_solo_en_el_montaje(self):
        out = annotate(_result())
        self.assertEqual([r["holds"] for r in out["horizons"]], ["yes", "no", "unknown"])
        self.assertTrue(all("holds" not in r for r in out["holdout"]["horizons"]))
        self.assertTrue(all("holds" not in r for r in out["by_sector"][0]["horizons"]))
        self.assertTrue(all("holds" not in r for r in out["by_industry"][0]["horizons"]))

    def test_annotate_min_cases_y_min_blocks(self):
        out = annotate(_result())
        self.assertEqual((out["min_cases"], out["min_blocks"]), (30, 20))

    def test_annotate_no_toca_el_original(self):
        original = _result()
        out = annotate(original)
        self.assertIsNot(out, original)
        self.assertEqual(original, _result())
        self.assertNotIn("verdict", original["horizons"][0])

    def test_annotate_resultado_sin_horizons(self):
        self.assertIsNone(annotate(None))
        self.assertEqual(annotate({"cases_total": 0}), {"cases_total": 0})
