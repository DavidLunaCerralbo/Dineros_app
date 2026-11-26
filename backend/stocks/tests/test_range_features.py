import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks.range_features import FEATURES, Refs, build_panel, effective_sessions, market_group

N = 900
IDX = pd.bdate_range("2019-01-01", periods=N)
SYMS = ["A.MC", "B.MC", "C", "D", "E", "F"]
NOFUGA = [f for f in FEATURES if f != "res_ses_hasta" and not f.startswith("res_en_")]


def _walk(seed: int, start: float = 100.0) -> pd.Series:
    r = np.random.default_rng(seed)
    return pd.Series(start * np.exp(np.cumsum(r.normal(0, 0.012, N))), index=IDX)


def _prices(seed: int) -> pd.DataFrame:
    c = _walk(seed)
    r = np.random.default_rng(seed + 100)
    return pd.DataFrame({"Open": c, "High": c * 1.01, "Low": c * 0.99, "Close": c,
                         "Volume": r.integers(1_000, 100_000, N).astype(float)}, index=IDX)


def _refs(n: int = N) -> Refs:
    return Refs(ibex=_walk(901)[:n], sp500=_walk(902)[:n], vix=_walk(903, 20)[:n],
                vvix=_walk(904, 90)[:n], vstoxx=_walk(905, 20)[:n])


def _meta() -> dict:
    return {s: {"group": market_group(s), "sector": "S1" if i % 2 else "S2",
                "industry": "I1" if i < 3 else "I2"} for i, s in enumerate(SYMS)}


def _earn(i: int) -> list[pd.Timestamp]:
    return [pd.Timestamp(IDX[k]).tz_localize("UTC") + pd.Timedelta(hours=7) for k in range(40 + i, N, 63)]


class RangeFeaturesTests(SimpleTestCase):
    def test_sin_fuga(self):
        prices = {s: _prices(i) for i, s in enumerate(SYMS)}
        earnings = {s: _earn(i) for i, s in enumerate(SYMS)}
        full = build_panel(prices, _refs(), _meta(), earnings)
        cut = IDX[600]
        trimmed_prices = {s: p[p.index <= cut] for s, p in prices.items()}
        refs = _refs()
        short = Refs(*[getattr(refs, f)[IDX <= cut] for f in ("ibex", "sp500", "vix", "vvix", "vstoxx")])
        part = build_panel(trimmed_prices, short, _meta(), earnings)
        a = full[full["date"] <= cut].sort_values(["date", "symbol"]).reset_index(drop=True)
        b = part.sort_values(["date", "symbol"]).reset_index(drop=True)
        self.assertEqual(len(a), len(b))
        for col in NOFUGA:
            np.testing.assert_allclose(a[col].to_numpy(float), b[col].to_numpy(float),
                                       rtol=1e-9, equal_nan=True, err_msg=col)

    def test_sesion_anuncio(self):
        idx = pd.bdate_range("2024-03-04", periods=10)  # lunes 4 a viernes 15
        ts = pd.Series(pd.to_datetime(["2024-03-05 08:00", "2024-03-05 18:00"])).dt.tz_localize("Europe/Madrid").dt.tz_convert("UTC")
        got = idx[effective_sessions("ibex", ts, idx)]
        self.assertEqual(list(got), [pd.Timestamp("2024-03-05"), pd.Timestamp("2024-03-06")])
        ts = pd.Series(pd.to_datetime(["2024-03-05 16:30", "2024-03-09 10:00"])).dt.tz_localize("America/New_York").dt.tz_convert("UTC")
        got = idx[effective_sessions("sp500", ts, idx)]
        self.assertEqual(list(got), [pd.Timestamp("2024-03-06"), pd.Timestamp("2024-03-11")])

    def test_aviso_28_dias(self):
        prices = {"C": _prices(7)}
        meta = {"C": {"group": "sp500", "sector": "S", "industry": "I"}}
        t = 500
        for target, expected in ((IDX[t] + pd.Timedelta(days=30), None), (IDX[t] + pd.Timedelta(days=20), True)):
            ann = pd.Timestamp(target).tz_localize("UTC") + pd.Timedelta(hours=12)  # 07:00-08:00 Nueva York
            p = build_panel(prices, _refs(), meta, {"C": [ann]})
            row = p[p["date"] == IDX[t]].iloc[0]
            if expected is None:
                self.assertTrue(np.isnan(row["res_ses_hasta"]))
                self.assertEqual(row["res_en_20"], 0.0)
            else:
                day = pd.Timestamp(target).normalize()
                eff = IDX.searchsorted(day)
                self.assertEqual(row["res_ses_hasta"], eff - t)

    def test_anuncio_tras_ultimo_dato(self):
        k = 700
        while IDX[k - 1].weekday() != 4:
            k += 1
        prices = {"A.MC": _prices(5).iloc[:k]}
        meta = {"A.MC": {"group": "ibex", "sector": "S", "industry": "I"}}
        thursday = IDX[k - 1] + pd.Timedelta(days=6)
        ann = (thursday + pd.Timedelta(hours=8)).tz_localize("Europe/Madrid").tz_convert("UTC")
        p = build_panel(prices, _refs(), meta, {"A.MC": [ann]})
        row = p.iloc[-1]
        self.assertEqual(row["date"], IDX[k - 1])
        self.assertEqual(row["res_ses_hasta"], 4)
        self.assertEqual(row["res_en_1"], 0.0)
        self.assertEqual(row["res_en_5"], 1.0)

    def test_objetivo_futuro(self):
        prices = {"C": _prices(3)}
        meta = {"C": {"group": "sp500", "sector": "S", "industry": "I"}}
        p = build_panel(prices, _refs(), meta, {"C": []})
        c = prices["C"]["Close"].to_numpy()
        row = p[p["date"] == IDX[100]].iloc[0]
        self.assertAlmostEqual(row["y_5"], np.log(c[105] / c[100]), places=12)

    def test_grupo(self):
        self.assertEqual(market_group("SAN.MC"), "ibex")
        self.assertEqual(market_group("SAP.DE"), "ibex")
        self.assertEqual(market_group("AAPL"), "sp500")
        self.assertEqual(market_group("BRK-B"), "sp500")
