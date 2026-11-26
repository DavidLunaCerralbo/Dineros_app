from datetime import date
from decimal import Decimal
from unittest import mock

import pandas as pd
from django.test import TestCase

from stocks.models import Dividend, Movement, Position, Valuation

TODAY = date(2026, 11, 4)
TRIP_KEYS = {
    "position_id", "name", "symbol", "currency", "status", "sell_id", "units", "entry", "exit",
    "days", "cost_eur", "proceeds_eur", "gain_eur", "gain_pct", "annualized",
}
SIDE_KEYS = {"date", "price", "dist_ma200", "from_high", "pe"}


def frame(**cols):
    idx = pd.bdate_range("2025-01-01", "2026-11-04")
    return pd.DataFrame({k: v(len(idx)) if callable(v) else [v] * len(idx) for k, v in cols.items()}, index=idx)


def ramp(start, step=0.1):
    return lambda n: [start + step * i for i in range(n)]


def position(name="X", symbol="X", currency="EUR", source="YAHOO"):
    return Position.objects.create(name=name, kind="EQUITY", source=source, symbol=symbol, currency=currency)


def move(p, day, kind, units, price, amount, fx=None, pe=None):
    return Movement.objects.create(
        position=p, date=day, type=kind, units=units, price=price, fx_rate=fx,
        amount_eur=Decimal(str(amount)), pe=None if pe is None else Decimal(str(pe)),
    )


