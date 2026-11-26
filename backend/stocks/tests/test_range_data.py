from datetime import timedelta
from unittest.mock import patch

import pandas as pd
from django.test import TestCase
from django.utils import timezone

from stocks import range_data
from stocks.models import EarningsDate, PriceSeries

CBOE_CSV = "DATE,VVIX\n01/02/2024,90.5\n01/03/2024,95.25\n"
STOXX_CSV = "Date;Symbol;Indexvalue\n02.01.2024;V2TX;15.5\n03.01.2024;V2TX;16.25\n"


class EarningsTests(TestCase):
    def setUp(self):
        range_data._ATTEMPTED.clear()
        range_data._FAILED.clear()

    def test_guarda_y_no_repite(self):
        fechas = [pd.Timestamp("2024-02-01 07:00", tz="UTC"), pd.Timestamp("2024-05-02 07:00", tz="UTC")]
        with patch.object(range_data, "_fetch_earnings", return_value=fechas) as f, patch.object(range_data.time, "sleep"):
            a = range_data.earnings_for(["SAN.MC"])
            b = range_data.earnings_for(["SAN.MC"])
        self.assertEqual(f.call_count, 1)
        self.assertEqual(len(a["SAN.MC"]), 2)
        self.assertEqual(a["SAN.MC"], b["SAN.MC"])
        self.assertEqual(EarningsDate.objects.filter(symbol="SAN.MC").count(), 2)

    def test_error_yahoo_no_rompe(self):
        with patch.object(range_data, "_fetch_earnings", side_effect=RuntimeError("yahoo")), patch.object(range_data.time, "sleep"):
            self.assertEqual(range_data.earnings_for(["SAN.MC"]), {"SAN.MC": []})
        old = timezone.now() - timedelta(hours=48)
        EarningsDate.objects.create(symbol="BBVA.MC", ts_utc=timezone.now(), fetched_at=old)
        with patch.object(range_data, "_fetch_earnings", side_effect=RuntimeError("yahoo")), patch.object(range_data.time, "sleep"):
            out = range_data.earnings_for(["BBVA.MC"])
        self.assertEqual(len(out["BBVA.MC"]), 1)


    def test_descarga_correcta_sustituye_las_fechas(self):
        viejas = [pd.Timestamp("2023-02-01 07:00", tz="UTC"), pd.Timestamp("2024-02-01 07:00", tz="UTC")]
        nuevas = [pd.Timestamp("2024-02-01 07:00", tz="UTC"), pd.Timestamp("2024-05-02 07:00", tz="UTC")]
        with patch.object(range_data, "_fetch_earnings", side_effect=[viejas, nuevas]), patch.object(range_data.time, "sleep"):
            range_data.earnings_for(["SAN.MC"])
            EarningsDate.objects.update(fetched_at=timezone.now() - timedelta(hours=48))
            range_data._ATTEMPTED.clear()
            out = range_data.earnings_for(["SAN.MC"])
        self.assertEqual(out["SAN.MC"], nuevas)
        self.assertEqual(EarningsDate.objects.filter(symbol="SAN.MC").count(), 2)

    def test_fallo_de_yahoo_no_se_reintenta_en_una_hora(self):
        with patch.object(range_data, "_fetch_earnings", side_effect=RuntimeError("yahoo")) as f, patch.object(range_data.time, "sleep"):
            range_data.earnings_for(["SAN.MC"])
            range_data.earnings_for(["SAN.MC"])
        self.assertEqual(f.call_count, 1)


class VolIndicesTests(TestCase):
    def setUp(self):
        range_data._FAILED.clear()

    def test_fuente_caida_no_se_repite(self):
        with patch.object(range_data, "_fetch_vvix", side_effect=RuntimeError("cboe")) as fv, patch.object(range_data, "_fetch_vstoxx", side_effect=RuntimeError("stoxx")) as fs:
            a, _ = range_data.vol_indices()
            range_data.vol_indices()
        self.assertEqual((fv.call_count, fs.call_count), (1, 1))
        self.assertEqual(len(a), 0)

    def _series(self):
        v = pd.read_csv(__import__("io").StringIO(CBOE_CSV))
        s = pd.read_csv(__import__("io").StringIO(STOXX_CSV), sep=";")
        return (
            pd.Series(v["VVIX"].to_numpy(), index=pd.to_datetime(v["DATE"], format="%m/%d/%Y")),
            pd.Series(s["Indexvalue"].to_numpy(), index=pd.to_datetime(s["Date"], format="%d.%m.%Y")),
        )

    def test_vol_indices_parsea(self):
        class R:
            def __init__(self, text):
                self.text = text

        def get(url, **kw):
            self.assertEqual(kw["headers"]["User-Agent"], "Mozilla/5.0")
            return R(CBOE_CSV if "cboe" in url else STOXX_CSV)

        with patch.object(range_data.requests, "get", side_effect=get):
            vv, vs = range_data.vol_indices()
        self.assertIsInstance(vv.index, pd.DatetimeIndex)
        self.assertEqual(list(vv.index), [pd.Timestamp("2024-01-02"), pd.Timestamp("2024-01-03")])
        self.assertEqual(list(vv.values), [90.5, 95.25])
        self.assertEqual(list(vs.index), [pd.Timestamp("2024-01-02"), pd.Timestamp("2024-01-03")])
        self.assertEqual(list(vs.values), [15.5, 16.25])
        self.assertTrue(PriceSeries.objects.filter(symbol="@VVIX").exists())
        self.assertTrue(PriceSeries.objects.filter(symbol="@VSTOXX").exists())

    def test_vol_indices_cache_24h(self):
        v, s = self._series()
        with patch.object(range_data, "_fetch_vvix", return_value=v) as fv, patch.object(range_data, "_fetch_vstoxx", return_value=s) as fs:
            range_data.vol_indices()
            a, b = range_data.vol_indices()
            self.assertEqual((fv.call_count, fs.call_count), (1, 1))
            self.assertEqual(list(a.values), [90.5, 95.25])
            PriceSeries.objects.update(updated_at=timezone.now() - timedelta(hours=25))
            range_data.vol_indices()
            self.assertEqual((fv.call_count, fs.call_count), (2, 2))
