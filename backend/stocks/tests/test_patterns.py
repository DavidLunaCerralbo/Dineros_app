import time
from unittest import mock

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import geometry, patterns
from stocks.geometry import Pivot


def build(start, legs, noise=0.008, seed=1):
    """Serie sintética: tramos lineales hacia cada (precio, sesiones), con ruido fijo."""
    prices = [start]
    for target, days in legs:
        prev = prices[-1]
        prices.extend(prev + (target - prev) * d / days for d in range(1, days + 1))
    n = len(prices)
    rng = np.random.default_rng(seed)
    close = np.array(prices) + rng.uniform(-noise, noise, n)
    high = close + 0.015 + rng.uniform(0, noise, n)
    low = close - 0.015 - rng.uniform(0, noise, n)
    return pd.DataFrame(
        {"Open": close, "High": high, "Low": low, "Close": close, "Volume": 1000.0},
        index=pd.bdate_range("2025-01-02", periods=n),
    )


def run(ohlc):
    return patterns.detect(ohlc, geometry.pivots(ohlc), float(geometry.atr(ohlc).iloc[-1]))


def double_bottom(last):
    return build(9.5, [(8.0, 20), (9.0, 15), (8.05, 15), last])


class PatternTests(SimpleTestCase):
    def only(self, found, type_):
        self.assertEqual([p["type"] for p in found], [type_])
        pattern = found[0]
        self.assertEqual(
            set(pattern),
            {"id", "type", "label", "start", "end", "low", "high", "status", "status_date", "broke", "confirm",
             "invalidate"},
        )
        self.assertEqual(pattern["id"], "p1")
        return pattern

    def test_double_bottom_unconfirmed(self):
        p = self.only(run(double_bottom((8.6, 12))), "double_bottom")
        self.assertEqual(p["label"], "Doble suelo")
        self.assertAlmostEqual(p["confirm"], 9.0, delta=0.1)
        self.assertAlmostEqual(p["invalidate"], 8.0, delta=0.1)
        self.assertEqual(p["status"], "sin confirmar")
        self.assertRegex(p["start"], r"^\d{4}-\d{2}-\d{2}$")
        self.assertRegex(p["end"], r"^\d{4}-\d{2}-\d{2}$")

    def test_double_bottom_confirmed(self):
        p = self.only(run(double_bottom((9.4, 15))), "double_bottom")
        self.assertEqual(p["status"], "confirmado")

    def test_double_bottom_invalidated(self):
        p = self.only(run(build(9.5, [(8.0, 20), (9.0, 15), (8.05, 15), (8.5, 8), (7.6, 4)])), "double_bottom")
        self.assertEqual(p["status"], "anulado")

    def test_double_top(self):
        p = self.only(run(build(7.5, [(9.0, 20), (8.0, 15), (8.95, 15), (8.4, 12)])), "double_top")
        self.assertEqual(p["label"], "Doble techo")
        self.assertAlmostEqual(p["confirm"], 8.0, delta=0.1)
        self.assertAlmostEqual(p["invalidate"], 9.0, delta=0.1)
        self.assertEqual(p["status"], "sin confirmar")

    def test_triple_bottom(self):
        ohlc = build(9.5, [(8.0, 20), (9.0, 15), (8.03, 15), (9.5, 15), (8.0, 15), (8.6, 12)])
        self.assertEqual(self.only(run(ohlc), "triple_bottom")["label"], "Triple suelo")

    def test_head_shoulders(self):
        ohlc = build(7.0, [(8.8, 25), (8.2, 12), (9.6, 15), (8.25, 15), (8.85, 15), (8.3, 10)])
        p = self.only(run(ohlc), "head_shoulders")
        self.assertEqual(p["label"], "Hombro-cabeza-hombro")
        self.assertAlmostEqual(p["invalidate"], 9.6, delta=0.1)
        self.assertAlmostEqual(p["confirm"], 8.2, delta=0.1)

    def test_inverse_head_shoulders(self):
        ohlc = build(10.0, [(8.2, 25), (8.8, 12), (7.4, 15), (8.75, 15), (8.15, 15), (8.6, 10)])
        self.only(run(ohlc), "inverse_head_shoulders")

    def test_rectangle(self):
        ohlc = build(
            8.5, [(9.0, 10), (8.0, 15), (9.0, 15), (8.02, 15), (9.0, 15), (8.0, 15), (8.5, 10)]
        )
        self.only(run(ohlc), "rectangle")

    def test_triangle_asc(self):
        self.only(run(slow_triangle([(8.9, 10)])), "triangle_asc")

    def test_triangle_desc(self):
        ohlc = build(8.6, [(8.0, 10), (9.0, 15), (8.0, 15), (8.75, 15), (8.0, 15), (8.5, 15), (8.0, 15), (8.1, 10)], noise=0.002)
        self.only(run(ohlc), "triangle_desc")

    def test_triangle_sym(self):
        p = self.only(run(slow_symmetric([(8.7, 10)])), "triangle_sym")
        self.assertGreater(p["confirm"], p["invalidate"])

    def test_high_tight_flag(self):
        ohlc = build(10.0, [(20.0, 30), (18.6, 6), (19.2, 4)])
        p = self.only(run(ohlc), "high_tight_flag")
        self.assertEqual(p["label"], "Bandera alta y estrecha")
        self.assertAlmostEqual(p["confirm"], 20.0, delta=0.1)
        self.assertEqual(p["status"], "sin confirmar")

    def test_high_tight_flag_with_older_higher_peak(self):
        # Un máximo antiguo mucho más alto no impide ver la bandera reciente: el mástil se busca en la ventana reciente.
        ohlc = build(5.0, [(40.0, 60), (8.0, 100), (16.0, 30), (14.9, 6), (15.4, 4)])
        found = run(ohlc)
        self.assertIn("high_tight_flag", [p["type"] for p in found])
        flag = next(p for p in found if p["type"] == "high_tight_flag")
        self.assertAlmostEqual(flag["confirm"], 16.0, delta=0.1)

    def test_trend_no_pattern(self):
        self.assertEqual(run(build(8.0, [(12.0, 120)], noise=0.04)), [])

    def test_old_pattern_ignored(self):
        ohlc = build(9.5, [(8.0, 20), (9.0, 15), (8.05, 15), (15.0, 150)])
        self.assertEqual(run(ohlc), [])

    def test_max_two_patterns(self):
        ohlc = build(
            9.5,
            [(8.0, 15), (9.0, 12), (8.03, 12), (11.0, 30), (10.0, 12), (11.0, 12), (9.5, 15), (10.4, 12), (9.55, 12), (10.0, 10)],
        )
        found = run(ohlc)
        self.assertEqual(sorted(p["type"] for p in found), ["double_bottom", "double_top"])
        self.assertEqual([p["id"] for p in found], ["p1", "p2"])
        self.assertGreater(found[0]["end"], found[1]["end"])
        self.assertGreater(found[1]["start"], ohlc.index[40].date().isoformat())


