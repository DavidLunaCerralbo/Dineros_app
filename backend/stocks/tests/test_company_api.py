from unittest import mock

import pandas as pd
from django.core.cache import cache
from django.test import TestCase

from stocks import market_data
from stocks.models import Movement, Position, WatchlistItem

INFO = {"quoteType": "EQUITY", "longName": "Iberdrola, S.A.", "currency": "EUR", "regularMarketPrice": 12.85}
LOOKUP = {"symbol": "IBE.MC", "name": "Iberdrola", "region": "EU", "kind": "EQUITY", "currency": "EUR"}
EMPTY = pd.Series([], dtype=float)

TOP_KEYS = {
    "symbol", "name", "kind", "currency", "financial_currency", "price", "change_pct", "sector", "industry", "country",
    "in_watchlist", "in_portfolio", "fundamentals", "dividends",
}


@mock.patch("stocks.market_data.get_dividends", return_value=EMPTY)
@mock.patch("stocks.market_data.get_info", return_value=INFO)
@mock.patch("stocks.market_data.lookup", return_value=LOOKUP)
class CompanyApiTests(TestCase):
    def setUp(self):
        cache.clear()
        patcher = mock.patch("stocks.market_data.stored_ohlc", return_value={})
        self.stored = patcher.start()
        self.addCleanup(patcher.stop)

    def _serie(self, values):
        idx = pd.bdate_range(end="2026-11-03", periods=len(values))
        return pd.DataFrame({"Close": values}, index=idx)

    def test_high_52w_de_los_cierres_nominales(self, lookup, info, divs):
        info.return_value = {**INFO, "fiftyTwoWeekHigh": 13.4}
        values = [10.0] * 300
        values[-255] = 99.0
        values[-100] = 15.2
        self.stored.return_value = {"IBE.MC": self._serie(values)}
        r = self.client.get("/api/company/IBE.MC/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["fundamentals"]["high_52w"], 15.2)

    def test_sin_serie_high_52w_null(self, lookup, info, divs):
        info.return_value = {**INFO, "fiftyTwoWeekHigh": 13.4}
        self.stored.return_value = {}
        r = self.client.get("/api/company/IBE.MC/")
        self.assertEqual(r.status_code, 200)
        self.assertIsNone(r.json()["fundamentals"]["high_52w"])

    def test_returns_company_json(self, lookup, info, divs):
        r = self.client.get("/api/company/IBE.MC/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(set(r.json()), TOP_KEYS)

    def test_known_symbol_skips_lookup(self, lookup, info, divs):
        # Con info de Yahoo basta para saber que existe: sin la descarga extra de lookup
        self.assertEqual(self.client.get("/api/company/IBE.MC/").status_code, 200)
        lookup.assert_not_called()

    def test_empty_info_falls_back_to_lookup(self, lookup, info, divs):
        info.return_value = {}
        self.assertEqual(self.client.get("/api/company/IBE.MC/").status_code, 200)
        lookup.assert_called_once_with("IBE.MC")

    def test_unknown_symbol_returns_404(self, lookup, info, divs):
        info.return_value = {"quoteType": None}
        lookup.return_value = None
        r = self.client.get("/api/company/NOPE/")
        self.assertEqual(r.status_code, 404)
        self.assertIn("NOPE", r.json()["error"])

    def test_flags_watchlist_and_portfolio(self, lookup, info, divs):
        j = self.client.get("/api/company/IBE.MC/").json()
        self.assertFalse(j["in_watchlist"])
        self.assertFalse(j["in_portfolio"])
        WatchlistItem.objects.create(symbol="IBE.MC")
        p = Position.objects.create(name="Iberdrola", symbol="IBE.MC")
        Movement.objects.create(position=p, date="2026-01-02", type="BUY", units=3, amount_eur=30)
        j = self.client.get("/api/company/IBE.MC/").json()
        self.assertTrue(j["in_watchlist"])
        self.assertTrue(j["in_portfolio"])

    def test_in_portfolio_only_with_live_units(self, lookup, info, divs):
        p = Position.objects.create(name="Iberdrola", symbol="IBE.MC")
        Movement.objects.create(position=p, date="2026-01-02", type="BUY", units=10, amount_eur=100)
        Movement.objects.create(position=p, date="2026-02-02", type="SELL", units=10, amount_eur=110)
        self.assertFalse(self.client.get("/api/company/IBE.MC/").json()["in_portfolio"])
        Movement.objects.create(position=p, date="2026-03-02", type="BUY", units=5, amount_eur=55)
        self.assertTrue(self.client.get("/api/company/IBE.MC/").json()["in_portfolio"])

    def test_in_portfolio_false_after_fractional_full_sale(self, lookup, info, divs):
        p = Position.objects.create(name="Iberdrola", symbol="IBE.MC")
        Movement.objects.create(position=p, date="2026-01-02", type="BUY", units="0.1", amount_eur=1)
        Movement.objects.create(position=p, date="2026-01-03", type="BUY", units="0.2", amount_eur=2)
        Movement.objects.create(position=p, date="2026-02-02", type="SELL", units="0.3", amount_eur=3)
        self.assertFalse(self.client.get("/api/company/IBE.MC/").json()["in_portfolio"])

    def test_dividends_failure_keeps_profile(self, lookup, info, divs):
        r = self.client.get("/api/company/IBE.MC/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["dividends"]["by_year"], [])

    def test_symbol_is_uppercased(self, lookup, info, divs):
        self.client.get("/api/company/ibe.mc/")
        info.assert_called_once_with("IBE.MC")
        divs.assert_called_once_with("IBE.MC")

    def test_fuera_de_seguimiento_no_pide_info_en_serie_y_saca_la_region(self, lookup, info, divs):
        # La región sale del símbolo, sin la llamada a Yahoo de resolve_symbol antes del pool
        with mock.patch("stocks.company_views.closed_high_52w", return_value=None) as high:
            self.client.get("/api/company/7203.t/")
        info.assert_called_once_with("7203.T")
        self.assertEqual(high.call_args.args[:2], ("7203.T", "OTHER"))

    def test_region_de_seguimiento_manda(self, lookup, info, divs):
        WatchlistItem.objects.create(symbol="7203.T", name="Toyota", region="US", currency="JPY")
        with mock.patch("stocks.company_views.closed_high_52w", return_value=None) as high:
            self.client.get("/api/company/7203.T/")
        info.assert_called_once_with("7203.T")
        self.assertEqual(high.call_args.args[:2], ("7203.T", "US"))


class GetDividendsTests(TestCase):
    def setUp(self):
        cache.clear()

    @mock.patch("stocks.market_data.yf.Ticker")
    def test_get_dividends_returns_empty_when_yahoo_fails(self, ticker):
        type(ticker.return_value).dividends = mock.PropertyMock(side_effect=RuntimeError("boom"))
        out = market_data.get_dividends("IBE.MC")
        self.assertTrue(out.empty)
