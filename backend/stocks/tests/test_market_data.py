from unittest import mock

import numpy as np
import pandas as pd
from django.core.cache import cache
from django.test import SimpleTestCase, TestCase

from stocks import market_data
from stocks.models import WatchlistItem


def _ohlcv(symbols, rows=300):
    idx = pd.bdate_range("2025-01-01", periods=rows)
    fields = ["Open", "High", "Low", "Close", "Adj Close", "Volume"]
    cols = pd.MultiIndex.from_product([fields, symbols])
    return pd.DataFrame(np.arange(rows * len(cols), dtype=float).reshape(rows, len(cols)) + 100, index=idx, columns=cols)


class YfDataTests(SimpleTestCase):
    def test_yfdata_sigue_existiendo(self):
        from yfinance.data import YfData

        self.assertTrue(callable(getattr(YfData, "get_raw_json", None)))


class DownloadCacheTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    @mock.patch("stocks.market_data.yf.download")
    def test_cache_keeps_only_ohlcv(self, download):
        download.return_value = _ohlcv(["X", "^B"])
        raw = market_data._download(["X", "^B"], "5y")
        expected = ["Adj Close", "Close", "High", "Low", "Open", "Volume"]
        self.assertEqual(sorted(set(raw.columns.get_level_values(0))), expected)
        cached = cache.get("ohlcv2:5y:X,^B")
        self.assertEqual(sorted(set(cached.columns.get_level_values(0))), expected)

    @mock.patch("stocks.market_data.yf.download")
    def test_download_keeps_ohlc(self, download):
        download.return_value = _ohlcv(["X"])
        ohlc = market_data.get_ohlc(["X"], "10y")["X"]
        self.assertEqual(list(ohlc.columns), ["Open", "High", "Low", "Close", "Adj Close", "Volume"])

    @mock.patch("stocks.market_data.yf.download")
    def test_get_ohlc_skips_empty_symbol(self, download):
        raw = _ohlcv(["X", "Y"])
        raw[[c for c in raw.columns if c[1] == "Y"]] = np.nan
        download.return_value = raw
        out = market_data.get_ohlc(["X", "Y"], "10y")
        self.assertEqual(list(out), ["X"])

    @mock.patch("stocks.market_data.yf.download")
    def test_long_symbol_list_key_is_short_and_stable(self, download):
        symbols = [f"SYM{i}" for i in range(500)]
        download.return_value = _ohlcv(symbols[:2], rows=5)
        with mock.patch("django.core.cache.backends.base.warnings.warn") as warn:
            market_data._download(symbols, "2y")
            market_data._download(list(reversed(symbols)), "2y")
        warn.assert_not_called()
        download.assert_called_once()
        key = f"ohlcv2:2y:{market_data._symbols_key(symbols)}"
        self.assertLess(len(key), 100)
        self.assertIsNotNone(cache.get(key))


class InfoCacheTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    @mock.patch("stocks.market_data.cache.set")
    @mock.patch("stocks.market_data.yf.Ticker")
    def test_full_info_is_kept_hours_and_partial_only_minutes(self, ticker, cache_set):
        ticker.return_value.info = {"symbol": "X", "maxAge": 86400, "sector": "Tech"}
        market_data.get_info("X")
        self.assertEqual(cache_set.call_args.args[2], market_data.INFO_TTL)
        # Sin el resumen de Yahoo (401 Invalid Crumb) solo llega la cotización: se reintenta pronto
        ticker.return_value.info = {"symbol": "Y", "currency": "EUR"}
        market_data.get_info("Y")
        self.assertEqual(cache_set.call_args.args[2], market_data.PARTIAL_INFO_TTL)

    def test_invalid_crumb_log_is_hidden(self):
        import logging

        with self.assertLogs("yfinance", level="ERROR") as logs:
            logging.getLogger("yfinance").error('HTTP Error 401: {"description":"Invalid Crumb"}')
            logging.getLogger("yfinance").error("otra cosa")
        self.assertEqual(len(logs.records), 1)
        self.assertIn("otra cosa", logs.output[0])



class SubunitTests(SimpleTestCase):
    def test_major_currency(self):
        self.assertEqual(market_data.major_currency("GBp"), ("GBP", 100))
        self.assertEqual(market_data.major_currency("GBX"), ("GBP", 100))
        self.assertEqual(market_data.major_currency("ILA"), ("ILS", 100))
        self.assertEqual(market_data.major_currency("ZAc"), ("ZAR", 100))
        self.assertEqual(market_data.major_currency("EUR"), ("EUR", 1))


