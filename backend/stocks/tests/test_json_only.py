from unittest import mock

from django.test import TestCase

from stocks.models import WatchlistItem


class JsonOnlyTests(TestCase):
    def test_formulario_a_watch_da_415_sin_lanzar_nada(self):
        with mock.patch("stocks.watch_runner.start_check") as start:
            res = self.client.post("/api/backtests/watch/", {})  # multipart, como un formulario
        self.assertEqual(res.status_code, 415)
        start.assert_not_called()

    def test_formulario_a_refresh_da_415_sin_lanzar_nada(self):
        with mock.patch("stocks.scanner.start_scan") as start, mock.patch("stocks.views._scan_status", return_value={}):
            res = self.client.generic(
                "POST", "/api/universes/sp500/refresh/", CONTENT_TYPE="application/x-www-form-urlencoded"
            )
        self.assertEqual(res.status_code, 415)
        start.assert_not_called()

    def test_text_plain_con_charset_da_415(self):
        with mock.patch("stocks.watch_runner.start_check") as start:
            res = self.client.generic("POST", "/api/backtests/watch/", CONTENT_TYPE="text/plain; charset=UTF-8")
        self.assertEqual(res.status_code, 415)
        start.assert_not_called()

    def test_post_sin_cuerpo_ni_content_type_da_415(self):
        with mock.patch("stocks.watch_runner.start_check") as start:
            res = self.client.generic("POST", "/api/backtests/watch/")
        self.assertEqual(res.status_code, 415)
        start.assert_not_called()

    def test_post_sin_cuerpo_con_json_pasa(self):
        with mock.patch("stocks.watch_runner.start_check") as start:
            res = self.client.generic("POST", "/api/backtests/watch/", CONTENT_TYPE="application/json")
        self.assertEqual(res.status_code, 202)
        start.assert_called_once()

    def test_post_json_pasa(self):
        with mock.patch("stocks.watch_runner.start_check") as start:
            res = self.client.generic("POST", "/api/backtests/watch/", CONTENT_TYPE="application/json")
        self.assertEqual(res.status_code, 202)
        start.assert_called_once()

    def test_get_no_se_toca(self):
        res = self.client.get("/api/backtests/watch/", HTTP_CONTENT_TYPE="text/plain")
        self.assertEqual(res.status_code, 200)

    def test_json_con_charset_pasa(self):
        with mock.patch("stocks.watch_runner.start_check") as start:
            res = self.client.generic("POST", "/api/backtests/watch/", CONTENT_TYPE="application/json; charset=utf-8")
        self.assertEqual(res.status_code, 202)
        start.assert_called_once()


LOOKUP = {"symbol": "SAN.MC", "name": "Santander", "region": "EU", "kind": "EQUITY", "currency": "EUR"}


class JsonOnlyWatchlistTests(TestCase):
    def setUp(self):
        WatchlistItem.objects.all().delete()

    @mock.patch("stocks.market_data.lookup", return_value=LOOKUP)
    def test_formulario_rechazado(self, _):
        r = self.client.post("/api/watchlist/", "symbol=SAN.MC", content_type="application/x-www-form-urlencoded")
        self.assertEqual(r.status_code, 415)
        self.assertEqual(WatchlistItem.objects.count(), 0)

    @mock.patch("stocks.market_data.lookup", return_value=LOOKUP)
    def test_multipart_rechazado(self, _):
        r = self.client.post("/api/watchlist/", {"symbol": "SAN.MC"})
        self.assertEqual(r.status_code, 415)
        self.assertEqual(WatchlistItem.objects.count(), 0)

    @mock.patch("stocks.market_data.lookup", return_value=LOOKUP)
    def test_json_aceptado(self, _):
        r = self.client.post("/api/watchlist/", {"symbol": "SAN.MC"}, content_type="application/json")
        self.assertNotEqual(r.status_code, 415)
        self.assertEqual(r.status_code, 201)
