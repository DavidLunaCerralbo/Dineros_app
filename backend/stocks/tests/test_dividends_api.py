from datetime import date, timedelta
from decimal import Decimal
from io import StringIO

from django.core.management import call_command
from django.test import TestCase

from stocks.models import Dividend, Position

JSON = "application/json"


class DividendsApiTests(TestCase):
    def setUp(self):
        self.yahoo = Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency="EUR")
        self.manual = Position.objects.create(name="Fondo", kind="FUND", source="MANUAL", currency="EUR")

    def post(self, pk, body):
        return self.client.post(f"/api/portfolio/positions/{pk}/dividends/", body, content_type=JSON)

    def patch(self, pk, body):
        return self.client.patch(f"/api/portfolio/dividends/{pk}/", body, content_type=JSON)

    def test_crear_en_posicion_de_yahoo_y_a_mano(self):
        for p in (self.yahoo, self.manual):
            r = self.post(p.id, {"date": "2026-07-03", "amount_eur": "41.25"})
            self.assertEqual(r.status_code, 201)
            self.assertEqual(r.json(), {"id": r.json()["id"], "date": "2026-07-03", "amount_eur": 41.25})
            self.assertEqual(Dividend.objects.get(pk=r.json()["id"]).position_id, p.id)

    def test_importe_no_positivo_400(self):
        for amount in (0, -5):
            r = self.post(self.yahoo.id, {"date": "2026-07-03", "amount_eur": amount})
            self.assertEqual(r.status_code, 400)
            self.assertEqual(r.json()["error"], "El importe debe ser mayor que cero.")
        self.assertEqual(self.post(self.yahoo.id, {"date": "2026-07-03"}).status_code, 400)
        self.assertEqual(self.post(self.yahoo.id, {"amount_eur": "5"}).status_code, 400)
        self.assertEqual(Dividend.objects.count(), 0)

    def test_fecha_futura_400(self):
        futura = (date.today() + timedelta(days=3)).isoformat()
        r = self.post(self.yahoo.id, {"date": futura, "amount_eur": "5"})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["error"], "La fecha no puede ser futura.")

    def test_dos_dividendos_el_mismo_dia(self):
        for _ in range(2):
            self.assertEqual(self.post(self.yahoo.id, {"date": "2026-07-03", "amount_eur": "5"}).status_code, 201)
        self.assertEqual(self.yahoo.dividends.count(), 2)

    def test_editar_y_borrar(self):
        d = self.post(self.yahoo.id, {"date": "2026-07-03", "amount_eur": "41.25"}).json()
        r = self.patch(d["id"], {"amount_eur": "40"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {"id": d["id"], "date": "2026-07-03", "amount_eur": 40.0})
        r = self.client.delete(f"/api/portfolio/dividends/{d['id']}/")
        self.assertEqual(r.status_code, 204)
        self.assertEqual(Dividend.objects.count(), 0)
        r = self.patch(d["id"], {"amount_eur": "40"})
        self.assertEqual(r.status_code, 404)
        self.assertEqual(r.json()["error"], "El dividendo no existe.")
        self.assertEqual(self.client.delete(f"/api/portfolio/dividends/{d['id']}/").status_code, 404)

    def test_posicion_inexistente_404(self):
        r = self.post(9999, {"date": "2026-07-03", "amount_eur": "5"})
        self.assertEqual(r.status_code, 404)

    def test_borrar_la_posicion_borra_sus_dividendos(self):
        Dividend.objects.create(position=self.yahoo, date=date(2026, 7, 3), amount_eur=Decimal("5"))
        self.yahoo.delete()
        self.assertEqual(Dividend.objects.count(), 0)

    def test_migracion_al_dia(self):
        call_command("makemigrations", "--check", "--dry-run", stdout=StringIO())
