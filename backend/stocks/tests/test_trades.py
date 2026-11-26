from datetime import date

import pandas as pd
from django.test import SimpleTestCase

from stocks.trades import TradeMovement, comparable, find_patterns, match_fifo, metrics_at, summarize


def mv(id, d, type, units, price, amount, pe=None):
    return TradeMovement(id=id, date=d, type=type, units=units, price=price, amount_eur=amount, pe=pe)


def closed_trip(sell_id, gain_pct, cost=100.0, dist=None, high=None, pe=None, days=100):
    return {
        "status": "closed", "sell_id": sell_id, "units": 1.0,
        "entry": {"date": date(2026, 1, 1), "price": 1.0, "dist_ma200": dist, "from_high": high, "pe": pe},
        "exit": {"date": date(2026, 4, 11), "price": 1.0, "dist_ma200": None, "from_high": None, "pe": None},
        "days": days, "cost_eur": cost, "proceeds_eur": cost * (1 + gain_pct),
        "gain_eur": cost * gain_pct, "gain_pct": gain_pct, "annualized": None,
    }


class MatchFifoTests(SimpleTestCase):
    def test_sell_closing_two_buys_gives_two_trips(self):
        moves = [
            mv(1, date(2026, 1, 10), "BUY", 10, 100, 1000),
            mv(2, date(2026, 2, 10), "BUY", 10, 120, 1200),
            mv(3, date(2026, 3, 10), "SELL", 15, 130, 1950),
        ]
        trips = match_fifo(moves, (date(2026, 4, 1), 140, 140), None)
        closed = [t for t in trips if t["status"] == "closed"]
        opened = [t for t in trips if t["status"] == "open"]
        self.assertEqual(len(closed), 2)
        self.assertEqual(len(opened), 1)
        self.assertEqual(closed[0]["units"], 10)
        self.assertAlmostEqual(closed[0]["cost_eur"], 1000)
        self.assertAlmostEqual(closed[0]["proceeds_eur"], 1300)
        self.assertEqual(closed[1]["units"], 5)
        self.assertAlmostEqual(closed[1]["cost_eur"], 600)
        self.assertAlmostEqual(closed[1]["proceeds_eur"], 650)
        self.assertEqual(closed[0]["sell_id"], 3)
        self.assertEqual(closed[1]["sell_id"], 3)
        self.assertEqual(opened[0]["units"], 5)
        self.assertIsNone(opened[0]["sell_id"])
        self.assertAlmostEqual(opened[0]["proceeds_eur"], 700)

    def test_no_last_gives_no_open_trips(self):
        trips = match_fifo([mv(1, date(2026, 1, 10), "BUY", 10, 100, 1000)], None, None)
        self.assertEqual(trips, [])

    def test_open_trip_bought_after_last_close_has_no_negative_days(self):
        moves = [mv(1, date(2026, 11, 5), "BUY", 2, 12, 24)]
        trips = match_fifo(moves, (date(2026, 11, 4), 12.0, 12.0), None)
        self.assertGreaterEqual(trips[0]["days"], 0)
        self.assertGreaterEqual(trips[0]["exit"]["date"], trips[0]["entry"]["date"])

    def test_buy_sold_in_two_sells(self):
        moves = [
            mv(1, date(2026, 1, 10), "BUY", 10, 100, 1000),
            mv(2, date(2026, 2, 10), "SELL", 4, 110, 440),
            mv(3, date(2026, 3, 10), "SELL", 6, 120, 720),
        ]
        trips = match_fifo(moves, None, None)
        self.assertEqual(len(trips), 2)
        self.assertEqual([t["sell_id"] for t in trips], [2, 3])
        self.assertEqual(trips[0]["entry"]["date"], trips[1]["entry"]["date"])
        self.assertEqual([t["units"] for t in trips], [4, 6])

    def test_same_day_buy_before_sell(self):
        moves = [
            mv(1, date(2026, 5, 4), "SELL", 5, 110, 550),
            mv(2, date(2026, 5, 4), "BUY", 5, 100, 500),
        ]
        trips = match_fifo(moves, None, None)
        self.assertEqual(len(trips), 1)
        self.assertEqual(trips[0]["days"], 0)
        self.assertIsNone(trips[0]["annualized"])

    def test_annualized_only_from_30_days(self):
        short = match_fifo([
            mv(1, date(2026, 1, 1), "BUY", 1, 100, 100),
            mv(2, date(2026, 1, 30), "SELL", 1, 110, 110),
        ], None, None)
        self.assertEqual(short[0]["days"], 29)
        self.assertIsNone(short[0]["annualized"])
        year = match_fifo([
            mv(1, date(2026, 1, 1), "BUY", 1, 100, 100),
            mv(2, date(2027, 1, 1), "SELL", 1, 110, 110),
        ], None, None)
        self.assertEqual(year[0]["days"], 365)
        self.assertAlmostEqual(year[0]["gain_pct"], 0.10)
        self.assertAlmostEqual(year[0]["annualized"], 0.10)

    def test_pe_comes_from_buy_and_sell_and_today(self):
        moves = [
            mv(1, date(2026, 1, 10), "BUY", 10, 100, 1000, pe=14.0),
            mv(2, date(2026, 2, 10), "SELL", 5, 110, 550, pe=17.0),
        ]
        trips = match_fifo(moves, (date(2026, 4, 1), 120, 120), 19.5)
        closed = next(t for t in trips if t["status"] == "closed")
        opened = next(t for t in trips if t["status"] == "open")
        self.assertEqual(closed["entry"]["pe"], 14.0)
        self.assertEqual(closed["exit"]["pe"], 17.0)
        self.assertEqual(opened["entry"]["pe"], 14.0)
        self.assertEqual(opened["exit"]["pe"], 19.5)
        self.assertEqual(opened["exit"]["date"], date(2026, 4, 1))
        self.assertEqual(opened["exit"]["price"], 120)
        self.assertIsNone(closed["entry"]["dist_ma200"])
        self.assertIsNone(opened["exit"]["from_high"])


