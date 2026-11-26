import math

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import metrics
from stocks.metrics import compute_price_metrics, spark


def series(values, end="2026-11-03"):
    idx = pd.bdate_range(end=end, periods=len(values))
    return pd.Series(values, index=idx, dtype=float)


class PriceMetricsTests(SimpleTestCase):
    def test_price_and_daily_change(self):
        m = compute_price_metrics(series([100, 110]))
        self.assertEqual(m["price"], 110)
        self.assertAlmostEqual(m["change_1d"], 0.10)

    def test_returns_use_calendar_offsets(self):
        # ~2 años de días hábiles con crecimiento lineal
        s = series(np.linspace(50, 150, 520))
        m = compute_price_metrics(s)
        last = s.index[-1]
        base_1m = s[s.index <= last - pd.DateOffset(months=1)].iloc[-1]
        base_1y = s[s.index <= last - pd.DateOffset(years=1)].iloc[-1]
        base_ytd = s[s.index < pd.Timestamp(year=last.year, month=1, day=1)].iloc[-1]
        self.assertAlmostEqual(m["return_1m"], 150 / base_1m - 1)
        self.assertAlmostEqual(m["return_1y"], 150 / base_1y - 1)
        self.assertAlmostEqual(m["return_ytd"], 150 / base_ytd - 1)

    def test_return_is_none_when_history_too_short(self):
        m = compute_price_metrics(series([100, 101, 102]))
        self.assertIsNone(m["return_1y"])
        self.assertIsNone(m["return_3m"])

    def test_constant_price_has_zero_volatility_and_drawdown(self):
        m = compute_price_metrics(series([100] * 300))
        self.assertAlmostEqual(m["volatility_1y"], 0)
        self.assertAlmostEqual(m["max_drawdown_1y"], 0)
        self.assertAlmostEqual(m["from_52w_high"], 0)

    def test_drawdown_and_distance_to_high(self):
        # sube a 200, cae a 100 y rebota a 150
        m = compute_price_metrics(series([100] * 10 + [200] + [100] + [150]))
        self.assertAlmostEqual(m["max_drawdown_1y"], -0.5)
        self.assertAlmostEqual(m["from_52w_high"], -0.25)
        self.assertEqual(m["high_52w"], 200)
        self.assertEqual(m["low_52w"], 100)

    def test_change_5d_uses_close_five_sessions_back(self):
        values = [100.0] * 30
        values[-1] = 110.0
        m = compute_price_metrics(series(values))
        self.assertAlmostEqual(m["change_5d"], 0.10)

    def test_times_normal_against_known_volatility(self):
        rets = [0.01 if i % 2 == 0 else -0.01 for i in range(255)] + [-0.02] * 5
        closes = 100 * np.exp(np.concatenate([[0.0], np.cumsum(rets)]))
        s = series(closes)
        self.assertEqual(len(s), 261)
        m = compute_price_metrics(s)
        last_year = s[s.index > s.index[-1] - pd.DateOffset(years=1)]
        sigma = np.log(last_year).diff().dropna().std(ddof=1)
        self.assertAlmostEqual(m["times_normal"], abs(-0.10) / (sigma * math.sqrt(5)), places=6)
        self.assertGreater(m["times_normal"], 3)

    def test_short_series_gives_null_moves(self):
        m = compute_price_metrics(series([100.0] * 5))
        self.assertIsNone(m["change_5d"])
        self.assertIsNone(m["times_normal"])
        m = compute_price_metrics(series([100.0 + i for i in range(10)]))
        self.assertIsNotNone(m["change_5d"])
        self.assertIsNone(m["times_normal"])

    def test_flat_series_times_normal_is_null(self):
        m = compute_price_metrics(series([100.0] * 60))
        self.assertIsNone(m["times_normal"])
        self.assertEqual(m["change_5d"], 0)

    def test_spark_last_63_rounded(self):
        values = list(np.linspace(10.0, 123.456789, 100))
        out = spark(series(values))
        self.assertEqual(len(out), 63)
        self.assertEqual(out[-1], float(f"{values[-1]:.4g}"))
        self.assertIsNone(spark(series([5.0])))

    def test_volatility_is_annualized(self):
        rng = np.random.default_rng(0)
        log_rets = rng.normal(0, 0.01, 260)
        s = series(100 * np.exp(np.cumsum(log_rets)))
        m = compute_price_metrics(s)
        self.assertAlmostEqual(m["volatility_1y"], 0.01 * math.sqrt(252), delta=0.02)

    def test_ignores_missing_values(self):
        m = compute_price_metrics(series([100, float("nan"), 110]))
        self.assertEqual(m["price"], 110)
        self.assertAlmostEqual(m["change_1d"], 0.10)


