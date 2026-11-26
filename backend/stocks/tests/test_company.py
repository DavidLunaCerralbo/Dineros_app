from datetime import date

import pandas as pd
from django.test import SimpleTestCase

from stocks.company import build_company

INFO = {
    "quoteType": "EQUITY",
    "longName": "Iberdrola, S.A.",
    "currency": "EUR",
    "regularMarketPrice": 12.85,
    "regularMarketChangePercent": 0.9,
    "sector": "Utilities",
    "industry": "Utilities - Regulated Electric",
    "country": "Spain",
    "marketCap": 82500000000,
    "trailingPE": 17.2,
    "forwardPE": 15.1,
    "trailingEps": 0.75,
    "totalRevenue": 44700000000,
    "profitMargins": 0.12,
    "debtToEquity": 120.5,
    "returnOnEquity": 0.11,
    "beta": 0.62,
    "fiftyTwoWeekHigh": 13.4,
    "fiftyTwoWeekLow": 10.9,
    "dividendYield": 4.1,
    "payoutRatio": 0.65,
    "lastDividendValue": 0.23,
    "exDividendDate": 1785369600,
}

TODAY = date(2026, 11, 4)
EMPTY = pd.Series([], dtype=float)


class BuildCompanyTests(SimpleTestCase):
    def test_includes_industry(self):
        self.assertEqual(build_company("IBE.MC", INFO, EMPTY, TODAY)["industry"], "Utilities - Regulated Electric")
        self.assertIsNone(build_company("IBE.MC", {}, EMPTY, TODAY)["industry"])

    def test_sector_e_industria_de_yahoo_traducidos_por_clave(self):
        info = {**INFO, "sectorKey": "utilities", "industryKey": "utilities-regulated-electric"}
        c = build_company("IBE.MC", info, EMPTY, TODAY)
        self.assertEqual(c["sector"], "Servicios públicos")
        self.assertEqual(c["industry"], "Servicios públicos - Electricidad regulada")
        nueva = {**INFO, "sectorKey": "technology", "sector": "Technology", "industry": "Brand New", "industryKey": "zzz"}
        c = build_company("X", nueva, EMPTY, TODAY)
        self.assertEqual((c["sector"], c["industry"]), ("Tecnología", "Brand New"))

    def test_high_52w_viene_del_parametro(self):
        self.assertEqual(build_company("IBE.MC", INFO, EMPTY, TODAY, high_52w=12.5)["fundamentals"]["high_52w"], 12.5)
        self.assertIsNone(build_company("IBE.MC", INFO, EMPTY, TODAY)["fundamentals"]["high_52w"])

    def test_maps_info_fields_and_converts_percentages(self):
        c = build_company("IBE.MC", INFO, EMPTY, TODAY)
        self.assertEqual(c["symbol"], "IBE.MC")
        self.assertEqual(c["name"], "Iberdrola, S.A.")
        self.assertEqual(c["kind"], "EQUITY")
        self.assertEqual(c["currency"], "EUR")
        self.assertEqual(c["price"], 12.85)
        self.assertAlmostEqual(c["change_pct"], 0.009)
        self.assertEqual(c["sector"], "Utilities")
        self.assertEqual(c["country"], "Spain")
        f = c["fundamentals"]
        self.assertEqual(f["market_cap"], 82500000000)
        self.assertEqual(f["pe"], 17.2)
        self.assertEqual(f["forward_pe"], 15.1)
        self.assertEqual(f["eps"], 0.75)
        self.assertEqual(f["revenue"], 44700000000)
        self.assertEqual(f["profit_margin"], 0.12)
        self.assertAlmostEqual(f["debt_to_equity"], 1.205)
        self.assertEqual(f["roe"], 0.11)
        self.assertEqual(f["beta"], 0.62)
        self.assertIsNone(f["high_52w"])
        self.assertEqual(f["low_52w"], 10.9)
        d = c["dividends"]
        self.assertAlmostEqual(d["yield"], 0.041)
        self.assertEqual(d["payout"], 0.65)

    def test_last_dividend_and_ex_date(self):
        d = build_company("IBE.MC", INFO, EMPTY, TODAY)["dividends"]
        self.assertEqual(d["last_amount"], 0.23)
        self.assertEqual(d["last_ex_date"], "2026-07-30")

    def test_dividends_by_year_last_10_with_partial_current_year(self):
        idx = pd.to_datetime([f"{y}-06-15" for y in range(2012, 2027)] + [f"{y}-12-15" for y in range(2012, 2027)])
        divs = pd.Series(0.5, index=idx).sort_index()
        by_year = build_company("IBE.MC", INFO, divs, TODAY)["dividends"]["by_year"]
        self.assertEqual([r["year"] for r in by_year], list(range(2017, 2027)))
        self.assertTrue(all(r["total"] == 1.0 for r in by_year))
        self.assertEqual([r["year"] for r in by_year if r["partial"]], [2026])

    def test_financial_currency_from_info(self):
        self.assertEqual(build_company("X", {**INFO, "financialCurrency": "TWD"}, EMPTY, TODAY)["financial_currency"], "TWD")
        self.assertIsNone(build_company("X", INFO, EMPTY, TODAY)["financial_currency"])

    def test_by_year_fills_gap_years_with_zero(self):
        divs = pd.Series([0.3, 0.12], index=pd.to_datetime(["2019-06-15", "2022-06-15"]))
        by_year = build_company("X", INFO, divs, date(2023, 3, 1))["dividends"]["by_year"]
        self.assertEqual(
            by_year,
            [
                {"year": 2019, "total": 0.3, "partial": False},
                {"year": 2020, "total": 0, "partial": False},
                {"year": 2021, "total": 0, "partial": False},
                {"year": 2022, "total": 0.12, "partial": False},
            ],
        )

    def test_by_year_single_year(self):
        divs = pd.Series([0.3], index=pd.to_datetime(["2022-06-15"]))
        by_year = build_company("X", INFO, divs, date(2023, 3, 1))["dividends"]["by_year"]
        self.assertEqual(by_year, [{"year": 2022, "total": 0.3, "partial": False}])

    def test_by_year_long_gap_max_ten(self):
        dates = ["2005-06-15"] + [f"{y}-06-15" for y in range(2018, 2027)]
        divs = pd.Series(1.0, index=pd.to_datetime(dates))
        by_year = build_company("X", INFO, divs, date(2026, 6, 1))["dividends"]["by_year"]
        self.assertEqual([r["year"] for r in by_year], list(range(2017, 2027)))
        self.assertEqual(by_year[0]["total"], 0)
        self.assertEqual([r["year"] for r in by_year if r["partial"]], [2026])

    def test_by_year_suspended_until_today(self):
        divs = pd.Series(1.0, index=pd.to_datetime([f"{y}-06-15" for y in range(2015, 2023)]))
        by_year = build_company("X", INFO, divs, date(2026, 6, 1))["dividends"]["by_year"]
        self.assertEqual([r["year"] for r in by_year], list(range(2016, 2026)))
        self.assertEqual([r["total"] for r in by_year if r["year"] >= 2023], [0, 0, 0])
        self.assertFalse(any(r["partial"] for r in by_year))

    def test_by_year_nothing_in_window(self):
        divs = pd.Series([1.0], index=pd.to_datetime(["2010-06-15"]))
        self.assertEqual(build_company("X", INFO, divs, date(2026, 6, 1))["dividends"]["by_year"], [])

    def test_fund_without_fundamentals_returns_nulls(self):
        c = build_company("FUND", {"quoteType": "MUTUALFUND"}, EMPTY, TODAY)
        self.assertEqual(c["kind"], "MUTUALFUND")
        self.assertEqual(c["dividends"]["by_year"], [])
        for k in ("price", "change_pct", "sector", "country", "currency"):
            self.assertIsNone(c[k])
        self.assertTrue(all(v is None for v in c["fundamentals"].values()))
        d = c["dividends"]
        for k in ("yield", "payout", "last_amount", "last_ex_date"):
            self.assertIsNone(d[k])

    def test_non_finite_values_become_null(self):
        for bad in (float("inf"), "Infinity"):
            c = build_company("X", {**INFO, "trailingPE": bad}, EMPTY, TODAY)
            self.assertIsNone(c["fundamentals"]["pe"])

    def test_etf_uses_total_assets_and_yield(self):
        info = {"quoteType": "ETF", "totalAssets": 5.0e11, "yield": 0.012}
        c = build_company("SPY", info, EMPTY, TODAY)
        self.assertEqual(c["fundamentals"]["market_cap"], 5.0e11)
        self.assertAlmostEqual(c["dividends"]["yield"], 0.012)

    def test_fund_uses_net_assets(self):
        c = build_company("FUND", {"quoteType": "MUTUALFUND", "netAssets": 2.0e9}, EMPTY, TODAY)
        self.assertEqual(c["fundamentals"]["market_cap"], 2.0e9)
