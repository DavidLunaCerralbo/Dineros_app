import json
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import geometry
from stocks.geometry import HALF_WIDTH_MAX, ZoneContext, _Series, atr, gaps, pivots, swings, zones, zones_at

FIXTURES = Path(__file__).parent / "fixtures"


def frame(high, low, close=None, end="2026-11-03"):
    high = np.asarray(high, dtype=float)
    low = np.asarray(low, dtype=float)
    close = (high + low) / 2 if close is None else np.asarray(close, dtype=float)
    idx = pd.bdate_range(end=end, periods=len(high))
    return pd.DataFrame(
        {"Open": close, "High": high, "Low": low, "Close": close, "Volume": 1000.0},
        index=idx,
    )


def with_dips(levels, n=80, base=12.0, spacing=8, start=8):
    """Meseta a `base` con mínimos aislados en `levels` (uno cada `spacing` sesiones)."""
    high = np.full(n, base + 0.5)
    low = np.full(n, base - 0.5)
    for j, level in enumerate(levels):
        low[start + j * spacing] = level
    return frame(high, low)


class AtrTests(SimpleTestCase):
    def test_atr_wilder(self):
        ohlc = frame(np.full(200, 11.0), np.full(200, 9.0))
        self.assertAlmostEqual(atr(ohlc).iloc[-1], 2.0, places=6)


    def test_atr_semilla_de_wilder(self):
        rng = np.random.default_rng(3)
        close = 50 + np.cumsum(rng.normal(0, 1, 40))
        ohlc = frame(close + rng.uniform(0.2, 1.5, 40), close - rng.uniform(0.2, 1.5, 40), close)
        got = atr(ohlc)
        self.assertTrue(got.iloc[:13].isna().all())
        prev = ohlc["Close"].shift(1)
        tr = pd.concat(
            [ohlc["High"] - ohlc["Low"], (ohlc["High"] - prev).abs(), (ohlc["Low"] - prev).abs()], axis=1
        ).max(axis=1, skipna=True)
        self.assertAlmostEqual(got.iloc[13], tr.iloc[:14].mean(), places=9)


class PivotTests(SimpleTestCase):
    def test_pivot_confirmed_after_k(self):
        close = np.concatenate([np.linspace(50, 100, 51), np.linspace(99, 50, 49)])
        ohlc = frame(close + 1, close - 1, close)
        highs = [p for p in pivots(ohlc) if p.kind == "high"]
        self.assertEqual(len(highs), 1)
        self.assertEqual(highs[0].date, ohlc.index[50])
        self.assertEqual(highs[0].confirmed, ohlc.index[55])
        self.assertEqual(highs[0].price, 101.0)
        last_five = set(ohlc.index[-5:])
        self.assertTrue(all(p.confirmed not in last_five for p in pivots(ohlc)))


def trend(levels, n=2600, wobble=0.002):
    """10 años de sesiones: cierres que recorren `levels` en tramos iguales (giros grandes)."""
    knots = np.linspace(0, n - 1, len(levels))
    close = np.interp(np.arange(n), knots, np.asarray(levels, dtype=float))
    return frame(close * (1 + wobble), close * (1 - wobble), close)


def atr_now_of(ohlc):
    return float(atr(ohlc).iloc[-1])


def price_of(ohlc):
    return float(ohlc["Close"].iloc[-1])


def run_zones(ohlc, price=None):
    price = price_of(ohlc) if price is None else price
    return zones(ohlc, pivots(ohlc), atr_now_of(ohlc), price)


def contains(z, value):
    return z["low"] <= value <= z["high"]


def spiky(n=300, base=20.0, lows=None, highs=None, half=0.1):
    """Meseta a `base` con mínimos y máximos aislados: {sesión: precio}."""
    high = np.full(n, base + half)
    low = np.full(n, base - half)
    for i, v in (lows or {}).items():
        low[i] = v
    for i, v in (highs or {}).items():
        high[i] = v
    return frame(high, low)


