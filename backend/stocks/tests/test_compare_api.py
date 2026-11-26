from datetime import timedelta
from unittest import mock

import numpy as np
import pandas as pd
from django.test import TestCase
from django.utils import timezone

from stocks import classification_store, compare_runner, price_store
from stocks.models import Classification, Fund, PriceSeries

IDX = pd.bdate_range(end=pd.Timestamp.today().normalize(), periods=800)
INDUSTRY = "utilities-regulated-electric"

UNIVERSES = {
    "ibex35": [
        {"symbol": "IBE.MC", "name": "Iberdrola", "sector": "x"},
        {"symbol": "ELE.MC", "name": "Endesa", "sector": "x"},
        {"symbol": "ENG.MC", "name": "Enagas", "sector": "x"},
        {"symbol": "SAN.MC", "name": "Santander", "sector": "x"},
    ],
    "sp500": [{"symbol": "AAPL", "name": "Apple", "sector": "x"}],
}


def closes(final, start=0):
    s = pd.Series(np.linspace(100, final, len(IDX)), index=IDX)
    return s.iloc[start:]


def store(symbol, series):
    price_store.save(symbol, pd.DataFrame({"Close": series}), timezone.now())


def classify(key, kind="EQUITY", industry_key="", industry="", sector_key="", **extra):
    Classification.objects.create(
        key=key, kind=kind, industry_key=industry_key, industry=industry, sector_key=sector_key, **extra
    )


def direct_spawn(target, *args):
    target(*args)