class FundamentalsCacheTests(SimpleTestCase):
    def setUp(self):
        from django.core.cache import cache

        cache.clear()

    def test_bulk_first_then_one_by_one_and_failures_not_cached(self):
        from unittest import mock

        from stocks import market_data

        with mock.patch.object(market_data, "_bulk_quotes", return_value={"A": {"trailingPE": 10}}), \
             mock.patch.object(market_data, "get_info", side_effect=lambda s: {"trailingPE": 20} if s == "B" else {}) as info:
            out = market_data.get_fundamentals(["A", "B", "C"])
        self.assertEqual(out["A"]["pe"], 10)
        self.assertEqual(out["B"]["pe"], 20)
        self.assertIsNone(out["C"]["pe"])
        self.assertEqual(sorted(c.args[0] for c in info.call_args_list), ["B", "C"])

        with mock.patch.object(market_data, "_bulk_quotes", return_value={"C": {"trailingPE": 30}}) as bulk:
            out = market_data.get_fundamentals(["A", "B", "C"])
        bulk.assert_called_once_with(["C"])  # A y B vienen de la caché; C no se cacheó al fallar
        self.assertEqual(out["C"]["pe"], 30)


    def test_reserva_avisa_en_el_log(self):
        from unittest import mock

        from stocks import market_data

        with mock.patch.object(market_data, "_bulk_quotes", side_effect=RuntimeError("boom")), \
             mock.patch.object(market_data, "get_info", return_value={"trailingPE": 20}):
            with self.assertLogs("stocks.market_data", "WARNING") as logs:
                out = market_data.get_fundamentals(["A"])
        self.assertEqual(out["A"]["pe"], 20)
        message = logs.records[0].getMessage()
        self.assertTrue(message.startswith("Cotizaciones en bloque no disponibles"), message)
        self.assertIn("boom", message)


class DosBasesTests(SimpleTestCase):
    def test_niveles_nominales_rentabilidades_ajustadas(self):
        nominal = series([100.0] * 299 + [98.0])
        adjusted = series([98.0] * 300)  # el dividendo del último día reescribe el pasado
        m = compute_price_metrics(nominal, adjusted)
        self.assertAlmostEqual(m["price"], 98.0)
        self.assertAlmostEqual(m["from_52w_high"], -0.02)
        self.assertAlmostEqual(m["change_1d"], -0.02)
        self.assertAlmostEqual(m["return_1m"], 0.0)
        self.assertAlmostEqual(m["return_1y"], 0.0)
        self.assertAlmostEqual(compute_price_metrics(nominal)["return_1m"], -0.02)


class High52wTests(SimpleTestCase):
    def test_high_52w_ultimas_252_sesiones(self):
        # El máximo (1000) queda 255 sesiones atrás: dentro del año natural, fuera de las 252 sesiones
        values = [50.0] * 300
        values[-255] = 1000.0
        values[-100] = 80.0
        s = series(values)
        self.assertEqual(metrics.high_52w(s), 80.0)
        m = compute_price_metrics(s)
        self.assertEqual(m["high_52w"], 80.0)
        self.assertAlmostEqual(m["from_52w_high"], m["price"] / 80.0 - 1)

    def test_high_52w_sin_cierres(self):
        self.assertIsNone(metrics.high_52w(pd.Series([], dtype=float)))
        self.assertIsNone(metrics.high_52w(series([np.nan, np.nan])))
