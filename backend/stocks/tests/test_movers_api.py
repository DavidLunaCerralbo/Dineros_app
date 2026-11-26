from unittest import mock

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from stocks.models import UniverseScan


def _row(symbol, times_normal, ok=True):
    return {
        "symbol": symbol,
        "name": f"{symbol} Inc",
        "currency": "USD",
        "price": 10.0,
        "change_1d": 0.01,
        "change_5d": 0.05,
        "times_normal": times_normal,
        "spark_3m": [1.0, 2.0, 3.0],
        "from_52w_high": -0.1,
        "ok": ok,
    }


@mock.patch("stocks.scanner.threading.Thread")
class MoversApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def _scan(self, rows, universe="sp500"):
        UniverseScan.objects.create(universe=universe, updated_at=timezone.now(), rows=rows)

    def test_orders_by_times_normal_with_nulls_last(self, thread):
        self._scan([_row("A", 1.2), _row("B", None), _row("C", 4.8), _row("D", 3.1), _row("E", 9.9, ok=False)])
        body = self.client.get("/api/movers/?universe=sp500").json()
        self.assertEqual([r["symbol"] for r in body["results"]], ["C", "D", "A", "B"])

    def test_response_shape(self, thread):
        self._scan([_row("A", 2.0)])
        body = self.client.get("/api/movers/").json()
        self.assertEqual(body["universe"], "sp500")
        self.assertEqual(set(body["scan"]), {"running", "updated_at", "error", "count"})
        for key in ("change_5d", "times_normal", "spark_3m", "change_1d", "from_52w_high", "price", "name", "currency"):
            self.assertIn(key, body["results"][0])

    def test_unknown_universe_400(self, thread):
        for universe in ("watchlist", "xx"):
            response = self.client.get(f"/api/movers/?universe={universe}")
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.json()["error"], "Universo no válido.")

    def test_old_rows_without_new_fields_force_rescan(self, thread):
        row = _row("A", 1.0)
        del row["times_normal"]
        self._scan([row])
        body = self.client.get("/api/movers/").json()
        thread.assert_called_once()
        self.assertTrue(body["scan"]["running"])

    def test_fresh_complete_rows_do_not_rescan(self, thread):
        self._scan([_row("A", 1.0)])
        self.client.get("/api/movers/")
        thread.assert_not_called()

    def test_failed_rescan_does_not_loop(self, thread):
        row = _row("A", 1.0)
        del row["times_normal"]
        UniverseScan.objects.create(universe="sp500", updated_at=timezone.now(), rows=[row], status="error", error="boom")
        self.client.get("/api/movers/")
        thread.assert_not_called()