class SwingConfirmationTests(SimpleTestCase):
    @staticmethod
    def build(before, candle, after, tail=()):
        """Plano en `before`, una vela (open, high, low, close), sesiones planas en `after` y un tramo final."""
        o, h, low, c = candle
        close = np.concatenate([np.full(40, before), [c], np.full(10, after), np.asarray(tail, dtype=float)])
        high = close.copy()
        lows = close.copy()
        opens = close.copy()
        opens[40], high[40], lows[40] = o, h, low
        idx = pd.bdate_range(end="2026-11-03", periods=len(close))
        ohlc = pd.DataFrame({"Open": opens, "High": high, "Low": lows, "Close": close, "Volume": 1000.0}, index=idx)
        return ohlc

    @staticmethod
    def zigzag(ohlc):
        return swings(ohlc, pd.Series(0.0, index=ohlc.index))

    def test_giro_no_se_confirma_en_su_vela(self):
        ohlc = self.build(14.9, (14.91, 16.75, 14.91, 16.66), 16.6)
        found = self.zigzag(ohlc)
        # (El mínimo en 14,9 sí se confirma con la subida de esa vela: es un giro real desde una vela anterior.)
        self.assertFalse([p for p in found if p.kind == "high"])
        self.assertFalse([p for p in found if p.kind == "low" and abs(p.price - 14.91) < 1e-9])
        # Si después cae más del umbral desde 16,75, sale un único máximo en 16,75 confirmado en esa caída.
        ohlc = self.build(14.9, (14.91, 16.75, 14.91, 16.66), 16.6, tail=[14.0])
        found = self.zigzag(ohlc)
        highs = [p for p in found if p.kind == "high" and abs(p.price - 16.75) < 1e-9]
        self.assertEqual(len(highs), 1)
        self.assertEqual(highs[0].confirmed, ohlc.index[-1])

    def test_giro_no_se_confirma_con_el_extremo_contrario_de_la_vela(self):
        ohlc = self.build(11.5, (11.5, 12.0, 11.0, 11.9), 11.9)
        # Con el mínimo de la vela habría un máximo en 12,0 (8,7 %); con su cierre, 0,8 %. (El mínimo en 11,0 sí
        # se confirma: el cierre sube un 8,2 % desde él.)
        self.assertFalse([p for p in self.zigzag(ohlc) if p.kind == "high"])

    def test_giro_se_confirma_con_el_cierre_de_la_vela_actual(self):
        ohlc = self.build(11.5, (11.5, 12.0, 10.7, 10.8), 10.8)
        found = self.zigzag(ohlc)
        highs = [p for p in found if p.kind == "high"]
        self.assertTrue(highs)
        self.assertEqual(highs[0].confirmed, ohlc.index[40])
        self.assertAlmostEqual(highs[0].price, 12.0)

    def test_giro_con_extremo_anterior_sigue_igual(self):
        close = np.concatenate([np.full(20, 11.5), [12.0], np.full(5, 11.9), [11.0], np.full(10, 11.0)])
        high = close.copy()
        low = close.copy()
        idx = pd.bdate_range(end="2026-11-03", periods=len(close))
        ohlc = pd.DataFrame({"Open": close, "High": high, "Low": low, "Close": close, "Volume": 1.0}, index=idx)
        found = self.zigzag(ohlc)
        highs = [p for p in found if p.kind == "high"]
        self.assertEqual(len(highs), 1)
        self.assertEqual(highs[0].date, idx[20])
        self.assertEqual(highs[0].confirmed, idx[26])


