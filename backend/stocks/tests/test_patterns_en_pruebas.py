import hashlib

import numpy as np
from django.test import SimpleTestCase

from stocks import backtest_structure as bs
from stocks.tests.test_backtest_structure import PRELUDE, frame, random_walk, with_prelude

K = 12  # escala de la serie: el triángulo lento de test_patterns (techo en 9,0) a un techo de 108

# Techo plano en 108 y mínimos que suben 0,1 por sesión: vértice hacia la sesión 150 del triángulo
TRIANGLE = [(108, 10), (96, 15), (108, 15), (99, 15), (108, 15), (102, 15), (108, 15)]


def triangle_df(tail):
    return frame(with_prelude(8.4 * K, TRIANGLE + tail))


class PatronesEnPruebasTests(SimpleTestCase):
    def test_agotado_no_da_caso(self):
        # Se queda dentro del triángulo hasta pasar el 75 % del camino al vértice y rompe por arriba después
        df = triangle_df([(8.9 * K, 35), (9.5 * K, 8)])
        self.assertFalse(bs.pattern_confirmed(df, "triangle").any())

    def test_ruptura_antes_de_agotarse_da_caso(self):
        # El mismo triángulo, con la ruptura pocas sesiones después de su último máximo
        df = frame(with_prelude(8.4 * K, TRIANGLE[:-1] + [(9.4 * K, 15), (8.9 * K, 35)]))
        result = bs.pattern_confirmed(df, "triangle")
        days = np.flatnonzero(result.to_numpy())
        self.assertGreaterEqual(len(days), 1)
        # Rompe poco después de su último mínimo (sesión 85 del triángulo) y mucho antes de agotarse (hacia la 115)
        low = PRELUDE - 1 + 85
        self.assertTrue(all(low < d < low + 25 for d in days), days.tolist())
        self.assertGreater(df["Close"].iloc[days[0]], 108)

    def test_huellas_de_patrones(self):
        # Antes de la caducidad de canales: triangle 2 casos, double_bottom 4, high_tight_flag 0
        df = random_walk(1500)
        want = {
            "triangle": (0, "09441e5fd94bf722af5b5bfc2676638f"),
            "double_bottom": (3, "195d7d6d5dfd403ee728829f11d2d84b"),
            "high_tight_flag": (0, "09441e5fd94bf722af5b5bfc2676638f"),
        }
        for name, (count, digest) in want.items():
            got = bs.pattern_confirmed(df, name).to_numpy()
            self.assertEqual((int(got.sum()), hashlib.md5(got.tobytes()).hexdigest()), (count, digest), name)
