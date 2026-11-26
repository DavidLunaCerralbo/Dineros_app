from datetime import date, datetime, timedelta, timezone
from math import sqrt
from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient

from stocks.range_model import Model

QS = (0.1, 0.25, 0.5, 0.75, 0.9)
LOWS = {1: 0.10, 5: 0.22, 20: 0.80}  # semianchura q90 en cada horizonte


def _quantiles(close=100.0, widths=LOWS):
    out = {}
    for h, w in widths.items():
        out[h] = {0.1: close - w, 0.25: close - w / 2, 0.5: close, 0.75: close + w / 2, 0.9: close + w}
    return out


def _pred(**kw):
    base = {
        "as_of": date(2026, 11, 6),
        "last_close": 100.0,
        "quantiles": _quantiles(),
        "earnings_session": None,
        "earnings_date": None,
        "extrapolated": False,
    }
    base.update(kw)
    return base


def _ex(day):
    """exDividendDate de Yahoo: segundos desde la época, a mediodía UTC."""
    return int(datetime(day.year, day.month, day.day, 12, tzinfo=timezone.utc).timestamp())


def _model(ok=True):
    return Model(trained=date(2026, 11, 10), k={}, coverage80=0.79, coverage50=0.51, ok=ok, models={})


class RangeViewTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.info = {"quoteType": "EQUITY"}
        p = [
            patch("stocks.range_views.market_data.get_info", side_effect=lambda s: self.info),
            patch("stocks.range_views.market_data.lookup", return_value=None),
            patch("stocks.range_views.range_model.training_now", return_value=False),
            patch("stocks.range_views.range_model.train"),
            patch("stocks.range_views.range_model.load", return_value=_model()),
            patch("stocks.range_views.range_model.predict", return_value=_pred()),
        ]
        self.mocks = [x.start() for x in p]
        for x in p:
            self.addCleanup(x.stop)
        self.training, self.train, self.load, self.predict = self.mocks[2:6]

    def get(self, symbol="SAN.MC"):
        return self.client.get(f"/api/range/{symbol}/")

    def test_ok_forma(self):
        # Hoy fijo, a 2 días del entrenamiento: si no, el modelo sale caducado (stale) cuando pasan 14 días de verdad
        class Hoy(date):
            @classmethod
            def today(cls):
                return date(2026, 11, 12)

        with patch("stocks.range_views.date", Hoy):
            r = self.get()
        self.assertEqual(r.status_code, 200)
        d = r.json()
        for k in ("symbol", "status", "as_of", "last_close", "extrapolated", "earnings", "horizons", "fan", "model"):
            self.assertIn(k, d)
        self.assertEqual(d["status"], "ok")
        self.assertEqual(d["as_of"], "2026-11-06")
        self.assertEqual(len(d["fan"]), 20)
        self.assertEqual([h["h"] for h in d["horizons"]], [1, 5, 20])
        for h in d["horizons"]:
            row = d["fan"][h["h"] - 1]
            for q in ("q10", "q25", "q50", "q75", "q90"):
                self.assertAlmostEqual(row[q], h[q], places=9)
        self.assertEqual(d["model"], {"trained": "2026-11-10", "coverage80": 0.79, "coverage50": 0.51, "stale": False,
                                      "stale_inputs": 0})

    def test_fechas_futuras_laborables(self):
        fan = self.get().json()["fan"]
        self.assertEqual(fan[0]["date"], "2026-11-09")
        for row in fan:
            self.assertLess(date.fromisoformat(row["date"]).weekday(), 5)
        self.assertEqual([r["step"] for r in fan], list(range(1, 21)))

    def test_interpolacion_raiz_tiempo(self):
        fan = self.get().json()["fan"]
        w = lambda s: fan[s - 1]["q90"] - fan[s - 1]["q50"]
        w1, w5 = LOWS[1], LOWS[5]
        expected = w1 + (w5 - w1) * (sqrt(3) - 1) / (sqrt(5) - 1)
        self.assertGreater(w(3), w1)
        self.assertLess(w(3), w5)
        self.assertAlmostEqual(w(3), expected, delta=1e-9)

    def test_salto_en_resultados(self):
        self.predict.return_value = _pred(
            quantiles=_quantiles(widths={1: 0.10, 5: 0.20, 20: 0.80}),
            earnings_session=8, earnings_date=date(2026, 11, 18))
        d = self.get().json()
        w = lambda s: d["fan"][s - 1]["q90"] - d["fan"][s - 1]["q50"]
        self.assertAlmostEqual(w(7), 0.10 * sqrt(7), delta=1e-9)
        self.assertGreater(w(8), w(7) * sqrt(8 / 7) * 1.05)
        self.assertAlmostEqual(w(8), 0.80 * sqrt(8) / sqrt(20), delta=1e-9)
        self.assertAlmostEqual(w(20), 0.80, delta=1e-9)
        self.assertEqual(d["earnings"], {"date": "2026-11-18", "session": 8})

    def test_resultados_fecha_real_del_anuncio(self):
        # as_of viernes 6: el jueves 12 tras el cierre recoge la sesión del viernes 13 (paso 5)
        self.predict.return_value = _pred(earnings_session=5, earnings_date=date(2026, 11, 12))
        d = self.get().json()
        self.assertEqual(d["fan"][4]["date"], "2026-11-13")
        self.assertEqual(d["earnings"], {"date": "2026-11-12", "session": 5})

    def test_la_banda_no_se_estrecha_en_los_resultados(self):
        self.predict.return_value = _pred(
            quantiles=_quantiles(widths={1: 0.10, 5: 0.20, 20: 0.30}),
            earnings_session=10, earnings_date=date(2026, 11, 19))
        d = self.get().json()
        w = lambda s: d["fan"][s - 1]["q90"] - d["fan"][s - 1]["q50"]
        low = lambda s: d["fan"][s - 1]["q50"] - d["fan"][s - 1]["q10"]
        self.assertGreater(0.10 * sqrt(20), 0.30)
        self.assertGreaterEqual(w(10), w(9))
        for s in range(10, 21):
            self.assertGreaterEqual(w(s), 0.10 * sqrt(s) - 1e-9)
            self.assertGreaterEqual(low(s), 0.10 * sqrt(s) - 1e-9)

    def test_sin_modelo_no_entrena(self):
        self.load.return_value = None
        self.training.return_value = False
        self.assertEqual(self.get().json(), {"symbol": "SAN.MC", "status": "sin_modelo"})
        self.train.assert_not_called()

    def test_entrenando(self):
        self.load.return_value = None
        self.training.return_value = True
        self.assertEqual(self.get().json(), {"symbol": "SAN.MC", "status": "entrenando"})

    def test_modelo_viejo_marca_stale(self):
        today = date(2026, 11, 10)
        for days, stale in ((15, True), (14, False)):
            self.load.return_value = Model(trained=today - timedelta(days=days), k={}, coverage80=0.79,
                                           coverage50=0.51, ok=True, models={})
            with patch("stocks.range_views.date") as d:
                d.today.return_value = today
                d.fromisoformat = date.fromisoformat
                self.assertIs(self.get().json()["model"]["stale"], stale)

    def test_ok_lleva_stale_inputs(self):
        self.load.return_value = Model(trained=date(2026, 11, 10), k={}, coverage80=0.79, coverage50=0.51,
                                       ok=True, models={}, stale_inputs=37)
        self.assertEqual(self.get().json()["model"]["stale_inputs"], 37)
        self.load.return_value = _model()
        self.assertEqual(self.get().json()["model"]["stale_inputs"], 0)

    def test_calidad_insuficiente(self):
        self.load.return_value = _model(ok=False)
        self.assertEqual(self.get().json(), {"symbol": "SAN.MC", "status": "calidad_insuficiente"})

    def test_datos_atrasados(self):
        self.predict.return_value = {"as_of": date(2026, 11, 4), "behind": 2, "quantiles": None}
        self.assertEqual(self.get().json(),
                         {"symbol": "SAN.MC", "status": "datos_atrasados", "as_of": "2026-11-04"})

    def test_ok_lleva_behind(self):
        self.predict.return_value = _pred(behind=1)
        d = self.get().json()
        self.assertEqual(d["status"], "ok")
        self.assertEqual(d["behind"], 1)
        self.predict.return_value = _pred()
        self.assertEqual(self.get().json()["behind"], 0)

    def test_sin_historia(self):
        self.predict.return_value = None
        self.assertEqual(self.get().json(), {"symbol": "SAN.MC", "status": "sin_datos"})

    def test_sin_resultados(self):
        self.assertIsNone(self.get().json()["earnings"])

    def test_extrapolado_europeo(self):
        self.predict.return_value = _pred(extrapolated=True)
        self.assertTrue(self.get("SAP.DE").json()["extrapolated"])

    def test_fondo_no_aplica(self):
        self.info = {"quoteType": "MUTUALFUND"}
        r = self.get("VTSAX")
        self.assertEqual(r.json(), {"symbol": "VTSAX", "status": "no_aplica"})
        self.training.assert_not_called()
        self.predict.assert_not_called()

    def test_simbolo_inexistente_404(self):
        self.info = {}
        self.assertEqual(self.get("ZZZZ").status_code, 404)

    def test_abanico_baja_el_dia_del_dividendo(self):
        base = self.get().json()
        self.info = {"quoteType": "EQUITY", "currency": "EUR", "exDividendDate": _ex(date(2026, 11, 18)),
                     "lastDividendValue": 0.7}
        self.predict.return_value = _pred(last_close=18.2)
        d = self.get().json()
        f = 1 - 0.7 / 18.2
        for a, b in zip(base["fan"], d["fan"]):
            for q in ("q10", "q25", "q50", "q75", "q90"):
                want = a[q] * f if a["step"] >= 8 else a[q]
                self.assertAlmostEqual(b[q], want, places=9)
        self.assertEqual(d["fan"][7]["date"], "2026-11-18")
        self.assertEqual(d["dividend"], {"date": "2026-11-18", "amount": 0.7})
        # los horizontes de 1 y 5 días hábiles caen antes; el de 20, después
        self.assertAlmostEqual(d["horizons"][0]["q50"], base["horizons"][0]["q50"], places=9)
        self.assertAlmostEqual(d["horizons"][1]["q50"], base["horizons"][1]["q50"], places=9)
        self.assertAlmostEqual(d["horizons"][2]["q50"], base["horizons"][2]["q50"] * f, places=9)

    def test_sin_dividendo_en_subunidad(self):
        self.info = {"quoteType": "EQUITY", "currency": "GBp", "exDividendDate": _ex(date(2026, 11, 18)),
                     "lastDividendValue": 0.7}
        self.predict.return_value = _pred(last_close=18.2)
        d = self.get().json()
        self.assertIsNone(d["dividend"])
        self.assertAlmostEqual(d["fan"][19]["q50"], 100.0, places=9)

    def test_dividendo_pasado_o_lejano_no_aplica(self):
        self.predict.return_value = _pred(last_close=18.2)
        for day in (date(2026, 11, 5), date(2026, 11, 6), date(2026, 12, 18)):
            self.info = {"quoteType": "EQUITY", "currency": "EUR", "exDividendDate": _ex(day),
                         "lastDividendValue": 0.7}
            self.assertIsNone(self.get().json()["dividend"], day)

    def test_sin_dividendo_por_defecto(self):
        self.assertIsNone(self.get().json()["dividend"])
