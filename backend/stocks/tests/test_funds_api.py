from unittest import mock

import numpy as np
import pandas as pd
from django.test import TestCase

from stocks.models import Fund

SEEDED = ["0P00019W2S.F", "0P00000W6H.F"]


def series(years=6):
    idx = pd.bdate_range("2019-01-01", periods=int(years * 261))
    return pd.Series(np.linspace(100, 150, len(idx)), index=idx)


def post(client, body):
    return client.post("/api/funds/", body, content_type="application/json")


def patch(client, pk, body):
    return client.patch(f"/api/funds/{pk}/", body, content_type="application/json")


class FundsListTests(TestCase):
    def test_seeded_funds_listed(self):
        with mock.patch("stocks.market_data.get_closes", return_value=pd.DataFrame()), mock.patch(
            "stocks.market_data.get_info", return_value={}
        ):
            rows = self.client.get("/api/funds/").json()
        self.assertEqual(sorted(r["symbol"] for r in rows), sorted(SEEDED))
        self.assertTrue(all(r["group"] == "Renta fija" for r in rows))

    def test_list_shape_and_ter_sources(self):
        Fund.objects.all().delete()
        Fund.objects.create(symbol="A", name="A", group="G", ter="0.120", currency="EUR")
        Fund.objects.create(symbol="B", name="B", group="G", currency="EUR")
        Fund.objects.create(symbol="C", name="C", group="G", currency="EUR")
        infos = {"A": {}, "B": {"netExpenseRatio": 0.15}, "C": {}}
        closes = pd.DataFrame({"A": series(), "B": series(), "C": series()})
        with mock.patch("stocks.market_data.get_closes", return_value=closes), mock.patch(
            "stocks.market_data.get_info", side_effect=lambda s: infos[s]
        ):
            rows = {r["symbol"]: r for r in self.client.get("/api/funds/").json()}
        self.assertEqual((rows["A"]["ter"], rows["A"]["ter_source"]), (0.12, "manual"))
        self.assertEqual((rows["B"]["ter"], rows["B"]["ter_source"]), (0.15, "yahoo"))
        self.assertEqual((rows["C"]["ter"], rows["C"]["ter_source"]), (None, None))
        for k in ("id", "isin", "name", "group", "currency", "return_1y", "return_3y", "return_5y",
                  "volatility_3y", "max_drawdown_5y", "first_date"):
            self.assertIn(k, rows["A"])
        self.assertIsNotNone(rows["A"]["return_5y"])

    def test_list_one_symbol_without_data(self):
        closes = pd.DataFrame({SEEDED[0]: series()})
        with mock.patch("stocks.market_data.get_closes", return_value=closes), mock.patch(
            "stocks.market_data.get_info", return_value={}
        ):
            rows = {r["symbol"]: r for r in self.client.get("/api/funds/").json()}
        self.assertIsNotNone(rows[SEEDED[0]]["return_1y"])
        self.assertIsNone(rows[SEEDED[1]]["return_1y"])
        self.assertIsNone(rows[SEEDED[1]]["first_date"])

    def test_list_zero_close_gives_null_metric_not_500(self):
        vals = np.linspace(100, 150, 600)
        vals[300] = 0.0
        idx = pd.bdate_range("2023-01-02", periods=600)
        closes = pd.DataFrame({SEEDED[0]: pd.Series(vals, index=idx), SEEDED[1]: series()})
        with mock.patch("stocks.market_data.get_closes", return_value=closes), mock.patch(
            "stocks.market_data.get_info", return_value={}
        ):
            r = self.client.get("/api/funds/")
        self.assertEqual(r.status_code, 200)
        rows = {x["symbol"]: x for x in r.json()}
        self.assertIsNone(rows[SEEDED[0]]["volatility_3y"])
        self.assertIsNotNone(rows[SEEDED[1]]["volatility_3y"])

    def test_list_single_download(self):
        with mock.patch("stocks.market_data.get_closes", return_value=pd.DataFrame()) as gc, mock.patch(
            "stocks.market_data.get_info", return_value={}
        ):
            self.client.get("/api/funds/")
        gc.assert_called_once()
        self.assertEqual(sorted(gc.call_args.args[0]), sorted(SEEDED))
        self.assertEqual(gc.call_args.kwargs.get("period"), "max")


