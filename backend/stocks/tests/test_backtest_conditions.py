import random

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import backtest_conditions as bc
from stocks import geometry

CATALOG = [
    {"type": "drop_pct", "pct": 0.05, "sessions": 5},
    {"type": "rise_pct", "pct": 0.05, "sessions": 5},
    {"type": "below_high", "pct": 0.2},
    {"type": "new_high"},
    {"type": "touch_ma", "ma": 50},
    {"type": "cross_ma", "ma": 50, "direction": "up"},
    {"type": "cross_ma", "ma": 200, "direction": "down"},
    {"type": "ma_cross", "direction": "golden"},
    {"type": "ma_cross", "direction": "death"},
    {"type": "dist_ma", "ma": 50, "side": "above", "pct": 0.05},
    {"type": "dist_ma", "ma": 200, "side": "below", "pct": 0.05},
    {"type": "rsi", "side": "below", "threshold": 40},
    {"type": "rsi", "side": "above", "threshold": 60},
    {"type": "macd_cross", "direction": "up"},
    {"type": "macd_cross", "direction": "down"},
    {"type": "bollinger", "side": "below"},
    {"type": "bollinger", "side": "above"},
    {"type": "rel_volume", "mult": 1.5},
    {"type": "volatility", "level": "high"},
    {"type": "volatility", "level": "low"},
    {"type": "momentum", "side": "above", "pct": 0.0},
    {"type": "momentum", "side": "below", "pct": 0.0},
]

NEW_CATALOG = [
    {"type": "touch_support"},
    {"type": "break_resistance"},
    {"type": "pattern_confirmed", "pattern": "double_bottom"},
    {"type": "pattern_confirmed", "pattern": "triangle"},
    {"type": "gap", "direction": "up"},
    {"type": "gap", "direction": "down"},
    {"type": "vs_index", "side": "above", "pct": 0.05},
    {"type": "vs_index", "side": "below", "pct": 0.05},
    {"type": "atr_move", "mult": 1.5, "direction": "any"},
    {"type": "atr_move", "mult": 1.5, "direction": "up"},
]


def make_df(closes, volume=None, low=None, high=None, start="2020-01-01"):
    idx = pd.bdate_range(start, periods=len(closes))
    c = pd.Series(closes, index=idx, dtype=float)
    return pd.DataFrame({
        "Open": c,
        "High": c if high is None else pd.Series(high, index=idx, dtype=float),
        "Low": c if low is None else pd.Series(low, index=idx, dtype=float),
        "Close": c,
        "Volume": pd.Series(1000.0 if volume is None else volume, index=idx, dtype=float),
    })


def true_positions(series):
    return [i for i, v in enumerate(series.tolist()) if v]