def every(ohlc, **kw):
    """Todos los patrones (sin tope) con el ATR de la última sesión."""
    return patterns.detect(ohlc, geometry.pivots(ohlc), float(geometry.atr(ohlc).iloc[-1]), limit=None, **kw)


def first_close_beyond(ohlc, end, test):
    """Fecha ISO del primer cierre posterior a `end` que cumple `test`."""
    after = ohlc["Close"].loc[pd.Timestamp(end) :].iloc[1:]
    hit = after[test(after)]
    return hit.index[0].date().isoformat()


class MemoriaTests(SimpleTestCase):
    def test_path_status_reglas(self):
        ps = patterns.path_status
        self.assertEqual(ps("up", np.array([10, 11, 9, 12.]), 11.5, 9.5), ("anulado", 2, "down"))
        self.assertEqual(ps("up", np.array([10, 12, 9.]), 11.5, 9.5), ("confirmado", 1, "up"))
        self.assertEqual(ps("down", np.array([10, 8.]), 9, 11), ("confirmado", 1, "down"))
        self.assertEqual(ps("down", np.array([12.]), 9, 11), ("anulado", 0, "up"))
        self.assertEqual(ps("both", np.array([10, 7.]), 11, 8), ("confirmado", 1, "down"))
        self.assertEqual(ps("up", np.array([10, 10.]), 11, 9), ("sin confirmar", None, None))
        self.assertEqual(ps("up", np.array([np.nan, 12.]), 11, 9), ("confirmado", 1, "up"))
        self.assertEqual(
            ps("up", np.array([10, 10, 10.]), np.array([11, 10.5, 9.9]), 5.0), ("confirmado", 2, "up")
        )

    def test_anulado_y_recuperado_sigue_anulado(self):
        ohlc = build(9.5, [(8.0, 20), (9.0, 15), (8.05, 15), (8.5, 8), (7.6, 4), (9.6, 20)])
        found = [p for p in every(ohlc) if p["type"] == "double_bottom" and p["end"] == "2025-03-13"]
        self.assertEqual(len(found), 1)
        p = found[0]
        # Hoy el cierre está sobre su confirmación, pero antes cerró bajo la anulación
        self.assertGreater(float(ohlc["Close"].iloc[-1]), p["confirm"])
        self.assertEqual(p["status"], "anulado")
        self.assertEqual(p["broke"], "down")
        want = first_close_beyond(ohlc, p["end"], lambda c: c < p["invalidate"])
        self.assertEqual(p["status_date"], want)

    def test_confirmado_con_fecha_y_lado(self):
        ohlc = double_bottom((9.6, 15))
        p = self.one(every(ohlc), "double_bottom")
        self.assertEqual(p["status"], "confirmado")
        self.assertEqual(p["broke"], "up")
        self.assertEqual(p["status_date"], first_close_beyond(ohlc, p["end"], lambda c: c > p["confirm"]))

    def one(self, found, type_):
        got = [p for p in found if p["type"] == type_]
        self.assertEqual(len(got), 1)
        return got[0]

    def test_sin_confirmar_sin_fecha(self):
        p = self.one(run(double_bottom((8.6, 12))), "double_bottom")
        self.assertEqual(p["status"], "sin confirmar")
        self.assertIsNone(p["status_date"])
        self.assertIsNone(p["broke"])

    def test_rectangulo_rompe_abajo_dice_lado(self):
        ohlc = build(8.5, [(9.0, 10), (8.0, 15), (9.0, 15), (8.02, 15), (9.0, 15), (8.0, 15), (7.5, 6)])
        p = self.one(every(ohlc, track=True), "rectangle")
        self.assertEqual(p["status"], "confirmado")
        self.assertEqual(p["broke"], "down")
        slope, intercept = p["track"]["invalidate"]
        day = ohlc.index.get_loc(pd.Timestamp(p["status_date"]))
        self.assertAlmostEqual(p["invalidate"], slope * day + intercept, places=6)
        self.assertLess(float(ohlc["Close"].iloc[day]), p["invalidate"])

    def test_rectas_por_fecha(self):
        # La recta inferior sube 0,008 por sesión: el cierre de la sesión 104 queda bajo ella prolongada hasta hoy
        ohlc = slow_triangle([(8.66, 4), (8.78, 4)])
        p = self.one(every(ohlc, track=True), "triangle_asc")
        slope, intercept = p["track"]["invalidate"]
        n = len(ohlc)
        today = slope * (n - 1) + intercept
        closes = ohlc["Close"].to_numpy()
        after = range(p["track"]["from"], n)
        # Hay un cierre posterior al patrón bajo la recta prolongada hasta hoy y sobre la de su fecha
        self.assertTrue(any(today > closes[i] > slope * i + intercept for i in after))
        self.assertNotEqual(p["status"], "anulado")
        self.assertEqual(p["status"], "sin confirmar")
        self.assertIsNone(p["status_date"])
        self.assertAlmostEqual(p["invalidate"], today, places=6)

    def test_vertice_corta_la_vigilancia(self):
        a = slow_symmetric([(8.7, 6), (8.65, 4)])
        p = self.one(every(a, track=True), "triangle_sym")
        (sh, ih), (sl, il) = p["track"]["confirm"], p["track"]["invalidate"]
        apex = p["track"]["apex"]
        self.assertEqual(p["status"], "sin confirmar")
        self.assertGreaterEqual(apex, len(a))
        self.assertGreater(sh * (apex - 1) + ih, sl * (apex - 1) + il)
        self.assertLessEqual(sh * apex + ih, sl * apex + il)
        # Más allá del vértice un cierre fuera de las rectas no confirma: ya no se mira. Rectas 20 - x/2 y x/2, vértice en 20
        index = pd.bdate_range("2025-01-02", periods=26)
        closes = np.array([10.0] * 20 + [50.0] * 6)
        cand = patterns._candidate(
            "triangle_sym", (), index[0], index[10], 10, 5.0, 15.0, (-0.5, 20.0), (0.5, 0.0), "both", (index, closes),
            apex=patterns._apex((-0.5, 20.0), (0.5, 0.0)),
        )
        self.assertEqual(cand["track"]["apex"], 20)
        self.assertEqual(cand["pattern"]["status"], "sin confirmar")
        # Sin el vértice, el mismo cierre confirmaría
        free = patterns._candidate(
            "triangle_sym", (), index[0], index[10], 10, 5.0, 15.0, (-0.5, 20.0), (0.5, 0.0), "both", (index, closes)
        )
        self.assertEqual((free["pattern"]["status"], free["pattern"]["broke"]), ("confirmado", "up"))

    def test_track_solo_si_se_pide(self):
        ohlc = double_bottom((8.6, 12))
        self.assertNotIn("track", run(ohlc)[0])
        p = every(ohlc, track=True)[0]
        self.assertEqual(set(p["track"]), {"mode", "confirm", "invalidate", "from", "apex", "start", "channel"})
        self.assertFalse(p["track"]["channel"])
        self.assertIsInstance(p["track"]["start"], int)
        self.assertEqual(p["track"]["mode"], "up")
        self.assertEqual(p["track"]["confirm"][0], 0.0)
        self.assertIsNone(p["track"]["apex"])
        self.assertEqual(ohlc.index[p["track"]["from"] - 1].date().isoformat(), p["end"])


