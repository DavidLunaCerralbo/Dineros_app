from unittest import mock

from django.test import TestCase

from stocks import market_data
from stocks.models import WatchlistItem


class WatchlistApiTests(TestCase):
    def setUp(self):
        WatchlistItem.objects.all().delete()

    @mock.patch("stocks.market_data.lookup")
    def test_add_symbol_normalizes_and_stores_lookup_data(self, lookup):
        lookup.return_value = {"symbol": "BBVA.MC", "name": "BBVA", "region": "EU", "kind": "EQUITY", "currency": "EUR"}
        r = self.client.post("/api/watchlist/", {"symbol": " bbva.mc "}, content_type="application/json")
        self.assertEqual(r.status_code, 201)
        lookup.assert_called_once_with("BBVA.MC")
        self.assertEqual(r.json()["region"], "EU")

    @mock.patch("stocks.market_data.lookup", return_value=None)
    def test_unknown_symbol_returns_404(self, _):
        r = self.client.post("/api/watchlist/", {"symbol": "NOPE"}, content_type="application/json")
        self.assertEqual(r.status_code, 404)
        self.assertFalse(WatchlistItem.objects.exists())

    def test_duplicate_symbol_returns_409(self):
        WatchlistItem.objects.create(symbol="AAPL")
        r = self.client.post("/api/watchlist/", {"symbol": "aapl"}, content_type="application/json")
        self.assertEqual(r.status_code, 409)

    def test_delete_symbol(self):
        WatchlistItem.objects.create(symbol="AAPL")
        self.assertEqual(self.client.delete("/api/watchlist/aapl/").status_code, 204)
        self.assertEqual(self.client.delete("/api/watchlist/aapl/").status_code, 404)

    @mock.patch("stocks.market_data.watchlist_metrics")
    def test_metrics_merge_watchlist_data(self, wm):
        WatchlistItem.objects.create(symbol="AAPL", name="Apple", region="US")
        wm.return_value = [{"symbol": "AAPL", "price": 100.0, "ok": True}]
        rows = self.client.get("/api/metrics/").json()
        self.assertEqual(rows[0]["name"], "Apple")
        self.assertEqual(rows[0]["price"], 100.0)

    @mock.patch("stocks.market_data.get_fundamentals")
    @mock.patch("stocks.market_data.get_closes")
    def test_metrics_endpoint_has_spark(self, closes, funds):
        import numpy as np
        import pandas as pd

        WatchlistItem.objects.create(symbol="AAPL", name="Apple", region="US")
        closes.return_value = pd.DataFrame({"AAPL": np.linspace(10.0, 20.0, 100)}, index=pd.bdate_range("2026-01-01", periods=100))
        funds.return_value = {"AAPL": {"pe": None, "forward_pe": None, "market_cap": None, "dividend_yield": None}}
        rows = self.client.get("/api/metrics/").json()
        self.assertEqual(len(rows[0]["spark_3m"]), 63)


