import hashlib
import json
import os
import time
import unittest
from unittest import mock

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import backtest_structure as bs
from stocks import geometry, patterns, signal_cache

PRELUDE = 255

# Salida de geometry.zones con la implementación original, antes de acelerarla (random_walk(600, seed=11)).
ZONES_REFERENCE = json.loads(
    r"""{"300":[[{"id":"z1","role":"support","low":104.6979835044587,"high":106.94841601722315,"touches":3,"last_touch":"2012-11-22","flipped":true,"broken_at":"2012-12-24","extreme":null,"distance_atr":1.716701258536073,"strength":0.35198972598042255},{"id":"z2","role":"resistance","low":115.6519208352465,"high":117.74676075432637,"touches":6,"last_touch":"2013-02-08","flipped":false,"broken_at":null,"extreme":"max","distance_atr":2.5434564451788533,"strength":0.9359534232089074},{"id":"z3","role":"support","low":102.58156328333358,"high":104.59951253464803,"touches":5,"last_touch":"2012-12-03","flipped":true,"broken_at":"2012-12-19","extreme":null,"distance_atr":2.8664334038958614,"strength":0.4301366045498729},{"id":"z4","role":"support","low":97.49738229276385,"high":99.40123822593884,"touches":9,"last_touch":"2012-12-10","flipped":false,"broken_at":null,"extreme":null,"distance_atr":5.41086450438904,"strength":1.0},{"id":"z5","role":"support","low":89.61756491269699,"high":91.43974635847715,"touches":1,"last_touch":"2012-03-09","flipped":false,"broken_at":null,"extreme":"min","distance_atr":9.307824593615898,"strength":0.5772462186901043}],{"id":"zp","low":110.78226425806936,"high":112.80287926477583,"touches":7,"extreme":null}],"377":[[{"id":"z1","role":"resistance","low":127.73255792534228,"high":130.45447411162908,"touches":3,"last_touch":"2013-05-27","flipped":false,"broken_at":null,"extreme":"max","distance_atr":0.797014020401534,"strength":0.561571347204682},{"id":"z2","role":"support","low":117.32586551337683,"high":120.05623548958728,"touches":2,"last_touch":"2013-05-09","flipped":false,"broken_at":null,"extreme":null,"distance_atr":2.4583657859948618,"strength":0.3431379950924008},{"id":"z3","role":"support","low":114.82270532517748,"high":117.10320495096458,"touches":8,"last_touch":"2013-03-18","flipped":true,"broken_at":"2013-04-01","extreme":null,"distance_atr":3.710688895603624,"strength":1.0},{"id":"z4","role":"support","low":109.12858446853699,"high":111.13886406976273,"touches":11,"last_touch":"2013-03-27","flipped":false,"broken_at":null,"extreme":null,"distance_atr":6.240050451951449,"strength":0.6448303299584697},{"id":"z5","role":"support","low":89.61756491269699,"high":91.43974635847715,"touches":1,"last_touch":"2012-03-09","flipped":false,"broken_at":null,"extreme":"min","distance_atr":14.594065090842449,"strength":0.48239730005629716}],null],"450":[[{"id":"z1","role":"resistance","low":126.80446054815006,"high":129.3971112338742,"touches":5,"last_touch":"2013-09-04","flipped":false,"broken_at":null,"extreme":null,"distance_atr":0.9258790040979218,"strength":0.3822358637710567},{"id":"z2","role":"support","low":117.90240230717738,"high":120.63140329187142,"touches":3,"last_touch":"2013-09-16","flipped":false,"broken_at":null,"extreme":null,"distance_atr":1.482094583386817,"strength":0.41126892724718106},{"id":"z3","role":"support","low":114.82270532517748,"high":117.10320495096458,"touches":8,"last_touch":"2013-03-18","flipped":true,"broken_at":"2013-04-01","extreme":null,"distance_atr":2.858366998108069,"strength":1.0},{"id":"z4","role":"support","low":109.12858446853699,"high":111.13886406976273,"touches":11,"last_touch":"2013-03-27","flipped":false,"broken_at":null,"extreme":null,"distance_atr":5.184924927581652,"strength":0.6448303299584696},{"id":"z5","role":"resistance","low":138.3593422260288,"high":140.703451302368,"touches":1,"last_touch":"2013-08-08","flipped":false,"broken_at":null,"extreme":"max","distance_atr":5.4331836882629,"strength":0.7878692677161626},{"id":"z6","role":"support","low":89.61756491269699,"high":91.43974635847715,"touches":1,"last_touch":"2012-03-09","flipped":false,"broken_at":null,"extreme":"min","distance_atr":12.86911659732232,"strength":0.4823973000562971}],{"id":"zp","low":122.25476396441142,"high":124.84996588117127,"touches":3,"extreme":null}],"523":[[{"id":"z1","role":"support","low":121.59198629680729,"high":124.13638126935511,"touches":4,"last_touch":"2013-11-26","flipped":false,"broken_at":null,"extreme":null,"distance_atr":2.051494976402071,"strength":0.8630355336250264},{"id":"z2","role":"resistance","low":138.3593422260288,"high":140.703451302368,"touches":1,"last_touch":"2013-08-08","flipped":false,"broken_at":null,"extreme":"max","distance_atr":3.3643046428108465,"strength":0.7878692677161624},{"id":"z3","role":"support","low":117.9219276291751,"high":120.61142933927697,"touches":4,"last_touch":"2013-12-05","flipped":false,"broken_at":null,"extreme":null,"distance_atr":3.3937213509815134,"strength":0.7781700042166412},{"id":"z4","role":"support","low":114.82270532517748,"high":117.10320495096458,"touches":8,"last_touch":"2013-03-18","flipped":true,"broken_at":"2013-04-01","extreme":null,"distance_atr":4.729578235086972,"strength":1.0},{"id":"z5","role":"support","low":110.78109883996926,"high":112.80406595202315,"touches":5,"last_touch":"2013-03-27","flipped":false,"broken_at":null,"extreme":null,"distance_atr":6.366598502831254,"strength":0.4729148796829476},{"id":"z6","role":"support","low":89.61756491269699,"high":91.43974635847715,"touches":1,"last_touch":"2012-03-09","flipped":false,"broken_at":null,"extreme":"min","distance_atr":14.501674895991052,"strength":0.482397300056297}],{"id":"zp","low":125.96599145376454,"high":128.56836527056495,"touches":8,"extreme":null}],"599":[[{"id":"z1","role":"resistance","low":117.93379315472895,"high":120.59929441205527,"touches":5,"last_touch":"2014-01-31","flipped":true,"broken_at":"2014-04-07","extreme":null,"distance_atr":0.8779517471762003,"strength":1.0},{"id":"z2","role":"support","low":108.82099454572806,"high":111.0385431408484,"touches":11,"last_touch":"2014-04-09","flipped":false,"broken_at":null,"extreme":null,"distance_atr":1.812776242055319,"strength":0.6338574898976472},{"id":"z3","role":"resistance","low":126.51343238234409,"high":129.06091519849522,"touches":10,"last_touch":"2014-01-24","flipped":false,"broken_at":null,"extreme":null,"distance_atr":4.225977614371785,"strength":0.5008184399058804},{"id":"z4","role":"resistance","low":130.8554531857459,"high":133.4885573070717,"touches":5,"last_touch":"2014-02-24","flipped":false,"broken_at":null,"extreme":null,"distance_atr":5.920360977124372,"strength":0.42553359474608304},{"id":"z5","role":"support","low":97.51548905016078,"high":99.40245471476138,"touches":7,"last_touch":"2012-12-10","flipped":false,"broken_at":null,"extreme":null,"distance_atr":6.3535178758202075,"strength":0.5084791658936435},{"id":"z6","role":"resistance","low":138.3593422260288,"high":140.703451302368,"touches":1,"last_touch":"2013-08-08","flipped":false,"broken_at":null,"extreme":"max","distance_atr":8.848597694883892,"strength":0.4571209580386784},{"id":"z7","role":"support","low":89.61756491269699,"high":91.43974635847715,"touches":1,"last_touch":"2012-03-09","flipped":false,"broken_at":null,"extreme":"min","distance_atr":9.460799294363541,"strength":0.27988642912322426}],{"id":"zp","low":114.82270532517748,"high":117.10320495096458,"touches":10,"extreme":null}],"full":[[{"id":"z1","role":"resistance","low":117.93379315472895,"high":120.59929441205527,"touches":5,"last_touch":"2014-01-31","flipped":true,"broken_at":"2014-04-07","extreme":null,"distance_atr":0.8779517471762003,"strength":1.0},{"id":"z2","role":"support","low":108.82099454572806,"high":111.0385431408484,"touches":11,"last_touch":"2014-04-09","flipped":false,"broken_at":null,"extreme":null,"distance_atr":1.812776242055319,"strength":0.6338574898976471},{"id":"z3","role":"resistance","low":126.51343238234409,"high":129.06091519849522,"touches":10,"last_touch":"2014-01-24","flipped":false,"broken_at":null,"extreme":null,"distance_atr":4.225977614371785,"strength":0.5008184399058804},{"id":"z4","role":"resistance","low":130.8554531857459,"high":133.4885573070717,"touches":5,"last_touch":"2014-02-24","flipped":false,"broken_at":null,"extreme":null,"distance_atr":5.920360977124372,"strength":0.4255335947460831},{"id":"z5","role":"support","low":97.51548905016078,"high":99.40245471476138,"touches":7,"last_touch":"2012-12-10","flipped":false,"broken_at":null,"extreme":null,"distance_atr":6.3535178758202075,"strength":0.5084791658936435},{"id":"z6","role":"resistance","low":138.3593422260288,"high":140.703451302368,"touches":1,"last_touch":"2013-08-08","flipped":false,"broken_at":null,"extreme":"max","distance_atr":8.848597694883892,"strength":0.45712095803867836},{"id":"z7","role":"support","low":89.61756491269699,"high":91.43974635847715,"touches":1,"last_touch":"2012-03-09","flipped":false,"broken_at":null,"extreme":"min","distance_atr":9.460799294363541,"strength":0.27988642912322426}],{"id":"zp","low":114.82270532517748,"high":117.10320495096458,"touches":10,"extreme":null}]}"""
)


