from datetime import timedelta
from types import SimpleNamespace
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from stocks import classification_store as store
from stocks.models import Classification

IBE = {"quoteType": "EQUITY", "sector": "Utilities", "sectorKey": "utilities",
       "industry": "Utilities - Regulated Electric", "industryKey": "utilities-regulated-electric"}


def ticker_factory(infos, funds=None, calls=None):
    """Simula yfinance.Ticker: infos[symbol] es el dict (o una excepción)."""

    def make(symbol):
        if calls is not None:
            calls.append(symbol)
        info = infos[symbol]
        t = mock.MagicMock()
        if isinstance(info, Exception):
            type(t).info = mock.PropertyMock(side_effect=info)
        else:
            t.info = info
        if funds is not None and symbol in funds:
            t.funds_data = funds[symbol]
        else:
            type(t).funds_data = mock.PropertyMock(side_effect=AssertionError("funds_data no se pide"))
        return t

    return make


def reset_store():
    store._queue.clear()
    store._inflight.clear()
    store._failed.clear()
    store._worker_running = False


class RefreshNowTests(TestCase):
    def setUp(self):
        reset_store()
        self.addCleanup(reset_store)

    def test_creates_row_with_sector_and_fetched_at(self):
        with mock.patch("yfinance.Ticker", ticker_factory({"IBE.MC": IBE})):
            store.refresh_now(["IBE.MC"])
        c = Classification.objects.get(key="IBE.MC")
        self.assertEqual((c.kind, c.sector_key, c.industry_key), ("EQUITY", "utilities", "utilities-regulated-electric"))
        self.assertIsNotNone(c.fetched_at)

    def test_info_without_sector_keeps_previous_one(self):
        with mock.patch("yfinance.Ticker", ticker_factory({"IBE.MC": IBE})):
            store.refresh_now(["IBE.MC"])
        with mock.patch("yfinance.Ticker", ticker_factory({"IBE.MC": {"quoteType": "EQUITY"}})):
            store.refresh_now(["IBE.MC"])
        self.assertEqual(Classification.objects.get(key="IBE.MC").sector_key, "utilities")

    def test_manual_sectors_survive_reread(self):
        Classification.objects.create(key="VWCE.DE", kind="ETF", manual_sectors={"energy": 0.5})
        fd = SimpleNamespace(sector_weightings={"technology": 0.3}, asset_classes={"stockPosition": 1.0})
        with mock.patch("yfinance.Ticker", ticker_factory({"VWCE.DE": {"quoteType": "ETF"}}, {"VWCE.DE": fd})):
            store.refresh_now(["VWCE.DE"])
        c = Classification.objects.get(key="VWCE.DE")
        self.assertEqual(c.manual_sectors, {"energy": 0.5})
        self.assertEqual(c.yahoo_sectors, {"technology": 0.3})

    def test_funds_data_only_for_etf_and_fund(self):
        # Para la acción, funds_data lanza AssertionError si se pide: no debe romper ni leerse
        with mock.patch("yfinance.Ticker", ticker_factory({"IBE.MC": IBE})):
            store.refresh_now(["IBE.MC"])
        self.assertEqual(Classification.objects.get(key="IBE.MC").yahoo_sectors, {})
        fd = SimpleNamespace(sector_weightings={"real_estate": 0.2, "energy": 0}, asset_classes={"bondPosition": 0.9})
        with mock.patch("yfinance.Ticker", ticker_factory({"AGG": {"quoteType": "MUTUALFUND"}}, {"AGG": fd})):
            store.refresh_now(["AGG"])
        c = Classification.objects.get(key="AGG")
        self.assertEqual(c.kind, "FUND")
        self.assertEqual(c.yahoo_sectors, {"real-estate": 0.2})
        self.assertEqual(c.yahoo_asset_classes["bond"], 0.9)

    def test_yahoo_failure_on_one_symbol_does_not_stop_others(self):
        infos = {"BAD": RuntimeError("boom"), "IBE.MC": IBE}
        with mock.patch("yfinance.Ticker", ticker_factory(infos)):
            store.refresh_now(["BAD", "IBE.MC"])
        self.assertTrue(Classification.objects.filter(key="IBE.MC").exists())
        self.assertFalse(Classification.objects.filter(key="BAD").exists())

    def test_empty_funds_data_keeps_previous_split_and_classes(self):
        Classification.objects.create(
            key="VWCE.DE", kind="ETF", yahoo_sectors={"technology": 0.3}, yahoo_asset_classes={"stock": 1.0}
        )
        empty = SimpleNamespace(sector_weightings={}, asset_classes={})
        with mock.patch("yfinance.Ticker", ticker_factory({"VWCE.DE": {"quoteType": "ETF"}}, {"VWCE.DE": empty})):
            store.refresh_now(["VWCE.DE"])
        c = Classification.objects.get(key="VWCE.DE")
        self.assertEqual(c.yahoo_sectors, {"technology": 0.3})
        self.assertEqual(c.yahoo_asset_classes, {"stock": 1.0})

    def test_failed_read_is_remembered_and_success_forgets_it(self):
        infos = {"BAD": RuntimeError("boom"), "IBE.MC": IBE}
        with mock.patch("yfinance.Ticker", ticker_factory(infos)):
            store.refresh_now(["BAD", "IBE.MC"])
        self.assertEqual(set(store._failed), {"BAD"})
        with mock.patch("yfinance.Ticker", ticker_factory({"BAD": IBE})):
            store.refresh_now(["BAD"])
        self.assertEqual(store._failed, {})

    def test_position_keys_are_never_read_from_yahoo(self):
        calls = []
        with mock.patch("yfinance.Ticker", ticker_factory({}, calls=calls)):
            store.refresh_now(["position:3"])
        self.assertEqual(calls, [])


