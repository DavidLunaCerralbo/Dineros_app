import math

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import funds_compare, group_stats


def serie(start, end, first=100.0, step=0.1):
    idx = pd.bdate_range(start, end)
    return pd.Series([first + step * i for i in range(len(idx))], index=idx)


class AlignSueltosTests(SimpleTestCase):
    def test_recorta_por_el_que_empieza_mas_tarde(self):
        a = serie("2018-01-01", "2023-12-29")
        b = serie("2020-06-01", "2023-12-29", first=50)
        res = group_stats.align({"A": a, "B": b}, {}, 3)
        self.assertEqual(res["start"], "2020-12-29")
        res = group_stats.align({"A": a, "B": b}, {}, 5)
        self.assertEqual(res["start"], "2020-06-01")
        self.assertEqual(res["clipped_by"], "B")
        self.assertEqual(res["singles"]["A"][0], 100)
        self.assertEqual(res["singles"]["B"][0], 100)

    def test_recorte_en_3a(self):
        a = serie("2015-01-01", "2023-12-29")
        b = serie("2022-06-01", "2023-12-29", first=50)
        res = group_stats.align({"A": a, "B": b}, {}, 3)
        self.assertEqual(res["start"], "2022-06-01")
        self.assertEqual(res["clipped_by"], "B")
        self.assertEqual(res["singles"]["A"][0], 100)
        self.assertEqual(res["singles"]["B"][0], 100)

    def test_equivalencia_con_fondos(self):
        closes = {
            1: serie("2015-01-01", "2023-12-29"),
            2: serie("2019-03-04", "2023-12-29", first=20, step=0.05),
            3: serie("2016-05-02", "2023-12-28", first=7, step=0.02),
        }
        for years in (1, 3, 5, None):
            ref = funds_compare.align(closes, years)
            res = group_stats.align({str(i): s for i, s in closes.items()}, {}, years)
            self.assertEqual(res["start"], ref["start"])
            self.assertEqual(res["end"], ref["end"])
            self.assertEqual(res["dates"], ref["dates"])
            for i in closes:
                self.assertEqual(res["singles"][str(i)], ref["values"][i])
                self.assertAlmostEqual(res["singles"][str(i)][-1] / 100 - 1, ref["totals"][i])
            exp = None if ref["clipped_by_id"] is None else str(ref["clipped_by_id"])
            self.assertEqual(res["clipped_by"], exp)


class AlignGruposTests(SimpleTestCase):
    def test_grupo_con_miembro_tardio(self):
        solo = serie("2015-01-01", "2023-12-29")
        miembros = {
            "M1": serie("2015-01-01", "2023-12-29", first=10, step=0.01),
            "M2": serie("2015-01-01", "2023-12-29", first=20, step=0.03),
            "M3": serie("2015-01-01", "2023-12-29", first=30, step=0.02),
            "M4": serie("2023-01-02", "2023-12-29", first=5),
        }
        res = group_stats.align({"X": solo}, {"G": miembros}, 3)
        g = res["groups"]["G"]
        self.assertEqual(g["members_in"], 3)
        self.assertEqual(g["members_total"], 4)
        self.assertEqual(set(g["member_totals"]), {"M1", "M2", "M3"})
        last = []
        for k in ("M1", "M2", "M3"):
            s = miembros[k]
            base = s.loc[: res["start"]].iloc[-1]
            last.append(s.iloc[-1] / base * 100)
        self.assertAlmostEqual(g["mean"][-1], float(np.mean(last)), places=3)
        self.assertAlmostEqual(g["p25"][-1], float(np.percentile(last, 25)), places=3)
        self.assertAlmostEqual(g["p75"][-1], float(np.percentile(last, 75)), places=3)
        self.assertEqual(len(g["mean"]), len(res["dates"]))

    def test_max_solo_con_grupos(self):
        def desde(y):
            return serie(f"{y}-01-03", "2020-12-30")

        a = {"A1": desde(2000), "A2": desde(2000), "A3": desde(2010), "A4": desde(2015)}
        b = {"B1": desde(2005), "B2": desde(2012), "B3": desde(2018)}
        res = group_stats.align({}, {"A": a, "B": b}, None)
        self.assertEqual(res["start"], b["B2"].index[0].date().isoformat())
        self.assertIsNone(res["clipped_by"])
        self.assertEqual(res["groups"]["A"]["members_in"], 3)
        self.assertEqual(res["groups"]["B"]["members_in"], 2)

    def test_sin_fechas_comunes_o_sin_miembros(self):
        a = serie("2015-01-01", "2016-01-01")
        b = serie("2020-01-01", "2021-01-01")
        self.assertIsNone(group_stats.align({"A": a, "B": b}, {}, 3))
        self.assertIsNone(group_stats.align({}, {}, 3))


class CifrasTests(SimpleTestCase):
    def test_series_figures(self):
        fechas = ["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"]
        f = group_stats.series_figures([100, 110, 99, 121], fechas)
        self.assertAlmostEqual(f["total_return"], 0.21)
        self.assertAlmostEqual(f["max_drawdown"], 99 / 110 - 1)
        self.assertIsNone(f["annualized"])
        rets = np.diff(np.log([100, 110, 99, 121]))
        self.assertAlmostEqual(f["volatility"], float(np.std(rets, ddof=1) * math.sqrt(252)))

    def test_anualizada_con_un_ano(self):
        f = group_stats.series_figures([100, 121], ["2022-01-01", "2024-01-01"])
        self.assertAlmostEqual(f["annualized"], 1.21 ** (365.25 / 730) - 1)

    def test_rank_sin_contar_la_propia(self):
        r = group_stats.rank(0.2, {"A": 0.1, "B": 0.3, "SELF": 0.2}, "SELF")
        self.assertEqual(r, {"better_than": 1, "of": 2})
