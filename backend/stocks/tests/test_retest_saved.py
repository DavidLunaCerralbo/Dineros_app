from datetime import timedelta
from io import StringIO
from unittest import mock

import numpy as np
import pandas as pd
from django.core.management import CommandError, call_command
from django.test import TestCase
from django.utils import timezone

from stocks.models import SavedBacktest


def frame(n=700):
    idx = pd.bdate_range(end=pd.Timestamp.today().normalize(), periods=n)
    close = 100 + np.sin(np.arange(n) / 7) * 10
    return pd.DataFrame(
        {"Open": close, "High": close + 1, "Low": close - 1, "Close": close, "Volume": 1000.0}, index=idx
    )


def definition(symbol="AAPL"):
    return {"symbols": [symbol], "universes": [], "groups": [[{"type": "touch_ma", "ma": 50}]]}


def old_result(blocks=None, n=100, edge=1.0):
    row = {"days": 20, "n": n, "edge": edge, "edge_low": 0.5, "edge_high": 1.5, "distinct": True}
    if blocks is not None:
        row["blocks"] = blocks
    return {"horizons": [row], "cases_total": n, "start": "2020-01-01", "end": "2025-01-01", "used_universes": []}


def fake_get_series(symbols, on_progress=None, now=None):
    have = [s for s in symbols if s != "NOPRICE"]
    return {s: frame() for s in have}, [s for s in symbols if s == "NOPRICE"]


def run_command(*args):
    out = StringIO()
    call_command("retest_saved_backtests", *args, stdout=out)
    return out.getvalue()