class FundsSearchTests(TestCase):
    @mock.patch("stocks.funds.search_candidates", return_value=[])
    def test_search_unknown_isin_404(self, _):
        n = Fund.objects.count()
        r = self.client.get("/api/funds/search/?q=IE0000000000")
        self.assertEqual(r.status_code, 404)
        self.assertIn("Yahoo no encuentra", r.json()["error"])
        self.assertEqual(Fund.objects.count(), n)

    def test_search_empty_query_400(self):
        self.assertEqual(self.client.get("/api/funds/search/?q=").status_code, 400)
        self.assertEqual(self.client.get("/api/funds/search/").status_code, 400)

    @mock.patch("stocks.funds.search_candidates")
    def test_search_ok(self, sc):
        sc.return_value = [{"symbol": "VGOV.L", "name": "x", "exchange": "LSE", "currency": "GBP", "quote_type": "ETF"}]
        r = self.client.get("/api/funds/search/?q=VGOV.L")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["candidates"][0]["symbol"], "VGOV.L")


class FundsWriteTests(TestCase):
    LOOKUP = {"symbol": "QDVE.DE", "name": "iShares IT", "region": "EU", "kind": "ETF", "currency": "EUR"}

    def test_create_fund(self):
        with mock.patch("stocks.market_data.lookup", return_value=self.LOOKUP), mock.patch(
            "stocks.market_data.get_closes", return_value=pd.DataFrame()
        ), mock.patch("stocks.market_data.get_info", return_value={}):
            r = post(self.client, {"symbol": " qdve.de ", "group": "Renta variable", "ter": 0.15})
        self.assertEqual(r.status_code, 201)
        body = r.json()
        self.assertEqual(body["symbol"], "QDVE.DE")
        self.assertEqual(body["name"], "iShares IT")
        self.assertEqual(body["currency"], "EUR")
        self.assertEqual(body["ter"], 0.15)
        self.assertEqual(body["ter_source"], "manual")

    def test_create_duplicate_409(self):
        with mock.patch("stocks.market_data.lookup", return_value=self.LOOKUP):
            r = post(self.client, {"symbol": SEEDED[0], "group": "X"})
        self.assertEqual(r.status_code, 409)
        self.assertIn("ya está en la lista", r.json()["error"])

    def test_create_unknown_symbol_400(self):
        with mock.patch("stocks.market_data.lookup", return_value=None):
            r = post(self.client, {"symbol": "NOPE", "group": "X"})
        self.assertEqual(r.status_code, 400)
        self.assertFalse(Fund.objects.filter(symbol="NOPE").exists())

    def test_create_invalid_ter_400(self):
        with mock.patch("stocks.market_data.lookup", return_value=self.LOOKUP):
            for bad in (-1, 11, "abc"):
                r = post(self.client, {"symbol": "QDVE.DE", "group": "X", "ter": bad})
                self.assertEqual(r.status_code, 400, bad)
        self.assertFalse(Fund.objects.filter(symbol="QDVE.DE").exists())

    def test_create_requires_group_400(self):
        with mock.patch("stocks.market_data.lookup", return_value=self.LOOKUP):
            for body in ({"symbol": "QDVE.DE"}, {"symbol": "QDVE.DE", "group": "   "}):
                self.assertEqual(post(self.client, body).status_code, 400)

    def test_patch_group_and_clear_ter(self):
        f = Fund.objects.create(symbol="A", name="A", group="G", ter="0.200", currency="EUR")
        with mock.patch("stocks.market_data.get_closes", return_value=pd.DataFrame()), mock.patch(
            "stocks.market_data.get_info", return_value={"netExpenseRatio": 0.3}
        ):
            r = patch(self.client, f.pk, {"group": "Nuevo"})
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()["group"], "Nuevo")
            self.assertEqual(r.json()["ter_source"], "manual")
            r = patch(self.client, f.pk, {"ter": None})
        self.assertEqual(r.status_code, 200)
        self.assertEqual((r.json()["ter"], r.json()["ter_source"]), (0.3, "yahoo"))
        f.refresh_from_db()
        self.assertIsNone(f.ter)

    def test_patch_unknown_404(self):
        self.assertEqual(patch(self.client, 9999, {"group": "x"}).status_code, 404)

    def test_delete_fund_204(self):
        f = Fund.objects.create(symbol="A", name="A", group="G")
        self.assertEqual(self.client.delete(f"/api/funds/{f.pk}/").status_code, 204)
        self.assertEqual(self.client.delete(f"/api/funds/{f.pk}/").status_code, 404)
