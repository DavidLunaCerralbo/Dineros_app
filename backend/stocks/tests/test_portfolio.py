from datetime import date
from unittest import TestCase

import pandas as pd

from stocks.portfolio import MovementData, PositionData, figures, position_series, split_factor, xirr

TODAY = date(2025, 7, 15)


def bdays(start, end):
    return pd.bdate_range(start, end)


class PortfolioCalcTests(TestCase):
    def test_manual_value_carries_contributions_after_last_valuation(self):
        p = PositionData(
            1, "MANUAL",
            [MovementData(date(2025, 1, 2), "BUY", None, 1000.0), MovementData(date(2025, 7, 10), "BUY", None, 200.0)],
            [(date(2025, 6, 30), 1100.0)],
        )
        s = position_series(p, bdays("2025-01-02", "2025-07-15"), None)
        f = figures(p, s, TODAY)
        self.assertAlmostEqual(f["value"], 1300.0)
        self.assertAlmostEqual(f["invested"], 1200.0)
        self.assertAlmostEqual(f["gain"], 100.0)
        self.assertAlmostEqual(f["gain_pct"], 0.0833, places=4)

    def test_manual_value_before_first_valuation_is_invested(self):
        p = PositionData(1, "MANUAL", [MovementData(date(2025, 1, 2), "BUY", None, 1000.0)], [])
        s = position_series(p, bdays("2025-01-02", "2025-03-03"), None)
        self.assertTrue((s["value"] == 1000.0).all())

    def test_sale_keeps_realised_gain(self):
        d1, d2 = date(2025, 1, 6), date(2025, 3, 3)
        p = PositionData(
            1, "YAHOO",
            [MovementData(d1, "BUY", 10, 1000.0), MovementData(d2, "SELL", 4, 600.0)],
            [],
        )
        dates = bdays("2025-01-06", "2025-07-15")
        closes = pd.Series(120.0, index=dates)
        f = figures(p, position_series(p, dates, closes), TODAY)
        self.assertAlmostEqual(f["value"], 720.0)
        self.assertAlmostEqual(f["contributed"], 1000.0)
        self.assertAlmostEqual(f["invested"], 400.0)
        self.assertAlmostEqual(f["gain"], 320.0)
        self.assertAlmostEqual(f["gain_pct"], 0.32)

    def test_usd_position_converts_with_todays_fx(self):
        p = PositionData(1, "YAHOO", [MovementData(date(2025, 7, 1), "BUY", 10, 1000.0)], [])
        dates = bdays("2025-07-01", "2025-07-15")
        closes_eur = pd.Series(110.0, index=dates) / 1.0
        f = figures(p, position_series(p, dates, closes_eur), TODAY)
        self.assertAlmostEqual(f["value"], 1100.0)

    def test_movement_on_weekend_uses_previous_close(self):
        sat = date(2025, 7, 5)
        p = PositionData(1, "YAHOO", [MovementData(sat, "BUY", 10, 1000.0)], [])
        dates = pd.date_range("2025-07-04", "2025-07-07")
        closes = pd.Series([100.0, 105.0], index=pd.DatetimeIndex(["2025-07-04", "2025-07-07"]))
        s = position_series(p, dates, closes)
        self.assertAlmostEqual(s.loc["2025-07-05", "value"], 1000.0)
        self.assertAlmostEqual(s.loc["2025-07-04", "value"], 0.0)
        self.assertAlmostEqual(s.loc["2025-07-07", "value"], 1050.0)

    def test_xirr_one_year_ten_percent(self):
        r = xirr([(date(2025, 1, 1), -1000.0), (date(2026, 1, 1), 1100.0)])
        self.assertAlmostEqual(r, 0.10, delta=1e-4)

    def test_xirr_returns_none_when_it_cannot_converge(self):
        self.assertIsNone(xirr([(date(2025, 1, 1), 100.0), (date(2026, 1, 1), 200.0)]))
        self.assertIsNone(xirr([(date(2025, 1, 1), -100.0), (date(2025, 1, 1), 110.0)]))

    def test_position_without_movements(self):
        p = PositionData(1, "YAHOO", [], [])
        s = position_series(p, pd.bdate_range("2025-07-01", "2025-07-15"), pd.Series(dtype=float))
        f = figures(p, s, TODAY)
        for k in ("value", "invested", "contributed", "gain"):
            self.assertEqual(f[k], 0)
        self.assertIsNone(f["gain_pct"])
        self.assertIsNone(f["annualized_return"])

    def test_split_factor(self):
        s = pd.Series([4.0, 2.0], index=pd.to_datetime(["2024-06-10", "2025-01-02"]))
        self.assertEqual(split_factor(s, date(2024, 1, 1)), 8.0)
        self.assertEqual(split_factor(s, date(2024, 6, 10)), 2.0)
        self.assertEqual(split_factor(pd.Series(dtype=float), date(2024, 1, 1)), 1.0)

    def test_manual_without_contributions_has_no_gain(self):
        p = PositionData(1, "MANUAL", [], [(date(2025, 7, 1), 1200.0)])
        s = position_series(p, pd.bdate_range("2025-07-01", "2025-07-15"), None)
        f = figures(p, s, TODAY)
        self.assertEqual(f["value"], 1200.0)
        self.assertIsNone(f["gain"])
        self.assertIsNone(f["gain_pct"])
        self.assertIsNone(f["annualized_return"])