def frame(close, noise_seed=3):
    """OHLCV a partir de cierres: rango del 0,4 % a cada lado y ruido mínimo."""
    close = np.asarray(close, dtype=float)
    rng = np.random.default_rng(noise_seed)
    close = close * (1 + rng.uniform(-0.001, 0.001, len(close)))
    return pd.DataFrame(
        {"Open": close, "High": close * 1.004, "Low": close * 0.996, "Close": close, "Volume": 1000.0},
        index=pd.bdate_range("2020-01-02", periods=len(close)),
    )


def path(start, legs):
    """Tramos lineales hacia cada (precio, sesiones)."""
    prices = [start]
    for target, days in legs:
        prev = prices[-1]
        prices.extend(prev + (target - prev) * d / days for d in range(1, days + 1))
    return prices


def with_prelude(start_price, legs, first_price=105.0, tail_mod=None):
    """Precede los tramos de una deriva lenta hasta start_price (>= 252 sesiones de historia en total)."""
    prelude = np.linspace(first_price, start_price, PRELUDE)
    prices = list(prelude) + path(start_price, legs)[1:]
    if tail_mod is not None:
        # Rellena para que el último índice caiga en la posición tail_mod dentro de cada 5 sesiones.
        while (len(prices) - 1) % 5 != tail_mod:
            prices.insert(0, prices[0])
    return prices


