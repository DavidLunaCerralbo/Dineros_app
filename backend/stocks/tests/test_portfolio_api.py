from datetime import date, timedelta
from decimal import Decimal
from unittest import mock

import pandas as pd
from django.test import TestCase

from stocks.models import Dividend, Movement, Position, Valuation

LOOKUP = {"symbol": "AAPL", "name": "Apple Inc.", "region": "US", "kind": "EQUITY", "currency": "USD"}
JSON = "application/json"


class NoSplitsMixin:
    """Sin red: los tests que no hablan de splits ven una cartera sin ellos."""

    def setUp(self):
        super().setUp()
        patcher = mock.patch("stocks.market_data.get_splits", return_value=pd.Series(dtype=float))
        patcher.start()
        self.addCleanup(patcher.stop)


def closes(symbol, value, start="2026-01-01", end="2026-02-28"):
    idx = pd.bdate_range(start, end)
    return pd.DataFrame({symbol: [value] * len(idx)}, index=idx)


class PortfolioWriteTests(NoSplitsMixin, TestCase):
    def post(self, url, body):
        return self.client.post(url, body, content_type=JSON)

    def patch(self, url, body):
        return self.client.patch(url, body, content_type=JSON)

    def yahoo_position(self, currency="EUR"):
        return Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency=currency)

    def manual_position(self):
        return Position.objects.create(name="Fondo", kind="FUND", source="MANUAL", currency="EUR")

    @mock.patch("stocks.market_data.lookup", return_value=LOOKUP)
    def test_create_yahoo_position_takes_name_and_currency_from_lookup(self, _):
        r = self.post("/api/portfolio/positions/", {"kind": "EQUITY", "source": "YAHOO", "symbol": "aapl"})
        self.assertEqual(r.status_code, 201)
        body = r.json()
        self.assertEqual(body["name"], "Apple Inc.")
        self.assertEqual(body["currency"], "USD")
        self.assertEqual(body["symbol"], "AAPL")

    @mock.patch("stocks.market_data.lookup", return_value=None)
    def test_create_yahoo_position_unknown_symbol_returns_404(self, _):
        r = self.post("/api/portfolio/positions/", {"kind": "EQUITY", "source": "YAHOO", "symbol": "NOPE"})
        self.assertEqual(r.status_code, 404)
        self.assertIn("error", r.json())
        self.assertFalse(Position.objects.exists())

    @mock.patch("stocks.market_data.lookup", return_value=None)
    def test_unknown_symbol_suggests_manual(self, _):
        r = self.post("/api/portfolio/positions/", {"kind": "EQUITY", "source": "YAHOO", "symbol": "NOPE"})
        self.assertEqual(r.status_code, 404)
        self.assertIn("Si no cotiza en Yahoo, dala de alta con la fuente «A mano».", r.json()["error"])

    def test_create_manual_position_has_eur_and_no_symbol(self):
        r = self.post("/api/portfolio/positions/", {"name": "Cobas", "kind": "FUND", "source": "MANUAL", "symbol": "XX"})
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.json()["currency"], "EUR")
        self.assertEqual(r.json()["symbol"], "")

    def test_yahoo_position_without_symbol_returns_400(self):
        r = self.post("/api/portfolio/positions/", {"name": "X", "kind": "EQUITY", "source": "YAHOO"})
        self.assertEqual(r.status_code, 400)
        self.assertIn("error", r.json())

    @mock.patch("stocks.market_data.get_closes")
    def test_buy_in_usd_stores_fx_and_amount_eur(self, get_closes):
        get_closes.return_value = closes("EURUSD=X", 1.10)
        p = self.yahoo_position("USD")
        r = self.post(
            f"/api/portfolio/positions/{p.id}/movements/",
            {"date": "2026-01-15", "type": "BUY", "units": 10, "price": 100},
        )
        self.assertEqual(r.status_code, 201, r.content)
        body = r.json()
        self.assertEqual(body["fx_rate"], 1.1)
        self.assertEqual(body["amount_eur"], 909.09)

    def usd_buy(self, get_closes, **extra):
        get_closes.return_value = closes("EURUSD=X", 1.0812)
        p = self.yahoo_position("USD")
        body = {"date": "2026-03-02", "type": "BUY", "units": "10", "price": "180.5", **extra}
        r = self.post(f"/api/portfolio/positions/{p.id}/movements/", body)
        self.assertEqual(r.status_code, 201, r.content)
        return p, r.json()

    @mock.patch("stocks.market_data.get_closes")
    def test_compra_con_importe_real(self, get_closes):
        _, body = self.usd_buy(get_closes, amount_eur="1676.40")
        self.assertEqual(body["amount_eur"], 1676.4)
        self.assertIs(body["amount_real"], True)
        self.assertEqual(body["fx_rate"], 1.0812)

    @mock.patch("stocks.market_data.get_closes")
    def test_compra_sin_importe_es_calculada(self, get_closes):
        _, body = self.usd_buy(get_closes)
        self.assertEqual(body["amount_eur"], 1669.44)
        self.assertIs(body["amount_real"], False)

    @mock.patch("stocks.market_data.get_closes")
    def test_editar_precio_no_recalcula_el_importe_real(self, get_closes):
        _, body = self.usd_buy(get_closes, amount_eur="1676.40")
        r = self.patch(f"/api/portfolio/movements/{body['id']}/", {"price": "200"})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["price"], 200.0)
        self.assertEqual(r.json()["amount_eur"], 1676.4)
        self.assertIs(r.json()["amount_real"], True)

    @mock.patch("stocks.market_data.get_closes")
    def test_editar_fecha_no_recalcula_el_importe_real(self, get_closes):
        _, body = self.usd_buy(get_closes, amount_eur="1676.40")
        get_closes.return_value = closes("EURUSD=X", 1.2)
        r = self.patch(f"/api/portfolio/movements/{body['id']}/", {"date": "2026-03-03"})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["fx_rate"], 1.2)
        self.assertEqual(r.json()["amount_eur"], 1676.4)
        self.assertIs(r.json()["amount_real"], True)

    @mock.patch("stocks.market_data.get_closes")
    def test_quitar_el_importe_real_vuelve_al_calculado(self, get_closes):
        for empty in (None, ""):
            with self.subTest(empty=empty):
                _, body = self.usd_buy(get_closes, amount_eur="1676.40")
                r = self.patch(f"/api/portfolio/movements/{body['id']}/", {"amount_eur": empty})
                self.assertEqual(r.status_code, 200, r.content)
                self.assertEqual(r.json()["amount_eur"], 1669.44)
                self.assertIs(r.json()["amount_real"], False)

    @mock.patch("stocks.market_data.get_closes")
    def test_poner_importe_real_a_un_calculado(self, get_closes):
        _, body = self.usd_buy(get_closes)
        r = self.patch(f"/api/portfolio/movements/{body['id']}/", {"amount_eur": "1700"})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["amount_eur"], 1700.0)
        self.assertIs(r.json()["amount_real"], True)

    @mock.patch("stocks.market_data.get_closes")
    def test_importe_real_no_positivo_400(self, get_closes):
        get_closes.return_value = closes("EURUSD=X", 1.0812)
        p = self.yahoo_position("USD")
        for bad in ("0", "-5"):
            r = self.post(
                f"/api/portfolio/positions/{p.id}/movements/",
                {"date": "2026-03-02", "type": "BUY", "units": "10", "price": "180.5", "amount_eur": bad},
            )
            self.assertEqual(r.status_code, 400, bad)
            self.assertNotIn("se calcula", r.json()["error"])
        self.assertFalse(Movement.objects.exists())

    def test_movimiento_a_mano_es_real(self):
        p = self.manual_position()
        r = self.post(
            f"/api/portfolio/positions/{p.id}/movements/", {"date": "2026-01-15", "type": "BUY", "amount_eur": 1000}
        )
        self.assertIs(r.json()["amount_real"], True)
        old = Movement.objects.create(position=p, date=date(2026, 1, 1), type="BUY", amount_eur=Decimal("10"))
        self.assertFalse(old.amount_real)
        from stocks.portfolio_views import _movement_json
        self.assertIs(_movement_json(old)["amount_real"], True)

    def test_sell_more_than_held_is_rejected(self):
        p = self.yahoo_position()
        url = f"/api/portfolio/positions/{p.id}/movements/"
        self.assertEqual(self.post(url, {"date": "2026-01-10", "type": "BUY", "units": 10, "price": 5}).status_code, 201)
        r = self.post(url, {"date": "2026-01-20", "type": "SELL", "units": 11, "price": 5})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(Movement.objects.filter(position=p).count(), 1)

    def test_edit_buy_that_breaks_later_sell_is_rejected(self):
        p = self.yahoo_position()
        buy = Movement.objects.create(
            position=p, date=date(2026, 1, 10), type="BUY", units=Decimal("10"), price=Decimal("5"),
            fx_rate=Decimal("1"), amount_eur=Decimal("50"),
        )
        Movement.objects.create(
            position=p, date=date(2026, 1, 20), type="SELL", units=Decimal("8"), price=Decimal("5"),
            fx_rate=Decimal("1"), amount_eur=Decimal("40"),
        )
        r = self.patch(f"/api/portfolio/movements/{buy.id}/", {"units": 5})
        self.assertEqual(r.status_code, 400)
        buy.refresh_from_db()
        self.assertEqual(buy.units, Decimal("10"))
        r = self.client.delete(f"/api/portfolio/movements/{buy.id}/")
        self.assertEqual(r.status_code, 400)
        self.assertTrue(Movement.objects.filter(id=buy.id).exists())

    def test_manual_movement_with_units_returns_400(self):
        p = self.manual_position()
        r = self.post(
            f"/api/portfolio/positions/{p.id}/movements/",
            {"date": "2026-01-15", "type": "BUY", "units": 3, "amount_eur": 1000},
        )
        self.assertEqual(r.status_code, 400)

    def test_manual_movement_ok(self):
        p = self.manual_position()
        r = self.post(
            f"/api/portfolio/positions/{p.id}/movements/", {"date": "2026-01-15", "type": "BUY", "amount_eur": 1000}
        )
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["amount_eur"], 1000.0)
        self.assertIsNone(r.json()["units"])

    def test_valuation_on_yahoo_position_returns_400(self):
        p = self.yahoo_position()
        r = self.post(f"/api/portfolio/positions/{p.id}/valuations/", {"date": "2026-11-01", "value_eur": 100})
        self.assertEqual(r.status_code, 400)

    def test_valuation_unique_per_date(self):
        p = self.manual_position()
        url = f"/api/portfolio/positions/{p.id}/valuations/"
        self.assertEqual(self.post(url, {"date": "2026-11-01", "value_eur": 100}).status_code, 201)
        r = self.post(url, {"date": "2026-11-01", "value_eur": 120})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(Valuation.objects.filter(position=p).count(), 1)

    def test_delete_position_cascades(self):
        p = self.manual_position()
        Movement.objects.create(position=p, date=date(2026, 1, 1), type="BUY", amount_eur=Decimal("10"))
        Valuation.objects.create(position=p, date=date(2026, 1, 2), value_eur=Decimal("11"))
        r = self.client.delete(f"/api/portfolio/positions/{p.id}/")
        self.assertEqual(r.status_code, 204)
        self.assertFalse(Position.objects.exists())
        self.assertFalse(Movement.objects.exists())
        self.assertFalse(Valuation.objects.exists())