class MajorWeightTests(SimpleTestCase):
    @staticmethod
    def majors(prices):
        idx = pd.bdate_range(end="2026-11-03", periods=len(prices))
        return [
            geometry.Pivot(idx[i], idx[i], p, "high" if i % 2 == 0 else "low") for i, p in enumerate(prices)
        ]

    def test_peso_por_tamano_del_tramo(self):
        got = geometry._major_weights(self.majors([100.0, 150.0, 105.0]), np.full(3, 0.1))
        up, down = np.log(1.5), np.log(150 / 105)
        for g, w in zip(got, [up / 0.1, min(up, down) / 0.1, down / 0.1]):
            self.assertAlmostEqual(g, w)
        np.testing.assert_allclose(geometry._major_weights(self.majors([100.0, 150.0, 105.0]), np.full(3, 0.01)), 8)
        np.testing.assert_allclose(geometry._major_weights(self.majors([100.0, 150.0, 105.0]), np.full(3, 10.0)), 1)
        np.testing.assert_allclose(geometry._major_weights(self.majors([100.0]), np.array([0.1])), [1.0])

    def test_peso_maximo_8(self):
        self.assertEqual(geometry.MAJOR_W_MAX, 8)

    def test_zones_at_pesos_no_se_arrastran_entre_cortes(self):
        ohlc = trend([20, 30, 18, 33, 19, 31, 17, 34, 20, 28], n=1500)
        atr_series = atr(ohlc)
        every = pivots(ohlc)
        n = len(ohlc)
        cuts = [n - 1, 400, n - 300, 700, 1000]

        def check(context):
            for cut in cuts:
                part = ohlc.iloc[:cut]
                known = [p for p in every if p.confirmed <= part.index[-1]]
                price, atr_now = float(part["Close"].iloc[-1]), float(atr_series.iloc[cut - 1])
                want = zones(part, known, atr_now, price, atr_series.iloc[:cut])
                close_to(self, zones_at(context, cut, known, atr_now, price), want, f"cut {cut}")

        check(ZoneContext(ohlc, atr_series))
        cuts.reverse()
        check(ZoneContext(ohlc, atr_series))


def broken_zone(kind, brk, n=700):
    """Zona en 10 hecha de `kind` ('high' o 'low') y rota por el cierre en la sesión `brk`.

    'support_*': el precio acaba en 12 (por encima); 'resistance_*': acaba en 8.
    """
    spikes = (brk - 80, brk - 70, brk - 60)
    close = np.full(n, 8.0)
    if kind == "support_high":  # abajo, máximos en 10, sube
        close[brk:] = 12.0
    elif kind == "support_low":  # arriba con mínimos en 10, cae, vuelve a subir
        close[: brk - 30] = 12.0
        close[brk:] = 12.0
    elif kind == "resistance_low":  # arriba con mínimos en 10, cae
        close[:brk] = 12.0
    else:  # resistance_high: abajo con máximos en 10, sube, cae
        close[brk - 30 : brk] = 12.0
    high, low = close + 0.1, close - 0.1
    for i in spikes:
        if kind.endswith("_high"):
            high[i] = 10.0
        else:
            low[i] = 10.0
    return frame(high, low, close)


class FlippedTests(SimpleTestCase):
    def zone_at_10(self, ohlc):
        found, price_zone = run_zones(ohlc)
        hit = [z for z in found if contains(z, 10.0)]
        self.assertEqual(len(hit), 1, [(z["low"], z["high"]) for z in found])
        return hit[0]

    def test_flipped_exige_ruptura_reciente_y_pivotes_contrarios(self):
        n = 700
        # Soporte (precio por encima): el contrario es un máximo
        old = self.zone_at_10(broken_zone("support_high", n - 300))
        self.assertEqual(old["role"], "support")
        self.assertIs(old["flipped"], False)
        self.assertIsNone(old["broken_at"])
        ohlc = broken_zone("support_high", n - 100)
        recent = self.zone_at_10(ohlc)
        self.assertEqual(recent["role"], "support")
        self.assertIs(recent["flipped"], True)
        self.assertIn(recent["broken_at"], {d.date().isoformat() for d in ohlc.index[n - 100 : n - 95]})
        same = self.zone_at_10(broken_zone("support_low", n - 100))
        self.assertEqual(same["role"], "support")
        self.assertIs(same["flipped"], False)
        self.assertIsNone(same["broken_at"])

    def test_flipped_resistencia_simetrica(self):
        n = 700
        old = self.zone_at_10(broken_zone("resistance_low", n - 300))
        self.assertEqual(old["role"], "resistance")
        self.assertIs(old["flipped"], False)
        self.assertIsNone(old["broken_at"])
        ohlc = broken_zone("resistance_low", n - 100)
        recent = self.zone_at_10(ohlc)
        self.assertEqual(recent["role"], "resistance")
        self.assertIs(recent["flipped"], True)
        self.assertIn(recent["broken_at"], {d.date().isoformat() for d in ohlc.index[n - 100 : n - 95]})
        same = self.zone_at_10(broken_zone("resistance_high", n - 100))
        self.assertEqual(same["role"], "resistance")
        self.assertIs(same["flipped"], False)
        self.assertIsNone(same["broken_at"])