def support_prices():
    # Tres mínimos en ~100 y subida; después baja hasta 104.
    return with_prelude(
        110,
        [(100, 15), (112, 15), (100, 15), (112, 15), (100, 15), (115, 25), (104, 12)],
        tail_mod=1,
    )


def with_last_row(close, low, last_close):
    df = frame(close)
    row = df.iloc[-1].copy()
    row["Open"] = row["High"] = row["Close"] = last_close
    row["Low"] = low
    row["High"] = max(last_close, row["Open"])
    nxt = pd.DataFrame([row], index=[df.index[-1] + pd.offsets.BDay(1)])
    return pd.concat([df, nxt])


def resistance_prices():
    return with_prelude(
        110,
        [(120, 15), (110, 15), (120, 15), (110, 15), (120, 15), (110, 20), (119, 15)],
        tail_mod=1,
    )


def double_bottom_prices(rise_to=113):
    return with_prelude(110, [(100, 20), (110, 15), (100.3, 15), (108, 10), (rise_to, 10)])


def random_walk(n, seed=7):
    rng = np.random.default_rng(seed)
    close = 100 * np.exp(np.cumsum(rng.normal(0, 0.015, n)))
    spread = rng.uniform(0.002, 0.012, n)
    return pd.DataFrame(
        {"Open": close, "High": close * (1 + spread), "Low": close * (1 - spread), "Close": close, "Volume": 1000.0},
        index=pd.bdate_range("2012-01-02", periods=n),
    )


