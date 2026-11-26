from django.test import SimpleTestCase

from stocks.classification import (
    asset_class,
    parse_funds_data,
    parse_info,
    sector_split,
    validate_manual_sectors,
)


class SectorNamesTests(SimpleTestCase):
    def test_sector_names_no_cambia(self):
        from stocks.classification import SECTOR_NAMES
        self.assertEqual(SECTOR_NAMES["technology"], "Technology")
        self.assertEqual(len(SECTOR_NAMES), 11)
        self.assertIsNone(validate_manual_sectors({"technology": 0.5}))
        self.assertIsNotNone(validate_manual_sectors({"tecnologia": 0.5}))


class ParseInfoTests(SimpleTestCase):
    def test_equity(self):
        r = parse_info({
            "quoteType": "EQUITY", "sector": "Utilities", "sectorKey": "utilities",
            "industry": "Utilities - Renewable", "industryKey": "utilities-renewable",
        })
        self.assertEqual(r["kind"], "EQUITY")
        self.assertEqual(r["sector"], "Utilities")
        self.assertEqual(r["sector_key"], "utilities")
        self.assertEqual(r["industry"], "Utilities - Renewable")
        self.assertEqual(r["industry_key"], "utilities-renewable")

    def test_mutualfund_es_fund(self):
        r = parse_info({"quoteType": "MUTUALFUND"})
        self.assertEqual(r["kind"], "FUND")
        self.assertEqual(r["sector"], "")
        self.assertEqual(r["industry_key"], "")

    def test_otro_tipo(self):
        self.assertEqual(parse_info({"quoteType": "CRYPTOCURRENCY"})["kind"], "OTHER")

    def test_expense_ratio(self):
        self.assertEqual(parse_info({"quoteType": "ETF", "netExpenseRatio": 0.0945})["expense_ratio"], 0.0945)


class ParseFundsDataTests(SimpleTestCase):
    def test_traduce(self):
        self.assertEqual(
            parse_funds_data(
                {"realestate": 0.018, "technology": 0.33, "energy": 0.0},
                {"stockPosition": 0.9994, "bondPosition": 0.0, "cashPosition": 0.0006},
            ),
            ({"real-estate": 0.018, "technology": 0.33},
             {"stock": 0.9994, "bond": 0.0, "cash": 0.0006, "other": 0.0}),
        )

    def test_none(self):
        self.assertEqual(parse_funds_data(None, None), ({}, {}))


class AssetClassTests(SimpleTestCase):
    def test_casos(self):
        self.assertEqual(asset_class("EQUITY", "", {}), "EQUITY")
        self.assertEqual(asset_class("FUND", "", {"stock": 0.145, "bond": 0.575, "cash": 0.28}), "FIXED")
        self.assertEqual(asset_class("ETF", "", {"stock": 0.99, "bond": 0}), "EQUITY")
        self.assertIsNone(asset_class("FUND", "", {}))
        self.assertEqual(asset_class("FUND", "EQUITY", {"bond": 1}), "EQUITY")


class SectorSplitTests(SimpleTestCase):
    def test_accion(self):
        self.assertEqual(sector_split("EQUITY", "utilities", None, {}), {"utilities": 1.0})

    def test_etf_yahoo(self):
        self.assertEqual(sector_split("ETF", "", None, {"technology": 0.3}), {"technology": 0.3})

    def test_manual_gana(self):
        self.assertEqual(sector_split("ETF", "", {"energy": 0.5}, {"technology": 0.3}), {"energy": 0.5})

    def test_manual_vacio(self):
        self.assertEqual(sector_split("ETF", "", {}, {"technology": 0.3}), {})


class ValidateManualTests(SimpleTestCase):
    def test_valido(self):
        self.assertIsNone(validate_manual_sectors({"technology": 0.6, "energy": 0.4}))

    def test_clave_desconocida(self):
        self.assertTrue(validate_manual_sectors({"foo": 0.5}).startswith("Sector desconocido: "))

    def test_suma(self):
        self.assertEqual(
            validate_manual_sectors({"technology": 0.6, "energy": 0.404}),
            "El reparto no puede pasar del 100 %.",
        )

    def test_valores_malos(self):
        msg = "Cada porcentaje debe estar entre 0 y 100 %."
        self.assertEqual(validate_manual_sectors({"technology": -0.1}), msg)
        self.assertEqual(validate_manual_sectors({"technology": "x"}), msg)