class PortfolioDividendTests(TestCase):
    D0, DIV = date(2025, 1, 6), date(2025, 4, 1)

    def pos(self, dividends, source="YAHOO", movements="default", valuations=None):
        if movements == "default":
            movements = [MovementData(self.D0, "BUY", 10, 1000.0)]
        return PositionData(1, source, movements, valuations or [], dividends)

    def figs(self, p, close=110.0):
        idx = bdays("2025-01-06", "2025-07-15")
        closes = pd.Series(close, index=idx) if p.source == "YAHOO" else None
        return figures(p, position_series(p, idx, closes), TODAY)

    def test_dividendo_suma_a_la_ganancia_y_no_al_aportado(self):
        f = self.figs(self.pos([(self.DIV, 40.0)]))
        self.assertEqual(f["invested"], 1000.0)
        self.assertEqual(f["contributed"], 1000.0)
        self.assertEqual(f["gain"], 140.0)
        self.assertEqual(f["gain_pct"], 0.14)
        self.assertEqual(f["dividends_total"], 40.0)

    def test_tir_con_dividendo(self):
        con = self.figs(self.pos([(self.DIV, 40.0)]))["annualized_return"]
        sin = self.figs(self.pos([]))["annualized_return"]
        self.assertGreater(con, sin)
        esperado = xirr([(self.D0, -1000.0), (self.DIV, 40.0), (TODAY, 1100.0)])
        self.assertEqual(con, round(esperado, 4))

    def test_sin_dividendos_no_cambia_nada(self):
        f = self.figs(self.pos([]))
        self.assertEqual(f["gain"], 100.0)
        self.assertEqual(f["gain_pct"], 0.1)
        self.assertEqual(f["value"], 1100.0)
        self.assertEqual(f["dividends_total"], 0)

    def test_solo_dividendos_sin_movimientos(self):
        f = self.figs(self.pos([(self.DIV, 40.0)], movements=[]))
        self.assertEqual(f["gain"], f["dividends_total"])
        self.assertEqual(f["dividends_total"], 40.0)
        self.assertIsNone(f["annualized_return"])

    def test_a_mano_sin_aportado_sigue_sin_ganancia(self):
        f = self.figs(self.pos([(self.DIV, 40.0)], source="MANUAL", movements=[], valuations=[(date(2025, 7, 1), 1200.0)]))
        self.assertIsNone(f["gain"])
        self.assertIsNone(f["gain_pct"])
        self.assertEqual(f["dividends_total"], 40.0)