class StructureTests(SimpleTestCase):
    def test_touch_support_on_bounce(self):
        prices = support_prices()
        up = with_last_row(prices, low=100.2, last_close=103.0)
        down = with_last_row(prices, low=100.2, last_close=98.0)
        self.assertTrue(bool(bs.touch_support(up).iloc[-1]))
        self.assertFalse(bool(bs.touch_support(down).iloc[-1]))
        # Los días previos, bajando desde 115 hacia 104, no tocan el soporte de 100 (sí pueden rozar por arriba la
        # zona de 107-108, que ya era soporte la víspera)
        before = bs.touch_support(up).iloc[-12:-1]
        self.assertTrue((up["Low"].iloc[-12:-1][before] > 105).all())

    def test_break_resistance_first_close_above(self):
        df = frame(resistance_prices())
        first = with_last_row(resistance_prices(), low=119.0, last_close=123.0)
        self.assertTrue(bool(bs.break_resistance(first).iloc[-1]))
        second = pd.concat([first, first.iloc[[-1]].set_axis([first.index[-1] + pd.offsets.BDay(1)])])
        second.iloc[-1, second.columns.get_loc("Close")] = 124.0
        second.iloc[-1, second.columns.get_loc("High")] = 124.0
        result = bs.break_resistance(second)
        self.assertTrue(bool(result.iloc[-2]))
        self.assertFalse(bool(result.iloc[-1]))
        self.assertFalse(bs.break_resistance(df).iloc[-1])

    def test_pattern_confirmed_double_bottom(self):
        df = frame(double_bottom_prices())
        result = bs.pattern_confirmed(df, "double_bottom")
        self.assertEqual(int(result.sum()), 1)
        day = int(np.flatnonzero(result.to_numpy())[0])
        neck = df["High"].iloc[PRELUDE + 20 : PRELUDE + 36].max()
        self.assertGreater(df["Close"].iloc[day], neck)
        self.assertLessEqual(df["Close"].iloc[PRELUDE + 36 : day].max(), neck)
        self.assertFalse(bs.pattern_confirmed(df, "double_top").any())

    def test_pattern_invalidated_never_fires(self):
        prices = with_prelude(
            110, [(100, 20), (110, 15), (100.3, 15), (104, 5), (95, 8), (115, 25)]
        )
        df = frame(prices)
        self.assertFalse(bs.pattern_confirmed(df, "double_bottom").any())

    def test_anulado_y_recuperado_no_da_caso(self):
        # El doble suelo que cierra bajo su anulación y después sube sobre su cuello no da caso
        prices = with_prelude(110, [(100, 20), (110, 15), (100.3, 15), (104, 5), (95, 8), (115, 25)])
        df = frame(prices)
        self.assertFalse(bs.pattern_confirmed(df, "double_bottom").any())

    def test_confirmado_antes_de_conocerse_no_da_caso(self):
        # Sube sobre el cuello a los 3 días del segundo suelo (el pivote aún no se conoce: hacen falta K sesiones),
        # vuelve a caer dentro del patrón y rompe de nuevo: nadie pudo actuar sobre la primera ruptura
        prices = with_prelude(110, [(100, 20), (110, 15), (100.3, 15), (111, 3), (107, 5), (113, 10)])
        df = frame(prices)
        self.assertFalse(bs.pattern_confirmed(df, "double_bottom").any())

    def test_familias_nuevas(self):
        rect = with_prelude(
            105, [(110, 10), (100, 15), (110, 15), (100.2, 15), (110, 15), (100, 15), (105, 10), (113, 6)]
        )
        df = frame(rect)
        result = bs.pattern_confirmed(df, "rectangle")
        self.assertEqual(int(result.sum()), 1)
        day = int(np.flatnonzero(result.to_numpy())[0])
        top = df["High"].iloc[PRELUDE + 10 : PRELUDE + 56].max()
        self.assertGreater(df["Close"].iloc[day], top)
        self.assertLessEqual(df["Close"].iloc[PRELUDE + 56 : day].max(), top)
        triple = frame(
            with_prelude(110, [(100, 20), (110, 15), (100.3, 15), (114, 15), (100, 15), (105, 10), (118, 12)])
        )
        got = bs.pattern_confirmed(triple, "triple_bottom")
        self.assertEqual(int(got.sum()), 1)
        self.assertFalse(bs.pattern_confirmed(triple, "triple_top").any())
        with self.assertRaises(ValueError):
            bs.pattern_confirmed(df, "cuadrado")

    def test_version_de_senales(self):
        self.assertEqual(signal_cache.SIGNAL_VERSION, 4)

    def test_pivot_known_only_k_after(self):
        df = frame(support_prices())
        p = len(df) - 8
        changed = df.copy()
        changed.iloc[p, changed.columns.get_loc("Low")] = df["Low"].iloc[p - 5 : p + 6].min() - 1.0
        prep = bs._prepared(changed)
        dates = [x.date for x in bs._known(prep, p + 4)]
        self.assertNotIn(changed.index[p], dates)
        self.assertIn(changed.index[p], [x.date for x in bs._known(prep, p + 5)])
        keep = [i for i in range(p + 5) if i != p]
        for fn in (bs.touch_support, bs.break_resistance, lambda d: bs.pattern_confirmed(d, "double_bottom")):
            before = fn(df).to_numpy()[keep]
            after = fn(changed).to_numpy()[keep]
            self.assertTrue((before == after).all())

    def test_structure_no_lookahead(self):
        df = random_walk(520)
        rng = np.random.default_rng(99)
        cuts = sorted(int(t) for t in rng.integers(255, 520, 15))
        fns = {
            "touch": bs.touch_support,
            "break": bs.break_resistance,
            "pattern": lambda d: bs.pattern_confirmed(d, "double_bottom"),
        }
        for name, fn in fns.items():
            full = fn(df)
            for t in cuts:
                partial = fn(df.iloc[:t])
                self.assertTrue((full.iloc[:t].to_numpy() == partial.iloc[:t].to_numpy()).all(), f"{name} t={t}")

    def test_short_history_false(self):
        df = random_walk(200)
        for result in (
            bs.touch_support(df),
            bs.break_resistance(df),
            bs.pattern_confirmed(df, "double_bottom"),
            bs.pattern_confirmed(df, "triangle"),
        ):
            self.assertEqual(len(result), 200)
            self.assertFalse(result.any())

    def test_break_resistance_on_a_recalculation_day(self):
        # tail_mod=1 deja el último día en la rejilla de recálculo (252-1 + 5k): las zonas de ese día
        # se calculan con los datos hasta el día anterior y no con el cierre que rompe
        prices = resistance_prices()
        prices[-1] = 123.0
        df = frame(prices)
        self.assertEqual((len(df) - 1 - (bs.MIN_HISTORY - 1)) % bs.STEP, 0)
        result = bs.break_resistance(df)
        self.assertTrue(bool(result.iloc[-1]))
        self.assertEqual(int(result.iloc[-12:].sum()), 1)

    def test_pattern_confirmed_sees_every_pattern_of_the_type(self):
        # detect corta a 2 patrones: con otros dos más recientes de distinto tipo el doble suelo quedaba fuera
        real = patterns.detect

        def crowded(ohlc, pivots, atr_now, limit=patterns.MAX_PATTERNS, track=False, **kw):
            def other(kind, start, end):
                return {"id": "px", "type": kind, "label": kind, "start": start, "end": end, "low": 1.0, "high": 2.0,
                        "status": "sin confirmar", "confirm": 1e9, "invalidate": 0.0}

            more = [other("triangle_asc", "2099-01-02", "2099-02-02"), other("head_shoulders", "2099-01-03", "2099-02-03")]
            return (more + real(ohlc, pivots, atr_now, limit=None, track=track, **kw))[:limit]

        df = frame(double_bottom_prices())
        with mock.patch.object(bs.patterns, "detect", side_effect=crowded):
            result = bs.pattern_confirmed(df, "double_bottom")
        self.assertEqual(int(result.sum()), 1)

    def test_high_tight_flag_without_new_pivot_on_the_flag_days(self):
        # Mástil 50 -> 100; la bandera cae a 90 y vuelve a romper 4 sesiones después de su mínimo,
        # antes de que ese mínimo sea pivote confirmado: la bandera solo se ve mirando cada día
        df = frame(with_prelude(50, [(100, 30), (90, 10), (103, 4)]))
        result = bs.pattern_confirmed(df, "high_tight_flag")
        self.assertTrue(bool(result.iloc[-1]))
        self.assertEqual(int(result.sum()), 1)

    def test_segunda_llamada_sale_de_la_cache(self):
        df = random_walk(1500)
        bs._cache.clear()

        def run():
            bs.touch_support(df)
            bs.break_resistance(df)
            bs.pattern_confirmed(df, "double_bottom")

        run()
        with mock.patch.object(bs.geometry, "zones_at", wraps=geometry.zones_at) as zones, \
                mock.patch.object(bs.geometry, "atr", wraps=geometry.atr) as atr, \
                mock.patch.object(bs.geometry, "pivots", wraps=geometry.pivots) as pivots:
            run()
        # pattern_confirmed no guarda su resultado (patterns.detect se vuelve a llamar): la caché cubre zonas y base
        self.assertEqual(zones.call_count, 0)
        self.assertEqual(atr.call_count, 0)
        self.assertEqual(pivots.call_count, 0)

    @unittest.skipUnless(os.environ.get("DINEROS_PERF") == "1", "medida de tiempo: solo con DINEROS_PERF=1")
    def test_runtime_10y_under_1_5s(self):
        df = random_walk(2600)
        bs._cache.clear()
        start = time.perf_counter()
        bs.touch_support(df)
        bs.break_resistance(df)
        bs.pattern_confirmed(df, "double_bottom")
        elapsed = time.perf_counter() - start
        self.assertLess(elapsed, 1.5, f"{elapsed:.2f} s")