@mock.patch("stocks.portfolio_views._today", return_value=TODAY)
@mock.patch("stocks.market_data.get_fundamentals", return_value={"X": {"pe": 18.5}})
@mock.patch("stocks.market_data.get_closes")
class TradesApiTests(TestCase):
    def setUp(self):
        super().setUp()
        patcher = mock.patch("stocks.market_data.get_splits", return_value=pd.Series(dtype=float))
        patcher.start()
        self.addCleanup(patcher.stop)

    def get(self):
        return self.client.get("/api/trades/")

    def test_viaje_con_importe_real(self, get_closes, _f, _t):
        get_closes.return_value = frame(X=ramp(10), **{"EURUSD=X": 1.0812})
        p = position(currency="USD")
        r = self.client.post(
            f"/api/portfolio/positions/{p.id}/movements/",
            {"date": "2026-03-02", "type": "BUY", "units": "10", "price": "180.5", "amount_eur": "1700"},
            content_type="application/json",
        )
        self.assertEqual(r.status_code, 201, r.content)
        r = self.client.post(
            f"/api/portfolio/positions/{p.id}/movements/",
            {"date": "2026-06-01", "type": "SELL", "units": "10", "price": "190"},
            content_type="application/json",
        )
        self.assertEqual(r.status_code, 201, r.content)
        closed = [t for t in self.get().json()["trips"] if t["status"] == "closed"]
        self.assertEqual(len(closed), 1)
        self.assertEqual(closed[0]["cost_eur"], 1700.0)

    def test_resumen_lleva_dividends_eur(self, get_closes, _f, _t):
        get_closes.return_value = frame(X=ramp(10))
        p = position()
        move(p, date(2026, 3, 2), "BUY", 10, 12, 120)
        move(p, date(2026, 6, 1), "SELL", 10, 15, 150)
        Dividend.objects.create(position=p, date=date(2026, 4, 1), amount_eur=Decimal("40"))
        Dividend.objects.create(position=p, date=date(2026, 5, 1), amount_eur=Decimal("2.5"))
        manual = position(name="M", symbol="", source="MANUAL")
        Dividend.objects.create(position=manual, date=date(2026, 4, 1), amount_eur=Decimal("99"))
        sin_mov = position(name="S", symbol="S")
        Dividend.objects.create(position=sin_mov, date=date(2026, 4, 1), amount_eur=Decimal("77"))
        self.assertEqual(self.get().json()["summary"]["dividends_eur"], 42.5)

    def test_trades_shape_closed_and_open(self, get_closes, _f, _t):
        get_closes.return_value = frame(X=ramp(10))
        p = position()
        move(p, date(2026, 3, 2), "BUY", 10, 12, 120, pe=14.1)
        move(p, date(2026, 6, 1), "SELL", 4, 15, 60, pe=17.0)
        r = self.get()
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(set(body), {"trips", "summary", "patterns", "excluded", "price_errors"})
        closed = [t for t in body["trips"] if t["status"] == "closed"]
        opened = [t for t in body["trips"] if t["status"] == "open"]
        self.assertEqual((len(closed), len(opened)), (1, 1))
        for t in body["trips"]:
            self.assertEqual(set(t), TRIP_KEYS)
            self.assertEqual(set(t["entry"]), SIDE_KEYS)
            self.assertEqual(set(t["exit"]), SIDE_KEYS)
            self.assertEqual(t["position_id"], p.id)
        c, o = closed[0], opened[0]
        self.assertEqual(c["units"], 4.0)
        self.assertEqual(c["entry"]["date"], "2026-03-02")
        self.assertEqual(c["exit"]["date"], "2026-06-01")
        self.assertEqual(c["entry"]["pe"], 14.1)
        self.assertEqual(c["exit"]["pe"], 17.0)
        self.assertEqual(c["cost_eur"], 48.0)
        self.assertEqual(c["proceeds_eur"], 60.0)
        self.assertEqual(c["gain_eur"], 12.0)
        self.assertEqual(c["gain_pct"], 0.25)
        self.assertIsNotNone(c["entry"]["dist_ma200"])
        self.assertIsNotNone(c["exit"]["from_high"])
        self.assertIsNone(o["sell_id"])
        self.assertEqual(o["units"], 6.0)
        self.assertEqual(o["exit"]["date"], "2026-11-04")
        self.assertEqual(o["exit"]["pe"], 18.5)
        self.assertEqual(body["summary"]["closed"], 1)
        self.assertEqual(body["summary"]["open"], 1)
        self.assertEqual(body["excluded"], [])
        self.assertEqual(body["price_errors"], [])

    def test_manual_positions_are_excluded(self, get_closes, _f, _t):
        p = position(name="Cartera Mixta", symbol="", source="MANUAL")
        move(p, date(2026, 3, 2), "BUY", None, None, 500)
        r = self.get()
        body = r.json()
        self.assertEqual(body["trips"], [])
        self.assertEqual(body["excluded"], ["Cartera Mixta"])
        get_closes.assert_not_called()

    def test_manual_position_with_only_valuations_is_listed(self, get_closes, _f, _t):
        p = position(name="Fondo a mano", symbol="", source="MANUAL")
        Valuation.objects.create(position=p, date=date(2026, 3, 2), value_eur=Decimal("500"))
        body = self.get().json()
        self.assertEqual(body["excluded"], ["Fondo a mano"])

    def test_summary_has_comparable(self, get_closes, _f, _t):
        body = self.get().json()
        self.assertIn("comparable", body["summary"])
        self.assertIsInstance(body["summary"]["comparable"], bool)

    def test_trades_survive_yahoo_failure(self, get_closes, _f, _t):
        get_closes.side_effect = Exception("yahoo")
        p = position()
        move(p, date(2026, 3, 2), "BUY", 10, 12, 120)
        move(p, date(2026, 6, 1), "SELL", 10, 15, 150)
        r = self.get()
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(len(body["trips"]), 1)
        t = body["trips"][0]
        self.assertEqual(t["status"], "closed")
        self.assertIsNone(t["entry"]["dist_ma200"])
        self.assertIsNone(t["exit"]["from_high"])
        self.assertEqual(body["summary"]["open"], 0)
        self.assertEqual(body["price_errors"], ["X"])

    def test_trips_gain_matches_portfolio_gain(self, get_closes, _f, _t):
        get_closes.return_value = frame(U=ramp(100, 0.5), **{"EURUSD=X": ramp(1.05, 0.0005)})
        p = position(name="U", symbol="U", currency="USD")
        move(p, date(2026, 2, 2), "BUY", 10, 101, "950.12", fx=1.0632)
        move(p, date(2026, 3, 2), "BUY", 5, 105, "480.31", fx=1.0925)
        move(p, date(2026, 5, 4), "SELL", 12, 120, "1300.77", fx=1.1070)
        trips = self.get().json()["trips"]
        self.assertEqual({t["position_id"] for t in trips}, {p.id})
        total = sum(t["gain_eur"] for t in trips)
        detail = self.client.get(f"/api/portfolio/positions/{p.id}/").json()
        self.assertAlmostEqual(total, detail["gain"], delta=0.02)

    def test_single_download_for_all_positions(self, get_closes, _f, _t):
        get_closes.return_value = frame(X=ramp(10), Y=ramp(20))
        a = position()
        b = position(name="Y", symbol="Y")
        move(a, date(2026, 3, 2), "BUY", 1, 12, 12)
        move(b, date(2026, 3, 2), "BUY", 1, 22, 22)
        r = self.get()
        self.assertEqual(r.status_code, 200)
        self.assertEqual(get_closes.call_count, 1)
        self.assertEqual(len(r.json()["trips"]), 2)

    def test_trips_order_open_first(self, get_closes, _f, _t):
        get_closes.return_value = frame(X=ramp(10))
        p = position()
        move(p, date(2026, 2, 2), "BUY", 10, 11, 110)
        move(p, date(2026, 4, 1), "SELL", 2, 12, 24)
        move(p, date(2026, 6, 1), "SELL", 2, 13, 26)
        trips = self.get().json()["trips"]
        self.assertEqual([t["status"] for t in trips], ["open", "closed", "closed"])
        self.assertEqual([t["exit"]["date"] for t in trips[1:]], ["2026-06-01", "2026-04-01"])

    def test_empty(self, get_closes, _f, _t):
        r = self.get()
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["trips"], [])
        self.assertEqual(body["patterns"], [])
        self.assertEqual(body["summary"]["closed"], 0)
        self.assertIsNone(body["summary"]["win_rate"])

    def test_patterns_include_dist_ma200(self, get_closes, _f, _t):
        # sube 350 sesiones y luego cae: las entradas altas están sobre la MM200, las de la caída debajo
        def price(n):
            return [100 + i if i < 350 else 450 - 1.5 * (i - 350) for i in range(n)]
        get_closes.return_value = frame(X=price)
        idx = pd.bdate_range("2025-01-01", "2026-11-04")
        p = position()
        for row in (260, 270, 280, 400, 410, 420):
            move(p, idx[row].date(), "BUY", 1, 100, 100)
        for n, row in enumerate(range(430, 436)):
            move(p, idx[row].date(), "SELL", 1, 100, 105 if n < 3 else 130)
        body = self.get().json()
        self.assertEqual(body["summary"]["closed"], 6)
        dims = {x["dimension"]: x for x in body["patterns"]}
        self.assertIn("dist_ma200", dims)
        self.assertEqual(dims["dist_ma200"]["better"], "below")

    def test_open_trip_bought_after_last_close(self, get_closes, _f, _t):
        get_closes.return_value = frame(X=ramp(10))
        p = position()
        move(p, date(2026, 11, 5), "BUY", 2, 12, 24)
        t = self.get().json()["trips"][0]
        self.assertEqual(t["status"], "open")
        self.assertGreaterEqual(t["days"], 0)
        self.assertGreaterEqual(t["exit"]["date"], t["entry"]["date"])

    def test_non_finite_pe_does_not_break(self, get_closes, _f, _t):
        get_closes.return_value = frame(X=ramp(10))
        p = position()
        move(p, date(2026, 3, 2), "BUY", 10, 12, 120)
        move(p, date(2026, 6, 1), "SELL", 4, 15, 60)
        for bad in ("Infinity", float("nan"), float("inf")):
            _f.return_value = {"X": {"pe": bad}}
            r = self.get()
            self.assertEqual(r.status_code, 200, bad)
            opened = [t for t in r.json()["trips"] if t["status"] == "open"]
            self.assertIsNone(opened[0]["exit"]["pe"])