class ZoneTests(SimpleTestCase):
    def test_swings_detect_major_turns(self):
        ohlc = trend([10, 20, 12, 18], n=400)
        found = swings(ohlc, atr(ohlc) / ohlc["Close"])
        highs = [p for p in found if p.kind == "high"]
        lows = [p for p in found if p.kind == "low"]
        self.assertTrue(any(abs(p.price - 20 * 1.002) < 1e-6 for p in highs))
        self.assertTrue(any(abs(p.price - 12 * 0.998) < 1e-6 for p in lows))
        wobble = 10 * (1 + 0.015 * np.sin(np.linspace(0, 40, 400)))
        flat = frame(wobble * 1.002, wobble * 0.998, wobble)
        self.assertEqual(swings(flat, atr(flat) / flat["Close"]), [])

    def test_minor_duplicate_of_major_dropped(self):
        ohlc = trend([20, 30, 20, 30, 20, 28])
        result, _ = run_zones(ohlc)
        top = [z for z in result if contains(z, 30 * 1.002)]
        self.assertEqual(len(top), 1)
        self.assertEqual(top[0]["touches"], 2)

    def test_ranks_by_strength_not_distance(self):
        ohlc = trend([20, 25, 15, 25, 15, 25, 15, 25, 15, 20], n=2600)
        low = ohlc["Low"].to_numpy().copy()
        high = ohlc["High"].to_numpy().copy()
        # soporte débil: dos mínimos menores pegados al precio (~1 ATR)
        a = atr_now_of(ohlc)
        for i in (2540, 2560):
            low[i] = 20 - 1.2 * a
        ohlc = frame(high, low, ohlc["Close"].to_numpy())
        a = atr_now_of(ohlc)
        result, _ = zones(ohlc, pivots(ohlc), a, 20.0)
        strong = [z for z in result if contains(z, 15 * 0.998)]
        self.assertEqual(len(strong), 1)
        self.assertEqual(strong[0]["strength"], 1.0)
        self.assertEqual(strong[0]["role"], "support")
        self.assertGreaterEqual(strong[0]["touches"], 4)
        weak = [z for z in result if z["distance_atr"] < 3 and z["role"] == "support"]
        for z in weak:
            self.assertLess(z["strength"], 1.0)

    def test_recent_touches_outweigh_old(self):
        ohlc = trend([25, 14, 25, 14, 25, 14, 25, 25, 17, 25, 17, 25, 17, 25, 22], n=2600)
        result, _ = run_zones(ohlc)
        old = [z for z in result if contains(z, 14 * 0.998)]
        new = [z for z in result if contains(z, 17 * 0.998)]
        self.assertEqual(len(old), 1)
        self.assertEqual(len(new), 1)
        self.assertEqual(old[0]["touches"], new[0]["touches"])
        self.assertGreater(new[0]["strength"], old[0]["strength"])

    def test_width_in_percent(self):
        ohlc = trend([10, 14, 10, 14, 10, 14, 20, 30, 40, 38])
        result, _ = run_zones(ohlc)
        early = [z for z in result if z["high"] < 12]
        self.assertTrue(early)
        for z in result:
            self.assertLessEqual((z["high"] - z["low"]) / ((z["high"] + z["low"]) / 2), 2 * HALF_WIDTH_MAX + 1e-9)

    def test_far_zone_needs_three_touches(self):
        two = trend([20, 40, 18, 26, 17, 26, 18, 20])
        result, _ = run_zones(two)
        self.assertFalse([z for z in result if contains(z, 26 * 1.002)])
        three = trend([20, 40, 18, 26, 17, 26, 18, 26, 17, 20])
        result, _ = run_zones(three)
        self.assertTrue([z for z in result if contains(z, 26 * 1.002)])

    def test_zone_near_price_goes_to_price_zone(self):
        ohlc = with_dips([10.0, 10.0, 10.0])
        base, _ = zones(ohlc, pivots(ohlc), 0.5, 12.0)
        support = [z for z in base if z["role"] == "support"][0]
        price = support["high"] + 0.15
        result, price_zone = zones(ohlc, pivots(ohlc), 0.5, price)
        self.assertFalse([z for z in result if contains(z, 10.0)])
        self.assertIsNotNone(price_zone)
        self.assertEqual(price_zone["id"], "zp")
        self.assertTrue(contains(price_zone, 10.0))
        self.assertEqual(set(price_zone), {"id", "low", "high", "touches", "extreme"})

    def test_merge_within_two_percent(self):
        lows = {20: 11.0, 60: 11.165, 100: 11.0, 140: 11.165}
        ohlc = spiky(n=200, base=12.0, lows=lows, half=0.1)
        result, _ = zones(ohlc, pivots(ohlc), atr_now_of(ohlc), 12.0)
        merged = [z for z in result if z["high"] < 11.5]
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["touches"], 4)

    def test_broken_zone_flips_role(self):
        n = 120
        close = np.full(n, 12.0)
        close[60:] = 9.0
        low = close - 0.1
        high = close + 0.1
        low[10] = low[25] = 10.0
        ohlc = frame(high, low, close)
        result, _ = zones(ohlc, pivots(ohlc), atr_now_of(ohlc), 9.0)
        broken = [z for z in result if contains(z, 10.0)]
        self.assertEqual(len(broken), 1)
        self.assertEqual(broken[0]["role"], "resistance")
        self.assertIs(broken[0]["flipped"], True)

    def test_extremes_always_present(self):
        ohlc = spiky(n=200, base=12.0, lows={50: 9.0}, highs={120: 15.0})
        result, _ = zones(ohlc, pivots(ohlc), atr_now_of(ohlc), 12.0)
        mx = [z for z in result if z["extreme"] == "max"]
        mn = [z for z in result if z["extreme"] == "min"]
        self.assertEqual(len(mx), 1)
        self.assertEqual(len(mn), 1)
        self.assertTrue(contains(mx[0], 15.0))
        self.assertTrue(contains(mn[0], 9.0))
        self.assertEqual(mx[0]["role"], "resistance")
        self.assertEqual(mn[0]["role"], "support")

    def test_at_all_time_high_extreme_in_price_zone(self):
        ohlc = trend([10, 20, 12, 30])
        result, price_zone = run_zones(ohlc)
        self.assertFalse([z for z in result if z["extreme"] == "max"])
        self.assertIsNotNone(price_zone)
        self.assertEqual(price_zone["extreme"], "max")

    def test_extreme_never_on_price_zone_that_lacks_it(self):
        # Dos zonas a < 0,5 ATR del precio: la de 12,2 (3 toques) es la del precio y el máximo (12,5) cae en otra
        highs = {10: 12.2, 18: 12.2, 26: 12.2, 34: 12.5}
        ohlc = spiky(n=120, base=12.0, highs=highs)
        top = float(ohlc["High"].max())
        result, price_zone = zones(ohlc, pivots(ohlc), 0.4, 12.35)
        self.assertIsNotNone(price_zone)
        if price_zone["extreme"] == "max":
            self.assertTrue(contains(price_zone, top))
        else:
            self.assertTrue([z for z in result if z["extreme"] == "max" and contains(z, top)])
        self.assertTrue(contains(price_zone, 12.2))

    def test_pivot_touch_between_breaks_is_a_bounce(self):
        def congested(dip):
            close = np.full(200, 10.0)
            close[40:120] = 14.0  # rompe hacia arriba en 40 y hacia abajo en 120
            low = close - 0.1
            if dip:
                low[100] = 12.0  # un mínimo (pivote) que toca la zona desde arriba
            ohlc = frame(close + 0.1, low, close)
            atr_pct = (atr(ohlc) / ohlc["Close"]).to_numpy(dtype=float)
            series = _Series(ohlc, atr_pct, float(ohlc["High"].max()), float(ohlc["Low"].min()))
            inside = tuple(ohlc.index.get_loc(p.date) for p in pivots(ohlc) if 11.9 <= p.price <= 12.1)
            self.assertEqual(bool(inside), dip)
            return series.stats(11.9, 12.1, inside)["congested"]

        self.assertTrue(congested(False))
        self.assertFalse(congested(True))

    def test_show_six_with_strongest_each_side(self):
        lows = {}
        highs = {}
        sup = [19.4, 18.8, 18.2, 17.6, 17.0, 16.6]
        res = [20.6, 21.2, 21.8, 22.4, 23.0, 23.4]
        slot = 8
        pos = 10
        for k, level in enumerate(sup):
            for _ in range(3 if k == 2 else 2):
                lows[pos] = level
                pos += slot
        for k, level in enumerate(res):
            for _ in range(3 if k == 2 else 2):
                highs[pos] = level - 0.1 + 0.1
                pos += slot
        ohlc = spiky(n=pos + 40, base=20.0, lows=lows, highs=highs)
        result, _ = zones(ohlc, pivots(ohlc), atr_now_of(ohlc), 20.0)
        self.assertLessEqual(len(result), 8)
        self.assertGreaterEqual(len(result), 6)
        self.assertTrue([z for z in result if contains(z, 18.2) and z["touches"] == 3])
        self.assertTrue([z for z in result if contains(z, 21.8) and z["touches"] == 3])

    def test_short_series_only_minor_pivots(self):
        ohlc = with_dips([10.0, 10.05, 10.0], n=60, spacing=10, start=8)
        self.assertEqual(swings(ohlc, atr(ohlc) / ohlc["Close"]), [])
        result, _ = zones(ohlc, pivots(ohlc), atr_now_of(ohlc), 12.0)
        self.assertTrue(result)
        self.assertTrue([z for z in result if contains(z, 10.0) and z["touches"] == 3])