class PortfolioReadTests(NoSplitsMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.manual = Position.objects.create(name="Fondo", kind="FUND", source="MANUAL", currency="EUR")
        Movement.objects.create(position=self.manual, date=date(2026, 1, 5), type="BUY", amount_eur=Decimal("1000"))
        Valuation.objects.create(position=self.manual, date=date(2026, 1, 30), value_eur=Decimal("1100"))
        self.yahoo = Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency="EUR")
        Movement.objects.create(
            position=self.yahoo, date=date(2026, 1, 12), type="BUY", units=Decimal("10"),
            price=Decimal("100"), fx_rate=Decimal("1"), amount_eur=Decimal("1000"),
        )

    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 120.0))
    def test_portfolio_totals_sum_positions(self, _):
        r = self.client.get("/api/portfolio/")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        rows = {p["id"]: p for p in body["positions"]}
        self.assertEqual(rows[self.yahoo.id]["value"], 1200.0)
        self.assertEqual(rows[self.manual.id]["value"], 1100.0)
        self.assertEqual(body["totals"]["value"], 2300.0)
        self.assertEqual(body["totals"]["invested"], 2000.0)
        self.assertTrue(body["totals"]["complete"])
        series = body["series"]
        self.assertEqual(set(series["positions"]), {str(self.yahoo.id), str(self.manual.id)})
        for values in series["positions"].values():
            self.assertEqual(len(values), len(series["dates"]))
        self.assertEqual(len(series["value"]), len(series["dates"]))
        self.assertEqual(series["value"][-1], 2300.0)

    @mock.patch("stocks.market_data.get_closes", return_value=pd.DataFrame())
    def test_portfolio_survives_yahoo_failure(self, _):
        r = self.client.get("/api/portfolio/")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        row = next(p for p in body["positions"] if p["id"] == self.yahoo.id)
        self.assertIsNone(row["value"])
        self.assertFalse(row["price_ok"])
        self.assertFalse(body["totals"]["complete"])
        self.assertEqual(body["totals"]["value"], 1100.0)

    @mock.patch("stocks.market_data.get_fundamentals", return_value={"X": {"pe": 14.5}})
    @mock.patch("stocks.market_data.get_closes")
    def test_position_detail_has_pe_and_drawdown_for_yahoo(self, get_closes, _):
        idx = pd.bdate_range("2026-01-01", "2026-02-27")
        vals = [100.0] * (len(idx) - 1) + [90.0]
        get_closes.return_value = pd.DataFrame({"X": vals}, index=idx)
        r = self.client.get(f"/api/portfolio/positions/{self.yahoo.id}/")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["pe"], 14.5)
        self.assertEqual(body["from_52w_high"], -0.1)
        self.assertEqual(len(body["movements"]), 1)
        self.assertEqual(body["valuations"], [])
        self.assertEqual(len(body["series"]["dates"]), len(body["series"]["value"]))

    def test_position_detail_manual_has_null_indicators(self):
        r = self.client.get(f"/api/portfolio/positions/{self.manual.id}/")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertIsNone(body["pe"])
        self.assertIsNone(body["from_52w_high"])
        self.assertEqual(body["valuations"][0]["value_eur"], 1100.0)
        self.assertEqual(body["last_valuation_date"], "2026-01-30")
        self.assertEqual(body["first_date"], "2026-01-05")
        self.assertIsNone(body["movements"][0]["units"])