class EnsureTests(TestCase):
    def setUp(self):
        reset_store()
        self.addCleanup(reset_store)

    def test_skips_recent_and_queues_stale_or_missing(self):
        now = timezone.now()
        Classification.objects.create(key="NEW", fetched_at=now - timedelta(days=10))
        Classification.objects.create(key="OLD", fetched_at=now - timedelta(days=31))
        with mock.patch.object(store, "_spawn") as spawn:
            store.ensure(["NEW", "OLD", "MISSING", "position:1"])
        self.assertEqual(set(store._queue), {"OLD", "MISSING"})
        spawn.assert_called_once()
        self.assertTrue(store.is_pending(["OLD"]))
        self.assertFalse(store.is_pending(["NEW"]))

    def test_force_queues_recent_too(self):
        Classification.objects.create(key="NEW", fetched_at=timezone.now())
        with mock.patch.object(store, "_spawn"):
            store.ensure(["NEW"], force=True)
        self.assertEqual(set(store._queue), {"NEW"})

    def test_failed_key_is_not_requeued_until_retry_delay(self):
        store._failed["BAD"] = timezone.now() - timedelta(minutes=5)
        with mock.patch.object(store, "_spawn") as spawn:
            store.ensure(["BAD"])
        self.assertEqual(store._queue, [])
        spawn.assert_not_called()
        store._failed["BAD"] = timezone.now() - store.RETRY_AFTER - timedelta(seconds=1)
        with mock.patch.object(store, "_spawn"):
            store.ensure(["BAD"])
        self.assertEqual(store._queue, ["BAD"])

    def test_force_retries_failed_key(self):
        store._failed["BAD"] = timezone.now()
        with mock.patch.object(store, "_spawn"):
            store.ensure(["BAD"], force=True)
        self.assertEqual(store._queue, ["BAD"])

    def test_queue_has_no_repeats(self):
        with mock.patch.object(store, "_spawn"):
            store.ensure(["A", "B", "A"])
            store.ensure(["B", "C"])
        self.assertEqual(store._queue, ["A", "B", "C"])

    def test_after_stopall_ensure_does_not_start_real_reader_thread(self):
        # Los tests que hacen addCleanup(mock.patch.stopall) no deben reactivar el hilo lector (iría a Yahoo)
        mock.patch.stopall()
        with mock.patch.object(store.threading, "Thread") as thread, mock.patch.object(store.yf, "Ticker") as ticker:
            store.ensure(["ZZZ"])
        thread.assert_not_called()
        ticker.assert_not_called()
        self.assertEqual(store._queue, [])
        self.assertFalse(store._worker_running)

    def test_stale_keys_missing_or_old_in_order_without_repeats(self):
        now = timezone.now()
        Classification.objects.create(key="NEW", fetched_at=now - timedelta(days=10))
        Classification.objects.create(key="OLD", fetched_at=now - timedelta(days=31))
        self.assertEqual(store.stale_keys(["OLD", "NEW", "MISSING", "OLD"]), ["OLD", "MISSING"])