def gap_frame():
    n = 60
    centre = np.full(n, 10.0)
    centre[30:] = 12.0
    high = centre + 0.5
    low = centre - 0.5
    return frame(high, low)


class GapTests(SimpleTestCase):
    def test_gaps_solo_ultimas_252_sesiones(self):
        n = 700
        for t, esperado in ((n - 300, None), (n - 101, 100)):
            centre = np.full(n, 10.0)
            centre[t:] = 12.0
            ohlc = frame(centre + 0.5, centre - 0.5)
            found = gaps(ohlc, atr(ohlc), set())
            if esperado is None:
                self.assertEqual(found, [], f"hueco en {t}")
            else:
                self.assertEqual(len(found), 1)
                self.assertEqual(found[0]["sessions_ago"], esperado)
        centre = np.full(n, 10.0)
        centre[-1] = 12.0
        ohlc = frame(centre + 0.5, centre - 0.5)
        self.assertEqual(gaps(ohlc, atr(ohlc), set())[0]["sessions_ago"], 0)

    def test_gap_detected_and_closed(self):
        ohlc = gap_frame()
        found = gaps(ohlc, atr(ohlc), set())
        self.assertEqual(len(found), 1)
        g = found[0]
        self.assertEqual(g["id"], "g1")
        self.assertEqual(g["direction"], "up")
        self.assertEqual(g["date"], ohlc.index[30].date().isoformat())
        self.assertEqual(g["low"], 10.5)
        self.assertEqual(g["high"], 11.5)
        closed = ohlc.copy()
        closed.iloc[40, closed.columns.get_loc("Low")] = 10.4
        self.assertEqual(gaps(closed, atr(closed), set()), [])

    def test_gap_touched_edge_is_closed(self):
        ohlc = gap_frame()
        self.assertEqual(len(gaps(ohlc, atr(ohlc), set())), 1)
        up = ohlc.copy()
        up.iloc[40, up.columns.get_loc("Low")] = 10.5  # high de la víspera del hueco
        self.assertEqual(gaps(up, atr(up), set()), [])
        centre = np.full(60, 12.0)
        centre[30:] = 10.0
        down_frame = frame(centre + 0.5, centre - 0.5)
        self.assertEqual(len(gaps(down_frame, atr(down_frame), set())), 1)
        down = down_frame.copy()
        down.iloc[40, down.columns.get_loc("High")] = 11.5  # low de la víspera del hueco
        self.assertEqual(gaps(down, atr(down), set()), [])

    def test_gap_on_dividend_ignored(self):
        ohlc = gap_frame()
        excluded = {ohlc.index[30].date()}
        self.assertEqual(gaps(ohlc, atr(ohlc), excluded), [])

    def test_flat_ohlc_no_gaps(self):
        rng = np.random.default_rng(1)
        close = 20 + np.cumsum(rng.normal(0, 0.5, 200))
        close[100:] += 5
        ohlc = frame(close, close, close)
        self.assertEqual(gaps(ohlc, atr(ohlc), set()), [])
        found = pivots(ohlc)
        self.assertTrue(found)
        price = float(close[-1])
        result, price_zone = zones(ohlc, found, 1.0, price)
        self.assertIsInstance(result, list)

    def test_flat_ohlc_zones_from_closes(self):
        # Un fondo (H = L = C, volumen 0): las zonas salen de los cierres.
        close = np.full(80, 12.0)
        close[55] = 10.8
        close[65] = 10.85
        ohlc = frame(close, close, close)
        ohlc["Volume"] = 0.0
        atr_now = float(atr(ohlc).iloc[-1])
        self.assertGreater(atr_now, 0)
        self.assertEqual(gaps(ohlc, atr(ohlc), set()), [])
        result, _ = zones(ohlc, pivots(ohlc), atr_now, 12.0)
        support = [z for z in result if z["role"] == "support" and z["touches"] >= 2]
        self.assertTrue(support)
        self.assertTrue(contains(support[0], 10.8))