class ResolveSymbolTests(TestCase):
    def test_resolve_symbol_currency_outside_watchlist(self):
        with mock.patch("stocks.market_data.get_info", return_value={"currency": "GBp"}):
            self.assertEqual(market_data.resolve_symbol("VOD.L")[2], "GBp")
        with mock.patch("stocks.market_data.get_info", return_value={"currency": "JPY"}):
            self.assertEqual(market_data.resolve_symbol("7203.T")[2], "JPY")

    def test_resolve_symbol_currency_fallback(self):
        with mock.patch("stocks.market_data.get_info", return_value={}):
            self.assertEqual(market_data.resolve_symbol("VOD.L")[2], "EUR")
            self.assertEqual(market_data.resolve_symbol("7203.T")[2], "USD")
        WatchlistItem.objects.create(symbol="ZZTEST", region="US", currency="CAD")
        with mock.patch("stocks.market_data.get_info") as get_info:
            self.assertEqual(market_data.resolve_symbol("ZZTEST")[2], "CAD")
            get_info.assert_not_called()


class SplitsAndAdjustedTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    @mock.patch("stocks.market_data.yf.download")
    def test_one_download_serves_both_bases(self, download):
        raw = _ohlcv(["X"])
        download.return_value = raw
        adj = market_data.get_closes(["X"], period="5y")
        nom = market_data.get_closes(["X"], period="5y", adjusted=False)
        self.assertEqual(download.call_count, 1)
        self.assertFalse(download.call_args.kwargs["auto_adjust"])
        self.assertEqual(list(adj["X"]), list(raw[("Adj Close", "X")]))
        self.assertEqual(list(nom["X"]), list(raw[("Close", "X")]))
        self.assertIsNotNone(cache.get("ohlcv2:5y:X"))

    @mock.patch("stocks.market_data.yf.download")
    def test_fondos_siguen_ajustados(self, download):
        raw = _ohlcv(["F"])
        download.return_value = raw
        out = market_data.get_closes(["F"], period="max")
        self.assertEqual(list(out["F"]), list(raw[("Adj Close", "F")]))

    @mock.patch("stocks.market_data.yf.Ticker")
    def test_get_splits_returns_series_and_caches(self, ticker):
        ticker.return_value.splits = pd.Series([4.0], index=pd.to_datetime(["2024-06-10"]).tz_localize("America/New_York"))
        s = market_data.get_splits("X")
        self.assertEqual(list(s), [4.0])
        self.assertIsNone(s.index.tz)
        market_data.get_splits("X")
        self.assertEqual(ticker.call_count, 1)

    @mock.patch("stocks.market_data.yf.Ticker", side_effect=RuntimeError)
    def test_get_splits_failure_is_none_and_not_cached(self, ticker):
        self.assertIsNone(market_data.get_splits("X"))
        market_data.get_splits("X")
        self.assertEqual(ticker.call_count, 2)