def _walk(n, seed=7):
    rng = np.random.default_rng(seed)
    close = 100 * np.exp(np.cumsum(rng.normal(0, 0.015, n)))
    spread = rng.uniform(0.002, 0.012, n)
    return pd.DataFrame(
        {"Open": close, "High": close * (1 + spread), "Low": close * (1 - spread), "Close": close, "Volume": 1000.0},
        index=pd.bdate_range("2012-01-02", periods=n),
    )


def _polyfit_line(px, py):
    slope, intercept = np.polyfit(px, py, 1)
    return slope, intercept


# Triángulo ascendente lento: techo en 9,0 y mínimos que suben 0,0083 por sesión (vértice hacia la sesión 150)
SLOW_TRIANGLE = [(9.0, 10), (8.0, 15), (9.0, 15), (8.25, 15), (9.0, 15), (8.5, 15), (9.0, 15)]


RECTANGLE = [(9.0, 10), (8.0, 15), (9.0, 15), (8.0, 15), (9.0, 15), (8.0, 15), (8.5, 10)]


# Triángulo simétrico lento: máximos que bajan y mínimos que suben 0,005 por sesión (vértice hacia la sesión 177)
SLOW_SYMMETRIC = [(9.6, 10), (8.0, 15), (9.5, 15), (8.1, 15), (9.4, 15), (8.2, 15), (9.3, 15)]


