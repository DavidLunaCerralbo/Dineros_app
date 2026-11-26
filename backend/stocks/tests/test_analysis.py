from datetime import datetime
from zoneinfo import ZoneInfo

from unittest import mock

import numpy as np
import pandas as pd
from django.core.cache import cache
from django.test import SimpleTestCase

from stocks import analysis

MADRID = ZoneInfo("Europe/Madrid")


def _frame(last_day: str) -> pd.DataFrame:
    idx = pd.to_datetime(["2026-11-02", "2026-11-03", last_day])
    return pd.DataFrame({"Open": 1.0, "High": 1.0, "Low": 1.0, "Close": 1.0, "Volume": 1.0}, index=idx)


class BenchmarkTests(SimpleTestCase):
    def test_benchmark_choice(self):
        self.assertEqual(analysis.analysis_benchmark("BBVA.MC", "EU"), "^IBEX")
        self.assertEqual(analysis.analysis_benchmark("SAP.DE", "EU"), "^STOXX50E")
        self.assertEqual(analysis.analysis_benchmark("AAPL", "US"), "^GSPC")
        self.assertEqual(analysis.analysis_benchmark("7203.T", "OTHER"), "^GSPC")


class CacheSessionTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)

    def test_cache_refreshes_after_close(self):
        sym = "BBVA.MC"
        frames = {sym: _frame("2026-11-05")}
        with (
            mock.patch("stocks.analysis.market_data.resolve_symbol", return_value=(None, "EU", "EUR")),
            mock.patch("stocks.analysis.market_data.stored_ohlc", return_value=frames) as get_ohlc,
            mock.patch("stocks.analysis.market_data.get_dividends", return_value=pd.Series(dtype=float)),
        ):
            before = analysis.analyze(sym, now=datetime(2026, 11, 5, 17, 40, tzinfo=MADRID))
            after = analysis.analyze(sym, now=datetime(2026, 11, 5, 17, 50, tzinfo=MADRID))
            again = analysis.analyze(sym, now=datetime(2026, 11, 5, 17, 55, tzinfo=MADRID))
        self.assertEqual(before["as_of"], "2026-11-03")
        self.assertEqual(after["as_of"], "2026-11-05")
        self.assertEqual(again["as_of"], "2026-11-05")
        self.assertEqual(get_ohlc.call_count, 2)


    def test_cache_ignores_value_with_old_shape(self):
        # Un valor de la forma antigua, guardado bajo la clave antigua (sin versión), no se devuelve
        sym = "BBVA.MC"
        old = {"symbol": sym, "as_of": "viejo", "zones": [{"id": "z1"}]}
        cache.set(f"analysis:{sym}:2026-11-05:cerrada", old, 900)
        frames = {sym: _frame("2026-11-05")}
        with (
            mock.patch("stocks.analysis.market_data.resolve_symbol", return_value=(None, "EU", "EUR")),
            mock.patch("stocks.analysis.market_data.stored_ohlc", return_value=frames),
            mock.patch("stocks.analysis.market_data.get_dividends", return_value=pd.Series(dtype=float)),
        ):
            result = analysis.analyze(sym, now=datetime(2026, 11, 5, 17, 50, tzinfo=MADRID))
        self.assertEqual(result["as_of"], "2026-11-05")


class LastClosedTests(SimpleTestCase):
    def test_drops_live_session(self):
        out = analysis.last_closed(_frame("2026-11-05"), datetime(2026, 11, 5, 12, 0, tzinfo=MADRID), "EU")
        self.assertEqual(out.index[-1], pd.Timestamp("2026-11-03"))

    def test_keeps_today_after_close(self):
        out = analysis.last_closed(_frame("2026-11-05"), datetime(2026, 11, 5, 18, 0, tzinfo=MADRID), "EU")
        self.assertEqual(out.index[-1], pd.Timestamp("2026-11-05"))

    def test_keeps_previous_day(self):
        out = analysis.last_closed(_frame("2026-11-04"), datetime(2026, 11, 5, 12, 0, tzinfo=MADRID), "EU")
        self.assertEqual(out.index[-1], pd.Timestamp("2026-11-04"))

    def test_other_region_always_drops_today(self):
        out = analysis.last_closed(_frame("2026-11-05"), datetime(2026, 11, 5, 23, 0, tzinfo=MADRID), "OTHER")
        self.assertEqual(out.index[-1], pd.Timestamp("2026-11-03"))