class PortfolioFixesTests(NoSplitsMixin, TestCase):
    """Arreglos del lote 1: fin de semana, fechas futuras, histórico largo, valor apuntado, moneda."""

    SATURDAY = date(2026, 1, 10)

    def manual(self):
        return Position.objects.create(name="Fondo", kind="FUND", source="MANUAL", currency="EUR")

    def test_movement_on_a_saturday_that_is_today_counts_in_value(self):
        p = self.manual()
        Movement.objects.create(position=p, date=self.SATURDAY, type="BUY", amount_eur=Decimal("1000"))
        with mock.patch("stocks.portfolio_views._today", return_value=self.SATURDAY):
            body = self.client.get("/api/portfolio/").json()
        self.assertEqual(body["positions"][0]["value"], 1000.0)
        self.assertEqual(body["series"]["dates"][-1], "2026-01-10")
        self.assertEqual(body["series"]["value"][-1], 1000.0)

    def test_valuation_on_a_saturday_that_is_today_counts_in_value(self):
        p = self.manual()
        Movement.objects.create(position=p, date=date(2026, 1, 5), type="BUY", amount_eur=Decimal("1000"))
        Valuation.objects.create(position=p, date=self.SATURDAY, value_eur=Decimal("1100"))
        with mock.patch("stocks.portfolio_views._today", return_value=self.SATURDAY):
            body = self.client.get("/api/portfolio/").json()
        self.assertEqual(body["positions"][0]["value"], 1100.0)
        self.assertEqual(body["totals"]["value"], 1100.0)

    def test_future_movement_and_valuation_return_400(self):
        p = self.manual()
        with mock.patch("stocks.portfolio_views._today", return_value=self.SATURDAY):
            r = self.client.post(
                f"/api/portfolio/positions/{p.id}/movements/",
                {"date": "2026-01-11", "type": "BUY", "amount_eur": 10}, content_type=JSON,
            )
            self.assertEqual(r.status_code, 400)
            self.assertIn("futura", r.json()["error"])
            r = self.client.post(
                f"/api/portfolio/positions/{p.id}/valuations/",
                {"date": "2026-01-11", "value_eur": 10}, content_type=JSON,
            )
            self.assertEqual(r.status_code, 400)
            self.assertIn("futura", r.json()["error"])
        self.assertFalse(Movement.objects.exists())
        self.assertFalse(Valuation.objects.exists())

    @mock.patch("stocks.market_data.get_closes")
    def test_usd_buy_six_years_ago_gets_a_real_fx_rate(self, get_closes):
        today = date.today()

        def fake(symbols, period="2y", adjusted=True):
            idx = pd.bdate_range(today - timedelta(days=365 * 7), today)
            if period == "5y":
                idx = idx[idx >= pd.Timestamp(today - timedelta(days=365 * 5))]
            return pd.DataFrame({symbols[0]: [1.25] * len(idx)}, index=idx)

        get_closes.side_effect = fake
        p = Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency="USD")
        r = self.client.post(
            f"/api/portfolio/positions/{p.id}/movements/",
            {"date": (today - timedelta(days=365 * 6)).isoformat(), "type": "BUY", "units": 10, "price": 100},
            content_type=JSON,
        )
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["fx_rate"], 1.25)

    def test_manual_position_with_only_a_valuation_is_worth_that_valuation(self):
        p = self.manual()
        Valuation.objects.create(position=p, date=date(2026, 1, 5), value_eur=Decimal("9498"))
        with mock.patch("stocks.portfolio_views._today", return_value=date(2026, 1, 12)):
            body = self.client.get("/api/portfolio/").json()
            detail = self.client.get(f"/api/portfolio/positions/{p.id}/").json()
        row = body["positions"][0]
        self.assertEqual(row["value"], 9498.0)
        self.assertIsNone(row["gain_pct"])
        self.assertIsNone(row["annualized_return"])
        self.assertEqual(body["totals"]["value"], 9498.0)
        self.assertEqual(body["series"]["value"][-1], 9498.0)
        self.assertEqual(detail["series"]["dates"][0], "2026-01-05")

    @mock.patch("stocks.market_data.lookup", return_value={**LOOKUP, "currency": ""})
    def test_create_yahoo_position_without_currency_returns_400(self, _):
        r = self.client.post(
            "/api/portfolio/positions/", {"kind": "EQUITY", "source": "YAHOO", "symbol": "AAPL"}, content_type=JSON,
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn("No se pudo saber la moneda de AAPL", r.json()["error"])
        self.assertFalse(Position.objects.exists())


SPLIT = pd.Series([4.0], index=pd.to_datetime(["2024-06-10"]))


def split_position(currency="USD"):
    p = Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency=currency)
    Movement.objects.create(
        position=p, date=date(2024, 1, 10), type="BUY", units=Decimal("10"),
        price=Decimal("1000"), fx_rate=Decimal("1"), amount_eur=Decimal("10000"),
    )
    return p


