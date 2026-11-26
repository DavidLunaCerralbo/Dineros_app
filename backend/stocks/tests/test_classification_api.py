from unittest import mock

from django.test import TestCase

from django.utils import timezone

from stocks import classification_store as store
from stocks.models import Classification
from stocks.tests.test_classification_store import reset_store


class ClassificationApiTests(TestCase):
    def setUp(self):
        reset_store()
        self.addCleanup(reset_store)

    @mock.patch("yfinance.Ticker")
    @mock.patch("stocks.classification_store._spawn")
    def test_get_without_row_is_pending_and_does_not_call_yahoo(self, spawn, ticker):
        r = self.client.get("/api/classification/IBE.MC/")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertTrue(body["pending"])
        self.assertIsNone(body["sector"] or None)
        self.assertEqual(body["sectors"], [])
        spawn.assert_called()
        ticker.assert_not_called()

    @mock.patch("stocks.classification_store._spawn")
    def test_get_after_failed_read_is_not_pending(self, spawn):
        store._failed["IBE.MC"] = timezone.now()
        body = self.client.get("/api/classification/IBE.MC/").json()
        self.assertFalse(body["pending"])
        spawn.assert_not_called()

    @mock.patch("stocks.classification_store._spawn")
    def test_groups_stop_being_pending_after_failed_read(self, spawn):
        store._failed["XXX.MC"] = timezone.now()
        with mock.patch("stocks.universes.constituents", return_value=[{"symbol": "XXX.MC"}]):
            body = self.client.get("/api/classification/groups/?universes=ibex35").json()
        self.assertFalse(body["pending"])
        self.assertEqual(body["unclassified"], ["XXX.MC"])

    @mock.patch("stocks.classification_store.ensure")
    def test_get_etf_with_yahoo_sectors(self, _):
        Classification.objects.create(
            key="VWCE.DE", kind="ETF", yahoo_sectors={"technology": 0.3, "energy": 0.1},
            yahoo_asset_classes={"stock": 0.99, "bond": 0.0},
        )
        body = self.client.get("/api/classification/VWCE.DE/").json()
        self.assertEqual(body["sectors_source"], "yahoo")
        self.assertEqual({s["key"]: s["name"] for s in body["sectors"]}, {"technology": "Tecnología", "energy": "Energía"})
        self.assertEqual((body["asset_class"], body["asset_class_source"]), ("EQUITY", "yahoo"))

    @mock.patch("stocks.classification_store.ensure")
    def test_patch_rejects_over_100_and_saves_nothing(self, _):
        Classification.objects.create(key="VWCE.DE", kind="ETF")
        r = self.client.patch("/api/classification/VWCE.DE/", {"sectors": {"energy": 0.6, "technology": 0.5}, "asset_class": "FIXED"}, content_type="application/json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json(), {"error": "El reparto no puede pasar del 100 %."})
        c = Classification.objects.get(key="VWCE.DE")
        self.assertIsNone(c.manual_sectors)
        self.assertEqual(c.manual_asset_class, "")

    @mock.patch("stocks.classification_store.ensure")
    def test_patch_null_returns_to_yahoo(self, _):
        Classification.objects.create(key="VWCE.DE", kind="ETF", yahoo_sectors={"energy": 0.2})
        r = self.client.patch("/api/classification/VWCE.DE/", {"sectors": {"technology": 0.4}}, content_type="application/json")
        self.assertEqual(r.json()["sectors_source"], "manual")
        r = self.client.patch("/api/classification/VWCE.DE/", {"sectors": None}, content_type="application/json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["sectors_source"], "yahoo")

    @mock.patch("stocks.classification_store.ensure")
    def test_patch_asset_class(self, _):
        r = self.client.patch("/api/classification/position:7/", {"asset_class": "FIXED"}, content_type="application/json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual((r.json()["asset_class"], r.json()["asset_class_source"]), ("FIXED", "manual"))
        self.assertEqual(Classification.objects.get(key="position:7").kind, "FUND")
        r = self.client.patch("/api/classification/position:7/", {"asset_class": None}, content_type="application/json")
        self.assertIsNone(r.json()["asset_class"])

    @mock.patch("stocks.classification_store.ensure")
    def test_patch_invalid_asset_class(self, _):
        r = self.client.patch("/api/classification/VWCE.DE/", {"asset_class": "BONO"}, content_type="application/json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("error", r.json())

    @mock.patch("stocks.classification_store.ensure")
    def test_groups(self, _):
        Classification.objects.create(key="IBE.MC", kind="EQUITY", sector="Utilities", sector_key="utilities",
                                      industry="Utilities - Regulated Electric", industry_key="utilities-regulated-electric")
        Classification.objects.create(key="ELE.MC", kind="EQUITY", sector="Utilities", sector_key="utilities",
                                      industry="Utilities - Renewable", industry_key="utilities-renewable")
        with mock.patch("stocks.universes.constituents", return_value=[{"symbol": "IBE.MC"}, {"symbol": "ELE.MC"}, {"symbol": "XXX.MC"}]):
            body = self.client.get("/api/classification/groups/?universes=ibex35").json()
        self.assertEqual(len(body["sectors"]), 1)
        s = body["sectors"][0]
        self.assertEqual((s["key"], s["name"], s["count"]), ("utilities", "Servicios públicos", 2))
        self.assertEqual(sorted(s["symbols"]), ["ELE.MC", "IBE.MC"])
        self.assertEqual([(i["key"], i["count"]) for i in s["industries"]],
                         [("utilities-regulated-electric", 1), ("utilities-renewable", 1)])
        self.assertEqual(body["unclassified"], ["XXX.MC"])

    @mock.patch("stocks.classification_store.ensure")
    def test_groups_en_español_con_name_en(self, _):
        Classification.objects.create(key="IBE.MC", kind="EQUITY", sector="Utilities", sector_key="utilities",
                                      industry="Utilities - Regulated Electric", industry_key="utilities-regulated-electric")
        Classification.objects.create(key="AAPL", kind="EQUITY", sector="Technology", sector_key="technology",
                                      industry="Consumer Electronics", industry_key="consumer-electronics")
        with mock.patch("stocks.universes.constituents", return_value=[{"symbol": "IBE.MC"}, {"symbol": "AAPL"}]):
            body = self.client.get("/api/classification/groups/?universes=ibex35").json()
        by_key = {s["key"]: s for s in body["sectors"]}
        self.assertEqual((by_key["technology"]["name"], by_key["technology"]["name_en"]), ("Tecnología", "Technology"))
        self.assertEqual(by_key["utilities"]["name"], "Servicios públicos")
        self.assertEqual([s["name"] for s in body["sectors"]], sorted(s["name"] for s in body["sectors"]))
        ind = by_key["utilities"]["industries"][0]
        self.assertEqual(ind["key"], "utilities-regulated-electric")
        self.assertEqual(ind["name"], "Servicios públicos - Electricidad regulada")
        self.assertEqual(ind["name_en"], "Utilities - Regulated Electric")

    @mock.patch("stocks.classification_store.ensure")
    def test_detalle_trae_sector_options(self, _):
        Classification.objects.create(key="VWCE.DE", kind="ETF", yahoo_sectors={"technology": 0.3})
        body = self.client.get("/api/classification/VWCE.DE/").json()
        options = body["sector_options"]
        self.assertEqual(len(options), 11)
        self.assertIn({"key": "technology", "name": "Tecnología", "name_en": "Technology"}, options)
        self.assertEqual([o["name"] for o in options], sorted(o["name"] for o in options))

    @mock.patch("stocks.classification_store.ensure")
    def test_detalle_con_industria_sin_traducir_sale_en_ingles(self, _):
        Classification.objects.create(key="NEW", kind="EQUITY", sector="Technology", sector_key="technology",
                                      industry="Brand New Industry", industry_key="zzz-nueva")
        body = self.client.get("/api/classification/NEW/").json()
        self.assertEqual((body["sector_key"], body["industry_key"]), ("technology", "zzz-nueva"))
        self.assertEqual(body["sector"], "Tecnología")
        self.assertEqual(body["industry"], "Brand New Industry")

    def test_groups_unknown_universe(self):
        self.assertEqual(self.client.get("/api/classification/groups/?universes=nasdaq").status_code, 400)