class StoredOhlcTests(TestCase):
    """Las gráficas leen del almacén de precios y solo piden a Yahoo las últimas sesiones."""

    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        market_data._REDONE.clear()
        self.addCleanup(market_data._REDONE.clear)

    @mock.patch("stocks.market_data.yf.download")
    def test_history_reads_store_and_only_tail_after_restart(self, download):
        # price_store y market_data usan el mismo yfinance: se distingue por el periodo pedido
        download.side_effect = lambda symbols, period, **kw: _ohlcv(["X", "^B"]).iloc[-5:] if period == "5d" else _ohlcv(["X", "^B"])
        data = market_data.history("X", 12, "^B")
        self.assertIsNotNone(data)
        self.assertTrue(any(p["volume"] is not None for p in data["points"]))
        periods = [c.kwargs["period"] for c in download.call_args_list]
        self.assertEqual(periods, ["max", "5d"])
        # Como tras reiniciar el servidor: sin caché, pero la serie sigue en la base
        cache.clear()
        market_data.history("X", 12, "^B")
        periods = [c.kwargs["period"] for c in download.call_args_list]
        self.assertEqual(periods, ["max", "5d", "5d"])

    @mock.patch("stocks.market_data._download")
    @mock.patch("stocks.price_store.get_series")
    def test_tail_brings_today_and_overrides_stored_days(self, get_series, download):
        full = _ohlcv(["X"], rows=300)
        stored = {"X": pd.DataFrame({f: full[(f, "X")] for f in ["Open", "High", "Low", "Close", "Adj Close", "Volume"]}).iloc[:-1]}
        get_series.return_value = (stored, [])
        tail = full.iloc[-3:].copy()
        tail.loc[tail.index[-1], ("Close", "X")] = 1.0
        download.return_value = tail
        out = market_data.stored_ohlc(["X"], "5y")["X"]
        self.assertEqual(out.index[-1], full.index[-1])
        self.assertEqual(out["Close"].iloc[-1], 1.0)
        self.assertFalse(out.index.duplicated().any())

    @mock.patch("stocks.market_data._download")
    @mock.patch("stocks.price_store.get_series")
    def test_cuts_to_the_requested_period(self, get_series, download):
        idx = pd.bdate_range("2010-01-01", "2026-01-01")
        df = pd.DataFrame({f: 1.0 for f in ["Open", "High", "Low", "Close", "Volume"]}, index=idx)
        get_series.return_value = ({"X": df}, [])
        download.return_value = pd.DataFrame()
        out = market_data.stored_ohlc(["X"], "5y")["X"]
        self.assertGreater(out.index[0], pd.Timestamp("2020-12-31"))
        self.assertLess(out.index[0], pd.Timestamp("2021-01-08"))

    @mock.patch("stocks.market_data.get_ohlc")
    @mock.patch("stocks.price_store.get_series", return_value=({}, ["X"]))
    def test_falls_back_to_download_when_store_has_nothing(self, get_series, get_ohlc):
        get_ohlc.return_value = {"X": "frame"}
        self.assertEqual(market_data.stored_ohlc(["X"], "10y"), {"X": "frame"})
        get_ohlc.assert_called_once_with(["X"], "10y")

    def _stored_x(self):
        full = _ohlcv(["X"], rows=300)
        cols = ["Open", "High", "Low", "Close", "Adj Close", "Volume"]
        return full, pd.DataFrame({f: full[(f, "X")] for f in cols}).iloc[:-3]

    @mock.patch("stocks.price_store.stale", return_value=[])
    @mock.patch("stocks.market_data._download", return_value=pd.DataFrame())
    @mock.patch("stocks.price_store.get_series")
    def test_history_offline_con_la_cola_caida(self, get_series, download, stale):
        _, stored = self._stored_x()
        get_series.return_value = ({"X": stored}, [])
        data = market_data.history("X", 12, None)
        self.assertIs(data["offline"], True)
        self.assertEqual(data["stored_until"], stored.index[-1].strftime("%Y-%m-%d"))

    @mock.patch("stocks.market_data._download")
    @mock.patch("stocks.price_store.get_series")
    def test_history_sin_clave_con_la_cola_bien(self, get_series, download):
        full, stored = self._stored_x()
        get_series.return_value = ({"X": stored}, [])
        download.return_value = full.iloc[-5:]
        data = market_data.history("X", 12, None)
        self.assertNotIn("offline", data)
        self.assertNotIn("stored_until", data)

    @mock.patch("stocks.market_data._download", return_value=pd.DataFrame())
    @mock.patch("stocks.price_store.get_series")
    def test_stored_ohlc_igual_que_antes(self, get_series, download):
        _, stored = self._stored_x()
        get_series.return_value = ({"X": stored}, [])
        out = market_data.stored_ohlc(["X"], "5y")
        self.assertEqual(list(out), ["X"])
        self.assertEqual(out["X"].index[-1], stored.index[-1])

    def _old_stored_and_gap_tail(self):
        full = _ohlcv(["X"], rows=300)
        cols = ["Open", "High", "Low", "Close", "Volume"]
        stored = pd.DataFrame({f: full[(f, "X")] for f in cols}).iloc[:-15]  # acaba 15 sesiones antes
        tail = full.iloc[-5:].copy()  # 5 sesiones que empiezan después de la última guardada
        return stored, tail

    @mock.patch("stocks.market_data.get_ohlc")
    @mock.patch("stocks.market_data._download")
    @mock.patch("stocks.price_store.get_series")
    def test_tail_without_overlap_goes_the_old_way(self, get_series, download, get_ohlc):
        stored, tail = self._old_stored_and_gap_tail()
        get_series.return_value = ({"X": stored}, [])
        download.return_value = tail
        fresh = stored.iloc[:-1].copy()
        get_ohlc.return_value = {"X": fresh}
        out = market_data.stored_ohlc(["X"], "10y")
        get_ohlc.assert_called_once_with(["X"], "10y")
        self.assertIs(out["X"], fresh)

    @mock.patch("stocks.market_data.get_ohlc", return_value={})
    @mock.patch("stocks.market_data._download")
    @mock.patch("stocks.price_store.get_series")
    def test_tail_without_overlap_and_no_download_keeps_stored_without_gap(self, get_series, download, get_ohlc):
        stored, tail = self._old_stored_and_gap_tail()
        get_series.return_value = ({"X": stored}, [])
        download.return_value = tail
        out = market_data.stored_ohlc(["X"], "10y")["X"]
        self.assertEqual(out.index[-1], stored.index[-1])
        self.assertEqual(len(out), len(stored))

    @mock.patch("stocks.market_data.get_ohlc")
    @mock.patch("stocks.price_store.stale", return_value=["X"])
    @mock.patch("stocks.market_data._download", return_value=pd.DataFrame())
    @mock.patch("stocks.price_store.get_series")
    def test_missing_tail_and_stale_series_goes_the_old_way(self, get_series, download, stale, get_ohlc):
        stored, _ = self._old_stored_and_gap_tail()
        get_series.return_value = ({"X": stored}, [])
        get_ohlc.return_value = {"X": stored.iloc[:-1]}
        market_data.stored_ohlc(["X"], "10y")
        get_ohlc.assert_called_once_with(["X"], "10y")

    @mock.patch("stocks.market_data.get_ohlc")
    @mock.patch("stocks.market_data._download")
    @mock.patch("stocks.price_store.get_series")
    def test_tail_with_overlap_does_not_use_get_ohlc(self, get_series, download, get_ohlc):
        full = _ohlcv(["X"], rows=300)
        cols = ["Open", "High", "Low", "Close", "Volume"]
        stored = pd.DataFrame({f: full[(f, "X")] for f in cols}).iloc[:-2]
        get_series.return_value = ({"X": stored}, [])
        download.return_value = full.iloc[-5:]
        out = market_data.stored_ohlc(["X"], "10y")["X"]
        get_ohlc.assert_not_called()
        self.assertEqual(out.index[-1], full.index[-1])

    def _splice_frames(self, tail_close, tail_adj):
        idx = pd.bdate_range("2025-01-01", periods=62)
        flat = {f: 20.0 for f in ["Open", "High", "Low", "Close", "Adj Close"]}
        stored = pd.DataFrame({**flat, "Volume": 1.0}, index=idx[:60])
        tidx = idx[57:62]
        cols = pd.MultiIndex.from_product([["Open", "High", "Low", "Close", "Adj Close", "Volume"], ["X"]])
        tail = pd.DataFrame(1.0, index=tidx, columns=cols)
        for f in ["Open", "High", "Low"]:
            tail[(f, "X")] = tail_close
        tail[("Close", "X")] = tail_close
        tail[("Adj Close", "X")] = tail_adj
        return stored, tail

    @mock.patch("stocks.market_data._download")
    @mock.patch("stocks.price_store.get_series")
    def test_empalme_dividendo_sin_salto(self, get_series, download):
        stored, tail = self._splice_frames([20, 20, 19.3, 19.3, 19.3], [19.3, 19.3, 19.3, 19.3, 19.3])
        get_series.return_value = ({"X": stored}, [])
        download.return_value = tail
        out = market_data.stored_ohlc(["X"], "10y")["X"]
        self.assertEqual(get_series.call_count, 1)
        pre = out[out.index < stored.index[59]]
        self.assertTrue((pre["Close"] == 20.0).all())
        ratio = out["Adj Close"] / out["Close"]
        self.assertTrue(np.allclose(ratio[out.index < stored.index[59]], 19.3 / 20))
        self.assertEqual(out.index[-1], tail.index[-1])
        self.assertEqual(len(out), 62)
        self.assertLess(abs(ratio.diff().abs().max()), 0.04)

    @mock.patch("stocks.market_data._download")
    @mock.patch("stocks.price_store.get_series")
    def test_empalme_split_baja_entera(self, get_series, download):
        stored, tail = self._splice_frames([2.0] * 5, [2.0] * 5)
        whole = stored.copy() / 1.0
        whole.iloc[:, :5] = 2.0

        def fake(symbols, **kw):
            return ({"X": whole}, []) if kw.get("full") == ["X"] else ({"X": stored}, [])

        get_series.side_effect = fake
        download.return_value = tail
        out = market_data.stored_ohlc(["X"], "10y")["X"]
        self.assertIn(mock.call(["X"], full=["X"]), get_series.call_args_list)
        self.assertTrue((out["Close"] == 2.0).all())
        self.assertEqual(len(out), len(whole))

    @mock.patch("stocks.market_data._download")
    @mock.patch("stocks.price_store.get_series")
    def test_cola_persistentemente_distinta_baja_entera_una_sola_vez(self, get_series, download):
        stored, tail = self._splice_frames([2.0] * 5, [2.0] * 5)
        whole = stored.copy()  # la serie entera sigue sin coincidir con la cola

        def fake(symbols, **kw):
            return ({"X": whole}, []) if kw.get("full") == ["X"] else ({"X": stored}, [])

        get_series.side_effect = fake
        download.return_value = tail
        first = market_data.stored_ohlc(["X"], "10y")["X"]
        second = market_data.stored_ohlc(["X"], "10y")["X"]
        fulls = [c for c in get_series.call_args_list if c.kwargs.get("full")]
        self.assertEqual(len(fulls), 1)
        self.assertEqual(len(first), len(whole))
        self.assertEqual(len(second), len(stored))
        self.assertTrue((second["Close"] == 20.0).all())


class IntradayDownloadTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    @mock.patch("stocks.market_data.yf.download")
    def test_downloads_symbol_and_benchmark_apart_with_interval(self, download):
        idx = pd.date_range("2026-11-04 09:30", periods=26, freq="30min", tz="America/New_York")

        def fake(symbols, **kw):
            cols = pd.MultiIndex.from_product([["Open", "High", "Low", "Close", "Volume"], symbols])
            return pd.DataFrame(np.ones((len(idx), len(cols))), index=idx, columns=cols)

        download.side_effect = fake
        h = market_data.intraday_history("X", "1s", "^B")
        self.assertIsNotNone(h)
        self.assertEqual(sorted(c.args[0][0] for c in download.call_args_list), ["X", "^B"])
        self.assertTrue(all(c.kwargs["interval"] == "30m" and c.kwargs["period"] == "1mo" for c in download.call_args_list))
        # La caché del intradía no pisa la de los cierres diarios
        self.assertIsNotNone(cache.get("ohlcv2:1mo:X:30m"))
        self.assertIsNone(cache.get("ohlcv2:1mo:X"))


class WatchlistMetricsSparkTests(SimpleTestCase):
    FUNDS = {"pe": None, "forward_pe": None, "market_cap": None, "dividend_yield": None}

    def _closes(self):
        idx = pd.bdate_range("2026-01-01", periods=100)
        return pd.DataFrame({"AAA": np.linspace(10.0, 20.0, 100)}, index=idx)

    @mock.patch("stocks.market_data.get_fundamentals")
    @mock.patch("stocks.market_data.get_closes")
    def test_watchlist_metrics_includes_spark(self, closes, funds):
        closes.return_value = self._closes()
        funds.return_value = {"AAA": self.FUNDS}
        row = market_data.watchlist_metrics(["AAA"])[0]
        self.assertEqual(len(row["spark_3m"]), 63)
        self.assertEqual(row["spark_3m"][-1], 20.0)

    @mock.patch("stocks.market_data.get_fundamentals")
    @mock.patch("stocks.market_data.get_closes")
    def test_watchlist_metrics_spark_none_without_closes(self, closes, funds):
        closes.return_value = self._closes()
        funds.return_value = {"AAA": self.FUNDS, "BBB": self.FUNDS}
        row = market_data.watchlist_metrics(["AAA", "BBB"])[1]
        self.assertIsNone(row["spark_3m"])
        self.assertIs(row["ok"], False)