def two_closes(symbol, value, fx_symbol, fx):
    idx = pd.bdate_range("2024-01-01", "2024-12-31")
    return pd.DataFrame({symbol: [value] * len(idx), fx_symbol: [fx] * len(idx)}, index=idx)


@mock.patch("stocks.portfolio_views._today", return_value=date(2024, 12, 31))
class PortfolioSplitTests(TestCase):
    @mock.patch("stocks.market_data.get_splits", return_value=SPLIT)
    @mock.patch("stocks.market_data.get_closes")
    def test_split_adjusts_value(self, get_closes, _s, _t):
        get_closes.return_value = two_closes("X", 250.0, "EURUSD=X", 1.0)
        split_position()
        body = self.client.get("/api/portfolio/").json()
        self.assertEqual(body["positions"][0]["value"], 10000.0)

    @mock.patch("stocks.market_data.get_splits", return_value=SPLIT)
    @mock.patch("stocks.market_data.get_closes")
    def test_portfolio_uses_unadjusted_closes(self, get_closes, _s, _t):
        get_closes.return_value = two_closes("X", 250.0, "EURUSD=X", 1.0)
        split_position()
        self.client.get("/api/portfolio/")
        self.assertIs(get_closes.call_args.kwargs.get("adjusted"), False)

    @mock.patch("stocks.market_data.get_splits", return_value=SPLIT)
    @mock.patch("stocks.market_data.get_closes")
    def test_sell_after_split_is_valid(self, get_closes, _s, _t):
        get_closes.return_value = two_closes("X", 250.0, "EURUSD=X", 1.0)
        p = split_position()
        url = f"/api/portfolio/positions/{p.id}/movements/"
        ok = self.client.post(url, {"date": "2024-07-01", "type": "SELL", "units": 40, "price": 250}, content_type=JSON)
        self.assertEqual(ok.status_code, 201, ok.content)
        p2 = split_position()
        url2 = f"/api/portfolio/positions/{p2.id}/movements/"
        bad = self.client.post(url2, {"date": "2024-07-01", "type": "SELL", "units": 41, "price": 250}, content_type=JSON)
        self.assertEqual(bad.status_code, 400)
        self.assertIn("La venta supera las participaciones", bad.json()["error"])

    @mock.patch("stocks.market_data.get_splits", return_value=SPLIT)
    @mock.patch("stocks.market_data.get_closes")
    def test_split_series_constant_across_split(self, get_closes, _s, _t):
        get_closes.return_value = two_closes("X", 250.0, "EURUSD=X", 1.0)
        p = split_position()
        body = self.client.get(f"/api/portfolio/positions/{p.id}/").json()
        series = dict(zip(body["series"]["dates"], body["series"]["value"]))
        self.assertEqual(series["2024-06-07"], 10000.0)
        self.assertEqual(series["2024-06-10"], 10000.0)
        self.assertEqual(series["2024-12-31"], 10000.0)

    @mock.patch("stocks.market_data.get_splits", return_value=pd.Series([1 / 3], index=pd.to_datetime(["2024-06-10"])))
    @mock.patch("stocks.market_data.get_closes")
    def test_sell_after_reverse_split_is_valid(self, get_closes, _s, _t):
        get_closes.return_value = two_closes("X", 250.0, "EURUSD=X", 1.0)
        p = Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency="USD")
        Movement.objects.create(
            position=p, date=date(2024, 1, 10), type="BUY", units=Decimal("30"),
            price=Decimal("10"), fx_rate=Decimal("1"), amount_eur=Decimal("300"),
        )
        url = f"/api/portfolio/positions/{p.id}/movements/"
        r = self.client.post(url, {"date": "2024-07-01", "type": "SELL", "units": 10, "price": 30}, content_type=JSON)
        self.assertEqual(r.status_code, 201, r.content)

    @mock.patch("stocks.market_data.get_splits", return_value=None)
    @mock.patch("stocks.market_data.get_closes")
    def test_splits_failure_marks_price_not_ok(self, get_closes, _s, _t):
        get_closes.return_value = two_closes("X", 250.0, "EURUSD=X", 1.0)
        split_position()
        row = self.client.get("/api/portfolio/").json()["positions"][0]
        self.assertFalse(row["price_ok"])
        self.assertIsNone(row["value"])

    @mock.patch("stocks.market_data.get_splits", return_value=None)
    @mock.patch("stocks.market_data.get_closes")
    def test_movement_when_splits_fail_is_503(self, get_closes, _s, _t):
        get_closes.return_value = two_closes("X", 250.0, "EURUSD=X", 1.0)
        p = split_position()
        url = f"/api/portfolio/positions/{p.id}/movements/"
        r = self.client.post(url, {"date": "2024-07-01", "type": "SELL", "units": 5, "price": 250}, content_type=JSON)
        self.assertEqual(r.status_code, 503)
        self.assertEqual(
            r.json()["error"], "Yahoo Finance no responde; no se pudieron comprobar los splits. Prueba más tarde.",
        )
        self.assertEqual(p.movements.count(), 1)