class ToJsonTests(TestCase):
    def setUp(self):
        reset_store()
        self.addCleanup(reset_store)

    def test_pending_only_when_queued_or_inflight(self):
        self.assertFalse(store.to_json(None, "IBE.MC")["pending"])
        with mock.patch.object(store, "_spawn"):
            store.ensure(["IBE.MC"])
        self.assertTrue(store.to_json(None, "IBE.MC")["pending"])

    def test_failed_key_without_row_is_not_pending(self):
        store._failed["BAD"] = timezone.now()
        with mock.patch.object(store, "_spawn"):
            store.ensure(["BAD"])
        self.assertFalse(store.to_json(None, "BAD")["pending"])

    def test_asset_class_source(self):
        manual = Classification(key="A", kind="ETF", manual_asset_class="FIXED", yahoo_asset_classes={"stock": 1.0})
        body = store.to_json(manual, "A")
        self.assertEqual((body["asset_class"], body["asset_class_source"]), ("FIXED", "manual"))
        yahoo = Classification(key="B", kind="ETF", yahoo_asset_classes={"stock": 1.0})
        body = store.to_json(yahoo, "B")
        self.assertEqual((body["asset_class"], body["asset_class_source"]), ("EQUITY", "yahoo"))
        none = Classification(key="C", kind="ETF")
        body = store.to_json(none, "C")
        self.assertEqual((body["asset_class"], body["asset_class_source"]), (None, None))


class FundsDataFailureTests(TestCase):
    def setUp(self):
        reset_store()
        self.addCleanup(reset_store)

    @staticmethod
    def broken_funds(symbol):
        t = mock.MagicMock()
        t.info = {"quoteType": "ETF"}
        type(t).funds_data = mock.PropertyMock(side_effect=RuntimeError("funds_data caído"))
        return t

    def test_funds_data_caido_no_marca_la_lectura_como_hecha(self):
        before = timezone.now() - timedelta(days=40)
        Classification.objects.create(key="VWCE.DE", kind="FUND", fetched_at=before)
        with mock.patch("yfinance.Ticker", self.broken_funds):
            store.refresh_now(["VWCE.DE"])
        c = Classification.objects.get(key="VWCE.DE")
        self.assertEqual(c.fetched_at, before)
        self.assertEqual(c.kind, "ETF")
        self.assertIn("VWCE.DE", store._failed)
        with mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(minutes=30)):
            store.ensure(["VWCE.DE"])
        self.assertEqual(store._queue, [])

    def test_funds_data_caido_en_clave_nueva_deja_fetched_at_vacio(self):
        with mock.patch("yfinance.Ticker", self.broken_funds):
            store.refresh_now(["NEW.DE"])
        c = Classification.objects.get(key="NEW.DE")
        self.assertIsNone(c.fetched_at)
        self.assertEqual(c.kind, "ETF")

    def test_funds_data_bien_marca_fetched_at(self):
        fd = SimpleNamespace(sector_weightings={"technology": 0.3}, asset_classes={"stockPosition": 1.0})
        with mock.patch("yfinance.Ticker", ticker_factory({"VWCE.DE": {"quoteType": "ETF"}}, {"VWCE.DE": fd})):
            store.refresh_now(["VWCE.DE"])
        self.assertIsNotNone(Classification.objects.get(key="VWCE.DE").fetched_at)
        self.assertEqual(store._failed, {})