class MetricsAtTests(SimpleTestCase):
    def test_metrics_at_uses_last_close_on_or_before(self):
        idx = pd.bdate_range("2026-01-05", periods=260)
        closes = pd.Series([100.0 + i for i in range(260)], index=idx)
        pos = max(i for i in range(len(idx) - 5) if idx[i].weekday() == 4 and i >= 230)
        friday = idx[pos]
        saturday = (friday + pd.Timedelta(days=1)).date()
        m = metrics_at(closes, saturday)
        upto = closes[:pos + 1]
        expected = upto.iloc[-1] / upto.iloc[-200:].mean() - 1
        self.assertAlmostEqual(m["dist_ma200"], expected)
        self.assertAlmostEqual(m["from_high"], 0.0)

    def test_metrics_at_without_200_sessions_is_null(self):
        idx = pd.bdate_range("2026-01-05", periods=50)
        values = [100.0 + i for i in range(49)] + [120.0]
        closes = pd.Series(values, index=idx)
        m = metrics_at(closes, idx[-1].date())
        self.assertIsNone(m["dist_ma200"])
        self.assertAlmostEqual(m["from_high"], 120.0 / 148.0 - 1)

    def test_metrics_at_before_first_close_is_null(self):
        idx = pd.bdate_range("2026-01-05", periods=10)
        closes = pd.Series(range(1, 11), index=idx, dtype=float)
        m = metrics_at(closes, date(2025, 12, 1))
        self.assertEqual(m, {"dist_ma200": None, "from_high": None})