class RetestSavedTests(TestCase):
    def setUp(self):
        mock.patch("stocks.backtest_runner.price_store.get_series", side_effect=fake_get_series).start()
        mock.patch("stocks.classification_store.ensure").start()
        self.addCleanup(mock.patch.stopall)
        self.old_time = timezone.now() - timedelta(days=30)

    def make(self, name="Mía", symbol="AAPL", result=None):
        saved = SavedBacktest.objects.create(
            name=name, definition=definition(symbol), note="nota", result=result or old_result(), watched=True
        )
        SavedBacktest.objects.filter(pk=saved.pk).update(tested_at=self.old_time)
        return saved

    def test_vuelve_a_probar_y_guarda(self):
        saved = self.make()
        out = run_command()
        got = SavedBacktest.objects.get(pk=saved.pk)
        self.assertIn("blocks", got.result["horizons"][0])
        self.assertGreater(got.tested_at, self.old_time)
        self.assertIs(got.watched, True)
        self.assertEqual(got.name, "Mía")
        self.assertEqual(got.note, "nota")
        self.assertIn("1 pruebas vueltas a probar, 0 con error", out)

    def test_dry_run_no_guarda(self):
        saved = self.make()
        out = run_command("--dry-run")
        got = SavedBacktest.objects.get(pk=saved.pk)
        self.assertEqual(got.result, old_result())
        self.assertEqual(got.tested_at, self.old_time)
        self.assertIn("Mía:", out)
        self.assertIn("1 pruebas comprobadas, sin guardar", out)

    def test_linea_con_veredictos(self):
        self.make(result=old_result(blocks=30))
        fake = {
            "horizons": [{"days": 20, "n": 100, "blocks": 5, "edge": 1.0, "edge_low": 0.5, "edge_high": 1.5,
                          "distinct": True}],
            "cases_total": 100, "start": "a", "end": "b",
        }
        with mock.patch("stocks.backtest_runner.backtest.run", return_value=fake):
            out = run_command()
        self.assertIn("Mía: Gana al azar → Pocos periodos", out)

    def test_linea_dice_el_reservado(self):
        self.make(result=old_result(blocks=30))
        row = {"days": 20, "n": 100, "blocks": 30, "edge": 1.0, "edge_low": 0.5, "edge_high": 1.5, "distinct": True}
        cases = {
            "(reservado: se mantiene)": {"n": 50, "edge": 0.5},
            "(reservado: no se mantiene)": {"n": 50, "edge": -0.5},
            "(reservado: sin comprobar)": {"n": 5, "edge": 0.5},
        }
        for suffix, hold in cases.items():
            fake = {"horizons": [row], "cases_total": 100, "start": "a", "end": "b",
                    "holdout": {"years": 3, "start": "a", "end": "b", "horizons": [{**row, **hold}]}}
            with mock.patch("stocks.backtest_runner.backtest.run", return_value=fake):
                out = run_command("--dry-run")
            line = next(x for x in out.splitlines() if x.startswith("Mía:"))
            self.assertTrue(line.endswith(suffix), line)

    def test_error_sale_con_commanderror(self):
        first = self.make(name="A", symbol="NOPRICE")
        second = self.make(name="B", symbol="AAPL")
        out, err = StringIO(), StringIO()
        with self.assertRaises(CommandError):
            call_command("retest_saved_backtests", stdout=out, stderr=err)
        self.assertIn("A: ERROR", err.getvalue())
        self.assertNotIn("A: ERROR", out.getvalue())
        self.assertIn("1 pruebas vueltas a probar, 1 con error", out.getvalue())
        self.assertEqual(SavedBacktest.objects.get(pk=first.pk).tested_at, self.old_time)
        self.assertGreater(SavedBacktest.objects.get(pk=second.pk).tested_at, self.old_time)
        self.assertIn("blocks", SavedBacktest.objects.get(pk=second.pk).result["horizons"][0])

    def test_definicion_que_ya_no_vale_sale_como_error(self):
        saved = self.make(name="Vieja")
        bad = {**definition(), "horizons": list(range(1, 12))}  # 11 plazos: hoy no se acepta
        SavedBacktest.objects.filter(pk=saved.pk).update(definition=bad)
        out, err = StringIO(), StringIO()
        with self.assertRaises(CommandError):
            call_command("retest_saved_backtests", stdout=out, stderr=err)
        self.assertIn("Vieja: ERROR Hace falta entre 1 y 10 plazos.", err.getvalue())
        got = SavedBacktest.objects.get(pk=saved.pk)
        self.assertEqual(got.result, old_result())
        self.assertEqual(got.tested_at, self.old_time)

    def test_dry_run_cuenta_los_que_fallaron(self):
        self.make(name="A", symbol="NOPRICE")
        self.make(name="B", symbol="AAPL")
        out, err = StringIO(), StringIO()
        with self.assertRaises(CommandError):
            call_command("retest_saved_backtests", "--dry-run", stdout=out, stderr=err)
        self.assertTrue(out.getvalue().rstrip().endswith("1 pruebas comprobadas, sin guardar, 1 con error"), out.getvalue())

    def test_dry_run_sin_fallos(self):
        self.make(name="A")
        self.make(name="B")
        self.assertTrue(run_command("--dry-run").rstrip().endswith("2 pruebas comprobadas, sin guardar, 0 con error"))

    def test_linea_dice_precios_sin_actualizar(self):
        self.make(result=old_result(blocks=30))
        with mock.patch("stocks.backtest_runner.price_store.stale", return_value=["AAPL"]):
            out = run_command("--dry-run")
        line = next(x for x in out.splitlines() if x.startswith("Mía:"))
        self.assertTrue(line.endswith(") (precios sin actualizar)"), line)
        self.assertIn("(reservado: ", line)
        out = run_command("--dry-run")
        line = next(x for x in out.splitlines() if x.startswith("Mía:"))
        self.assertNotIn("precios sin actualizar", line)

    def test_run_sigue_igual(self):
        from stocks import backtest_runner
        from stocks.models import BacktestRun

        with mock.patch("stocks.backtest_runner._spawn", side_effect=lambda t, *a: t(*a)):
            run = backtest_runner.start_run(definition())
        run = BacktestRun.objects.get(pk=run.pk)
        self.assertEqual(run.status, "done")
        self.assertEqual(run.result["symbols_ok"], 1)
        self.assertEqual(run.result["symbols_missing"], [])
        self.assertEqual(run.result["symbols_stale"], [])
        self.assertEqual(run.result["used_universes"], [])
        self.assertIn("horizons", run.result)
