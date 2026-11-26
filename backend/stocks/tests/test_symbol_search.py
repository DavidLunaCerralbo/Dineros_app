import time
from unittest import mock

from django.core.cache import cache
from django.test import TestCase

from stocks import symbol_search
from stocks.models import Position, WatchlistItem


def quote(symbol, exchange, qtype="EQUITY", longname=None, shortname=None):
    q = {"symbol": symbol, "exchange": exchange, "quoteType": qtype}
    if longname:
        q["longname"] = longname
    if shortname:
        q["shortname"] = shortname
    return q


def yahoo(quotes):
    """Parche de yf.Search que devuelve esas cotizaciones."""
    return mock.patch("stocks.symbol_search.yf.Search", return_value=mock.Mock(quotes=quotes))


class SymbolSearchTests(TestCase):
    def setUp(self):
        cache.clear()
        symbol_search._local_constituents.cache_clear()

    def test_normalize(self):
        self.assertEqual(symbol_search.normalize("BANCO SANTANDER, S.A."), "banco santander")
        self.assertEqual(symbol_search.normalize("Société Générale"), "societe generale")

    def test_short_query_empty(self):
        with mock.patch("stocks.symbol_search.yf.Search") as m:
            self.assertEqual(symbol_search.search("s"), [])
            self.assertEqual(symbol_search.search("  a "), [])
        m.assert_not_called()

    def test_prefix_name_local_first(self):
        with yahoo([quote("SAN", "NYQ", shortname="Banco Santander ADR"), quote("SAN.MC", "MCE", shortname="BCO SANTANDER")]):
            rows = symbol_search.search("santan")
        self.assertEqual(rows[0]["symbol"], "SAN.MC")
        self.assertEqual(rows[0]["name"], "Santander")
        self.assertEqual(rows[0]["exchange"], "Madrid")

    def test_typo_finds_local(self):
        with yahoo([]):
            self.assertIn("SAN.MC", [r["symbol"] for r in symbol_search.search("santnder")])
            self.assertIn("ITX.MC", [r["symbol"] for r in symbol_search.search("inditx")])

    def test_inditex_includes_madrid(self):
        with yahoo([quote("IXD1.DE", "GER", shortname="Inditex"), quote("ZARA.NE", "NEO", shortname="Inditex CDR")]):
            rows = symbol_search.search("inditex")
        self.assertEqual(rows[0]["symbol"], "ITX.MC")

    def test_exact_symbol_first(self):
        with yahoo([quote("APLE", "NYQ", shortname="Apple Hospitality"), quote("AAPL", "NMS", shortname="Apple Inc.")]):
            rows = symbol_search.search("AAPL")
        self.assertEqual(rows[0]["symbol"], "AAPL")

    def test_filters_types(self):
        quotes = [
            quote("F1", "CME", "FUTURE", shortname="Fut"),
            quote("I1", "SNP", "INDEX", shortname="Idx"),
            quote("C1", "CCY", "CURRENCY", shortname="Cur"),
            quote("E1", "NYQ", "ETF", shortname="Etf"),
            quote("M1", "NAS", "MUTUALFUND", shortname="Mf"),
        ]
        with yahoo(quotes):
            rows = symbol_search.search("zzzzqq")
        self.assertEqual(sorted(r["type"] for r in rows), ["ETF", "MUTUALFUND"])

    def test_yahoo_error_falls_back(self):
        with mock.patch("stocks.symbol_search.yf.Search", side_effect=Exception("boom")):
            rows = symbol_search.search("santander")
        self.assertIn("SAN.MC", [r["symbol"] for r in rows])

    def test_yahoo_timeout(self):
        with mock.patch("stocks.symbol_search.yf.Search", side_effect=lambda *a, **k: time.sleep(5)), mock.patch(
            "stocks.symbol_search.YAHOO_TIMEOUT", 0.2
        ):
            start = time.monotonic()
            rows = symbol_search.search("santander")
        self.assertLess(time.monotonic() - start, 1)
        self.assertIn("SAN.MC", [r["symbol"] for r in rows])

    def test_dedup_and_limit(self):
        with yahoo([quote("SAN.MC", "MCE", shortname="BCO SANTANDER")]):
            rows = symbol_search.search("santander")
        self.assertEqual([r["symbol"] for r in rows].count("SAN.MC"), 1)
        many = [quote(f"XA{i}", "NYQ", shortname=f"Xa {i}") for i in range(10)]
        with yahoo(many):
            self.assertLessEqual(len(symbol_search.search("xa")), 8)

    def test_primary_exchange_before_secondary(self):
        quotes = [
            quote("IBE1.DE", "GER", shortname="Zzq Corp"),
            quote("IBDRY", "PNK", shortname="Zzq ADR"),
            quote("IBE.MC", "MCE", shortname="Zzq SA"),
        ]
        with yahoo(quotes):
            symbols = [r["symbol"] for r in symbol_search.search("zzq")]
        self.assertLess(symbols.index("IBE.MC"), symbols.index("IBE1.DE"))
        self.assertLess(symbols.index("IBE.MC"), symbols.index("IBDRY"))

    def test_flags(self):
        WatchlistItem.objects.all().delete()  # la migración siembra una lista inicial
        WatchlistItem.objects.create(symbol="SAN.MC", name="Santander")
        WatchlistItem.objects.create(symbol="ASML.AS", name="ASML Holding", kind="EQUITY")
        Position.objects.create(name="Apple", source="YAHOO", symbol="AAPL")
        with yahoo([]):
            san = symbol_search.search("santander")[0]
            aapl = [r for r in symbol_search.search("aapl") if r["symbol"] == "AAPL"][0]
            asml = [r for r in symbol_search.search("asml") if r["symbol"] == "ASML.AS"][0]
        self.assertTrue(san["in_watchlist"])
        self.assertFalse(san["in_portfolio"])
        self.assertTrue(aapl["in_portfolio"])
        self.assertFalse(aapl["in_watchlist"])
        self.assertEqual(asml["exchange"], "Ámsterdam")
        self.assertEqual(asml["name"], "ASML Holding")

    def test_us_without_suffix(self):
        with yahoo([]):
            rows = [r for r in symbol_search.search("msft") if r["symbol"] == "MSFT"]
        self.assertEqual(rows[0]["exchange"], "EE. UU.")

    def test_yahoo_cached(self):
        with yahoo([quote("QQQQ", "NMS", shortname="Qqqq")]) as m:
            symbol_search.search("qqqq")
            symbol_search.search("qqqq")
        self.assertEqual(m.call_count, 1)
        with yahoo([]) as m:
            symbol_search.search("wwww")
            symbol_search.search("wwww")
        self.assertEqual(m.call_count, 2)

    def test_stopword_ticker_searched_by_symbol(self):
        with yahoo([quote("SE", "NYQ", shortname="Sea Limited")]):
            rows = symbol_search.search("SE")
        self.assertEqual(rows[0]["symbol"], "SE")

    def test_yahoo_exact_symbol_survives_local_crowd(self):
        local = tuple((f"AM{i}", f"Amx {i}") for i in range(9))
        with mock.patch("stocks.symbol_search._local_constituents", return_value=local), yahoo(
            [quote("AM", "NYQ", shortname="Antero Midstream")]
        ):
            rows = symbol_search.search("AM")
        self.assertEqual(rows[0]["symbol"], "AM")
