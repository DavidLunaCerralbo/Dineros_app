import json
from pathlib import Path

from django.test import SimpleTestCase

from stocks import classification
from stocks.group_names import INDUSTRY_ES, SECTOR_ES, group_name, slug

UNIVERSE = Path(__file__).resolve().parent.parent / "data" / "range_universe.json"


class GroupNamesTests(SimpleTestCase):
    def test_los_once_sectores_en_español(self):
        self.assertEqual(set(SECTOR_ES), set(classification.SECTOR_NAMES))
        self.assertEqual(len(SECTOR_ES), 11)
        self.assertEqual(group_name("sector", "technology", "Technology"), "Tecnología")

    def test_industria_conocida(self):
        esperado = INDUSTRY_ES["banks-regional"]
        self.assertNotEqual(esperado, "Banks - Regional")
        self.assertEqual(group_name("industry", "banks-regional", "Banks - Regional"), esperado)
        self.assertEqual(group_name("industry", "clave-que-no-esta", "Banks - Regional"), esperado)

    def test_industria_desconocida_sale_en_ingles(self):
        self.assertEqual(group_name("industry", "zzz-nueva", "Brand New Industry"), "Brand New Industry")
        self.assertEqual(group_name("industry", "zzz-nueva", ""), "zzz-nueva")

    def test_las_industrias_de_los_datos_del_repositorio_estan_traducidas(self):
        symbols = json.loads(UNIVERSE.read_text())["symbols"]
        industries = {s["industry"] for s in symbols if s.get("industry")}
        self.assertTrue(industries)
        faltan = sorted(i for i in industries if slug(i) not in INDUSTRY_ES)
        self.assertEqual(faltan, [])

    def test_slug(self):
        self.assertEqual(slug("Banks - Regional"), "banks-regional")
        self.assertEqual(slug("Engineering & Construction"), "engineering-construction")