class WatchlistMetricsNanTests(TestCase):
    FUNDS = {"pe": None, "forward_pe": None, "market_cap": None, "dividend_yield": None}

    @mock.patch("stocks.market_data.get_fundamentals")
    @mock.patch("stocks.market_data.get_closes")
    def test_spark_sin_nan_con_festivos_distintos(self, closes, funds):
        idx = pd.bdate_range("2026-01-01", periods=100)
        us = pd.Series(np.linspace(10.0, 20.0, 100), index=idx)
        eu = pd.Series(np.linspace(30.0, 40.0, 100), index=idx)
        us.iloc[[80, 90, 95]] = np.nan
        eu.iloc[[85, 92, 99]] = np.nan
        closes.return_value = pd.DataFrame({"AAPL": us, "BBVA.MC": eu})
        funds.return_value = {"AAPL": self.FUNDS, "BBVA.MC": self.FUNDS}
        for row in market_data.watchlist_metrics(["AAPL", "BBVA.MC"]):
            self.assertTrue(all(np.isfinite(row["spark_3m"])), row["symbol"])
        WatchlistItem.objects.all().delete()
        WatchlistItem.objects.create(symbol="AAPL", name="Apple", region="US")
        WatchlistItem.objects.create(symbol="BBVA.MC", name="BBVA", region="EU")
        self.assertEqual(self.client.get("/api/metrics/").status_code, 200)