class HistoryApiTests(TestCase):
    @mock.patch("stocks.market_data.history")
    def test_default_benchmark_follows_region(self, hist):
        hist.return_value = {"points": [], "summary": {}}
        WatchlistItem.objects.update_or_create(symbol="SAN.MC", defaults={"region": "EU"})
        r = self.client.get("/api/history/san.mc/")
        self.assertEqual(r.status_code, 200)
        hist.assert_called_once_with("SAN.MC", 12, "^STOXX50E")
        self.assertEqual(r.json()["benchmark"]["name"], "Euro Stoxx 50")

    @mock.patch("stocks.market_data.history")
    def test_history_range_10a(self, hist):
        hist.return_value = {"points": [], "summary": {}}
        r = self.client.get("/api/history/AAPL/?range=10a")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(hist.call_args.args[1], 120)

    @mock.patch("stocks.market_data.stored_ohlc_status", return_value=({}, set()))
    def test_history_10a_downloads_more_than_ten_years(self, dl):
        market_data.history("AAPL", 120, "^GSPC")
        years = {"15y": 15, "max": 99}
        self.assertGreaterEqual(years.get(dl.call_args.args[1], 0), 11)
        dl.reset_mock()
        market_data.history("AAPL", 12, "^GSPC")
        self.assertEqual(dl.call_args.args[1], "5y")
        dl.reset_mock()
        market_data.history("AAPL", 60, "^GSPC")
        self.assertEqual(dl.call_args.args[1], "10y")

    @mock.patch("stocks.market_data.history")
    @mock.patch("stocks.market_data.intraday_history")
    def test_short_ranges(self, intraday, hist):
        intraday.return_value = hist.return_value = {"points": [], "summary": {}}
        for rng in ("1d", "1s"):
            self.assertEqual(self.client.get(f"/api/history/AAPL/?range={rng}").status_code, 200)
            self.assertEqual(intraday.call_args.args[1], rng)
        r = self.client.get("/api/history/AAPL/?range=1m")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(hist.call_args.args[1], 1)
        self.assertEqual(r.json()["range"], "1m")

    @mock.patch("stocks.market_data.history")
    def test_rejects_unknown_range_and_benchmark(self, hist):
        self.assertEqual(self.client.get("/api/history/AAPL/?range=3d").status_code, 400)
        self.assertEqual(self.client.get("/api/history/AAPL/?benchmark=XYZ").status_code, 400)
        hist.assert_not_called()

    @mock.patch("stocks.market_data.get_info", return_value={})
    @mock.patch("stocks.market_data.history", return_value=None)
    def test_unknown_symbol_returns_404(self, _, __):
        self.assertEqual(self.client.get("/api/history/NOPE/").status_code, 404)


class OpportunitiesApiTests(TestCase):
    @mock.patch("stocks.market_data.watchlist_metrics")
    def test_thresholds_from_query_and_empty_disables(self, wm):
        WatchlistItem.objects.update_or_create(symbol="SAN.MC")
        wm.return_value = [{"symbol": "SAN.MC", "from_52w_high": -0.3, "pe": 11, "ok": True}]
        body = self.client.get("/api/opportunities/?min_drop=0.25&max_pe=").json()
        self.assertEqual(body["max_pe"], None)
        self.assertEqual([r["kind"] for r in body["results"][0]["reasons"]], ["drop"])

    @mock.patch("stocks.classification_store.ensure")
    @mock.patch("stocks.views.scanner.start_scan")
    def test_index_sector_comes_from_classification(self, start_scan, ensure):
        from stocks.models import Classification
        rows = [
            {"symbol": "IBE.MC", "sector": "Utilidades", "from_52w_high": -0.3, "pe": 11, "ok": True},
            {"symbol": "SAN.MC", "sector": "Banca", "from_52w_high": -0.3, "pe": 11, "ok": True},
        ]
        start_scan.return_value = mock.Mock(rows=rows, status="idle", updated_at=None, started_at=None, error="")
        Classification.objects.create(key="IBE.MC", kind="EQUITY", sector="Utilities", sector_key="utilities")
        body = self.client.get("/api/opportunities/?universe=ibex35&min_drop=0.25").json()
        sectors = {r["symbol"]: r["sector"] for r in body["results"]}
        self.assertEqual(sectors, {"IBE.MC": "Servicios públicos", "SAN.MC": None})
        ensure.assert_called()

    def test_rejects_non_numeric_threshold(self):
        self.assertEqual(self.client.get("/api/opportunities/?min_drop=abc").status_code, 400)


class RegionTests(TestCase):
    def test_region_from_suffix(self):
        from stocks.market_data import region_for
        self.assertEqual(region_for("SAN.MC"), "EU")
        self.assertEqual(region_for("AAPL"), "US")
        self.assertEqual(region_for("7203.T"), "OTHER")