@mock.patch("stocks.portfolio_views._today", return_value=date(2024, 12, 31))
@mock.patch("stocks.market_data.get_splits", return_value=pd.Series(dtype=float))
class PortfolioSubunitTests(TestCase):
    @mock.patch("stocks.market_data.get_closes")
    def test_subunit_currency_value_in_eur(self, get_closes, _s, _t):
        get_closes.return_value = two_closes("X", 250.0, "EURGBP=X", 0.85)
        p = Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency="GBp")
        Movement.objects.create(
            position=p, date=date(2024, 1, 10), type="BUY", units=Decimal("10"),
            price=Decimal("250"), fx_rate=Decimal("85"), amount_eur=Decimal("29.41"),
        )
        body = self.client.get("/api/portfolio/").json()
        self.assertAlmostEqual(body["positions"][0]["value"], 29.41, places=2)
        requested = [s for call in get_closes.call_args_list for s in call.args[0]]
        self.assertIn("EURGBP=X", requested)
        self.assertNotIn("EURGBp=X", requested)

    @mock.patch("stocks.market_data.get_closes")
    def test_fx_rate_on_subunit(self, get_closes, _s, _t):
        from stocks.portfolio_views import fx_rate_on

        get_closes.return_value = two_closes("X", 250.0, "EURGBP=X", 0.85)
        self.assertEqual(fx_rate_on("GBp", date(2024, 6, 3)), Decimal("85"))