def with_holes():
    """600 sesiones con la primera fila sin High/Low y un Close NaN en la 300: el ATR% no es finito en esos huecos."""
    rng = np.random.default_rng(5)
    close = 100 * np.exp(np.cumsum(rng.normal(0, 0.015, 600)))
    high, low = close * 1.01, close * 0.99
    close = close.copy()
    close[300] = np.nan
    high[0] = low[0] = np.nan
    return pd.DataFrame({"High": high, "Low": low, "Close": close}, index=pd.bdate_range(end="2026-11-03", periods=600))


def summary(found, price_zone):
    return (
        [[z["role"], round(z["low"], 4), round(z["high"], 4), z["touches"]] for z in found],
        price_zone and [round(price_zone["low"], 4), round(price_zone["high"], 4), price_zone["touches"]],
    )


def close_to(test, got, want, where="zones"):
    if isinstance(want, float):
        test.assertAlmostEqual(got, want, delta=1e-9 * max(1.0, abs(want)), msg=where)
    elif isinstance(want, dict):
        test.assertEqual(set(got), set(want), where)
        for k in want:
            close_to(test, got[k], want[k], f"{where}.{k}")
    elif isinstance(want, list):
        test.assertEqual(len(got), len(want), where)
        for i, (g, w) in enumerate(zip(got, want)):
            close_to(test, g, w, f"{where}[{i}]")
    else:
        test.assertEqual(got, want, where)