class CompareApiTests(TestCase):
    def setUp(self):
        Fund.objects.all().delete()
        price_store.clear_cache()
        compare_runner.reset()
        mock.patch("stocks.universes.constituents", side_effect=lambda u: UNIVERSES[u]).start()
        mock.patch("stocks.compare_runner._spawn", side_effect=direct_spawn).start()
        self.addCleanup(mock.patch.stopall)
        self.addCleanup(compare_runner.reset)

    def test_stored_closes_son_ajustados(self):
        df = pd.DataFrame({"Close": closes(100), "Adj Close": closes(100) * 0.9, "Volume": 1.0})
        price_store.save("AAPL", df, timezone.now())
        got = compare_runner.stored_closes(["AAPL"])["AAPL"]
        pd.testing.assert_series_equal(got, df["Adj Close"].rename("Close"), check_names=False, check_index_type=False, check_freq=False)

    def get(self, items, **params):
        params = {"items": items, "universe": "ibex35", "range": "3a", **params}
        return self.client.get("/api/compare/", params)

    def electric_world(self):
        for sym, final in (("IBE.MC", 130), ("ELE.MC", 110), ("ENG.MC", 150), ("SAN.MC", 120)):
            store(sym, closes(final))
        store("^IBEX", closes(115))
        for sym in ("IBE.MC", "ELE.MC", "ENG.MC"):
            classify(sym, industry_key=INDUSTRY, industry="Utilities - Regulated Electric")
        classify("SAN.MC", industry_key="banks-regional", industry="Banks - Regional")
        classify("^IBEX", kind="INDEX")

    def test_stock_group_and_index(self):
        self.electric_world()
        r = self.get(f"s:IBE.MC,industry:{INDUSTRY},s:^IBEX")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["range"], "3a")
        self.assertEqual(body["universe"], "ibex35")
        self.assertEqual([i["id"] for i in body["items"]], ["s:IBE.MC", f"industry:{INDUSTRY}", "s:^IBEX"])
        stock, group, index = body["items"]
        self.assertEqual(stock["kind"], "EQUITY")
        self.assertEqual(stock["name"], "Iberdrola")
        self.assertEqual(len(stock["values"]), len(body["dates"]))
        self.assertEqual(stock["rank"], {"better_than": 1, "of": 2, "industry": "Servicios públicos - Electricidad regulada"})
        self.assertIsNone(stock["band"])
        self.assertEqual(group["kind"], "INDUSTRY")
        self.assertEqual(group["name"], "Servicios públicos - Electricidad regulada")
        self.assertEqual((group["members_in"], group["members_total"]), (3, 3))
        self.assertEqual(len(group["band"]["p25"]), len(body["dates"]))
        self.assertEqual(len(group["band"]["p75"]), len(body["dates"]))
        self.assertLessEqual(group["p25_total"], group["p75_total"])
        self.assertIsNone(group["rank"])
        self.assertEqual(index["kind"], "INDEX")
        self.assertIsNone(index["rank"])
        self.assertIsNone(index["band"])
        self.assertIsNone(index["members_in"])
        self.assertEqual(body["missing"], [])
        for k in ("total_return", "annualized", "volatility", "max_drawdown"):
            self.assertIn(k, stock["figures"])

    def test_ter_manual_and_yahoo(self):
        store("FND", closes(120))
        store("ETFX", closes(110))
        Fund.objects.create(symbol="FND", name="Fondo", group="G", ter="0.350", currency="EUR")
        classify("ETFX", kind="ETF", expense_ratio=0.07)
        body = self.get("s:FND,s:ETFX").json()
        fund, etf = body["items"]
        self.assertEqual(fund["kind"], "FUND")
        self.assertEqual(fund["name"], "Fondo")
        self.assertEqual(fund["currency"], "EUR")
        self.assertAlmostEqual(fund["ter"], 0.35)
        self.assertAlmostEqual(etf["ter"], 0.07)

    def test_equivalent_to_funds_compare(self):
        a = Fund.objects.create(symbol="A", name="Fondo A", group="G", currency="EUR")
        b = Fund.objects.create(symbol="B", name="Fondo B", group="G", currency="EUR")
        sa, sb = closes(120), closes(110, start=300)
        store("A", sa)
        store("B", sb)
        mine = self.get("s:A,s:B").json()
        theirs_frame = pd.DataFrame({"A": sa, "B": sb})
        with mock.patch("stocks.market_data.get_closes", return_value=theirs_frame):
            theirs = self.client.get(f"/api/funds/compare/?ids={a.id},{b.id}&range=3a").json()
        self.assertEqual(mine["start"], theirs["start"])
        self.assertEqual(mine["clipped_by"], "Fondo B")
        self.assertEqual(mine["clipped_by"], theirs["clipped_by"])
        for item, total in zip(mine["items"], theirs["totals"]):
            self.assertAlmostEqual(item["figures"]["total_return"], total["total_return"], places=6)

    def test_missing_prices_202_then_200(self):
        store("A", closes(120))
        Fund.objects.create(symbol="A", name="Fondo A", group="G")
        frames = {"B": pd.DataFrame({"Close": closes(110)})}
        with mock.patch("stocks.price_store._download_chunk", return_value=frames) as dl:
            first = self.get("s:A,s:B")
            self.assertEqual(first.status_code, 202)
            self.assertEqual(first.json()["loading"]["total"], 1)
            dl.assert_called_once_with(["B"])
            second = self.get("s:A,s:B")
        self.assertEqual(second.status_code, 200)
        self.assertEqual([i["id"] for i in second.json()["items"]], ["s:A", "s:B"])

    def test_symbol_without_data_goes_to_missing(self):
        store("A", closes(120))
        with mock.patch("stocks.price_store._download_chunk", return_value={}) as dl:
            self.assertEqual(self.get("s:A,s:ZZZ").status_code, 202)
            second = self.get("s:A,s:ZZZ")
            self.assertEqual(dl.call_count, 1)
        self.assertEqual(second.status_code, 200)
        body = second.json()
        self.assertEqual(body["missing"], ["s:ZZZ"])
        self.assertEqual([i["id"] for i in body["items"]], ["s:A"])

    def test_nothing_with_data_is_422(self):
        with mock.patch("stocks.price_store._download_chunk", return_value={}):
            self.get("s:ZZZ")
            r = self.get("s:ZZZ")
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json()["error"], "No hay datos para comparar.")

    def test_bad_requests_400(self):
        r = self.get(",".join(f"s:S{i}" for i in range(7)))
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["error"], "Puedes comparar hasta 6 elementos.")
        for query in (
            self.get("x:FOO"),
            self.get("s:A", universe="nasdaq"),
            self.get("s:A", range="2a"),
            self.get("s:A,s:A"),
            self.get(""),
        ):
            self.assertEqual(query.status_code, 400)
            self.assertIn("error", query.json())

    def test_group_members_sorted(self):
        self.electric_world()
        r = self.client.get(
            "/api/compare/group/", {"item": f"industry:{INDUSTRY}", "universe": "ibex35", "range": "3a"}
        )
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["name"], "Servicios públicos - Electricidad regulada")
        self.assertIn("start", body)
        self.assertEqual([m["symbol"] for m in body["members"]], ["ENG.MC", "IBE.MC", "ELE.MC"])
        self.assertEqual(body["members"][0]["name"], "Enagas")
        self.assertTrue(all(m["in_group"] for m in body["members"]))
        totals = [m["total_return"] for m in body["members"]]
        self.assertEqual(totals, sorted(totals, reverse=True))

    def test_group_bad_item_400(self):
        r = self.client.get("/api/compare/group/", {"item": "s:IBE.MC", "universe": "ibex35"})
        self.assertEqual(r.status_code, 400)

    def age(self, symbol):
        PriceSeries.objects.filter(symbol=symbol).update(updated_at=timezone.now() - timedelta(days=2))

    def test_symbols_stale_vacio_con_todo_al_dia(self):
        store("A", closes(120))
        store("B", closes(110))
        body = self.get("s:A,s:B").json()
        self.assertEqual(body["symbols_stale"], [])

    def test_symbols_stale_lleva_la_serie_vieja(self):
        store("A", closes(120))
        store("AAPL", closes(130))
        self.age("AAPL")
        with mock.patch("stocks.price_store._download_chunk", return_value=None):
            self.assertEqual(self.get("s:A,s:AAPL").status_code, 202)
            r = self.get("s:A,s:AAPL")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["symbols_stale"], ["AAPL"])

    def test_symbols_stale_incluye_miembros_del_grupo(self):
        self.electric_world()
        self.age("ENG.MC")
        with mock.patch("stocks.price_store._download_chunk", return_value=None):
            self.assertEqual(self.get(f"industry:{INDUSTRY}").status_code, 202)
            r = self.get(f"industry:{INDUSTRY}")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["symbols_stale"], ["ENG.MC"])

    def test_sin_serie_no_es_vieja(self):
        store("A", closes(120))
        with mock.patch("stocks.price_store._download_chunk", return_value=None):
            self.assertEqual(self.get("s:A,s:AAPL").status_code, 202)
            r = self.get("s:A,s:AAPL")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["unavailable"], ["s:AAPL"])
        self.assertEqual(body["symbols_stale"], [])

    def test_symbols_stale_no_se_guarda_con_la_comparacion(self):
        store("A", closes(120))
        store("AAPL", closes(130))
        self.age("AAPL")
        with mock.patch("stocks.price_store._download_chunk", return_value=None):
            self.assertEqual(self.get("s:A,s:AAPL").status_code, 202)
            r = self.get("s:A,s:AAPL")
            self.assertEqual(r.json()["symbols_stale"], ["AAPL"])
            self.assertEqual(len(compare_runner._RESULTS), 0)
            PriceSeries.objects.filter(symbol="AAPL").update(updated_at=timezone.now())
            again = self.get("s:A,s:AAPL")
        self.assertEqual(again.status_code, 200)
        self.assertEqual(again.json()["symbols_stale"], [])
        self.assertEqual(len(compare_runner._RESULTS), 1)

    def test_guardada_con_serie_que_envejece_se_recalcula(self):
        store("A", closes(120))
        store("B", closes(110))
        with mock.patch("stocks.price_store._download_chunk", return_value=None):
            first = self.get("s:A,s:B")
            self.assertEqual(first.status_code, 200)
            self.assertEqual(len(compare_runner._RESULTS), 1)
            self.age("B")
            r = self.get("s:A,s:B")
        self.assertEqual(r.status_code, 202)

    def test_group_lleva_symbols_stale(self):
        self.electric_world()
        self.age("ENG.MC")
        params = {"item": f"industry:{INDUSTRY}", "universe": "ibex35", "range": "3a"}
        with mock.patch("stocks.price_store._download_chunk", return_value=None):
            self.assertEqual(self.client.get("/api/compare/group/", params).status_code, 202)
            r = self.client.get("/api/compare/group/", params)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["symbols_stale"], ["ENG.MC"])

    def test_companeros_del_ranking_no_cuentan(self):
        self.electric_world()
        self.age("ELE.MC")
        with mock.patch("stocks.price_store._download_chunk", return_value=None):
            self.assertEqual(self.get("s:IBE.MC").status_code, 202)
            r = self.get("s:IBE.MC")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["symbols_stale"], [])