def slow_symmetric(tail):
    return build(9.0, SLOW_SYMMETRIC + tail, noise=0.002)


def slow_triangle(tail):
    return build(8.4, SLOW_TRIANGLE + tail, noise=0.002)


def triangles(found):
    return [p for p in found if p["type"].startswith("triangle")]


def manual(closes, pivots, pct, n=None):
    """Serie y pivotes a mano: (ohlc, pivots, atr_series) con un ATR% fijo `pct` de cada cierre."""
    close = np.asarray(closes, dtype=float)
    index = pd.bdate_range("2025-01-02", periods=len(close))
    ohlc = pd.DataFrame(
        {"Open": close, "High": close * 1.01, "Low": close * 0.99, "Close": close, "Volume": 1000.0}, index=index
    )
    piv = [Pivot(index[x], index[min(x + 5, len(close) - 1)], float(price), kind) for x, price, kind in pivots]
    return ohlc, piv, pd.Series(close * pct, index=index)


class CaducidadTests(SimpleTestCase):
    def test_expires_at_vertice_y_75(self):
        track = {"channel": True, "start": 0, "apex": 100, "from": 10, "confirm": (-0.05, 15.0), "invalidate": (0.0, 10.0)}
        atr = np.full(200, 0.001)
        self.assertEqual(patterns.expires_at(track, atr), 75)
        self.assertIsNone(patterns.expires_at({**track, "apex": None, "confirm": (0.0, 15.0)}, atr))

    def test_expires_at_separacion_un_atr(self):
        # Las rectas distan 3,0 y se acercan 0,05 por sesión: a las 41 sesiones distan 0,95
        track = {"channel": True, "start": 0, "apex": None, "from": 0, "confirm": (-0.05, 13.0), "invalidate": (0.0, 10.0)}
        self.assertEqual(patterns.expires_at(track, np.full(100, 1.0)), 41)
        self.assertIsNone(patterns.expires_at(track, np.full(40, 1.0)))

    def test_expires_at_no_canal(self):
        track = {"channel": False, "start": 0, "apex": 100, "from": 10, "confirm": (-0.05, 15.0), "invalidate": (0.0, 10.0)}
        self.assertIsNone(patterns.expires_at(track, np.full(200, 0.001)))

    def test_triangulo_agotado_no_se_muestra(self):
        ohlc = slow_triangle([(8.9, 25)])
        self.assertEqual(triangles(every(ohlc)), [])
        short = ohlc.iloc[:110]
        found = triangles(every(short, track=True))
        self.assertEqual([p["type"] for p in found], ["triangle_asc"])
        self.assertEqual(found[0]["status"], "sin confirmar")
        track = found[0]["track"]
        self.assertTrue(track["channel"])
        # La última sesión de la serie entera queda pasado el 75 % del camino al vértice
        self.assertGreater(len(ohlc) - 1, track["start"] + patterns.EXHAUST_PATH * (track["apex"] - track["start"]))
        self.assertLess(len(short) - 1, track["start"] + patterns.EXHAUST_PATH * (track["apex"] - track["start"]))

    def test_rectangulo_con_amplitud_bajo_un_atr_no_se_muestra(self):
        calm = build(8.5, RECTANGLE, noise=0.002)
        atr = geometry.atr(calm)
        piv = geometry.pivots(calm)
        self.assertEqual([p["type"] for p in patterns.detect(calm, piv, float(atr.iloc[-1]), limit=None)], ["rectangle"])
        # Sube la volatilidad: el ATR de la última sesión (1,2) supera la amplitud del rectángulo (1,0)
        wild = atr.copy()
        wild.iloc[-1] = 1.2
        self.assertNotIn("rectangle", [p["type"] for p in patterns.detect(calm, piv, 1.2, limit=None, atr_series=wild)])

    def test_rectangulo_con_pico_de_volatilidad_caduca(self):
        # Un pico de volatilidad que ya pasó (el ATR de hoy es normal) también agota el canal: así lo mide Pruebas
        calm = build(8.5, RECTANGLE, noise=0.002)
        atr = geometry.atr(calm)
        piv = geometry.pivots(calm)
        today = float(atr.iloc[-1])
        self.assertEqual([p["type"] for p in patterns.detect(calm, piv, today, limit=None, atr_series=atr)], ["rectangle"])
        spike = atr.copy()
        spike.iloc[-6:-3] = 1.2
        self.assertNotIn("rectangle", [p["type"] for p in patterns.detect(calm, piv, today, limit=None, atr_series=spike)])

    def test_ruptura_antes_de_agotarse_se_conserva(self):
        # El último máximo rompe el techo (9,4) hacia la sesión 95 y hoy (sesión 125) el triángulo ya está agotado
        ohlc = build(8.4, SLOW_TRIANGLE[:-1] + [(9.4, 15), (8.9, 25)], noise=0.002)
        found = [p for p in triangles(every(ohlc, track=True)) if p["end"] == ohlc.index[85].date().isoformat()]
        self.assertEqual(len(found), 1)
        p = found[0]
        self.assertEqual(p["status"], "confirmado")
        self.assertEqual(p["broke"], "up")
        self.assertGreater(len(ohlc) - 1, p["track"]["start"] + patterns.EXHAUST_PATH * (p["track"]["apex"] - p["track"]["start"]))

    def test_sin_suceso_niveles_en_la_ultima_sesion(self):
        ohlc = slow_triangle([(8.9, 25)]).iloc[:110]
        p = triangles(every(ohlc, track=True))[0]
        self.assertEqual(p["status"], "sin confirmar")
        last = len(ohlc) - 1
        for key, line in (("confirm", p["track"]["confirm"]), ("invalidate", p["track"]["invalidate"])):
            self.assertAlmostEqual(p[key], line[0] * last + line[1], places=6)

    def test_minimo_3_y_2_pivotes(self):
        self.assertEqual(patterns.CHANNEL_MIN_PIVOTS, 5)
        ohlc = build(8.6, [(9.0, 12), (8.0, 12), (8.9, 12), (8.3, 12), (8.6, 10)])
        self.assertEqual([p for p in every(ohlc) if p["type"] in ("rectangle", "triangle_asc", "triangle_desc", "triangle_sym")], [])