def read_fixture(name):
    return pd.read_csv(FIXTURES / f"{name}.csv", index_col="Date", parse_dates=True)


class ZoneHolesTests(SimpleTestCase):
    def test_holes_in_atr_do_not_recurse_and_match_the_original(self):
        # Valores de geometry.zones en ce993c2 (rellenaba los huecos del ATR% con atr_now / price)
        ohlc = with_holes()
        atr_series = atr(ohlc)
        price = float(ohlc["Close"].iloc[-1])
        found, price_zone = zones(ohlc, pivots(ohlc), float(atr_series.iloc[-1]), price, atr_series)
        self.assertEqual(
            summary(found, price_zone),
            (
                [
                    ["resistance", 76.052, 77.974, 5],
                    ["support", 66.05, 67.9362, 1],
                    ["resistance", 81.0753, 83.2185, 7],
                    ["resistance", 82.9483, 85.0328, 4],
                    ["resistance", 84.9707, 86.9411, 4],
                    ["resistance", 102.4638, 104.795, 1],
                ],
                [74.077, 75.9509, 4],
            ),
        )

    def test_zones_at_with_holes_equals_zones_on_the_prefix(self):
        ohlc = with_holes()
        atr_series = atr(ohlc)
        context = ZoneContext(ohlc, atr_series)
        for cut in (200, 301, 450, 600):
            part = ohlc.iloc[:cut]
            price = float(part["Close"].iloc[-1])
            atr_now = float(atr_series.iloc[cut - 1])
            found = pivots(part)
            want = zones(part, found, atr_now, price, atr_series.iloc[:cut])
            close_to(self, zones_at(context, cut, found, atr_now, price), want, f"cut {cut}")