@mock.patch("stocks.portfolio_views._today", return_value=date(2026, 3, 1))
class PortfolioManualGainTests(TestCase):
    def test_summary_gain_skips_manual_without_contributions(self, _t):
        a = Position.objects.create(name="Herencia", kind="FUND", source="MANUAL", currency="EUR")
        Valuation.objects.create(position=a, date=date(2026, 1, 30), value_eur=Decimal("1200"))
        b = Position.objects.create(name="Fondo", kind="FUND", source="MANUAL", currency="EUR")
        Movement.objects.create(position=b, date=date(2026, 1, 5), type="BUY", amount_eur=Decimal("1000"))
        Valuation.objects.create(position=b, date=date(2026, 1, 30), value_eur=Decimal("1100"))
        body = self.client.get("/api/portfolio/").json()
        rows = {r["id"]: r for r in body["positions"]}
        self.assertIsNone(rows[a.id]["gain"])
        self.assertEqual(body["totals"]["value"], 2300.0)
        self.assertEqual(body["totals"]["gain"], 100.0)
        self.assertEqual(body["totals"]["gain_pct"], 0.1)


@mock.patch("stocks.market_data.get_fundamentals", return_value={})
@mock.patch("stocks.market_data.get_closes")
class TradesAdjustedTests(NoSplitsMixin, TestCase):
    def test_trades_use_nominal_closes(self, get_closes, _f):
        get_closes.return_value = two_closes("X", 250.0, "EURUSD=X", 1.0)
        split_position()
        r = self.client.get("/api/trades/")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(get_closes.called)
        self.assertIs(get_closes.call_args.kwargs.get("adjusted"), False)


