from unittest import mock

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import funds


def growing(years, rate=0.10, start="2018-01-01"):
    idx = pd.bdate_range(start, periods=int(years * 261))
    t = np.arange(len(idx)) / (len(idx) - 1) * years
    return pd.Series(100 * (1 + rate) ** t, index=idx)


class FundMetricsTests(SimpleTestCase):
    def test_annualized_returns(self):
        s = growing(6)
        m = funds.fund_metrics(s)
        for k in ("return_1y", "return_3y", "return_5y"):
            self.assertAlmostEqual(m[k], 0.10, places=3)

    def test_young_fund_metrics_null(self):
        idx = pd.bdate_range("2025-01-01", periods=200)
        m = funds.fund_metrics(pd.Series(np.linspace(100, 110, 200), index=idx))
        for k in ("return_1y", "return_3y", "return_5y", "volatility_3y", "max_drawdown_5y"):
            self.assertIsNone(m[k], k)
        self.assertEqual(m["first_date"], idx[0].date().isoformat())

    def test_two_year_fund_has_1y_not_3y(self):
        m = funds.fund_metrics(growing(2.2))
        self.assertIsInstance(m["return_1y"], float)
        self.assertIsInstance(m["volatility_3y"], float)
        self.assertIsNone(m["return_3y"])
        self.assertIsNone(m["return_5y"])

    def test_max_drawdown_5y(self):
        idx = pd.bdate_range("2023-01-02", periods=600)
        vals = np.concatenate([np.linspace(100, 120, 200), np.linspace(120, 90, 200), np.linspace(90, 130, 200)])
        m = funds.fund_metrics(pd.Series(vals, index=idx))
        self.assertAlmostEqual(m["max_drawdown_5y"], -0.25, places=3)

    def test_volatility_constant_series_zero(self):
        idx = pd.bdate_range("2023-01-02", periods=600)
        m = funds.fund_metrics(pd.Series(100.0, index=idx))
        self.assertEqual(m["volatility_3y"], 0.0)

    def test_non_finite_metrics_are_none(self):
        idx = pd.bdate_range("2023-01-02", periods=600)
        vals = np.linspace(100, 130, 600)
        vals[300] = 0.0
        m = funds.fund_metrics(pd.Series(vals, index=idx))
        self.assertIsNone(m["volatility_3y"])
        for v in m.values():
            if isinstance(v, float):
                self.assertTrue(np.isfinite(v))

    def test_empty_series(self):
        m = funds.fund_metrics(pd.Series(dtype=float))
        self.assertIsNone(m["first_date"])
        self.assertIsNone(m["return_1y"])


class SearchTests(SimpleTestCase):
    def test_is_isin(self):
        self.assertTrue(funds.is_isin("IE0007471471"))
        self.assertTrue(funds.is_isin(" ie0007471471 "))
        self.assertFalse(funds.is_isin("QDVE.DE"))
        self.assertFalse(funds.is_isin("IE000747147X"))

    @mock.patch("stocks.funds.market_data.get_info", return_value={"currency": "EUR"})
    @mock.patch("stocks.funds.yf.Search")
    def test_search_filters_non_funds(self, search, get_info):
        search.return_value.quotes = [
            {"symbol": "ABC", "shortname": "Acme", "quoteType": "EQUITY", "exchange": "NYQ"},
            {"symbol": "VGOV.L", "shortname": "Vanguard UK Gilt", "quoteType": "ETF", "exchange": "LSE"},
        ]
        from django.core.cache import cache

        cache.clear()
        out = funds.search_candidates("IE0007471471")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["symbol"], "VGOV.L")
        self.assertEqual(out[0]["currency"], "EUR")
        self.assertEqual(out[0]["quote_type"], "ETF")
        self.assertEqual(out[0]["exchange"], "LSE")

    @mock.patch("stocks.funds.market_data.lookup")
    def test_search_ticker_uses_lookup(self, lookup):
        lookup.return_value = {"symbol": "QDVE.DE", "name": "iShares S&P 500 IT", "region": "EU", "kind": "ETF", "currency": "EUR"}
        out = funds.search_candidates("qdve.de")
        lookup.assert_called_once_with("QDVE.DE")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["quote_type"], "ETF")
        self.assertEqual(out[0]["symbol"], "QDVE.DE")

    @mock.patch("stocks.funds.yf.Search", side_effect=RuntimeError("boom"))
    def test_search_yahoo_error_means_no_candidates(self, _):
        from django.core.cache import cache

        cache.clear()
        self.assertEqual(funds.search_candidates("IE0007471471"), [])