class ZoneFixturesTests(SimpleTestCase):
    """Series reales con la salida de geometry.zones de ce993c2 (ficheros en tests/fixtures)."""

    def test_zones_equal_the_original_on_real_series(self):
        for name in ("red_mc_2y", "nvda_10y"):
            ohlc = read_fixture(name)
            atr_series = atr(ohlc)
            got = zones(ohlc, pivots(ohlc), float(atr_series.iloc[-1]), float(ohlc["Close"].iloc[-1]), atr_series)
            want = json.loads((FIXTURES / f"{name}_zones.json").read_text())
            close_to(self, json.loads(json.dumps(got[0])), want["zones"], f"{name}.zones")
            close_to(self, json.loads(json.dumps(got[1])), want["price_zone"], f"{name}.price_zone")

    def test_zones_at_equals_zones_on_the_prefix_of_real_series(self):
        for name in ("red_mc_2y", "nvda_10y"):
            ohlc = read_fixture(name)
            atr_series = atr(ohlc)
            context = ZoneContext(ohlc, atr_series)
            every = pivots(ohlc)
            for cut in range(280, len(ohlc), len(ohlc) // 9):
                part = ohlc.iloc[:cut]
                known = [p for p in every if p.confirmed <= part.index[-1]]
                price, atr_now = float(part["Close"].iloc[-1]), float(atr_series.iloc[cut - 1])
                want = zones(part, known, atr_now, price, atr_series.iloc[:cut])
                close_to(self, zones_at(context, cut, known, atr_now, price), want, f"{name} cut {cut}")


class ZoneContextSharedTests(SimpleTestCase):
    """El calentamiento del ATR (Wilder) no impide compartir el contexto entre cortes."""

    def test_zones_at_no_reconstruye_el_contexto(self):
        ohlc = read_fixture("red_mc_2y")
        atr_series = atr(ohlc)
        context = ZoneContext(ohlc, atr_series)
        with mock.patch.object(geometry, "ZoneContext", wraps=ZoneContext) as built:
            for cut in (20, 60, 200, 400):
                price, atr_now = float(ohlc["Close"].iloc[cut - 1]), float(atr_series.iloc[cut - 1])
                zones_at(context, cut, [], atr_now, price)
        self.assertEqual(built.call_count, 0)

    def test_zones_at_igual_a_zones_dentro_y_fuera_del_calentamiento(self):
        ohlc = read_fixture("nvda_10y")
        atr_series = atr(ohlc)
        context = ZoneContext(ohlc, atr_series)
        every = pivots(ohlc)
        for cut in (3, 10, 13, 14, 15, 20, 40, 300):
            part = ohlc.iloc[:cut]
            known = [p for p in every if p.confirmed <= part.index[-1]]
            price = float(part["Close"].iloc[-1])
            for atr_now in (float(atr_series.iloc[cut - 1]), 0.03 * price):
                want = zones(part, known, atr_now, price, atr_series.iloc[:cut])
                close_to(self, zones_at(context, cut, known, atr_now, price), want, f"cut {cut} atr {atr_now}")
