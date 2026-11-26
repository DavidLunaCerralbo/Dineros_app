import json
import tempfile
from io import StringIO
from pathlib import Path
from unittest import mock

from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone
import pandas as pd

from stocks import backtest, price_store
from stocks.tests.test_pattern_validation import synthetic

MEMBERS = {
    "ibex35": [{"symbol": "AAA.MC"}, {"symbol": "BBB.MC"}, {"symbol": "ZZZ.MC"}],
    "sp500": [{"symbol": "CCC"}, {"symbol": "DDD"}],
}
SHORT = ["zone:touch_support", "pattern:double_bottom"]


def fake_constituents(universe):
    return MEMBERS[universe]


class ValidatePatternsTests(TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = Path(self.dir.name) / "evidence.json"
        for target, value in (
            ("stocks.universes.constituents", fake_constituents),
            ("stocks.pattern_validation.CONDITIONS", SHORT),
        ):
            patcher = mock.patch(target, value) if callable(value) else mock.patch(target, new=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        for i, symbol in enumerate(["AAA.MC", "BBB.MC", "ZZZ.MC", "CCC", "DDD"]):
            price_store.save(symbol, synthetic(i), timezone.now())

    def run_command(self, *args, err=None):
        out = StringIO()
        call_command("validate_patterns", *args, "--out", str(self.path), stdout=out, stderr=err or StringIO())
        return out.getvalue()

    def read(self):
        return json.loads(self.path.read_text())

    def test_escribe_el_fichero(self):
        out = self.run_command("--universe", "ibex35", "--limit", "2")
        data = self.read()
        self.assertEqual(data["version"], 1)
        self.assertEqual(data["seed"], 20261110)
        self.assertTrue(data["generated_at"].endswith("Z"))
        self.assertEqual(list(data["universes"]), ["ibex35"])
        self.assertEqual(data["universes"]["ibex35"]["symbols"], 2)
        self.assertEqual(list(data["universes"]["ibex35"]["conditions"]), SHORT)
        self.assertEqual(sum(1 for line in out.splitlines() if "Toca soporte" in line), 1)
        self.assertEqual(sum(1 for line in out.splitlines() if "Doble suelo" in line), 1)

    def test_conserva_el_otro_universo(self):
        self.path.write_text(json.dumps({"version": 1, "generated_at": "x", "seed": 1, "universes": {"sp500": {"symbols": 9}}}))
        self.run_command("--universe", "ibex35", "--limit", "2")
        data = self.read()
        self.assertEqual(data["universes"]["sp500"], {"symbols": 9})
        self.assertIn("ibex35", data["universes"])

    def test_no_descarga(self):
        with mock.patch("stocks.price_store.get_series", side_effect=AssertionError("descarga")), \
                mock.patch("yfinance.download", side_effect=AssertionError("descarga")):
            self.run_command("--universe", "sp500")
        self.assertEqual(self.read()["universes"]["sp500"]["symbols"], 2)

    def test_reproducible(self):
        self.run_command("--universe", "ibex35", "--limit", "2")
        first = self.read()
        self.run_command("--universe", "ibex35", "--limit", "2")
        second = self.read()
        first.pop("generated_at"), second.pop("generated_at")
        self.assertEqual(first, second)

    def test_avisa_de_series_atrasadas(self):
        # El aviso, `symbols`, `data_until` y `holdout_years` salen del comando y de split_stale, no de la medida
        price_store.save("ZZZ.MC", synthetic(2, end="2026-10-29"), timezone.now())
        err = StringIO()
        with mock.patch("stocks.pattern_validation._measure_condition", return_value={}), \
                mock.patch("stocks.pattern_validation._detection", return_value={}), \
                mock.patch("stocks.management.commands.validate_patterns.Command.print_table"):
            self.run_command("--universe", "ibex35", err=err)
        self.assertIn(
            "Descartada ZZZ.MC: su última sesión (2026-10-29) va 6 sesiones por detrás de la fecha del universo (2026-11-06).",
            err.getvalue(),
        )
        block = self.read()["universes"]["ibex35"]
        self.assertEqual(block["symbols"], 2)
        self.assertEqual(block["data_until"], "2026-11-06")
        self.assertEqual(block["holdout_years"], backtest.HOLDOUT_YEARS)

    def test_una_sola_pasada_de_series_atrasadas(self):
        # Últimas fechas D-12, D-6, D-1, D, D, D: la mediana de la primera pasada es D-1 (se descarta D-12 con aviso
        # y D-6 se queda, con 5 de retraso). Si `measure` filtrara otra vez, la mediana sería D y descartaría D-6 sin aviso.
        day = pd.Timestamp("2026-11-06")
        lags = {"A1": 12, "A2": 6, "A3": 1, "A4": 0, "A5": 0, "A6": 0}
        for i, (symbol, lag) in enumerate(lags.items()):
            end = (day - pd.offsets.BDay(lag)).date().isoformat()
            price_store.save(symbol, synthetic(i, sessions=60, end=end), timezone.now())
        members = [{"symbol": s} for s in lags]
        err = StringIO()
        with mock.patch("stocks.universes.constituents", return_value=members), \
                mock.patch("stocks.pattern_validation._measure_condition", return_value={}), \
                mock.patch("stocks.pattern_validation._detection", return_value={}), \
                mock.patch("stocks.management.commands.validate_patterns.Command.print_table"):
            self.run_command("--universe", "ibex35", err=err)
        warnings = [line for line in err.getvalue().splitlines() if line.startswith("Descartada")]
        self.assertEqual(len(warnings), 1)
        self.assertIn("Descartada A1", warnings[0])
        self.assertIn("fecha del universo (2026-11-05)", warnings[0])
        block = self.read()["universes"]["ibex35"]
        self.assertEqual(block["symbols"], 5)
        self.assertEqual(block["data_until"], "2026-11-05")
