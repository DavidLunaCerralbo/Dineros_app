from unittest import mock

import numpy as np
import pandas as pd
from django.test import TestCase

from stocks.models import Fund


def frame(**cols):
    idx = pd.bdate_range("2023-01-02", periods=300)
    return pd.DataFrame({k: pd.Series(np.linspace(100, v, len(idx)), index=idx) for k, v in cols.items()})


class CompareApiTests(TestCase):
    def setUp(self):
        Fund.objects.all().delete()
        self.a = Fund.objects.create(symbol="A", name="Fondo A", group="G", currency="EUR")
        self.b = Fund.objects.create(symbol="B", name="Fondo B", group="G", currency="EUR")

    def get(self, query, closes=None):
        closes = frame(A=120, B=110) if closes is None else closes
        with mock.patch("stocks.market_data.get_closes", return_value=closes) as m:
            r = self.client.get("/api/funds/compare/" + query)
        return r, m

    def test_compare_ok_shape(self):
        r, _ = self.get(f"?ids={self.a.id},{self.b.id}&range=max")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        for k in ("range", "start", "end", "clipped_by", "mixed_currencies", "dates", "series", "totals"):
            self.assertIn(k, body)
        self.assertEqual(body["range"], "max")
        self.assertEqual(body["series"][0]["name"], "Fondo A")
        self.assertEqual(body["series"][0]["currency"], "EUR")
        self.assertEqual(len(body["series"][0]["values"]), len(body["dates"]))
        self.assertEqual(body["totals"][0]["id"], self.a.id)
        self.assertAlmostEqual(body["totals"][0]["total_return"], 0.2, places=3)
        self.assertFalse(body["mixed_currencies"])

    def test_clipped_by_name(self):
        closes = frame(A=120, B=110)
        closes.loc[closes.index[:100], "B"] = np.nan
        r, _ = self.get(f"?ids={self.a.id},{self.b.id}&range=3a", closes)
        body = r.json()
        self.assertEqual(body["clipped_by"], "Fondo B")
        self.assertEqual(body["start"], closes.index[100].date().isoformat())

    def test_compare_single_download_of_all_funds(self):
        Fund.objects.create(symbol="C", name="Fondo C", group="G", currency="EUR")
        _, m = self.get(f"?ids={self.a.id},{self.b.id}&range=3a")
        m.assert_called_once()
        self.assertEqual(sorted(m.call_args.args[0]), ["A", "B", "C"])
        self.assertEqual(m.call_args.kwargs, {"period": "max"})

    def test_compare_needs_two_ids_400(self):
        for q in (f"?ids={self.a.id}", f"?ids={self.a.id},{self.a.id}"):
            r, _ = self.get(q)
            self.assertEqual(r.status_code, 400)
            self.assertIn("error", r.json())

    def test_compare_bad_range_400(self):
        r, _ = self.get(f"?ids={self.a.id},{self.b.id}&range=9a")
        self.assertEqual(r.status_code, 400)

    def test_compare_unknown_id_404(self):
        r, _ = self.get(f"?ids={self.a.id},9999&range=3a")
        self.assertEqual(r.status_code, 404)
        self.assertIn("error", r.json())

    def test_compare_mixed_currencies(self):
        self.b.currency = "USD"
        self.b.save()
        r, _ = self.get(f"?ids={self.a.id},{self.b.id}&range=3a")
        self.assertTrue(r.json()["mixed_currencies"])

    def test_compare_no_common_dates_422(self):
        closes = frame(A=120, B=110)
        closes.loc[closes.index[:150], "B"] = np.nan
        closes.loc[closes.index[150:], "A"] = np.nan
        r, _ = self.get(f"?ids={self.a.id},{self.b.id}&range=3a", closes)
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json()["error"], "Estos fondos no tienen fechas en común.")

    def test_compare_more_than_six_ids_400(self):
        extra = [Fund.objects.create(symbol=f"X{i}", name=f"X{i}", group="G", currency="EUR") for i in range(5)]
        ids = ",".join(str(f.id) for f in [self.a, self.b, *extra])
        cols = {f.symbol: 110 for f in [self.a, self.b, *extra]}
        r, _ = self.get(f"?ids={ids}&range=3a", frame(**cols))
        self.assertEqual(r.status_code, 400)
        self.assertIn("6", r.json()["error"])

    def test_compare_fund_without_closes_502(self):
        closes = frame(A=120, B=110)
        closes["B"] = np.nan
        r, _ = self.get(f"?ids={self.a.id},{self.b.id}&range=3a", closes)
        self.assertEqual(r.status_code, 502)
        self.assertEqual(r.json()["error"], "Yahoo no ha dado precios de Fondo B.")

    def test_compare_fund_missing_column_502(self):
        r, _ = self.get(f"?ids={self.a.id},{self.b.id}&range=3a", frame(A=120))
        self.assertEqual(r.status_code, 502)
        self.assertEqual(r.json()["error"], "Yahoo no ha dado precios de Fondo B.")
