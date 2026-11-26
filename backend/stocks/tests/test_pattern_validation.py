from datetime import date
from unittest import mock

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import patterns, pattern_validation as pv

BLOCK_KEYS = {"type", "label", "real_per_1000", "shuffled_per_1000", "fit", "reserved", "shuffled", "evidence"}
FIT_KEYS = {"days", "n", "blocks", "edge", "edge_low", "edge_high", "distinct", "verdict"}
RESERVED_KEYS = {"days", "n", "blocks", "edge", "edge_low", "edge_high", "distinct", "holds"}


def synthetic(seed, sessions=2900, end="2026-11-06"):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range(end=end, periods=sessions)
    close = 100 * np.cumprod(1 + rng.normal(0.0003, 0.015, sessions))
    open_ = close * (1 + rng.normal(0, 0.004, sessions))
    high = np.maximum(open_, close) * (1 + np.abs(rng.normal(0, 0.006, sessions)))
    low = np.minimum(open_, close) * (1 - np.abs(rng.normal(0, 0.006, sessions)))
    return pd.DataFrame(
        {"Open": open_, "High": high, "Low": low, "Close": close, "Adj Close": close * 0.98,
         "Volume": rng.integers(1000, 5000, sessions).astype(float)}, index=idx,
    )


def relative(df):
    prev = df["Close"].shift(1)
    rel = pd.DataFrame({c: df[c] / prev for c in ("Open", "High", "Low", "Close")})
    rel["Volume"] = df["Volume"]
    return rel.iloc[1:]


class ShuffleTests(SimpleTestCase):
    def test_barajar_conserva_las_velas(self):
        df = synthetic(1, sessions=300)
        out = pv.shuffle(df, 7, 0)
        a, b = relative(df), relative(out)
        for col in a.columns:
            np.testing.assert_allclose(np.sort(a[col].to_numpy()), np.sort(b[col].to_numpy()))
        self.assertEqual(out["Close"].iloc[0], df["Close"].iloc[0])
        np.testing.assert_array_equal(out["Adj Close"].to_numpy(), out["Close"].to_numpy())
        self.assertTrue(out.index.equals(df.index))
        self.assertFalse(np.allclose(out["Close"].to_numpy(), df["Close"].to_numpy()))
        pd.testing.assert_frame_equal(pv.shuffle(df, 7, 0), out)
        self.assertFalse(pv.shuffle(df, 7, 1)["Close"].equals(out["Close"]))

    def test_evidence_of(self):
        for args, expected in [
            (("wins", "yes"), "yes"), (("loses", "yes"), "yes"), (("wins", "no"), "unconfirmed"),
            (("wins", "unknown"), "unconfirmed"), (("same", "yes"), "no"), (("few", "unknown"), "few"),
            (("few_periods", "no"), "few"),
        ]:
            self.assertEqual(pv.evidence_of(*args), expected, args)

    def test_las_once_condiciones(self):
        self.assertEqual(len(pv.CONDITIONS), 11)
        self.assertEqual(pv.CONDITIONS[:3], ["zone:touch_support", "zone:break_resistance", "pattern:double_bottom"])


class MeasureTests(SimpleTestCase):
    def measure(self):
        series = {s: synthetic(i) for i, s in enumerate("ABC")}
        return pv.measure(series, date(2026, 11, 9), conditions=["zone:touch_support", "pattern:double_bottom"])

    def test_forma_del_bloque(self):
        block = self.measure()
        self.assertEqual(set(block), {"symbols", "data_until", "start", "holdout_years", "conditions", "detection"})
        self.assertEqual(block["holdout_years"], 3)
        self.assertEqual(block["symbols"], 3)
        self.assertEqual(block["data_until"], "2026-11-06")
        self.assertEqual(block["start"], "2016-11-06")
        self.assertEqual(list(block["conditions"]), ["zone:touch_support", "pattern:double_bottom"])
        for key, cond in block["conditions"].items():
            self.assertEqual(set(cond), BLOCK_KEYS | ({"pattern"} if key.startswith("pattern:") else set()), key)
            self.assertEqual(set(cond["fit"]), FIT_KEYS)
            self.assertEqual(set(cond["reserved"]), RESERVED_KEYS)
            self.assertEqual(set(cond["shuffled"]), {"verdict"})
            self.assertEqual(cond["fit"]["days"], 20)
        self.assertEqual(block["conditions"]["zone:touch_support"]["type"], "touch_support")
        self.assertEqual(block["conditions"]["pattern:double_bottom"]["pattern"], "double_bottom")
        self.assertEqual(block["conditions"]["pattern:double_bottom"]["label"], "Doble suelo")
        self.assertEqual(set(block["detection"]), {"any", *patterns.LABELS})
        for value in block["detection"].values():
            self.assertEqual(set(value), {"real", "shuffled"})
            for x in value.values():
                self.assertTrue(0 <= x <= 1)

    def test_misma_semilla_mismo_resultado(self):
        self.assertEqual(self.measure(), self.measure())


class UniversoAtrasadoTests(SimpleTestCase):
    def measure_cableado(self, series, **kwargs):
        # Lo que se comprueba es el cableado de la fecha del universo, no la medida: sin _measure_condition ni _detection
        with mock.patch.object(pv, "_measure_condition", return_value={}), mock.patch.object(pv, "_detection", return_value={}):
            return pv.measure(series, date(2026, 11, 9), conditions=["zone:touch_support"], **kwargs)

    def test_fecha_del_universo_es_la_mediana(self):
        ends = ["2026-11-06"] * 3 + ["2026-11-05", "2026-11-04"]
        series = {f"S{i}": synthetic(i, sessions=600, end=end) for i, end in enumerate(ends)}
        kept, dropped, universe_date = pv.split_stale(series)
        self.assertEqual(universe_date, pd.Timestamp("2026-11-06"))
        self.assertEqual(sorted(kept), sorted(series))
        self.assertEqual(dropped, [])
        block = self.measure_cableado(series)
        self.assertEqual(block["data_until"], "2026-11-06")
        self.assertEqual(block["symbols"], 5)

    def test_descarta_series_con_mas_de_5_sesiones_de_retraso(self):
        ends = {"A": "2026-11-06", "B": "2026-11-06", "C": "2026-11-06", "X": "2026-10-29", "Y": "2026-10-30"}
        series = {s: synthetic(i, sessions=600, end=end) for i, (s, end) in enumerate(ends.items())}
        kept, dropped, universe_date = pv.split_stale(series)
        self.assertEqual(dropped, [("X", 6)])
        self.assertEqual(sorted(kept), ["A", "B", "C", "Y"])
        self.assertEqual(universe_date, pd.Timestamp("2026-11-06"))
        block = self.measure_cableado(series)
        self.assertEqual(block["symbols"], 4)
        self.assertEqual(block["data_until"], "2026-11-06")

    def test_con_fecha_del_universo_no_vuelve_a_filtrar(self):
        ends = ["2026-10-20", "2026-10-30", "2026-11-05", "2026-11-06", "2026-11-06", "2026-11-06"]
        series = {f"S{i}": synthetic(i, sessions=60, end=end) for i, end in enumerate(ends)}
        kept, dropped, universe_date = pv.split_stale(series)
        self.assertEqual([s for s, _ in dropped], ["S0"])
        self.assertEqual(universe_date, pd.Timestamp("2026-11-05"))
        block = self.measure_cableado(kept, universe_date=universe_date)
        self.assertEqual(block["symbols"], 5)
        self.assertEqual(block["data_until"], "2026-11-05")
