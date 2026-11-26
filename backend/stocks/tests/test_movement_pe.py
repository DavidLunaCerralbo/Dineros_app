from datetime import date, timedelta
from decimal import Decimal
from unittest import mock

import pandas as pd
from django.test import TestCase

from stocks.models import Movement, Position

JSON = "application/json"
TODAY = date(2026, 11, 4)
FUNDS = {"X": {"pe": 14.137}}


@mock.patch("stocks.portfolio_views._today", return_value=TODAY)
class MovementPeTests(TestCase):
    def setUp(self):
        patcher = mock.patch("stocks.market_data.get_splits", return_value=pd.Series(dtype=float))
        patcher.start()
        self.addCleanup(patcher.stop)

    def yahoo_position(self):
        return Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency="EUR")

    def post(self, p, body):
        return self.client.post(f"/api/portfolio/positions/{p.id}/movements/", body, content_type=JSON)

    def buy(self, day):
        return {"date": day, "type": "BUY", "units": 10, "price": 5}

    @mock.patch("stocks.market_data.get_fundamentals", return_value=FUNDS)
    def test_new_movement_within_7_days_stores_pe(self, funds, _):
        p = self.yahoo_position()
        r = self.post(p, self.buy("2026-10-29"))
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["pe"], 14.14)
        self.assertEqual(Movement.objects.get().pe, Decimal("14.14"))

    @mock.patch("stocks.market_data.get_fundamentals", return_value=FUNDS)
    def test_movement_older_than_7_days_has_no_pe(self, funds, _):
        p = self.yahoo_position()
        r = self.post(p, self.buy("2026-10-27"))
        self.assertEqual(r.status_code, 201, r.content)
        self.assertIsNone(r.json()["pe"])
        funds.assert_not_called()

    @mock.patch("stocks.market_data.get_fundamentals", side_effect=Exception("boom"))
    def test_movement_saved_when_fundamentals_fail(self, funds, _):
        p = self.yahoo_position()
        r = self.post(p, self.buy("2026-10-29"))
        self.assertEqual(r.status_code, 201, r.content)
        self.assertIsNone(r.json()["pe"])

    @mock.patch("stocks.market_data.get_fundamentals", return_value=FUNDS)
    def test_manual_movement_has_no_pe(self, funds, _):
        p = Position.objects.create(name="Fondo", kind="FUND", source="MANUAL", currency="EUR")
        r = self.post(p, {"date": "2026-10-29", "type": "BUY", "amount_eur": 100})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertIsNone(r.json()["pe"])
        funds.assert_not_called()

    def test_edit_without_date_change_keeps_pe(self, _):
        p = self.yahoo_position()
        with mock.patch("stocks.market_data.get_fundamentals", return_value=FUNDS):
            mid = self.post(p, self.buy("2026-10-29")).json()["id"]
        with mock.patch("stocks.market_data.get_fundamentals") as funds:
            r = self.client.patch(f"/api/portfolio/movements/{mid}/", {"units": 4}, content_type=JSON)
            funds.assert_not_called()
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["pe"], 14.14)

    def test_edit_date_to_old_clears_pe(self, _):
        p = self.yahoo_position()
        with mock.patch("stocks.market_data.get_fundamentals", return_value=FUNDS):
            mid = self.post(p, self.buy("2026-10-29")).json()["id"]
        old = (TODAY - timedelta(days=30)).isoformat()
        r = self.client.patch(f"/api/portfolio/movements/{mid}/", {"date": old}, content_type=JSON)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertIsNone(r.json()["pe"])

    def test_editar_no_llama_a_yahoo(self, _):
        p = self.yahoo_position()
        with mock.patch("stocks.market_data.get_fundamentals", return_value=FUNDS):
            mid = self.post(p, self.buy("2026-10-29")).json()["id"]
        with mock.patch("yfinance.Ticker", side_effect=AssertionError("red")) as ticker:
            r1 = self.client.patch(f"/api/portfolio/movements/{mid}/", {"units": 4}, content_type=JSON)
            old = (TODAY - timedelta(days=30)).isoformat()
            r2 = self.client.patch(f"/api/portfolio/movements/{mid}/", {"date": old}, content_type=JSON)
            ticker.assert_not_called()
        self.assertEqual(r1.status_code, 200, r1.content)
        self.assertEqual(r2.status_code, 200, r2.content)