def reset_classification_queue():
    with classification_store._lock:
        classification_store._queue.clear()
        classification_store._inflight.clear()
        classification_store._failed.clear()
        classification_store._worker_running = False


class CompareResilienceTests(TestCase):
    """F-I1, F-I2, CR-1, CR-2, CR-3: lo viejo o pasajero no bloquea ni se pierde."""

    def setUp(self):
        Fund.objects.all().delete()
        price_store.clear_cache()
        compare_runner.reset()
        reset_classification_queue()
        mock.patch("stocks.universes.constituents", side_effect=lambda u: UNIVERSES[u]).start()
        mock.patch("stocks.compare_runner._spawn", side_effect=direct_spawn).start()
        self.addCleanup(mock.patch.stopall)
        self.addCleanup(compare_runner.reset)
        self.addCleanup(reset_classification_queue)

    def get(self, items, **params):
        params = {"items": items, "universe": "ibex35", "range": "3a", **params}
        return self.client.get("/api/compare/", params)

    def electric_world(self):
        for sym, final in (("IBE.MC", 130), ("ELE.MC", 110), ("ENG.MC", 150), ("SAN.MC", 120)):
            store(sym, closes(final))
        for sym in ("IBE.MC", "ELE.MC", "ENG.MC"):
            classify(sym, industry_key=INDUSTRY, industry="Utilities - Regulated Electric")
        classify("SAN.MC", industry_key="banks-regional", industry="Banks - Regional")

    def age_classifications(self):
        Classification.objects.update(fetched_at=timezone.now() - timedelta(days=40))

    def test_old_classification_does_not_block_stock(self):
        self.electric_world()
        self.age_classifications()
        with mock.patch("stocks.classification_store._spawn"):
            self.assertEqual(self.get("s:IBE.MC").status_code, 200)

    def test_old_classification_does_not_block_group(self):
        self.electric_world()
        self.age_classifications()
        with mock.patch("stocks.classification_store._spawn"):
            self.assertEqual(self.get(f"industry:{INDUSTRY}").status_code, 200)
            r = self.client.get(
                "/api/compare/group/", {"item": f"industry:{INDUSTRY}", "universe": "ibex35", "range": "3a"}
            )
        self.assertEqual(r.status_code, 200)

    def test_never_classified_still_waits(self):
        store("IBE.MC", closes(130))
        with mock.patch("stocks.classification_store._spawn"):
            self.assertEqual(self.get("s:IBE.MC").status_code, 202)

    def test_group_empty_in_universe_is_unavailable_not_missing(self):
        self.electric_world()
        classify("AAPL", industry_key="consumer-electronics", industry="Consumer Electronics")
        store("AAPL", closes(140))
        body = self.get("s:IBE.MC,industry:consumer-electronics").json()
        self.assertEqual(body["missing"], [])
        self.assertEqual(body["unavailable"], ["industry:consumer-electronics"])
        self.assertEqual([i["id"] for i in body["items"]], ["s:IBE.MC"])
        back = self.get("s:IBE.MC,industry:consumer-electronics", universe="sp500").json()
        self.assertEqual(back["unavailable"], [])
        self.assertIn("industry:consumer-electronics", [i["id"] for i in back["items"]])

    def test_single_stock_carries_sector_and_industry(self):
        for sym, final in (("IBE.MC", 130), ("ELE.MC", 110)):
            store(sym, closes(final))
            classify(sym, sector_key="utilities", sector="Utilities", industry_key=INDUSTRY,
                     industry="Utilities - Regulated Electric")
        store("^IBEX", closes(115))
        classify("^IBEX", kind="INDEX")
        body = self.get(f"s:IBE.MC,s:^IBEX,industry:{INDUSTRY}").json()
        stock, index, group = body["items"]
        self.assertEqual(stock["sector"], {"key": "utilities", "name": "Servicios públicos", "name_en": "Utilities"})
        self.assertEqual(stock["industry"], {"key": INDUSTRY, "name": "Servicios públicos - Electricidad regulada", "name_en": "Utilities - Regulated Electric"})
        for other in (index, group):
            self.assertIsNone(other["sector"])
            self.assertIsNone(other["industry"])

    def test_ref_de_sector_con_name_en(self):
        store("IBE.MC", closes(130))
        classify("IBE.MC", sector_key="technology", sector="Technology", industry_key="zzz-nueva",
                 industry="Brand New Industry")
        item = self.get("s:IBE.MC").json()["items"][0]
        self.assertEqual(item["sector"], {"key": "technology", "name": "Tecnología", "name_en": "Technology"})
        self.assertEqual(item["industry"], {"key": "zzz-nueva", "name": "Brand New Industry",
                                            "name_en": "Brand New Industry"})

    def test_cached_body_has_sector_fields(self):
        store("IBE.MC", closes(130))
        classify("IBE.MC", sector_key="utilities", sector="Utilities", industry_key=INDUSTRY,
                 industry="Utilities - Regulated Electric")
        first = self.get("s:IBE.MC").json()
        second = self.get("s:IBE.MC").json()
        self.assertEqual(first["items"][0]["sector"], {"key": "utilities", "name": "Servicios públicos", "name_en": "Utilities"})
        self.assertEqual(second["items"][0]["sector"], {"key": "utilities", "name": "Servicios públicos", "name_en": "Utilities"})
        self.assertEqual(second["items"][0]["industry"]["key"], INDUSTRY)

    def test_loading_phase_classification(self):
        store("IBE.MC", closes(130))
        with mock.patch("stocks.classification_store._spawn"):
            r = self.get("s:IBE.MC")
        self.assertEqual(r.status_code, 202)
        self.assertEqual(r.json()["loading"]["phase"], "classification")

    def test_loading_phase_prices(self):
        self.electric_world()
        PriceSeries.objects.all().delete()
        price_store.clear_cache()
        with mock.patch("stocks.price_store._download_chunk", return_value={}):
            r = self.get("s:IBE.MC")
            self.assertEqual(r.status_code, 202)
            self.assertEqual(r.json()["loading"]["phase"], "prices")
            compare_runner.reset()
            PriceSeries.objects.all().delete()
            price_store.clear_cache()
            g = self.client.get(
                "/api/compare/group/", {"item": f"industry:{INDUSTRY}", "universe": "ibex35", "range": "3a"}
            )
        self.assertEqual(g.status_code, 202)
        self.assertEqual(g.json()["loading"]["phase"], "prices")

    def test_all_unavailable_is_200_with_empty_items(self):
        self.electric_world()
        classify("AAPL", industry_key="consumer-electronics", industry="Consumer Electronics")
        r = self.get("industry:consumer-electronics")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["items"], [])
        self.assertEqual(body["dates"], [])
        self.assertIsNone(body["start"])
        self.assertEqual(body["unavailable"], ["industry:consumer-electronics"])
        self.assertEqual(body["missing"], [])

    def test_singles_without_common_dates_plus_empty_group_is_422(self):
        self.electric_world()
        classify("AAPL", industry_key="consumer-electronics", industry="Consumer Electronics")
        for sym in ("A", "B"):
            classify(sym)
        store("A", closes(120).iloc[:300])
        store("B", closes(130, start=500))
        r = self.get("s:A,s:B,industry:consumer-electronics")
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json()["error"], "No hay datos para comparar.")

    def test_group_in_unread_universe_is_unavailable(self):
        self.electric_world()
        body = self.get("s:IBE.MC,industry:consumer-electronics").json()
        self.assertEqual(body["unavailable"], ["industry:consumer-electronics"])
        self.assertEqual(body["missing"], [])

    def test_unknown_group_is_missing(self):
        self.electric_world()
        classify("AAPL", industry_key="consumer-electronics", industry="Consumer Electronics")
        body = self.get("s:IBE.MC,industry:does-not-exist").json()
        self.assertEqual(body["missing"], ["industry:does-not-exist"])
        self.assertEqual(body["unavailable"], [])

    def test_failed_run_is_unavailable_and_not_cached(self):
        store("A", closes(120))
        with mock.patch("stocks.price_store.get_series", side_effect=RuntimeError("Yahoo")):
            self.assertEqual(self.get("s:A,s:B").status_code, 202)
        body = self.get("s:A,s:B").json()
        self.assertEqual(body["missing"], [])
        self.assertEqual(body["unavailable"], ["s:B"])
        self.assertEqual(compare_runner._RESULTS, {})

    def test_stale_stored_series_used_when_refresh_failed(self):
        store("A", closes(120))
        store("AAPL", closes(130))
        PriceSeries.objects.filter(symbol="AAPL").update(updated_at=timezone.now() - timedelta(days=2))
        with mock.patch("stocks.price_store._download_chunk", return_value=None):
            self.assertEqual(self.get("s:A,s:AAPL").status_code, 202)
            body = self.get("s:A,s:AAPL").json()
        self.assertEqual([i["id"] for i in body["items"]], ["s:A", "s:AAPL"])
        self.assertEqual(body["missing"], [])
        self.assertEqual(body["unavailable"], [])

    def test_start_skips_symbols_already_in_flight(self):
        letters = [chr(65 + i) for i in range(26)]
        with mock.patch("stocks.compare_runner._spawn") as spawn:
            first = compare_runner.start(letters)
            self.assertEqual(spawn.call_count, 1)
            with compare_runner._LOCK:
                for job in {id(j): j for j in compare_runner._JOBS.values()}.values():
                    job["done"] = 10
            second = compare_runner.start(letters[10:])
        self.assertEqual(spawn.call_count, 1)
        self.assertEqual(first, {"done": 0, "total": 26})
        self.assertEqual(second, {"done": 10, "total": 26})
