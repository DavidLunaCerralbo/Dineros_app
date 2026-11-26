import json
from pathlib import Path
from unittest.mock import patch

from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone

from stocks.models import EarningsDate

UNIVERSE = Path(__file__).resolve().parent.parent / "data" / "range_universe.json"


class RangeScaffoldTests(TestCase):
    def test_universo_135(self):
        symbols = json.loads(UNIVERSE.read_text(encoding="utf-8"))["symbols"]
        self.assertEqual(len(symbols), 135)
        self.assertEqual(sum(1 for s in symbols if s["group"] == "ibex"), 35)
        self.assertTrue(all(s["sector"] for s in symbols))

    def test_earningsdate_unico(self):
        ts = timezone.now()
        EarningsDate.objects.create(symbol="SAN.MC", ts_utc=ts, fetched_at=ts)
        with self.assertRaises(IntegrityError), transaction.atomic():
            EarningsDate.objects.create(symbol="SAN.MC", ts_utc=ts, fetched_at=ts)

    def test_endpoint_responde(self):
        with patch("stocks.range_views.market_data.get_info", return_value={"quoteType": "EQUITY"}), \
                patch("stocks.range_views.market_data.lookup", return_value=None), \
                patch("stocks.range_views.range_model.training_now", return_value=False), \
                patch("stocks.range_views.range_model.load", return_value=None):
            res = self.client.get("/api/range/SAN.MC/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["status"], "sin_modelo")

    def test_lightgbm_importa(self):
        import lightgbm  # noqa: F401
        import sklearn  # noqa: F401
