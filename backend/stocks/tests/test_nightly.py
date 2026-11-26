from datetime import date, timedelta
from io import StringIO
from types import SimpleNamespace
from unittest import mock

import pandas as pd
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone

from stocks import nightly, range_model
from stocks.nightly import RefreshResult

TODAY = date(2026, 11, 10)


def _model(days_ago):
    return SimpleNamespace(trained=TODAY - timedelta(days=days_ago))


def _trained(ok=True):
    return {"trained": TODAY.isoformat(), "coverage80": 0.79, "coverage50": 0.5, "ok": ok, "dir": "x"}


class NightlyCommandTests(TestCase):
    def _run(self, *args, model=None, failed=(), train=None, stored_missing=()):
        universe = list(range_model.universe_meta())
        out, err = StringIO(), StringIO()
        train = train or mock.Mock(return_value=_trained())
        stored = {s: (None, None) for s in universe if s not in stored_missing}
        with mock.patch("stocks.nightly.refresh", return_value=RefreshResult(3, 4, list(failed))) as rf, \
                mock.patch("stocks.range_model.load", return_value=model), \
                mock.patch("stocks.range_model.train", train), \
                mock.patch("stocks.price_store.stored", return_value=stored), \
                mock.patch("stocks.nightly.date") as d:
            d.today.return_value = TODAY
            exit_code = 0
            try:
                call_command("nightly_update", *args, stdout=out, stderr=err)
            except SystemExit as e:
                exit_code = e.code
        return rf, train, out.getvalue(), err.getvalue(), exit_code

    def test_no_toca_entrenar(self):
        _, train, out, _, code = self._run(model=_model(3))
        train.assert_not_called()
        self.assertIn("Precios: enteras 3 · incrementales 4 · fallan: ninguno", out)
        self.assertIn(f"Modelo: del {TODAY - timedelta(days=3)} (3 días); no toca entrenar", out)
        self.assertEqual(code, 0)

    def test_entrena_si_toca(self):
        for args, model in (((), _model(7)), ((), None), (("--train",), _model(1))):
            with self.subTest(args=args, model=model):
                _, train, out, _, code = self._run(*args, model=model)
                train.assert_called_once()
                self.assertIn("cobertura 80 % 79,0 %", out)
                self.assertIn(f"Modelo: entrenado el {TODAY.isoformat()} · cobertura 80 % 79,0 % · 50 % 50,0 % · ok", out)
                self.assertEqual(code, 0)

    def test_no_entrena_con_universo_incompleto(self):
        universe = list(range_model.universe_meta())
        self.assertEqual(len(universe), 135)
        _, train, out, _, code = self._run(model=None, failed=universe[:7])
        train.assert_not_called()
        self.assertIn("Modelo: sin entrenar, faltan 7 de 135 valores del universo", out)
        self.assertEqual(code, 1)
        _, train, out, _, code = self._run(model=None, failed=universe[:6])
        train.assert_called_once()
        self.assertEqual(code, 0)

    def test_universo_sin_serie_guardada_cuenta_como_falta(self):
        universe = list(range_model.universe_meta())
        _, train, out, _, code = self._run(model=None, stored_missing=universe[:7])
        train.assert_not_called()
        self.assertIn("faltan 7 de 135", out)
        self.assertEqual(code, 1)

    def test_entreno_ocupado_sale_con_error(self):
        _, _, out, _, code = self._run(model=None, train=mock.Mock(side_effect=range_model.TrainingBusy()))
        self.assertIn("Modelo: ya se está entrenando en otro proceso", out)
        self.assertEqual(code, 1)

    def test_error_de_entreno_sale_con_error(self):
        with self.assertLogs("stocks.nightly", level="ERROR"):
            _, _, out, _, code = self._run(model=None, train=mock.Mock(side_effect=RuntimeError("x")))
        self.assertIn("Modelo: error x", out)
        self.assertEqual(code, 1)

    def test_calidad_insuficiente_avisa(self):
        _, _, out, err, code = self._run(model=None, train=mock.Mock(return_value=_trained(ok=False)))
        self.assertIn("· sin calidad suficiente", out)
        self.assertIn("Calidad insuficiente: la ficha no pintará el abanico.", err)
        self.assertEqual(code, 0)

    def test_full_pasa_a_refresh(self):
        rf, _, _, _, _ = self._run("--full", model=_model(1))
        self.assertTrue(rf.call_args.kwargs["full"])


class RefreshTests(TestCase):
    def test_full_llega_a_get_series_con_todos_los_simbolos(self):
        with mock.patch("stocks.price_store.get_series") as gs, mock.patch("stocks.range_data.vol_indices"), \
                mock.patch("stocks.price_store.stale", return_value=["BBB", "AAA", "@VVIX"]) as st:
            gs.side_effect = lambda symbols, **kw: ({}, ["AAA"])
            result = nightly.refresh(full=True)
        asked = gs.call_args.args[0]
        self.assertEqual(set(gs.call_args.kwargs["full"]), set(asked))
        self.assertEqual(st.call_args.args[0], asked + ["@VVIX", "@VSTOXX"])
        self.assertEqual(result.failed, ["AAA", "BBB", "@VVIX"])
        self.assertEqual(asked, nightly.symbols())

    def test_fuerza_la_descarga_corta_y_usa_un_solo_now(self):
        now = timezone.now() - timedelta(hours=3)
        with mock.patch("stocks.price_store.get_series", return_value=({}, [])) as gs, \
                mock.patch("stocks.range_data.vol_indices") as vi, \
                mock.patch("stocks.price_store.stale", return_value=[]) as st:
            nightly.refresh(now=now)
        self.assertIs(gs.call_args.kwargs["refresh"], True)
        self.assertEqual(gs.call_args.kwargs["now"], now)
        self.assertEqual(vi.call_args.kwargs["now"], now)
        self.assertEqual(st.call_args.args[1], now)

    def test_sin_now_usa_el_mismo_para_todo(self):
        with mock.patch("stocks.price_store.get_series", return_value=({}, [])) as gs, \
                mock.patch("stocks.range_data.vol_indices") as vi, \
                mock.patch("stocks.price_store.stale", return_value=[]) as st:
            nightly.refresh()
        now = gs.call_args.kwargs["now"]
        self.assertIsNotNone(now)
        self.assertEqual(vi.call_args.kwargs["now"], now)
        self.assertEqual(st.call_args.args[1], now)