class HistoryGroupApiTests(TestCase):
    """La ficha contra la media de su sector o industria (decisión 11)."""

    INDUSTRY = {"sector_key": "utilities", "sector": "Utilities",
                "industry_key": "utilities-regulated-electric", "industry": "Utilities - Regulated Electric"}

    def setUp(self):
        from django.utils import timezone

        from stocks.models import Classification

        now = timezone.now()
        for key in ("IBE.MC", "ELE.MC", "ENG.MC", "NTGY.MC", "NEE", "DUK"):
            Classification.objects.create(key=key, kind="EQUITY", fetched_at=now, **self.INDUSTRY)
        self.frames = {
            sym: self._frame(start, slope)
            for sym, start, slope in [
                ("IBE.MC", 10.0, 0.010), ("ELE.MC", 20.0, 0.004), ("ENG.MC", 15.0, 0.020),
                ("NTGY.MC", 30.0, -0.002), ("NEE", 50.0, 0.030), ("DUK", 80.0, 0.001),
            ]
        }
        patches = [
            mock.patch("stocks.market_data.stored_ohlc_status", side_effect=self._stored),
            mock.patch("stocks.classification_store.ensure"),
            # Los pares salen del almacén y no se descargan (F-I3): aquí están todos al día
            mock.patch("stocks.compare_runner.stored_closes",
                       side_effect=lambda syms: {s: self.frames[s]["Close"] for s in syms if s in self.frames}),
            mock.patch("stocks.compare_runner.pending", return_value=[]),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    @staticmethod
    def _frame(start, slope):
        import pandas as pd

        idx = pd.bdate_range(end=pd.Timestamp.today().normalize(), periods=500)
        close = pd.Series([start * (1 + slope * i / 10) for i in range(len(idx))], index=idx)
        return pd.DataFrame({"Open": close, "High": close, "Low": close, "Close": close, "Volume": 1000.0})

    def _stored(self, symbols, period):
        return {s: self.frames[s] for s in symbols if s in self.frames}, set()

    def _expected_mean(self, data, peers):
        start = data["points"][0]["date"]
        out = []
        for sym in peers:
            c = self.frames[sym]["Close"]
            out.append(float(c.iloc[-1] / c.loc[:start].iloc[-1] * 100))
        return sum(out) / len(out)

    def test_grupos_de_la_ficha_en_español(self):
        data = self.client.get("/api/history/IBE.MC/").json()
        names = [b["name"] for b in data["benchmarks"] if b["symbol"].startswith("group:")]
        self.assertEqual(names[0], "Sector: Servicios públicos")

    def test_benchmarks_list_includes_groups(self):
        data = self.client.get("/api/history/IBE.MC/").json()
        extra = [b for b in data["benchmarks"] if b["symbol"].startswith("group:")]
        self.assertEqual(extra, [
            {"symbol": "group:sector", "name": "Sector: Servicios públicos"},
            {"symbol": "group:industry", "name": "Industria: Servicios públicos - Electricidad regulada"},
        ])

    def test_industry_group_mean_band_and_rank(self):
        r = self.client.get("/api/history/IBE.MC/?benchmark=group:industry&peers=ibex35")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertEqual(data["benchmark"]["symbol"], "group:industry")
        last = data["points"][-1]
        expected = self._expected_mean(data, ["ELE.MC", "ENG.MC", "NTGY.MC"])
        self.assertAlmostEqual(last["bench_rel"], expected, places=2)
        self.assertLessEqual(last["bench_low"], last["bench_rel"] + 1e-6)
        self.assertGreaterEqual(last["bench_high"], last["bench_low"])
        self.assertEqual(data["points"][0]["bench_rel"], 100.0)
        self.assertEqual(data["summary"]["rank"], {"better_than": 2, "of": 3})
        self.assertEqual(data["summary"]["peers_count"], 3)
        self.assertFalse(data["summary"]["few_peers"])

    def test_few_peers_with_two(self):
        from stocks.models import Classification

        Classification.objects.filter(key="NTGY.MC").delete()
        data = self.client.get("/api/history/IBE.MC/?benchmark=group:industry&peers=ibex35").json()
        self.assertEqual(data["summary"]["rank"]["of"], 2)
        self.assertTrue(data["summary"]["few_peers"])

    def test_peers_both_counts_sp500(self):
        data = self.client.get("/api/history/IBE.MC/?benchmark=group:industry&peers=both").json()
        self.assertEqual(data["summary"]["rank"], {"better_than": 3, "of": 5})
        self.assertEqual(data["summary"]["peers_count"], 5)

    def test_sector_group(self):
        data = self.client.get("/api/history/IBE.MC/?benchmark=group:sector").json()
        self.assertEqual(data["summary"]["rank"]["of"], 3)

    def test_default_peers_for_us_stock_is_sp500(self):
        data = self.client.get("/api/history/NEE/?benchmark=group:industry").json()
        self.assertEqual(data["summary"]["rank"]["of"], 1)
        self.assertTrue(data["summary"]["few_peers"])

    def test_unclassified_has_no_groups_and_rejects_group(self):
        from stocks.models import Classification

        Classification.objects.filter(key="IBE.MC").delete()
        data = self.client.get("/api/history/IBE.MC/").json()
        self.assertFalse([b for b in data["benchmarks"] if b["symbol"].startswith("group:")])
        r = self.client.get("/api/history/IBE.MC/?benchmark=group:sector")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["error"], "Esta acción aún no tiene sector.")

    def test_intraday_range_rejects_group(self):
        for rng in ("1d", "1s"):
            r = self.client.get(f"/api/history/IBE.MC/?range={rng}&benchmark=group:sector")
            self.assertEqual(r.status_code, 400)

    def test_without_group_response_has_no_group_fields(self):
        data = self.client.get("/api/history/IBE.MC/").json()
        self.assertNotIn("rank", data["summary"])
        self.assertNotIn("bench_low", data["points"][-1])
        self.assertEqual(data["benchmark"]["symbol"], "^STOXX50E")