class PatternTests(SimpleTestCase):
    def test_comparable_needs_three_sells_each_side(self):
        trips = [closed_trip(i, 0.1, dist=-0.1, high=-0.3, days=50) for i in range(1, 8)]
        self.assertFalse(comparable(trips))

    def test_comparable_true_with_three_and_three(self):
        trips = [closed_trip(i, 0.1, dist=-0.1) for i in range(1, 4)]
        trips += [closed_trip(i, 0.1, dist=0.1) for i in range(4, 7)]
        self.assertTrue(comparable(trips))

    def test_patterns_need_three_sells_per_group(self):
        trips = [closed_trip(i, 0.2, dist=-0.1) for i in range(1, 4)]
        trips += [closed_trip(i, 0.0, dist=0.1) for i in range(4, 6)]
        self.assertFalse([p for p in find_patterns(trips) if p["dimension"] == "dist_ma200"])

    def test_patterns_need_five_points_difference(self):
        def build(a, b):
            t = [closed_trip(i, a, dist=-0.1) for i in range(1, 4)]
            return t + [closed_trip(i, b, dist=0.1) for i in range(4, 7)]
        self.assertFalse([p for p in find_patterns(build(0.10, 0.06)) if p["dimension"] == "dist_ma200"])
        found = [p for p in find_patterns(build(0.12, 0.06)) if p["dimension"] == "dist_ma200"]
        self.assertEqual(len(found), 1)
        p = found[0]
        self.assertEqual(p["better"], "below")
        self.assertTrue(p["weak"])
        self.assertAlmostEqual(p["better_avg"], 0.12)
        self.assertAlmostEqual(p["worse_avg"], 0.06)
        self.assertEqual((p["better_n"], p["worse_n"]), (3, 3))

    def test_patterns_not_weak_with_five_sells_each(self):
        trips = [closed_trip(i, 0.2, dist=-0.1) for i in range(1, 6)]
        trips += [closed_trip(i, 0.0, dist=0.1) for i in range(6, 11)]
        p = [p for p in find_patterns(trips) if p["dimension"] == "dist_ma200"][0]
        self.assertFalse(p["weak"])

    def test_patterns_better_above(self):
        trips = [closed_trip(i, 0.0, dist=-0.1) for i in range(1, 4)]
        trips += [closed_trip(i, 0.2, dist=0.1) for i in range(4, 7)]
        p = [p for p in find_patterns(trips) if p["dimension"] == "dist_ma200"][0]
        self.assertEqual(p["better"], "above")

    def test_patterns_count_sells_not_chunks(self):
        trips = [closed_trip(1, 0.2, dist=-0.1) for _ in range(3)]
        trips += [closed_trip(i, 0.0, dist=0.1) for i in range(2, 5)]
        p = [p for p in find_patterns(trips) if p["dimension"] == "dist_ma200"]
        # el grupo "below" solo tiene 1 venta: sin patrón
        self.assertEqual(p, [])
        trips += [closed_trip(i, 0.2, dist=-0.1) for i in range(5, 7)]
        p = [p for p in find_patterns(trips) if p["dimension"] == "dist_ma200"][0]
        self.assertEqual(p["better_n"], 3)

    def test_patterns_weighted_by_cost(self):
        trips = [
            closed_trip(1, 0.20, cost=1000, dist=-0.1),
            closed_trip(1, -0.50, cost=100, dist=-0.1),
            closed_trip(2, 0.20, cost=1000, dist=-0.1),
            closed_trip(3, 0.20, cost=1000, dist=-0.1),
        ]
        trips += [closed_trip(i, -0.1, dist=0.1) for i in range(4, 7)]
        p = [p for p in find_patterns(trips) if p["dimension"] == "dist_ma200"][0]
        # (1000*.2 - 100*.5 + 1000*.2 + 1000*.2) / 3100
        self.assertAlmostEqual(p["better_avg"], 550 / 3100)
        self.assertEqual(p["better_n"], 3)

    def test_patterns_weighted_by_cost_example(self):
        trips = [closed_trip(1, 0.20, cost=1000, pe=10), closed_trip(1, -0.50, cost=100, pe=10)]
        trips += [closed_trip(2, 0.2, pe=10), closed_trip(3, 0.2, pe=10)]
        trips += [closed_trip(i, 0.0, pe=20) for i in range(4, 7)]
        p = [p for p in find_patterns(trips) if p["dimension"] == "pe"][0]
        self.assertAlmostEqual(p["better_avg"], (200 - 50 + 20 + 20) / 1300)

    def test_patterns_skip_trips_without_the_value(self):
        trips = [closed_trip(i, 0.2, pe=None) for i in range(1, 4)]
        trips += [closed_trip(i, 0.0, pe=None) for i in range(4, 7)]
        self.assertFalse([p for p in find_patterns(trips) if p["dimension"] == "pe"])

    def test_patterns_ignore_open_and_sort_by_difference(self):
        trips = [closed_trip(i, 0.30, dist=-0.1, high=-0.2) for i in range(1, 4)]
        trips += [closed_trip(i, 0.00, dist=0.1, high=-0.05) for i in range(4, 7)]
        opened = closed_trip(99, 5.0, dist=0.1, high=-0.05)
        opened["status"] = "open"
        pats = find_patterns(trips + [opened])
        self.assertEqual({p["dimension"] for p in pats}, {"dist_ma200", "from_high", "days"} - {"days"})
        diffs = [p["better_avg"] - p["worse_avg"] for p in pats]
        self.assertEqual(diffs, sorted(diffs, reverse=True))
        high = [p for p in pats if p["dimension"] == "from_high"][0]
        self.assertEqual(high["better"], "below")


class SummarizeTests(SimpleTestCase):
    def test_summarize(self):
        a = closed_trip(1, 0.2, cost=100)
        b = closed_trip(1, -0.1, cost=100)
        c = closed_trip(2, -0.1, cost=200)
        o = closed_trip(None, 0.5, cost=100)
        o["status"] = "open"
        o["sell_id"] = None
        s = summarize([a, b, c, o])
        self.assertEqual(s["closed"], 3)
        self.assertEqual(s["open"], 1)
        self.assertEqual(s["sells"], 2)
        self.assertAlmostEqual(s["win_rate"], 1 / 3)
        self.assertAlmostEqual(s["realized_eur"], 20 - 10 - 20)
        self.assertAlmostEqual(s["unrealized_eur"], 50)

    def test_summarize_without_closed(self):
        s = summarize([])
        self.assertIsNone(s["win_rate"])
        self.assertEqual(s["closed"], 0)
        self.assertEqual(s["realized_eur"], 0)
        self.assertEqual(s["unrealized_eur"], 0)
