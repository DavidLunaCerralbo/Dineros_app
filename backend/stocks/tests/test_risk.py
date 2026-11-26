import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import metrics, risk
from stocks.metrics import compute_price_metrics


def series(values, end="2026-11-03"):
    idx = pd.bdate_range(end=end, periods=len(values))
    return pd.Series(values, index=idx, dtype=float)


def from_returns(rets, start=100.0, end="2026-11-03"):
    return series(start * np.cumprod(1 + np.asarray(rets)), end=end)


class RiskSummaryTests(SimpleTestCase):
    def test_momentum_12_1(self):
        s = series(100 * 1.01 ** np.arange(300))
        r = risk.summary(s, None, None, None)
        self.assertAlmostEqual(r["momentum_12_1"], 1.01 ** 231 - 1, places=6)
        self.assertAlmostEqual(r["last_month"], 1.01 ** 21 - 1, places=6)

    def test_drawdown_and_days_below(self):
        s = series([50, 75, 100, 90, 60, 70, 80])
        r = risk.summary(s, None, None, None)
        self.assertAlmostEqual(r["max_drawdown"], -0.4)
        self.assertEqual(r["max_drawdown_date"], s.index[4].strftime("%Y-%m-%d"))
        self.assertAlmostEqual(r["drawdown"], -0.2)
        self.assertEqual(r["days_below_high"], 4)

    def test_dist_high_52w_and_ma200(self):
        vals = np.arange(1, 301, dtype=float)
        vals[-1] = 270
        s = series(vals)
        r = risk.summary(s, None, None, None)
        self.assertAlmostEqual(r["price"], 270)
        self.assertAlmostEqual(r["high_52w"], 299)
        self.assertAlmostEqual(r["dist_high_52w"], 270 / 299 - 1)
        self.assertAlmostEqual(r["ma200"], vals[-200:].mean())
        self.assertAlmostEqual(r["dist_ma200"], 270 / vals[-200:].mean() - 1)

    def test_volatility_level(self):
        rng = np.random.default_rng(0)
        noisy = rng.choice([-0.03, 0.03], size=200)
        calm = rng.choice([-0.001, 0.001], size=100)
        r = risk.summary(from_returns(np.concatenate([noisy, calm])), None, None, None)
        self.assertEqual(r["volatility_level"], "baja")
        self.assertLess(r["volatility_pct"], 0.33)
        r = risk.summary(from_returns(np.concatenate([calm, noisy])), None, None, None)
        self.assertEqual(r["volatility_level"], "alta")
        self.assertGreater(r["volatility_pct"], 0.66)

    def test_beta_of_scaled_bench(self):
        rng = np.random.default_rng(1)
        b_rets = rng.normal(0, 0.01, 300)
        bench = from_returns(b_rets, 1000.0)
        stock = from_returns(1.5 * b_rets, 50.0)
        r = risk.summary(stock, None, None, bench)
        self.assertAlmostEqual(r["beta"], 1.5, places=6)
        expected = (stock.iloc[-1] / stock.iloc[-253] - 1) - (bench.iloc[-1] / bench.iloc[-253] - 1)
        self.assertAlmostEqual(r["rel_strength_12m"], expected, places=9)

    def test_rel_volume(self):
        s = series(np.linspace(10, 11, 51))
        v = series([100] * 50 + [230])
        r = risk.summary(s, v, None, None)
        self.assertAlmostEqual(r["rel_volume"], 2.3)

    def test_mismo_maximo_que_metrics(self):
        values = list(np.linspace(40, 60, 300))
        values[-255] = 500.0
        s = series(values)
        r = risk.summary(s, None, None, None)
        self.assertEqual(r["high_52w"], metrics.high_52w(s))
        self.assertAlmostEqual(r["dist_high_52w"], compute_price_metrics(s)["from_52w_high"])

    def test_rel_volume_ultima_sesion_cero_da_none(self):
        s = series(np.linspace(10, 11, 51))
        self.assertIsNone(risk.summary(s, series([100] * 50 + [0]), None, None)["rel_volume"])

    def test_rel_volume_pocas_sesiones_previas(self):
        s = series(np.linspace(10, 11, 40))
        pocas = series([np.nan] * 21 + [100] * 19 + [230])
        self.assertIsNone(risk.summary(s, pocas, None, None)["rel_volume"])
        justas = series([np.nan] * 20 + [100] * 20 + [230])
        self.assertAlmostEqual(risk.summary(s, justas, None, None)["rel_volume"], 2.3)

    def test_zero_volume_gives_null_rel_volume(self):
        s = series(np.linspace(10, 11, 60))
        self.assertIsNone(risk.summary(s, series([0] * 60), None, None)["rel_volume"])
        self.assertIsNone(risk.summary(s, series([np.nan] * 60), None, None)["rel_volume"])
        self.assertIsNone(risk.summary(s, None, None, None)["rel_volume"])

    def test_short_history_gives_nulls(self):
        rng = np.random.default_rng(2)
        s = from_returns(rng.normal(0, 0.01, 100))
        bench = from_returns(rng.normal(0, 0.01, 100), 1000.0)
        r = risk.summary(s, None, 1.0, bench)
        for k in ("momentum_12_1", "high_52w", "dist_high_52w", "ma200", "dist_ma200",
                  "beta", "rel_strength_12m"):
            self.assertIsNone(r[k], k)
        self.assertIsNotNone(r["volatility"])
        self.assertAlmostEqual(r["atr_pct"], 1.0 / s.iloc[-1])

    def test_no_bench_gives_null_beta(self):
        s = from_returns(np.random.default_rng(3).normal(0, 0.01, 300))
        r = risk.summary(s, None, None, None)
        self.assertIsNone(r["beta"])
        self.assertIsNone(r["rel_strength_12m"])
        self.assertIsNone(r["atr_pct"])


def dividend_series(n=600):
    """Close nominal a ~20 con 0,70 de dividendo dos veces al año (cae el día ex) y Adj Close hacia atrás."""
    idx = pd.bdate_range(end="2026-11-03", periods=n)
    close = np.empty(n)
    level = 20.0
    ex = set(range(60, n, 126))
    for i in range(n):
        level += 0.02 + 0.03 * np.sin(i / 7)
        if i in ex:
            level -= 0.70
        close[i] = level
    factor = np.ones(n)
    for i in sorted(ex, reverse=True):
        factor[:i] *= 1 - 0.70 / close[i - 1]
    return pd.Series(close, index=idx), pd.Series(close * factor, index=idx)


class DividendBasesTests(SimpleTestCase):
    def test_niveles_nominales_rentabilidades_ajustadas(self):
        close, adj = dividend_series()
        mixed = risk.summary(close, None, None, None, adjusted=adj)
        nominal = risk.summary(close, None, None, None)
        total = risk.summary(adj, None, None, None)
        self.assertNotAlmostEqual(nominal["momentum_12_1"], total["momentum_12_1"], places=4)
        self.assertEqual(mixed["high_52w"], nominal["high_52w"])
        self.assertEqual(mixed["ma200"], nominal["ma200"])
        self.assertEqual(mixed["price"], nominal["price"])
        self.assertAlmostEqual(mixed["momentum_12_1"], total["momentum_12_1"])
        self.assertAlmostEqual(mixed["last_month"], total["last_month"])
        self.assertAlmostEqual(mixed["volatility"], total["volatility"])
