from unittest import mock

from django.core.cache import cache
from django.test import TestCase

KEYS = {"symbol", "name", "exchange", "type", "in_watchlist", "in_portfolio"}


class SymbolSearchApiTests(TestCase):
    def setUp(self):
        cache.clear()

    def test_contract(self):
        with mock.patch("stocks.symbol_search.yf.Search", return_value=mock.Mock(quotes=[])):
            body = self.client.get("/api/symbols/search/?q=santan").json()
        self.assertEqual(body["query"], "santan")
        self.assertTrue(body["results"])
        for row in body["results"]:
            self.assertEqual(set(row), KEYS)
            for k in ("symbol", "name", "exchange"):
                self.assertIsInstance(row[k], str)
            self.assertIn(row["type"], ("EQUITY", "ETF", "MUTUALFUND"))
            self.assertIsInstance(row["in_watchlist"], bool)
            self.assertIsInstance(row["in_portfolio"], bool)
        self.assertEqual(body["results"][0]["symbol"], "SAN.MC")

    def test_missing_q(self):
        resp = self.client.get("/api/symbols/search/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["results"], [])
