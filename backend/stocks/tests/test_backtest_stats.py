import numpy as np
from django.test import SimpleTestCase

from stocks import backtest_stats as bs


class SpreadTests(SimpleTestCase):
    def test_spread_unweighted_and_weighted(self):
        values = np.arange(1, 101, dtype=float)
        s = bs.spread(values)
        self.assertEqual(set(s), {"p10", "p25", "median", "p75", "p90", "min", "max"})
        self.assertAlmostEqual(s["p10"], 10, delta=1)
        self.assertAlmostEqual(s["median"], 50, delta=1)
        self.assertEqual(s["min"], 1)
        self.assertEqual(s["max"], 100)
        weights = np.zeros(100)
        weights[-1] = 1.0
        self.assertEqual(bs.spread(values, weights)["median"], 100)
        empty = bs.spread(np.array([]))
        self.assertEqual(set(empty), {"p10", "p25", "median", "p75", "p90", "min", "max"})
        self.assertTrue(all(v is None for v in empty.values()))


class EdgeIntervalTests(SimpleTestCase):
    def _returns(self):
        return np.linspace(-0.05, 0.07, 60)

    def test_edge_interval_deterministic(self):
        r = self._returns()
        ids = np.arange(60) // 4
        self.assertEqual(bs.edge_interval(r, ids, 0.0), bs.edge_interval(r, ids, 0.0))

    def test_edge_interval_wider_when_cases_share_dates(self):
        r = self._returns()
        spread_lo, spread_hi = bs.edge_interval(r, np.arange(60), 0.0)
        conc_lo, conc_hi = bs.edge_interval(r, np.arange(60) // 20, 0.0)
        self.assertGreater(conc_hi - conc_lo, spread_hi - spread_lo)

    def test_edge_null_with_one_block(self):
        self.assertEqual(bs.edge_interval(self._returns(), np.zeros(60, dtype=int), 0.0), (None, None))
