import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks.history import build_history


def series(values, end="2026-11-03"):
    idx = pd.bdate_range(end=end, periods=len(values))
    return pd.Series(values, index=idx, dtype=float)


class HistoryTests(SimpleTestCase):
    def test_moving_averages_use_data_before_the_window(self):
        s = series(np.arange(1, 601))
        h = build_history(s, series(np.ones(600)), months=12)
        first = h["points"][0]
        pos = s.index.get_loc(pd.Timestamp(first["date"]))
        self.assertAlmostEqual(first["ma50"], s.iloc[pos - 49 : pos + 1].mean())
        self.assertAlmostEqual(first["ma200"], s.iloc[pos - 199 : pos + 1].mean())

    def test_ma_is_none_until_enough_history(self):
        h = build_history(series(np.arange(1, 101)), series(np.ones(100)), months=60)
        self.assertIsNone(h["points"][0]["ma50"])
        self.assertIsNone(h["points"][-1]["ma200"])
        self.assertIsNotNone(h["points"][-1]["ma50"])

    def test_both_series_rebased_to_100_at_window_start(self):
        h = build_history(series(np.linspace(50, 100, 300)), series(np.linspace(10, 12, 300)), months=60)
        self.assertAlmostEqual(h["points"][0]["rel"], 100)
        self.assertAlmostEqual(h["points"][0]["bench_rel"], 100)
        self.assertAlmostEqual(h["points"][-1]["rel"], 200)
        self.assertAlmostEqual(h["points"][-1]["bench_rel"], 120)
        self.assertAlmostEqual(h["summary"]["return"], 1.0)
        self.assertAlmostEqual(h["summary"]["bench_return"], 0.2)
        self.assertAlmostEqual(h["summary"]["excess"], 0.8)

    def test_benchmark_gaps_are_forward_filled(self):
        s = series([100, 110, 121])
        b = series([10, 11, 12]).drop(series([0, 0, 0]).index[1])  # al índice le falta el día 2
        h = build_history(s, b, months=60)
        self.assertAlmostEqual(h["points"][1]["bench_rel"], 100)
        self.assertAlmostEqual(h["points"][2]["bench_rel"], 120)

    def test_bollinger_matches_rolling_20_2std(self):
        s = series(np.arange(1, 301))
        last = build_history(s, None, months=60)["points"][-1]
        tail = s.iloc[-20:]
        self.assertAlmostEqual(last["bb_mid"], tail.mean())
        self.assertAlmostEqual(last["bb_upper"] - last["bb_mid"], 2 * tail.std(ddof=0))
        self.assertAlmostEqual(last["bb_mid"] - last["bb_lower"], 2 * tail.std(ddof=0))

    def test_rsi_is_100_on_steady_rise_and_0_on_steady_fall(self):
        up = build_history(series(np.arange(1, 101)), None, months=60)
        down = build_history(series(np.arange(100, 0, -1)), None, months=60)
        self.assertEqual(up["points"][-1]["rsi"], 100)
        self.assertEqual(down["points"][-1]["rsi"], 0)

    def test_rsi_none_for_first_14_points(self):
        pts = build_history(series(np.arange(1, 31) % 7 + 1), None, months=60)["points"]
        self.assertTrue(all(p["rsi"] is None for p in pts[:14]))
        self.assertIsNotNone(pts[14]["rsi"])

    def test_macd_sin_valor_antes_de_la_barra_26(self):
        pts = build_history(series(np.sin(np.arange(60) / 5) * 10 + 50), None, months=60)["points"]
        self.assertTrue(all(p["macd"] is None for p in pts[:25]))
        self.assertIsNotNone(pts[25]["macd"])
        self.assertTrue(all(p["macd_signal"] is None for p in pts[:33]))
        self.assertIsNotNone(pts[33]["macd_signal"])

    def test_rsi_semilla_de_wilder(self):
        values = np.sin(np.arange(30) * 1.3) * 5 + np.arange(30) * 0.1 + 50
        s = series(values)
        delta = np.diff(values)[:14]
        want = 100 - 100 / (1 + delta.clip(min=0).mean() / (-delta).clip(min=0).mean())
        pts = build_history(s, None, months=60)["points"]
        self.assertAlmostEqual(pts[14]["rsi"], want, places=9)

    def test_macd_hist_is_macd_minus_signal(self):
        s = series(np.sin(np.arange(300) / 10) * 10 + 50)
        pts = build_history(s, None, months=60)["points"]
        for p in pts:
            if p["macd"] is not None and p["macd_signal"] is not None:
                self.assertAlmostEqual(p["macd_hist"], p["macd"] - p["macd_signal"], places=7)
        macd = s.ewm(span=12, adjust=False).mean() - s.ewm(span=26, adjust=False).mean()
        self.assertAlmostEqual(pts[-1]["macd"], macd.iloc[-1])

    def test_indicators_none_until_enough_history(self):
        pts = build_history(series(np.arange(1, 11)), None, months=60)["points"]
        for p in pts:
            for k in ("bb_upper", "bb_mid", "bb_lower", "rsi"):
                self.assertIsNone(p[k])

    def test_volume_is_passed_through(self):
        s = series([10, 11, 12])
        pts = build_history(s, None, months=60, volume=series([100, 200, 300]))["points"]
        self.assertEqual([p["volume"] for p in pts], [100.0, 200.0, 300.0])

    def test_volume_none_when_missing(self):
        s = series([10, 11, 12])
        self.assertTrue(all(p["volume"] is None for p in build_history(s, None, months=60)["points"]))
        pts = build_history(s, None, months=60, volume=series([100, np.nan, 300]))["points"]
        self.assertEqual([p["volume"] for p in pts], [100.0, None, 300.0])

    def test_history_points_have_ohlc(self):
        s = series([10, 11, 12])
        ohlc = pd.DataFrame({"Open": [9, 10, 11], "High": [12, 13, 14], "Low": [8, 9, 10]}, index=s.index, dtype=float)
        pts = build_history(s, None, months=60, ohlc=ohlc)["points"]
        self.assertEqual((pts[1]["open"], pts[1]["high"], pts[1]["low"]), (10.0, 13.0, 9.0))

    def test_history_ohlc_none_without_ohlc(self):
        pts = build_history(series([10, 11]), None, months=60)["points"]
        for p in pts:
            for k in ("open", "high", "low"):
                self.assertIn(k, p)
                self.assertIsNone(p[k])

    def test_without_benchmark(self):
        h = build_history(series([1, 2]), None, months=12)
        self.assertIsNone(h["points"][0]["bench_rel"])
        self.assertIsNone(h["summary"]["bench_return"])