def _drop_zone_cache():
    for key in [k for k in bs._cache if k[0] == "zones"]:
        del bs._cache[key]


class WindowTests(SimpleTestCase):
    def test_zones_window_matches_full_inside_window(self):
        df = random_walk(2600)
        for first, last in ((1800, 2599), (1803, 2400)):
            inside = np.zeros(len(df), dtype=bool)
            inside[first : last + 1] = True
            for fn in (bs.touch_support, bs.break_resistance):
                full = fn(df).to_numpy()
                part = fn(df, first, last).to_numpy()
                self.assertTrue(full[inside].any(), f"{fn.__name__} sin señales dentro: la prueba no dice nada")
                self.assertTrue((part[inside] == full[inside]).all(), f"{fn.__name__} {first}-{last}")
                self.assertFalse(part[~inside].any(), f"{fn.__name__} {first}-{last} fuera")

    def test_patterns_window_false_outside_and_matches_full(self):
        df = frame(double_bottom_prices())
        full = bs.pattern_confirmed(df, "double_bottom").to_numpy()
        day = int(np.flatnonzero(full)[0])
        first = day - 300
        self.assertGreater(first, 0)
        part = bs.pattern_confirmed(df, "double_bottom", first, len(df) - 1).to_numpy()
        self.assertTrue((part == full).all())
        # Un periodo que acaba antes de la señal, o que empieza después, la deja fuera
        self.assertFalse(bs.pattern_confirmed(df, "double_bottom", first, day - 1).any())
        self.assertFalse(bs.pattern_confirmed(df, "double_bottom", day + 1, len(df) - 1).any())
        only = bs.pattern_confirmed(df, "double_bottom", day, day).to_numpy()
        self.assertEqual(np.flatnonzero(only).tolist(), [day])

    def test_window_without_sessions_is_all_false(self):
        df = random_walk(1500)
        self.assertFalse(bs.touch_support(df, 1000, 900).any())
        self.assertFalse(bs.break_resistance(df, 1000, 900).any())
        self.assertFalse(bs.pattern_confirmed(df, "triangle", 1000, 900).any())
        self.assertFalse(bs.pattern_confirmed(df, "triangle", 5000, 6000).any())

    def test_full_history_unchanged(self):
        # Huellas de la salida con la implementación anterior a los periodos (random_walk(1500))
        df = random_walk(1500)
        want = {
            "touch": (158, "1de2327b35b83e1d474c1b1cdc016b65", bs.touch_support),
            "break": (23, "338926a44ee43909c0f88df836607e41", bs.break_resistance),
        }
        for name, (count, digest, fn) in want.items():
            got = fn(df).to_numpy()
            self.assertEqual(int(got.sum()), count, name)
            self.assertEqual(hashlib.md5(got.tobytes()).hexdigest(), digest, name)

    @unittest.skipUnless(os.environ.get("DINEROS_PERF") == "1", "medida de tiempo: solo con DINEROS_PERF=1")
    def test_window_is_faster(self):
        df = random_walk(8000)
        bs._prepared(df)  # el trabajo común (ATR, pivotes) queda fuera de la medida

        def best(first, last):
            times = []
            for _ in range(3):
                _drop_zone_cache()
                start = time.perf_counter()
                bs.touch_support(df, first, last)
                times.append(time.perf_counter() - start)
            return min(times)

        windowed = best(len(df) - 2520, len(df) - 1)
        full = best(0, None)
        self.assertLess(windowed, full / 2, f"periodo {windowed:.2f} s, completo {full:.2f} s")