class ConditionTests(SimpleTestCase):
    def test_drop_pct_5_in_5(self):
        cond = {"type": "drop_pct", "pct": 0.05, "sessions": 5}
        self.assertEqual(true_positions(bc.evaluate(make_df([100] * 10 + [94]), cond)), [10])
        self.assertEqual(true_positions(bc.evaluate(make_df([100] * 10 + [96]), cond)), [])

    def test_touch_ma_low_reaches_ma_close_above(self):
        cond = {"type": "touch_ma", "ma": 50}
        base = [100.0] * 59
        # MM50 en la última sesión = (49*100 + 105)/50 = 100.1
        df = make_df(base + [105], low=base + [100])
        self.assertEqual(true_positions(bc.evaluate(df, cond)), [59])
        df = make_df(base + [105], low=base + [101])
        self.assertEqual(true_positions(bc.evaluate(df, cond)), [])
        df = make_df(base + [99], low=base + [98])
        self.assertEqual(true_positions(bc.evaluate(df, cond)), [])

    def test_cross_and_ma_cross(self):
        base = [100.0] * 60
        up = {"type": "cross_ma", "ma": 50, "direction": "up"}
        down = {"type": "cross_ma", "ma": 50, "direction": "down"}
        self.assertEqual(true_positions(bc.evaluate(make_df(base + [120]), up)), [60])
        self.assertEqual(true_positions(bc.evaluate(make_df(base + [120]), down)), [])
        self.assertEqual(true_positions(bc.evaluate(make_df(base + [80]), down)), [60])
        self.assertEqual(true_positions(bc.evaluate(make_df(base + [80]), up)), [])

        closes = [100 + 30 * np.sin(i / 20) for i in range(600)]
        s = pd.Series(closes)
        diff = (s.rolling(50).mean() - s.rolling(200).mean()).tolist()
        golden = [i for i in range(1, 600) if diff[i - 1] <= 0 < diff[i]]
        death = [i for i in range(1, 600) if diff[i - 1] >= 0 > diff[i]]
        self.assertTrue(golden and death)
        df = make_df(closes)
        self.assertEqual(true_positions(bc.evaluate(df, {"type": "ma_cross", "direction": "golden"})), golden)
        self.assertEqual(true_positions(bc.evaluate(df, {"type": "ma_cross", "direction": "death"})), death)

    def test_rsi_macd_bollinger_rel_volume_momentum_new_high_below_high(self):
        last = lambda df, cond: bool(bc.evaluate(df, cond).iloc[-1])  # noqa: E731
        up = [100.0 + i for i in range(30)]
        down = [200.0 - i for i in range(30)]
        # RSI: solo ganancias = 100; solo pérdidas = 0
        self.assertTrue(last(make_df(up), {"type": "rsi", "side": "above", "threshold": 70}))
        self.assertFalse(last(make_df(up), {"type": "rsi", "side": "below", "threshold": 30}))
        self.assertTrue(last(make_df(down), {"type": "rsi", "side": "below", "threshold": 30}))
        self.assertFalse(last(make_df(down), {"type": "rsi", "side": "above", "threshold": 70}))
        # MACD: plano, luego salto; la señal (EMA 9) va por detrás del MACD
        flat = [100.0] * 40
        self.assertEqual(true_positions(bc.evaluate(make_df(flat + [110]), {"type": "macd_cross", "direction": "up"})), [40])
        self.assertEqual(true_positions(bc.evaluate(make_df(flat + [110]), {"type": "macd_cross", "direction": "down"})), [])
        self.assertEqual(true_positions(bc.evaluate(make_df(flat + [90]), {"type": "macd_cross", "direction": "down"})), [40])
        # Bollinger: 19 cierres de 100 y uno de 90 -> media 99,5, desviación 2,179, banda inf. 95,14
        flat30 = [100.0] * 30
        self.assertTrue(last(make_df(flat30 + [90]), {"type": "bollinger", "side": "below"}))
        self.assertFalse(last(make_df(flat30 + [90]), {"type": "bollinger", "side": "above"}))
        self.assertTrue(last(make_df(flat30 + [110]), {"type": "bollinger", "side": "above"}))
        self.assertFalse(last(make_df(flat30), {"type": "bollinger", "side": "below"}))
        # Volumen relativo: media de las 50 anteriores = 100; 250 > 2*100, 150 no
        self.assertTrue(last(make_df([100.0] * 61, volume=[100.0] * 60 + [250.0]), {"type": "rel_volume", "mult": 2}))
        self.assertFalse(last(make_df([100.0] * 61, volume=[100.0] * 60 + [150.0]), {"type": "rel_volume", "mult": 2}))
        # Momentum 12-1 en t=259: Close(238)/Close(7) - 1
        closes = [100.0] * 260
        closes[7] = 50.0
        self.assertTrue(last(make_df(closes), {"type": "momentum", "side": "above", "pct": 0.5}))
        self.assertFalse(last(make_df(closes), {"type": "momentum", "side": "below", "pct": 0.5}))
        closes[7] = 100.0
        self.assertFalse(last(make_df(closes), {"type": "momentum", "side": "above", "pct": 0.0}))
        # Máximo de 52 semanas: bajada de 200 a 100 en 260 sesiones; la ventana de 252 acaba en el cierre actual
        slide = list(np.linspace(200, 100, 260))
        self.assertTrue(last(make_df(slide + [250.0]), {"type": "new_high"}))
        self.assertFalse(last(make_df(slide + [150.0]), {"type": "new_high"}))
        # Máximo de la ventana = Close(9) = 196,53; el 20 % por debajo = 157,2
        self.assertTrue(last(make_df(slide + [150.0]), {"type": "below_high", "pct": 0.2}))
        self.assertFalse(last(make_df(slide + [150.0]), {"type": "below_high", "pct": 0.3}))
        # Distancia a la media: MM50 = 100,4 -> 120 está más de un 10 % por encima (110,44), 105 no
        base = [100.0] * 59
        above = {"type": "dist_ma", "ma": 50, "side": "above", "pct": 0.1}
        self.assertTrue(last(make_df(base + [120]), above))
        self.assertFalse(last(make_df(base + [105]), above))
        self.assertFalse(last(make_df(base + [120]), {**above, "side": "below"}))

    def test_volatility_expanding_percentile(self):
        rng = np.random.default_rng(3)
        calm = rng.normal(0, 0.005, 400)
        wild = rng.normal(0, 0.05, 100)
        closes = 100 * np.exp(np.cumsum(np.concatenate([calm, wild])))
        high = bc.evaluate(make_df(closes), {"type": "volatility", "level": "high"})
        # 63 sesiones para la volatilidad y 252 valores previos: nada antes de la sesión 315
        self.assertEqual([i for i in true_positions(high) if i < 315], [])
        self.assertTrue([i for i in true_positions(high) if i >= 400])
        # Con menos de 252 valores previos, falso aunque el final sea muy volátil
        short = 100 * np.exp(np.cumsum(np.concatenate([rng.normal(0, 0.005, 200), rng.normal(0, 0.05, 100)])))
        self.assertEqual(true_positions(bc.evaluate(make_df(short), {"type": "volatility", "level": "high"})), [])
        # El tercio bajo usa también solo la historia previa
        low = bc.evaluate(make_df(closes), {"type": "volatility", "level": "low"})
        self.assertEqual([i for i in true_positions(low) if i < 315], [])
        self.assertEqual([i for i in true_positions(low) if i >= 470], [])

    def test_no_lookahead_all_conditions(self):
        self.assertEqual({c["type"] for c in CATALOG + NEW_CATALOG}, set(bc.CONDITION_TYPES))
        rng = np.random.default_rng(11)
        closes = 100 * np.exp(np.cumsum(rng.normal(0, 0.02, 600)))
        df = make_df(
            closes,
            volume=rng.integers(500, 1500, 600).astype(float),
            low=closes * 0.99,
            high=closes * 1.01,
        )
        cuts = random.Random(5).sample(range(2, 600), 20)
        for cond in CATALOG:
            full = bc.evaluate(df, cond)
            for t in cuts:
                pd.testing.assert_series_equal(
                    full.iloc[:t], bc.evaluate(df.iloc[:t], cond), obj=f"{cond} en t={t}",
                )

    def test_insufficient_history_is_false(self):
        rng = np.random.default_rng(2)
        closes = 100 * np.exp(np.cumsum(rng.normal(0, 0.02, 150)))
        df = make_df(closes, low=closes * 0.9)
        self.assertEqual(true_positions(bc.evaluate(df, {"type": "touch_ma", "ma": 200})), [])
        self.assertEqual(true_positions(bc.evaluate(df, {"type": "ma_cross", "direction": "golden"})), [])

    def test_flat_fund_never_touches_ma(self):
        df = make_df([100.0] * 400, volume=0.0)
        self.assertEqual(true_positions(bc.evaluate(df, {"type": "touch_ma", "ma": 50})), [])
        self.assertEqual(true_positions(bc.evaluate(df, {"type": "rel_volume", "mult": 2})), [])
        for cond in CATALOG:
            self.assertEqual(len(bc.evaluate(df, cond)), 400)

    def test_validate_rejects_unknown_and_out_of_range(self):
        self.assertIsNotNone(bc.validate({"type": "nope"}))
        self.assertIsNotNone(bc.validate({"type": "touch_ma", "ma": 100}))
        self.assertIsNotNone(bc.validate({"type": "drop_pct", "pct": 0, "sessions": 5}))
        self.assertIsNotNone(bc.validate({"type": "rsi", "side": "below", "threshold": 100}))
        self.assertIsNotNone(bc.validate({"type": "drop_pct", "pct": 0.05}))
        self.assertIsNotNone(bc.validate({"type": "new_high", "pct": 1}))
        for cond in CATALOG:
            self.assertIsNone(bc.validate(cond), cond)


