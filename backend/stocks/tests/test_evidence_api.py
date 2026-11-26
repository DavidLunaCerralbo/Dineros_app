import json
import tempfile
from pathlib import Path

from django.test import SimpleTestCase, override_settings

EMPTY = {"version": 1, "generated_at": None, "seed": None, "universes": {}}


class EvidenceApiTests(SimpleTestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = Path(self.dir.name) / "evidence.json"
        override = override_settings(PATTERN_EVIDENCE_FILE=self.path)
        override.enable()
        self.addCleanup(override.disable)

    def test_sin_fichero_da_vacio(self):
        res = self.client.get("/api/evidence/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), EMPTY)

    def test_devuelve_el_fichero(self):
        content = {"version": 1, "generated_at": "2026-11-11T08:00:00Z", "seed": 5, "universes": {"ibex35": {"symbols": 2}}}
        self.path.write_text(json.dumps(content))
        res = self.client.get("/api/evidence/")
        self.assertEqual(res.status_code, 200)
        esperado = {**content, "universes": {"ibex35": {"symbols": 2, "holdout_years": 3}}}
        self.assertEqual(res.json(), esperado)

    def test_fichero_roto_da_vacio(self):
        self.path.write_text("{no es json")
        res = self.client.get("/api/evidence/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), EMPTY)

    def test_json_sin_universes_da_vacio(self):
        self.path.write_text(json.dumps({"version": 1}))
        res = self.client.get("/api/evidence/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), EMPTY)

    def test_universes_que_no_es_objeto_da_vacio(self):
        self.path.write_text(json.dumps({"version": 1, "universes": []}))
        res = self.client.get("/api/evidence/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), EMPTY)

    def test_sirve_holdout_years_por_defecto(self):
        content = {"version": 1, "generated_at": None, "seed": None, "universes": {"ibex35": {"symbols": 2}}}
        self.path.write_text(json.dumps(content))
        res = self.client.get("/api/evidence/")
        self.assertEqual(res.json()["universes"]["ibex35"]["holdout_years"], 3)

    def test_respeta_holdout_years_del_fichero(self):
        content = {"version": 1, "generated_at": None, "seed": None, "universes": {"ibex35": {"symbols": 2, "holdout_years": 1}}}
        self.path.write_text(json.dumps(content))
        res = self.client.get("/api/evidence/")
        self.assertEqual(res.json()["universes"]["ibex35"]["holdout_years"], 1)

    def test_vacio_sigue_igual(self):
        self.path.write_text(json.dumps(EMPTY))
        res = self.client.get("/api/evidence/")
        self.assertEqual(res.json(), EMPTY)