def bars(values, sessions, tz="America/New_York", per_day=None):
    """Barras de 30 minutos de 9:30 a 15:30 (13 por sesión) en la hora de la bolsa."""
    per_day = per_day or len(values) // sessions
    days = pd.bdate_range(end="2026-11-05", periods=sessions)
    idx = [pd.Timestamp(f"{d.date()} 09:30", tz=tz) + pd.Timedelta(minutes=30 * k) for d in days for k in range(per_day)]
    return pd.Series(values, index=pd.DatetimeIndex(idx), dtype=float)


class IntradayHistoryTests(SimpleTestCase):
    def test_window_starts_at_last_bar_of_previous_session(self):
        s = bars(np.arange(1, 40), sessions=3, per_day=13)
        h = build_history(s, None, 0, sessions=1)
        # 13 barras de hoy más el cierre de ayer como base
        self.assertEqual(len(h["points"]), 14)
        self.assertEqual(h["points"][0]["close"], 26)
        self.assertAlmostEqual(h["summary"]["return"], 39 / 26 - 1)

    def test_dates_are_utc_with_time(self):
        s = bars(np.arange(1, 27), sessions=2, per_day=13)
        h = build_history(s, None, 0, sessions=1)
        # 9:30 en Nueva York en noviembre (EST) son las 14:30 UTC
        self.assertEqual(h["points"][1]["date"], "2026-11-05T14:30Z")

    def test_benchmark_on_another_exchange_is_aligned_in_utc(self):
        s = bars(np.linspace(10, 12, 26), sessions=2, per_day=13, tz="Europe/Madrid")
        b = bars(np.linspace(100, 110, 26), sessions=2, per_day=13)
        h = build_history(s, b, 0, sessions=1)
        # La base es el índice en la hora del cierre de ayer del valor (ya rellenado con su última barra anterior)
        self.assertAlmostEqual(h["points"][0]["bench_rel"], 100)
        self.assertIsNotNone(h["summary"]["bench_return"])

    def test_fewer_sessions_than_asked_shows_everything(self):
        s = bars(np.arange(1, 14), sessions=1, per_day=13)
        h = build_history(s, None, 0, sessions=5)
        self.assertEqual(len(h["points"]), 13)


class DividendBasesTests(SimpleTestCase):
    def test_puntos_nominales_rentabilidad_con_dividendos(self):
        from stocks.tests.test_risk import dividend_series

        close, adj = dividend_series()
        h = build_history(close, None, months=12, adjusted=adj)
        last = h["points"][-1]
        self.assertAlmostEqual(last["close"], close.iloc[-1])
        self.assertAlmostEqual(last["ma200"], close.rolling(200).mean().iloc[-1])
        start = close.index[close.index <= close.index[-1] - pd.DateOffset(months=12)][-1]
        self.assertAlmostEqual(h["summary"]["return"], adj.iloc[-1] / adj[start] - 1)
        self.assertNotAlmostEqual(h["summary"]["return"], close.iloc[-1] / close[start] - 1, places=4)
        self.assertAlmostEqual(h["points"][0]["rel"], 100)