@mock.patch("stocks.classification_store.ensure")
class PortfolioBreakdownApiTests(NoSplitsMixin, TestCase):
    def setUp(self):
        super().setUp()
        from stocks.models import Classification

        self.manual = Position.objects.create(name="Fondo", kind="FUND", source="MANUAL", currency="EUR")
        Movement.objects.create(position=self.manual, date=date(2026, 1, 5), type="BUY", amount_eur=Decimal("1000"))
        Valuation.objects.create(position=self.manual, date=date(2026, 1, 30), value_eur=Decimal("1100"))
        self.yahoo = Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency="EUR")
        Movement.objects.create(
            position=self.yahoo, date=date(2026, 1, 12), type="BUY", units=Decimal("10"),
            price=Decimal("100"), fx_rate=Decimal("1"), amount_eur=Decimal("1000"),
        )
        Classification.objects.create(
            key="X", kind="EQUITY", sector="Technology", sector_key="technology",
            industry="Software", industry_key="software",
        )

    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 120.0))
    def test_breakdown_returns_tree(self, _, ensure):
        r = self.client.get("/api/portfolio/breakdown/")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["total"], 2300.0)
        self.assertFalse(body["pending"])
        self.assertEqual([n["name"] for n in body["nodes"]], ["Renta variable", "Sin clasificar"])
        sin = body["nodes"][1]
        self.assertEqual(sin["value"], 1100.0)
        self.assertEqual(sin["children"][0]["name"], "Fondos")

    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 120.0))
    def test_manual_position_key_is_position_id(self, _, ensure):
        self.client.get("/api/portfolio/breakdown/")
        keys = ensure.call_args.args[0]
        self.assertEqual(set(keys), {"X", f"position:{self.manual.id}"})

    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 120.0))
    def test_las_cerradas_no_entran_en_el_reparto(self, _, ensure):
        cerrada = Position.objects.create(name="Vendida", kind="EQUITY", source="YAHOO", symbol="Z", currency="EUR")
        buy_sell(cerrada, 10, 10)
        body = self.client.get("/api/portfolio/breakdown/").json()
        self.assertEqual(body["total"], 2300.0)
        ids = []

        def walk(nodes):
            for n in nodes:
                ids.extend(p["id"] for p in n["positions"])
                walk(n["children"])

        walk(body["nodes"])
        self.assertIn(self.yahoo.id, ids)
        self.assertNotIn(cerrada.id, ids)
        self.assertNotIn("Z", ensure.call_args.args[0])


def buy_sell(p, bought, sold, buy_day=date(2026, 1, 12), sell_day=date(2026, 1, 20)):
    Movement.objects.create(
        position=p, date=buy_day, type="BUY", units=Decimal(bought), price=Decimal("100"),
        fx_rate=Decimal("1"), amount_eur=Decimal(bought) * 100,
    )
    Movement.objects.create(
        position=p, date=sell_day, type="SELL", units=Decimal(sold), price=Decimal("110"),
        fx_rate=Decimal("1"), amount_eur=Decimal(sold) * 110,
    )