def double_bottom_at(second_low, atr_now, local_pct):
    """Doble suelo a mano: suelos a 10,00 y `second_low`, cuello a 13, y hoy el precio está en 20."""
    close = np.interp(np.arange(100), [0, 20, 35, 50, 99], [10.3, 10.0, 13.0, second_low, 20.0])
    ohlc, piv, atr = manual(close, [(20, 10.0, "low"), (35, 13.0, "high"), (50, second_low, "low")], local_pct)
    atr.iloc[-1] = atr_now
    return patterns.detect(ohlc, piv, atr_now, limit=None, atr_series=atr)


class AtrLocalTests(SimpleTestCase):
    def test_doble_suelo_usa_atr_local(self):
        # ATR local del 3 %: tolerancia de 0,33 en suelos de ~10. Con el ATR de hoy (0,9) 0,55 de diferencia valdrían
        far = [p["type"] for p in double_bottom_at(10.55, 0.9, 0.03)]
        self.assertNotIn("double_bottom", far)
        near = [p["type"] for p in double_bottom_at(10.20, 0.9, 0.03)]
        self.assertIn("double_bottom", near)

    def test_canal_usa_atr_local(self):
        def rectangle(low_mid, atr_now):
            close = np.interp(np.arange(100), [0, 10, 25, 40, 55, 70, 99], [15.0, 10.0, 20.0, low_mid, 20.0, 10.0, 15.0])
            piv = [(10, 10.0, "low"), (25, 20.0, "high"), (40, low_mid, "low"), (55, 20.0, "high"), (70, 10.0, "low")]
            ohlc, piv, atr = manual(close, piv, 0.03)
            return [p["type"] for p in patterns.detect(ohlc, piv, atr_now, limit=None, atr_series=atr)]

        # Tres mínimos (10,0, 10,9 y 10,0) quedan a 0,6 de su recta: sobre 0,75 ATR local (0,32), bajo 0,75 x 0,9
        self.assertNotIn("rectangle", rectangle(10.9, 0.9))
        self.assertIn("rectangle", rectangle(10.2, 0.9))

    def test_atr_local_sin_valor_usa_el_de_hoy(self):
        close = np.interp(np.arange(60), [0, 3, 20, 35, 59], [10.3, 10.0, 13.0, 10.1, 10.5])
        ohlc, piv, atr = manual(close, [(3, 10.0, "low"), (20, 13.0, "high"), (35, 10.1, "low")], 0.03)
        atr.iloc[:6] = np.nan
        found = patterns.detect(ohlc, piv, float(atr.iloc[-1]), limit=None, atr_series=atr)
        self.assertIn("double_bottom", [p["type"] for p in found])