def _window_and_store(window_high=22.0, store_high=30.0):
    """Ventana de 10 años con máximo `window_high` y almacén que empieza en 2005 con un High de `store_high`."""
    idx = pd.bdate_range(end="2026-11-03", periods=2500)
    close = pd.Series(10 + 2 * np.sin(np.arange(len(idx)) / 40), index=idx)
    window = pd.DataFrame({"Open": close, "High": close + 0.5, "Low": close - 0.5, "Close": close, "Volume": 1000.0})
    window.iloc[1200, window.columns.get_loc("High")] = window_high
    early = pd.bdate_range("2005-01-03", periods=100)
    old = pd.DataFrame(10.0, index=early, columns=["Open", "High", "Low", "Close", "Volume"])
    old["High"] = 11.0
    old.loc[pd.Timestamp("2005-03-01"), "High"] = store_high
    return window, pd.concat([old, window])


def _analyze(window, stored):
    sym = "BBVA.MC"
    entry = {sym: (datetime(2026, 11, 3), stored)} if stored is not None else {}
    with (
        mock.patch("stocks.analysis.market_data.resolve_symbol", return_value=(None, "EU", "EUR")),
        mock.patch("stocks.analysis.market_data.stored_ohlc", return_value={sym: window}),
        mock.patch("stocks.analysis.market_data.get_dividends", return_value=pd.Series(dtype=float)),
        mock.patch("stocks.price_store.stored", return_value=entry),
    ):
        return analysis.analyze(sym, now=datetime(2026, 11, 4, 12, 0, tzinfo=MADRID))


def _extremes(out):
    zones = out["zones"] + ([out["price_zone"]] if out["price_zone"] else [])
    return [z["extreme"] for z in zones]


class AllTimeHighTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)

    def test_maximo_historico_de_toda_la_serie(self):
        window, stored = _window_and_store()
        out = _analyze(window, stored)
        self.assertEqual(out["summary"]["ath"], 30)
        self.assertEqual(out["summary"]["ath_date"], "2005-03-01")
        self.assertEqual(out["summary"]["history_from"], "2005-01-03")
        self.assertIn("max", _extremes(out))
        self.assertNotIn("ath", _extremes(out))

    def test_extremo_ath_si_coincide(self):
        window, stored = _window_and_store(window_high=22.0, store_high=22.0)
        out = _analyze(window, stored)
        self.assertEqual(out["summary"]["ath"], 22)
        self.assertIn("ath", _extremes(out))
        self.assertNotIn("max", _extremes(out))

    def test_ath_ignora_barra_parcial_de_hoy(self):
        window, stored = _window_and_store()
        today = pd.DataFrame(
            {"Open": 10.0, "High": 99.0, "Low": 10.0, "Close": 10.0, "Volume": 1.0}, index=[pd.Timestamp("2026-11-04")]
        )
        out = _analyze(window, pd.concat([stored, today]))
        self.assertEqual(out["summary"]["ath"], 30)
        self.assertEqual(out["summary"]["ath_date"], "2005-03-01")

    def test_ath_nulo_con_split_en_la_cola(self):
        window, stored = _window_and_store()
        stored = stored.copy()
        stored.loc[window.index[0], "Close"] = float(window["Close"].iloc[0]) * 10
        out = _analyze(window, stored)
        self.assertEqual([out["summary"][k] for k in ("ath", "ath_date", "history_from")], [None, None, None])

    def test_sin_almacen_ath_nulo(self):
        window, _ = _window_and_store()
        out = _analyze(window, None)
        self.assertEqual([out["summary"][k] for k in ("ath", "ath_date", "history_from")], [None, None, None])