class GeometryGuardTests(SimpleTestCase):
    def assertSame(self, got, want, where):
        if isinstance(want, float):
            self.assertAlmostEqual(got, want, places=9, msg=where)
        elif isinstance(want, dict):
            self.assertEqual(set(got), set(want), where)
            for k in want:
                self.assertSame(got[k], want[k], f"{where}.{k}")
        elif isinstance(want, list):
            self.assertEqual(len(got), len(want), where)
            for i, (g, w) in enumerate(zip(got, want)):
                self.assertSame(g, w, f"{where}[{i}]")
        else:
            self.assertEqual(got, want, where)

    def test_zones_unchanged_vs_original(self):
        df = random_walk(600, seed=11)
        atr = geometry.atr(df)
        piv = geometry.pivots(df, 5)
        pos = {ts: i for i, ts in enumerate(df.index)}
        for key, (found, price_zone) in ZONES_REFERENCE.items():
            if key == "full":
                got = geometry.zones(df, piv, atr.iloc[-1], df["Close"].iloc[-1])
            else:
                p = int(key)
                known = [x for x in piv if pos[x.confirmed] <= p]
                got = geometry.zones(df.iloc[: p + 1 - 5], known, atr.iloc[p], df["Close"].iloc[p], atr.iloc[: p + 1 - 5])
            self.assertSame(got[0], found, f"{key}.zones")
            self.assertSame(got[1], price_zone, f"{key}.price_zone")