def ohlc_df(open_, high, low, close, start="2020-01-01"):
    idx = pd.bdate_range(start, periods=len(close))
    return pd.DataFrame({
        "Open": pd.Series(open_, index=idx, dtype=float),
        "High": pd.Series(high, index=idx, dtype=float),
        "Low": pd.Series(low, index=idx, dtype=float),
        "Close": pd.Series(close, index=idx, dtype=float),
        "Volume": 1000.0,
    })


def gap_df(open_, low, high=None, close=None):
    """40 sesiones planas (H 101, L 99, ATR14 = 2) y una última con la apertura y el mínimo dados."""
    n = 40
    last_high = open_ + 1 if high is None else high
    last_close = open_ if close is None else close
    return ohlc_df([100.0] * n + [open_], [101.0] * n + [last_high], [99.0] * n + [low], [100.0] * n + [last_close])


class NewConditionTests(SimpleTestCase):
    def last(self, df, cond, benchmark=None):
        return bool(bc.evaluate(df, cond, benchmark=benchmark).iloc[-1])

    def test_gap_up_open_and_unfilled(self):
        up = {"type": "gap", "direction": "up"}
        # Misma regla que geometry.gaps: mínimo de hoy - máximo de ayer > 0,5 ATR (ATR = 2, máximo de ayer 101)
        # Mínimo 0,6 ATR por encima del máximo de ayer: hueco
        self.assertTrue(self.last(gap_df(103, 102.2), up))
        # Apertura alta pero mínimo solo 0,1 ATR por encima: no es hueco
        self.assertFalse(self.last(gap_df(103, 101.2), up))
        # El hueco se cierra en el día (mínimo 100.5 <= 101): falso
        self.assertFalse(self.last(gap_df(103, 100.5), up))
        # Apertura que no llega al medio ATR: falso
        self.assertFalse(self.last(gap_df(101.5, 101.2), up))
        self.assertFalse(self.last(gap_df(103, 102.2), {"type": "gap", "direction": "down"}))

    def test_gap_down(self):
        down = {"type": "gap", "direction": "down"}
        # Máximo de hoy 0,6 ATR por debajo del mínimo de ayer (99): hueco
        self.assertTrue(self.last(gap_df(97, 96, high=97.8), down))
        # Apertura baja pero máximo solo 0,1 ATR por debajo: no es hueco
        self.assertFalse(self.last(gap_df(97, 96, high=98.8), down))
        self.assertFalse(self.last(gap_df(97, 96, high=99.5), down))
        self.assertFalse(self.last(gap_df(97, 96, high=97.8), {"type": "gap", "direction": "up"}))

    def test_gap_matches_geometry_gaps(self):
        # La condición y la ficha usan la misma regla: los días de hueco abierto de geometry.gaps son días de la condición
        rng = np.random.default_rng(4)
        close = 100 * np.exp(np.cumsum(rng.normal(0, 0.02, 400)))
        spread = rng.uniform(0.002, 0.01, 400)
        df = ohlc_df(close, close * (1 + spread), close * (1 - spread), close)
        shown = geometry.gaps(df, geometry.atr(df), set())
        self.assertTrue(shown)
        up = bc.evaluate(df, {"type": "gap", "direction": "up"})
        down = bc.evaluate(df, {"type": "gap", "direction": "down"})
        for g in shown:
            day = pd.Timestamp(g["date"])
            self.assertTrue(bool((up if g["direction"] == "up" else down).loc[day]), g)

    def test_vs_index_above_below(self):
        n = 253
        stock_up = make_df([100.0] * (n - 1) + [130.0])
        index_up = make_df([100.0] * (n - 1) + [110.0])
        above = {"type": "vs_index", "side": "above", "pct": 0.10}
        self.assertTrue(self.last(stock_up, above, index_up))
        self.assertFalse(self.last(stock_up, {**above, "pct": 0.25}, index_up))
        self.assertFalse(self.last(stock_up, {**above, "side": "below"}, index_up))
        stock_low = make_df([100.0] * (n - 1) + [110.0])
        index_big = make_df([100.0] * (n - 1) + [130.0])
        below = {"type": "vs_index", "side": "below", "pct": 0.10}
        self.assertTrue(self.last(stock_low, below, index_big))
        self.assertFalse(self.last(stock_low, {**below, "pct": 0.25}, index_big))

    def test_vs_index_missing_benchmark_false(self):
        rng = np.random.default_rng(4)
        closes = 100 * np.exp(np.cumsum(rng.normal(0, 0.02, 400)))
        df = make_df(closes, low=closes * 0.99, high=closes * 1.01)
        for cond in NEW_CATALOG:
            out = bc.evaluate(df, cond, benchmark=None)
            self.assertEqual(len(out), 400, cond)
            if cond["type"] == "vs_index":
                self.assertEqual(true_positions(out), [], cond)

    def test_atr_move_directions(self):
        n = 60
        df = ohlc_df([100.0] * n + [100.0], [101.0] * n + [107.0], [99.0] * n + [105.0], [100.0] * n + [106.0])
        # ATR14 previo = 2 (2 % del cierre); +6 % > 2 * 2 %
        self.assertTrue(self.last(df, {"type": "atr_move", "mult": 2, "direction": "up"}))
        self.assertTrue(self.last(df, {"type": "atr_move", "mult": 2, "direction": "any"}))
        self.assertFalse(self.last(df, {"type": "atr_move", "mult": 2, "direction": "down"}))
        self.assertFalse(self.last(df, {"type": "atr_move", "mult": 4, "direction": "any"}))

    def test_flat_fund_new_conditions_false(self):
        df = make_df([100.0] * 600, volume=0.0)
        bench = make_df([100.0] * 600, volume=0.0)
        for cond in NEW_CATALOG:
            out = bc.evaluate(df, cond, benchmark=bench)
            self.assertEqual(len(out), 600, cond)
            self.assertEqual(true_positions(out), [], cond)
        for cond in ({"type": "touch_support"}, {"type": "break_resistance"},
                     {"type": "pattern_confirmed", "pattern": "high_tight_flag"}):
            self.assertEqual(true_positions(bc.evaluate(df, cond)), [], cond)

    def test_no_lookahead_new_conditions(self):
        rng = np.random.default_rng(21)
        closes = 100 * np.exp(np.cumsum(rng.normal(0, 0.02, 600)))
        df = make_df(closes, volume=rng.integers(500, 1500, 600).astype(float), low=closes * 0.99, high=closes * 1.01)
        df["Open"] = df["Close"].shift(1).fillna(df["Close"]) * (1 + rng.normal(0, 0.01, 600))
        bench = make_df(100 * np.exp(np.cumsum(rng.normal(0, 0.01, 600))))
        cuts = random.Random(6).sample(range(2, 600), 20)
        for cond in NEW_CATALOG:
            full = bc.evaluate(df, cond, benchmark=bench)
            for t in cuts:
                pd.testing.assert_series_equal(
                    full.iloc[:t], bc.evaluate(df.iloc[:t], cond, benchmark=bench), obj=f"{cond} en t={t}",
                )

    def test_validate_new_types(self):
        bad = [
            {"type": "pattern_confirmed", "pattern": "cuadrado"},
            {"type": "atr_move", "mult": 0, "direction": "up"},
            {"type": "atr_move", "mult": 21, "direction": "up"},
            {"type": "vs_index", "side": "above", "pct": 1.5},
            {"type": "vs_index", "side": "above", "pct": 0},
            {"type": "gap", "direction": "sideways"},
            {"type": "atr_move", "mult": 2, "direction": "sideways"},
            {"type": "touch_support", "pct": 1},
        ]
        for cond in bad:
            self.assertIsNotNone(bc.validate(cond), cond)
        good = [{"type": "touch_support"}, {"type": "break_resistance"},
                *({"type": "pattern_confirmed", "pattern": p} for p in (
                    "double_bottom", "double_top", "head_shoulders", "inverse_head_shoulders", "triangle", "high_tight_flag")),
                {"type": "gap", "direction": "up"}, {"type": "vs_index", "side": "below", "pct": 1},
                {"type": "atr_move", "mult": 20, "direction": "any"}]
        for cond in good:
            self.assertIsNone(bc.validate(cond), cond)

    def test_patrones_nuevos_validos(self):
        for p in ("rectangle", "triple_bottom", "triple_top"):
            self.assertIsNone(bc.validate({"type": "pattern_confirmed", "pattern": p}), p)


class NivelNominalTests(SimpleTestCase):
    def test_nivel_nominal_momentum_ajustado(self):
        n = 300
        df = make_df([20.0] * n)
        # Dividendo en la última sesión: el nominal cae, el ajustado no
        df.iloc[-1, df.columns.get_loc("Close")] = 19.3
        df["Adj Close"] = [20.0] * n
        below = bc.evaluate(df, {"type": "below_high", "pct": 0.03})
        self.assertTrue(bool(below.iloc[-1]))
        # El momentum lee Adj Close: con ajustado creciente se dispara aunque el nominal sea plano
        df2 = make_df([20.0] * n)
        df2["Adj Close"] = [10.0 + 0.1 * i for i in range(n)]
        mom = bc.evaluate(df2, {"type": "momentum", "side": "above", "pct": 0.5})
        self.assertTrue(bool(mom.iloc[-1]))
        flat = bc.evaluate(make_df([20.0] * n), {"type": "momentum", "side": "above", "pct": 0.5})
        self.assertFalse(bool(flat.iloc[-1]))
