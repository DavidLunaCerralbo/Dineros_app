from unittest import mock

import numpy as np
import pandas as pd
from django.core.cache import cache
from django.test import TestCase

TOP_KEYS = {"symbol", "currency", "as_of", "benchmark", "summary", "zones", "price_zone", "patterns", "gaps"}
SUMMARY_KEYS = {
    "price", "momentum_12_1", "last_month", "ma200", "dist_ma200", "high_52w", "dist_high_52w",
    "volatility", "volatility_pct", "volatility_level", "atr_pct", "drawdown", "max_drawdown",
    "max_drawdown_date", "days_below_high", "beta", "rel_strength_12m", "rel_volume",
    "ath", "ath_date", "history_from",
}


def _ohlc(n: int, seed: int = 1) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    close = 10 * np.exp(np.cumsum(rng.normal(0.0003, 0.01, n)))
    idx = pd.bdate_range(end="2026-11-04", periods=n)
    return pd.DataFrame({
        "Open": close * 0.998, "High": close * 1.01, "Low": close * 0.99, "Close": close,
        "Volume": rng.integers(1000, 2000, n).astype(float),
    }, index=idx)


EMPTY = pd.Series([], dtype=float)


@mock.patch("stocks.market_data.get_info", return_value={})
@mock.patch("stocks.market_data.get_dividends", return_value=EMPTY)
@mock.patch("stocks.market_data.stored_ohlc")
class AnalysisApiTests(TestCase):
    def setUp(self):
        cache.clear()

    def test_currency_outside_watchlist_from_info(self, get_ohlc, divs, info):
        info.return_value = {"currency": "GBp"}
        get_ohlc.return_value = {"VOD.L": _ohlc(600), "^STOXX50E": _ohlc(600, 2)}
        r = self.client.get("/api/analysis/VOD.L/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["currency"], "GBp")

    def test_analysis_api_shape(self, get_ohlc, divs, info):
        df = _ohlc(600)
        get_ohlc.return_value = {"BBVA.MC": df, "^IBEX": _ohlc(600, 2)}
        r = self.client.get("/api/analysis/BBVA.MC/")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(set(body), TOP_KEYS)
        self.assertEqual(set(body["summary"]), SUMMARY_KEYS)
        self.assertEqual(body["benchmark"], {"symbol": "^IBEX", "name": "IBEX 35"})
        self.assertEqual(body["as_of"], df.index[-1].strftime("%Y-%m-%d"))
        self.assertEqual(body["currency"], "EUR")
        self.assertIsNotNone(body["summary"]["beta"])
        zone_keys = {"id", "role", "low", "high", "touches", "strength", "last_touch", "flipped", "broken_at", "extreme", "distance_atr"}
        for z in body["zones"]:
            self.assertEqual(set(z), zone_keys)
        for g in body["gaps"]:
            self.assertEqual(set(g), {"id", "date", "direction", "low", "high", "sessions_ago"})
        pz = body["price_zone"]
        self.assertTrue(pz is None or set(pz) == {"id", "low", "high", "touches", "extreme"})

    def test_short_history_api_200(self, get_ohlc, divs, info):
        get_ohlc.return_value = {"NEW.MC": _ohlc(100), "^IBEX": _ohlc(100, 2)}
        r = self.client.get("/api/analysis/NEW.MC/")
        self.assertEqual(r.status_code, 200)
        s = r.json()["summary"]
        self.assertIsNone(s["momentum_12_1"])
        self.assertIsNone(s["high_52w"])
        self.assertIsNone(s["beta"])

    def test_benchmark_missing_keeps_rest(self, get_ohlc, divs, info):
        get_ohlc.return_value = {"BBVA.MC": _ohlc(600)}
        r = self.client.get("/api/analysis/BBVA.MC/")
        self.assertEqual(r.status_code, 200)
        s = r.json()["summary"]
        self.assertIsNone(s["beta"])
        self.assertIsNone(s["rel_strength_12m"])
        self.assertIsNotNone(s["volatility"])

    def test_unknown_symbol_404(self, get_ohlc, divs, info):
        get_ohlc.return_value = {}
        r = self.client.get("/api/analysis/XXXX/")
        self.assertEqual(r.status_code, 404)
        self.assertEqual(r.json(), {"error": "No hay histórico de XXXX."})

    def test_cache_version_5(self, get_ohlc, divs, info):
        get_ohlc.return_value = {"BBVA.MC": _ohlc(600), "^IBEX": _ohlc(600, 2)}
        with mock.patch("stocks.analysis.cache") as fake:
            fake.get.return_value = None
            self.client.get("/api/analysis/BBVA.MC/")
        self.assertTrue(fake.get.call_args.args[0].startswith("analysis:v5:"))

    def test_analysis_cached(self, get_ohlc, divs, info):
        get_ohlc.return_value = {"BBVA.MC": _ohlc(600), "^IBEX": _ohlc(600, 2)}
        self.client.get("/api/analysis/BBVA.MC/")
        self.client.get("/api/analysis/BBVA.MC/")
        self.assertEqual(get_ohlc.call_count, 1)

    def test_fund_flat_ohlc_api(self, get_ohlc, divs, info):
        # Un fondo: H = L = C y volumen 0. 200, sin huecos y volumen relativo nulo.
        df = _ohlc(600)
        for col in ("Open", "High", "Low"):
            df[col] = df["Close"]
        df["Volume"] = 0.0
        get_ohlc.return_value = {"0P0000TEST.F": df}
        r = self.client.get("/api/analysis/0P0000TEST.F/")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["gaps"], [])
        self.assertIsNone(body["summary"]["rel_volume"])
        self.assertIsInstance(body["zones"], list)
