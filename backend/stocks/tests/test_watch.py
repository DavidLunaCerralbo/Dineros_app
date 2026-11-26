import datetime

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import backtest_parallel, watch
from stocks.tests.test_backtest_structure import random_walk

DROP1 = [[{"type": "drop_pct", "pct": 0.05, "sessions": 1}]]


def frame(closes, start="2020-01-01"):
    close = np.asarray(closes, dtype=float)
    return pd.DataFrame(
        {"Open": close, "High": close, "Low": close, "Close": close, "Volume": 1000.0},
        index=pd.bdate_range(start, periods=len(close)),
    )


def closes_with_drops(n, drop_positions):
    """Plano en 100 salvo caídas del 6 % en las posiciones dadas."""
    out, price = [], 100.0
    for i in range(n):
        if i in drop_positions:
            price *= 0.94
        out.append(price)
    return out


def last_streak_start(signal):
    pos = len(signal) - 1
    if not signal[pos]:
        return None
    while pos > 0 and signal[pos - 1]:
        pos -= 1
    return pos


class WatchTests(SimpleTestCase):
    def test_three_last_sessions_gives_first_of_them(self):
        df = frame(closes_with_drops(300, {297, 298, 299}))
        res = watch.current_matches({"A": df}, DROP1)
        self.assertEqual(res["matches"], [{"symbol": "A", "since": df.index[297].date().isoformat()}])
        self.assertEqual(res["data_until"], df.index[-1].date().isoformat())

    def test_true_yesterday_but_not_today_does_not_match(self):
        df = frame(closes_with_drops(300, {298}))
        self.assertEqual(watch.current_matches({"A": df}, DROP1)["matches"], [])

    def test_suspended_five_sessions_behind_does_not_match(self):
        full = frame(closes_with_drops(300, set()))
        short = frame(closes_with_drops(295, {294}))
        res = watch.current_matches({"FULL": full, "SHORT": short}, DROP1)
        self.assertEqual(res["matches"], [])

    def test_three_sessions_behind_matches(self):
        full = frame(closes_with_drops(300, set()))
        short = frame(closes_with_drops(297, {296}))
        res = watch.current_matches({"FULL": full, "SHORT": short}, DROP1)
        self.assertEqual(res["matches"], [{"symbol": "SHORT", "since": short.index[296].date().isoformat()}])
        self.assertEqual(res["data_until"], full.index[-1].date().isoformat())

    def test_today_makes_lag_count_business_days_to_today(self):
        df = frame(closes_with_drops(300, {299}))
        last = df.index[-1].date()
        five = datetime.date.fromisoformat(str(np.busday_offset(last, 5)))
        three = datetime.date.fromisoformat(str(np.busday_offset(last, 3)))
        self.assertEqual(watch.current_matches({"A": df}, DROP1, today=five)["matches"], [])
        res = watch.current_matches({"A": df}, DROP1, today=three)
        self.assertEqual(res["matches"], [{"symbol": "A", "since": last.isoformat()}])
        self.assertEqual(res["data_until"], last.isoformat())

    def test_streak_longer_than_window_gives_real_start(self):
        df = frame(closes_with_drops(500, set(range(100, 500))))
        res = watch.current_matches({"A": df}, DROP1)
        self.assertEqual(res["matches"], [{"symbol": "A", "since": df.index[100].date().isoformat()}])

    def test_equals_full_history_last_streak(self):
        touch = [[{"type": "touch_support"}]]
        pattern = [[{"type": "pattern_confirmed", "pattern": "double_bottom"}]]
        groups = touch + pattern
        # (semilla, longitud): recortadas donde la señal de toda la historia es verdadera
        cuts = {"T3": (3, 454), "T4": (4, 415), "T5": (5, 423), "P0": (0, 431), "P1": (1, 547), "P2": (2, 668),
                "N7": (7, 1200)}
        series = {}
        for name, (seed, k) in cuts.items():
            df = random_walk(1200, seed=seed).iloc[:k].copy()
            df.index = pd.bdate_range(end="2024-01-31", periods=k)  # todas acaban el mismo día
            series[name] = df
        items = [(s, df, None, 0, len(df) - 1) for s, df in series.items()]
        full = backtest_parallel.signals(items, groups, None, 1, lambda d, t: None)
        expected = []
        for s, df in series.items():
            pos = last_streak_start(full[s])
            if pos is not None:
                expected.append({"symbol": s, "since": df.index[pos].date().isoformat()})
        symbols = {m["symbol"] for m in expected}
        self.assertTrue({"T3", "T4", "T5"} & symbols, "ninguna cumple touch_support")
        self.assertTrue({"P0", "P1", "P2"} & symbols, "ninguna cumple double_bottom")
        res = watch.current_matches(series, groups)
        self.assertEqual(res["matches"], expected)

    def test_empty_series_is_skipped(self):
        df = frame(closes_with_drops(300, {299}))
        empty = df.iloc[0:0]
        res = watch.current_matches({"E": empty, "A": df}, DROP1)
        self.assertEqual([m["symbol"] for m in res["matches"]], ["A"])

    def test_no_series_gives_none(self):
        self.assertEqual(watch.current_matches({}, DROP1), {"data_until": None, "matches": []})
        self.assertEqual(watch.current_matches({"E": frame([])}, DROP1), {"data_until": None, "matches": []})

    def test_progress_exception_propagates(self):
        df = frame(closes_with_drops(300, {299}))

        def boom(done, total):
            raise KeyError("cancelada")

        with self.assertRaises(KeyError):
            watch.current_matches({"A": df}, DROP1, on_progress=boom)