@mock.patch("stocks.portfolio_views._today", return_value=date(2026, 2, 27))
class ClosedPositionTests(NoSplitsMixin, TestCase):
    def yahoo(self):
        return Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency="EUR")

    def manual(self):
        return Position.objects.create(name="Fondo", kind="FUND", source="MANUAL", currency="EUR")

    def row(self, p):
        body = self.client.get("/api/portfolio/").json()
        return next(r for r in body["positions"] if r["id"] == p.id)

    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 120.0))
    def test_yahoo_vendida_entera_sale_cerrada(self, _, _t):
        p = self.yahoo()
        buy_sell(p, 10, 10)
        self.assertIs(self.row(p)["closed"], True)

    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 120.0))
    def test_yahoo_con_media_venta_no_sale_cerrada(self, _, _t):
        p = self.yahoo()
        buy_sell(p, 10, 5)
        self.assertIs(self.row(p)["closed"], False)

    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 120.0))
    @mock.patch("stocks.market_data.get_splits", return_value=pd.Series([2.0], index=pd.to_datetime(["2026-01-15"])))
    def test_yahoo_vendida_entera_con_split_sale_cerrada(self, _s, _c, _t):
        p = self.yahoo()
        buy_sell(p, 10, 20, buy_day=date(2026, 1, 5))
        self.assertIs(self.row(p)["closed"], True)

    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 120.0))
    @mock.patch("stocks.market_data.get_splits", return_value=None)
    def test_sin_splits_de_yahoo_no_sale_cerrada(self, _s, _c, _t):
        p = self.yahoo()
        buy_sell(p, 10, 20, buy_day=date(2026, 1, 5))
        row = self.row(p)
        self.assertIs(row["closed"], False)
        self.assertFalse(row["price_ok"])

    def test_a_mano_con_ultimo_valor_cero_sale_cerrada(self, _t):
        p = self.manual()
        Movement.objects.create(position=p, date=date(2026, 1, 5), type="BUY", amount_eur=Decimal("1000"))
        Valuation.objects.create(position=p, date=date(2026, 1, 20), value_eur=Decimal("1000"))
        last = Valuation.objects.create(position=p, date=date(2026, 2, 10), value_eur=Decimal("0"))
        self.assertIs(self.row(p)["closed"], True)
        last.value_eur = Decimal("500")
        last.save()
        self.assertIs(self.row(p)["closed"], False)
        last.value_eur = Decimal("0")
        last.save()
        Movement.objects.create(position=p, date=date(2026, 2, 20), type="BUY", amount_eur=Decimal("300"))
        self.assertIs(self.row(p)["closed"], False)

    def test_posicion_nueva_no_sale_cerrada(self, _t):
        p = self.manual()
        self.assertIs(self.row(p)["closed"], False)
        r = self.client.post(
            "/api/portfolio/positions/", {"name": "Nueva", "kind": "FUND", "source": "MANUAL"}, content_type=JSON,
        )
        self.assertEqual(r.status_code, 201)
        self.assertIs(r.json()["closed"], False)


@mock.patch("stocks.portfolio_views._today", return_value=date(2026, 2, 27))
class PortfolioDividendApiTests(NoSplitsMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.p = Position.objects.create(name="X", kind="EQUITY", source="YAHOO", symbol="X", currency="EUR")
        Movement.objects.create(
            position=self.p, date=date(2026, 1, 12), type="BUY", units=Decimal("10"),
            price=Decimal("100"), fx_rate=Decimal("1"), amount_eur=Decimal("1000"),
        )
        self.div = Dividend.objects.create(position=self.p, date=date(2026, 2, 3), amount_eur=Decimal("40"))

    @mock.patch("stocks.market_data.get_fundamentals", return_value={})
    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 110.0))
    def test_detalle_lleva_dividendos(self, _c, _f, _t):
        body = self.client.get(f"/api/portfolio/positions/{self.p.id}/").json()
        self.assertEqual(body["value"], 1100.0)
        self.assertEqual(body["invested"], 1000.0)
        self.assertEqual(body["contributed"], 1000.0)
        self.assertEqual(body["gain"], 140.0)
        self.assertEqual(body["gain_pct"], 0.14)
        self.assertEqual(body["dividends_total"], 40.0)
        self.assertEqual(body["dividends"], [{"id": self.div.id, "date": "2026-02-03", "amount_eur": 40.0}])

    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 110.0))
    def test_resumen_lleva_dividendos_en_totales_y_filas(self, _c, _t):
        body = self.client.get("/api/portfolio/").json()
        self.assertEqual(body["totals"]["dividends"], 40.0)
        self.assertEqual(body["totals"]["gain"], 140.0)
        self.assertEqual(body["positions"][0]["dividends_total"], 40.0)

    @mock.patch("stocks.market_data.get_closes", return_value=closes("X", 120.0))
    def test_cerrada_con_dividendos(self, _c, _t):
        q = Position.objects.create(name="V", kind="EQUITY", source="YAHOO", symbol="X", currency="EUR")
        buy_sell(q, 10, 10)
        Dividend.objects.create(position=q, date=date(2026, 1, 15), amount_eur=Decimal("7"))
        body = self.client.get("/api/portfolio/").json()
        row = next(r for r in body["positions"] if r["id"] == q.id)
        self.assertIs(row["closed"], True)
        self.assertEqual(row["gain"], 1100.0 - 1000.0 + 7.0)
        self.assertEqual(row["dividends_total"], 7.0)

    @mock.patch("stocks.market_data.get_closes", return_value=pd.DataFrame())
    def test_sin_precios_lleva_dividends_total(self, _c, _t):
        body = self.client.get("/api/portfolio/").json()
        row = body["positions"][0]
        self.assertIsNone(row["gain"])
        self.assertEqual(row["dividends_total"], 40.0)
        self.assertEqual(body["totals"]["gain"], 0.0)
        self.assertEqual(body["totals"]["dividends"], 0.0)
