from datetime import timedelta
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from stocks import scanner
from stocks.models import UniverseScan


@mock.patch("stocks.scanner.threading.Thread")
class StartScanTests(TestCase):
    def test_first_request_starts_scan(self, thread):
        scan = scanner.start_scan("ibex35")
        thread.assert_called_once()
        self.assertTrue(scanner.is_running(scan))

    def test_fresh_data_does_not_rescan_unless_forced(self, thread):
        UniverseScan.objects.create(universe="ibex35", updated_at=timezone.now())
        scanner.start_scan("ibex35")
        thread.assert_not_called()
        scanner.start_scan("ibex35", force=True)
        thread.assert_called_once()

    def test_stale_data_rescans(self, thread):
        UniverseScan.objects.create(universe="ibex35", updated_at=timezone.now() - timedelta(hours=13))
        scanner.start_scan("ibex35")
        thread.assert_called_once()

    def test_running_scan_is_not_duplicated_but_stuck_one_is_restarted(self, thread):
        UniverseScan.objects.create(universe="ibex35", status="running", started_at=timezone.now())
        scanner.start_scan("ibex35", force=True)
        thread.assert_not_called()
        UniverseScan.objects.filter(pk="ibex35").update(started_at=timezone.now() - timedelta(hours=1))
        scanner.start_scan("ibex35")
        thread.assert_called_once()

    def test_failed_scan_waits_before_retrying_alone(self, thread):
        # Datos viejos y el último intento falló hace poco: no se relanza en cada consulta
        UniverseScan.objects.create(
            universe="ibex35", status="error", error="boom", started_at=timezone.now(), updated_at=timezone.now() - timedelta(days=3)
        )
        scan = scanner.start_scan("ibex35")
        thread.assert_not_called()
        self.assertFalse(scanner.is_running(scan))
        # Pasado el rato de espera sí se reintenta, y el botón de actualizar siempre puede forzarlo
        scanner.start_scan("ibex35", force=True)
        thread.assert_called_once()
        UniverseScan.objects.filter(pk="ibex35").update(status="error", started_at=timezone.now() - scanner.RETRY_AFTER_ERROR - timedelta(minutes=1))
        scanner.start_scan("ibex35")
        self.assertEqual(thread.call_count, 2)


class RunScanTests(TestCase):
    @mock.patch("stocks.scanner.scan_rows", side_effect=RuntimeError("Yahoo caído"))
    def test_failure_is_recorded(self, _):
        UniverseScan.objects.create(universe="ibex35", status="running", started_at=timezone.now())
        scanner._run("ibex35")
        scan = UniverseScan.objects.get(pk="ibex35")
        self.assertEqual(scan.status, "error")
        self.assertIn("Yahoo caído", scan.error)

    @mock.patch("stocks.scanner.scan_rows", return_value=[{"symbol": "SAN.MC", "ok": True}])
    def test_success_stores_rows(self, _):
        UniverseScan.objects.create(universe="ibex35", status="running", started_at=timezone.now())
        scanner._run("ibex35")
        scan = UniverseScan.objects.get(pk="ibex35")
        self.assertEqual(scan.status, "idle")
        self.assertEqual(scan.rows[0]["symbol"], "SAN.MC")
        self.assertIsNotNone(scan.updated_at)


class UniverseApiTests(TestCase):
    def test_rejects_unknown_universe(self):
        self.assertEqual(self.client.get("/api/opportunities/?universe=dax").status_code, 400)
        self.assertEqual(self.client.post("/api/universes/dax/refresh/", content_type="application/json").status_code, 400)

    @mock.patch("stocks.scanner.threading.Thread")
    def test_index_opportunities_use_stored_scan(self, _):
        UniverseScan.objects.create(
            universe="sp500",
            updated_at=timezone.now(),
            rows=[{"symbol": "X", "from_52w_high": -0.3, "pe": 30, "ok": True}, {"symbol": "Y", "from_52w_high": -0.01, "pe": 30, "ok": True}],
        )
        body = self.client.get("/api/opportunities/?universe=sp500").json()
        self.assertEqual([r["symbol"] for r in body["results"]], ["X"])
        self.assertFalse(body["scan"]["running"])
        self.assertEqual(body["scan"]["count"], 2)


class ScanRowsTests(TestCase):
    @mock.patch("stocks.scanner.constituents", return_value=[{"symbol": "A", "name": "A"}, {"symbol": "B", "name": "B"}])
    @mock.patch("stocks.market_data.get_fundamentals")
    @mock.patch("stocks.market_data.get_closes")
    def test_keeps_previous_fundamentals_when_yahoo_returns_none(self, closes, funds, _):
        import pandas as pd

        idx = pd.bdate_range(end="2026-11-03", periods=3)
        closes.return_value = pd.DataFrame({"A": [1.0, 2.0, 3.0], "B": [1.0, 1.0, 1.0]}, index=idx)
        empty = {"pe": None, "forward_pe": None, "market_cap": None, "dividend_yield": None}
        funds.return_value = {"A": {**empty, "pe": 20.0}, "B": empty}
        prev = [{"symbol": "A", "pe": 5.0}, {"symbol": "B", "pe": 9.0, "market_cap": 1e9}]
        rows = {r["symbol"]: r for r in scanner.scan_rows("ibex35", prev)}
        self.assertEqual(rows["A"]["pe"], 20.0)
        self.assertEqual(rows["B"]["pe"], 9.0)
        self.assertEqual(rows["B"]["market_cap"], 1e9)
        self.assertEqual(rows["A"]["price"], 3.0)

    @mock.patch("stocks.scanner.constituents", return_value=[{"symbol": "A", "name": "A"}])
    @mock.patch("stocks.market_data.get_fundamentals")
    @mock.patch("stocks.market_data.get_closes")
    def test_scan_rows_include_spark(self, closes, funds, _):
        import pandas as pd

        idx = pd.bdate_range(end="2026-11-03", periods=80)
        closes.return_value = pd.DataFrame({"A": [100.0 + (i % 7) for i in range(80)]}, index=idx)
        funds.return_value = {"A": {"pe": None, "forward_pe": None, "market_cap": None, "dividend_yield": None}}
        row = scanner.scan_rows("ibex35")[0]
        self.assertIsInstance(row["spark_3m"], list)
        self.assertEqual(len(row["spark_3m"]), 63)
        self.assertIn("times_normal", row)
        self.assertIsNotNone(row["times_normal"])

    @mock.patch("stocks.scanner.constituents", return_value=[{"symbol": "A", "name": "A"}])
    @mock.patch("stocks.market_data.get_fundamentals")
    @mock.patch("stocks.market_data.get_closes")
    def test_filas_con_dos_bases(self, closes, funds, _):
        import pandas as pd

        idx = pd.bdate_range(end="2026-11-03", periods=300)
        nominal = pd.DataFrame({"A": [100.0] * 299 + [98.0]}, index=idx)
        ajustada = pd.DataFrame({"A": [98.0] * 300}, index=idx)
        closes.side_effect = lambda symbols, period="2y", adjusted=True: ajustada if adjusted else nominal
        funds.return_value = {"A": {"pe": None, "forward_pe": None, "market_cap": None, "dividend_yield": None}}
        row = scanner.scan_rows("ibex35")[0]
        self.assertAlmostEqual(row["from_52w_high"], -0.02)
        self.assertAlmostEqual(row["return_1y"], 0.0)