class LineFitTests(SimpleTestCase):
    def test_line_matches_polyfit(self):
        rng = np.random.default_rng(3)
        for _ in range(2000):
            k = int(rng.integers(2, 5))
            px = np.sort(rng.choice(np.arange(0, 300), size=k, replace=False)).astype(float)
            py = rng.uniform(5, 500, k)
            slope, intercept = patterns._line(px, py)
            ref_s, ref_i = np.polyfit(px, py, 1)
            self.assertAlmostEqual(slope, ref_s, delta=1e-9 * max(1.0, abs(ref_s)))
            self.assertAlmostEqual(intercept, ref_i, delta=1e-9 * max(1.0, abs(ref_i)))

    def test_line_with_equal_x(self):
        slope, intercept = patterns._line(np.array([4.0, 4.0]), np.array([10.0, 20.0]))
        self.assertEqual(slope, 0.0)
        self.assertEqual(intercept, 15.0)

    def test_detect_same_as_polyfit(self):
        ohlc = _walk(1500)
        piv = geometry.pivots(ohlc)
        for cut in np.linspace(300, 1500, 300).astype(int):
            sub = ohlc.iloc[:cut]
            atr = float(geometry.atr(sub).iloc[-1])
            sub_piv = [p for p in piv if p.date <= sub.index[-1]]
            got = patterns.detect(sub, sub_piv, atr, limit=None)
            with mock.patch.object(patterns, "_line", _polyfit_line):
                ref = patterns.detect(sub, sub_piv, atr, limit=None)
            self._same(got, ref)

    def _same(self, a, b):
        """Igualdad exacta salvo el último dígito de los decimales (distinto orden de operaciones)."""
        if isinstance(a, dict):
            self.assertEqual(a.keys(), b.keys())
            for key in a:
                self._same(a[key], b[key])
        elif isinstance(a, (list, tuple)):
            self.assertEqual(len(a), len(b))
            for x, y in zip(a, b):
                self._same(x, y)
        elif isinstance(a, float):
            self.assertAlmostEqual(a, b, delta=1e-9 * max(1.0, abs(b)))
        else:
            self.assertEqual(a, b)

    def test_channels_faster(self):
        ohlc = _walk(6000)
        seq = patterns._alternate(geometry.pivots(ohlc))[:400]
        self.assertEqual(len(seq), 400)
        xs = [ohlc.index.get_loc(p.date) for p in seq]
        pct = (geometry.atr(ohlc) / ohlc["Close"]).bfill().to_numpy(dtype=float)
        args = (seq, xs, pct, (ohlc.index, ohlc["Close"].to_numpy(dtype=float)))

        def best(reps=5):
            times = []
            for _ in range(reps):
                t0 = time.perf_counter()
                patterns._channels(*args)
                times.append(time.perf_counter() - t0)
            return min(times)

        fast = best()
        with mock.patch.object(patterns, "_line", _polyfit_line):
            slow = best()
        self.assertLess(fast, slow / 2)