def split_frame():
    idx = pd.bdate_range("2024-01-01", "2026-11-04")
    return pd.DataFrame({"X": [250.0] * len(idx), "EURUSD=X": [1.0] * len(idx)}, index=idx)


@mock.patch("stocks.portfolio_views._today", return_value=TODAY)
@mock.patch("stocks.market_data.get_fundamentals", return_value={"X": {"pe": 18.5}})
@mock.patch("stocks.market_data.get_closes")
class TradesSplitTests(TestCase):
    def setup_position(self):
        p = position(currency="USD")
        move(p, date(2024, 1, 10), "BUY", 10, 1000, 10000, fx=1)
        move(p, date(2024, 7, 1), "SELL", 40, 250, 10000, fx=1)

    @mock.patch("stocks.market_data.get_splits", return_value=pd.Series([4.0], index=pd.to_datetime(["2024-06-10"])))
    def test_trades_sell_after_split_closes_trip(self, _sp, get_closes, _f, _t):
        get_closes.return_value = split_frame()
        self.setup_position()
        body = self.client.get("/api/trades/").json()
        closed = [t for t in body["trips"] if t["status"] == "closed"]
        self.assertEqual(len(closed), 1)
        self.assertAlmostEqual(closed[0]["gain_pct"], 0.0, places=3)
        self.assertEqual([t for t in body["trips"] if t["status"] == "open"], [])

    @mock.patch("stocks.market_data.get_splits", return_value=None)
    def test_trades_splits_failure_goes_to_price_errors(self, _sp, get_closes, _f, _t):
        get_closes.return_value = split_frame()
        self.setup_position()
        body = self.client.get("/api/trades/").json()
        self.assertEqual(body["price_errors"], ["X"])


@mock.patch("stocks.portfolio_views._today", return_value=TODAY)
@mock.patch("stocks.market_data.get_fundamentals", return_value={"X": {"pe": 18.5}})
@mock.patch("stocks.market_data.get_splits", return_value=pd.Series(dtype=float))
@mock.patch("stocks.market_data.get_closes")
class TradesNominalTests(TestCase):
    def test_al_comprar_con_cierres_nominales(self, get_closes, _sp, _f, _t):
        idx = pd.bdate_range("2025-01-01", "2026-11-04")
        nominal = pd.DataFrame({"X": [100.0] * len(idx)}, index=idx)
        # con otra base, el máximo previo a la compra sería otro
        ajustada = pd.DataFrame({"X": [50.0 + 0.1 * i for i in range(len(idx))]}, index=idx)
        get_closes.side_effect = lambda symbols, period="2y", adjusted=True: ajustada if adjusted else nominal
        p = position()
        move(p, date(2026, 6, 1), "BUY", 10, 100, 1000)
        body = self.client.get("/api/trades/").json()
        self.assertIs(get_closes.call_args.kwargs.get("adjusted"), False)
        self.assertAlmostEqual(body["trips"][0]["entry"]["from_high"], 0.0)