class HistoryPeersStoreTests(TestCase):
    """F-I3: la ficha no descarga en la petición las series de los pares; las lee del almacén."""

    def setUp(self):
        from django.utils import timezone

        from stocks import compare_runner
        from stocks.models import Classification

        compare_runner.reset()
        self.addCleanup(compare_runner.reset)
        now = timezone.now()
        for key in ("IBE.MC", "ELE.MC", "ENG.MC", "NTGY.MC"):
            Classification.objects.create(key=key, kind="EQUITY", fetched_at=now, **HistoryGroupApiTests.INDUSTRY)
        self.frames = {
            sym: HistoryGroupApiTests._frame(start, slope)
            for sym, start, slope in [
                ("IBE.MC", 10.0, 0.010), ("ELE.MC", 20.0, 0.004), ("ENG.MC", 15.0, 0.020), ("NTGY.MC", 30.0, -0.002),
            ]
        }
        patches = [
            mock.patch("stocks.market_data.stored_ohlc_status", side_effect=lambda syms, period: (
                {s: self.frames[s] for s in syms if s == "IBE.MC"}, set())),
            mock.patch("stocks.classification_store.ensure"),
            mock.patch("stocks.price_store._download_chunk", side_effect=AssertionError("descarga en la petición")),
            mock.patch("stocks.market_data._download", side_effect=AssertionError("descarga en la petición")),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def _store_peers(self, days_old):
        from datetime import timedelta

        from django.utils import timezone

        from stocks import price_store

        old = timezone.now() - timedelta(days=days_old)
        for sym in ("ELE.MC", "ENG.MC", "NTGY.MC"):
            price_store.save(sym, self.frames[sym][["Close"]], old)

    def test_old_peers_are_read_without_download_and_refreshed_in_background(self):
        self._store_peers(days_old=3)
        with mock.patch("stocks.compare_runner._spawn") as spawn:
            r = self.client.get("/api/history/IBE.MC/?benchmark=group:industry&peers=ibex35")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        spawn.assert_called_once()
        self.assertTrue(data["summary"]["peers_loading"])
        self.assertEqual(data["summary"]["peers_count"], 3)

    def test_fresh_peers_are_not_loading(self):
        self._store_peers(days_old=0)
        with mock.patch("stocks.compare_runner._spawn") as spawn:
            data = self.client.get("/api/history/IBE.MC/?benchmark=group:industry&peers=ibex35").json()
        spawn.assert_not_called()
        self.assertFalse(data["summary"]["peers_loading"])
        self.assertEqual(data["summary"]["peers_count"], 3)

    def test_peers_without_series_stay_out(self):
        with mock.patch("stocks.compare_runner._spawn") as spawn:
            data = self.client.get("/api/history/IBE.MC/?benchmark=group:industry&peers=ibex35").json()
        spawn.assert_called_once()
        self.assertTrue(data["summary"]["peers_loading"])
        self.assertEqual(data["summary"]["peers_count"], 0)
