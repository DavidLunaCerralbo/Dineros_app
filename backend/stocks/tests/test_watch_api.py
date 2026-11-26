from datetime import date, datetime, timedelta, timezone as dt_timezone
from unittest import mock

import numpy as np
import pandas as pd
from django.test import TestCase

from stocks import backtest_runner, watch, watch_runner
from stocks.models import BacktestRun, PriceSeries, SavedBacktest, UniverseScan, WatchlistItem

URL = "/api/backtests/watch/"
DROP1 = [[{"type": "drop_pct", "pct": 0.05, "sessions": 1}]]
# Viernes 6 de noviembre de 2026, 16:05 en Madrid (UTC+1)
NOW = datetime(2026, 11, 6, 15, 5, tzinfo=dt_timezone.utc)
LAST_DAY = "2026-11-06"


def frame(drop_last=True, n=300):
    close = np.full(n, 100.0)
    if drop_last:
        close[-1] = 94.0
    return pd.DataFrame(
        {"Open": close, "High": close, "Low": close, "Close": close, "Volume": 1000.0},
        index=pd.bdate_range(end=LAST_DAY, periods=n),
    )


def defn(*symbols):
    return {"symbols": list(symbols), "universes": [], "groups": DROP1}


def saved(name, *symbols, watched=True, result=None):
    return SavedBacktest.objects.create(name=name, definition=defn(*symbols), watched=watched, result=result)


def direct_spawn(target, *args):
    target(*args)


class WatchApiTests(TestCase):
    def setUp(self):
        watch_runner.reset()
        self.spawn = mock.patch("stocks.watch_runner._spawn", side_effect=direct_spawn).start()
        self.series = {"A": frame(), "B": frame(), "C": frame(drop_last=False)}
        self.get_series = mock.patch(
            "stocks.watch_runner.price_store.get_series",
            side_effect=lambda symbols, on_progress=None, now=None: (
                {s: self.series[s] for s in symbols if s in self.series},
                [s for s in symbols if s not in self.series],
            ),
        ).start()
        mock.patch("django.utils.timezone.now", return_value=NOW).start()
        self.addCleanup(mock.patch.stopall)

    def post(self):
        return self.client.post(URL, {}, content_type="application/json")

    def change_definition(self, item):
        item.definition = {**defn("A"), "groups": [[{"type": "drop_pct", "pct": 0.04, "sessions": 1}]]}
        item.save()

    def test_same_post_during_running_check_does_not_restart_it(self):
        saved("uno", "A")
        real = watch.current_matches
        calls = []

        def second_post_then_real(*args, **kwargs):
            calls.append(1)
            if len(calls) == 1:
                self.post()  # mismas vigiladas y mismas definiciones: no la aborta
            return real(*args, **kwargs)

        with mock.patch("stocks.watch_runner.watch.current_matches", side_effect=second_post_then_real):
            self.post()
        self.assertEqual(len(calls), 1)
        body = self.client.get(URL).json()
        self.assertEqual(body["tests"][0]["status"], "done")
        self.assertEqual(len(body["tests"][0]["matches"]), 1)

    def test_stale_series_does_not_match_when_today_is_far_past_the_last_session(self):
        saved("uno", "A")
        with mock.patch("django.utils.timezone.now", return_value=datetime(2026, 11, 13, 15, 5, tzinfo=dt_timezone.utc)):
            self.post()
        test = self.client.get(URL).json()["tests"][0]
        self.assertEqual(test["status"], "done")
        self.assertEqual(test["matches"], [])

    def test_get_without_check_is_empty(self):
        self.assertEqual(self.client.get(URL).json(), {"tests": []})

    def test_post_checks_only_watched_in_id_order_with_contract(self):
        first = saved("uno", "A")
        saved("ignorada", "B", watched=False)
        second = saved("dos", "B", "C")
        res = self.post()
        self.assertEqual(res.status_code, 202)
        body = self.client.get(URL).json()
        self.assertEqual(res.json(), body)
        self.assertEqual([t["id"] for t in body["tests"]], [first.id, second.id])
        one = body["tests"][0]
        self.assertEqual(
            set(one),
            {"id", "status", "progress", "error", "data_until", "live", "downloaded_at", "matches", "symbols_stale"},
        )
        self.assertEqual(one["status"], "done")
        self.assertEqual(one["error"], "")
        self.assertEqual(one["data_until"], LAST_DAY)
        self.assertIs(one["live"], False)
        self.assertIsNone(one["downloaded_at"])
        self.assertEqual(set(one["progress"]), {"done", "total"})
        self.assertEqual(len(one["matches"]), 1)
        match = one["matches"][0]
        self.assertEqual(
            set(match),
            {"symbol", "name", "since", "price", "currency", "change_1d", "from_52w_high", "spark_3m"},
        )
        self.assertEqual(match["symbol"], "A")
        self.assertEqual(match["since"], LAST_DAY)
        self.assertEqual(match["price"], 94.0)
        self.assertAlmostEqual(match["change_1d"], -0.06)
        self.assertAlmostEqual(match["from_52w_high"], -0.06)
        self.assertEqual(match["spark_3m"][-1], 94.0)
        two = body["tests"][1]
        self.assertEqual(two["status"], "done")
        self.assertEqual([m["symbol"] for m in two["matches"]], ["B"])

    def test_does_not_touch_backtest_runs(self):
        saved("uno", "A")
        run = BacktestRun.objects.create(definition=defn("A"), progress={"done": 1, "total": 2})
        before = BacktestRun.objects.filter(pk=run.pk).values().get()
        self.post()
        self.assertEqual(BacktestRun.objects.filter(pk=run.pk).values().get(), before)
        self.assertEqual(BacktestRun.objects.count(), 1)

    def test_start_run_during_check_does_not_change_the_check_nor_the_new_run(self):
        saved("uno", "A")
        created = []

        def get_series(symbols, on_progress=None, now=None):
            with mock.patch("stocks.backtest_runner._spawn"):
                created.append(backtest_runner.start_run(defn("B")))
            return {s: self.series[s] for s in symbols}, []

        self.get_series.side_effect = get_series
        self.post()
        self.assertEqual(self.client.get(URL).json()["tests"][0]["status"], "done")
        created[0].refresh_from_db()
        self.assertEqual(created[0].status, "running")

    def test_second_post_without_changes_does_not_recompute(self):
        saved("uno", "A")
        with mock.patch("stocks.watch_runner.watch.current_matches", wraps=watch.current_matches) as spy:
            self.post()
            first = self.client.get(URL).json()
            self.post()
            second = self.client.get(URL).json()
        self.assertEqual(spy.call_count, 1)
        self.assertEqual(first, second)

    def test_second_post_recomputes_if_definition_or_prices_changed(self):
        item = saved("uno", "A")
        with mock.patch("stocks.watch_runner.watch.current_matches", wraps=watch.current_matches) as spy:
            self.post()
            item.definition = {**defn("A"), "groups": [[{"type": "drop_pct", "pct": 0.04, "sessions": 1}]]}
            item.save()
            self.post()
            self.assertEqual(spy.call_count, 2)
            self.series["A"] = frame(n=301).iloc[1:].shift(-1).dropna().iloc[:-1]  # otra última sesión
            self.post()
            self.assertEqual(spy.call_count, 3)

    def test_old_generation_stops_and_does_not_write(self):
        item = saved("uno", "A")
        spawned = []
        self.spawn.side_effect = lambda target, *args: spawned.append((target, args))
        self.post()
        self.change_definition(item)
        self.post()
        self.assertEqual(len(spawned), 2)
        real = watch.current_matches
        calls = []

        def meddling(*args, **kwargs):
            calls.append(1)
            return real(*args, **kwargs)

        with mock.patch("stocks.watch_runner.watch.current_matches", side_effect=meddling):
            target, args = spawned[0]
            target(*args)  # el hilo viejo llega tarde: no escribe
            body = self.client.get(URL).json()
            self.assertEqual(body["tests"][0]["status"], "running")
            self.assertEqual(body["tests"][0]["matches"], [])
            target, args = spawned[1]
            target(*args)
        self.assertEqual(self.client.get(URL).json()["tests"][0]["status"], "done")
        self.assertEqual(len(calls), 1)

    def test_old_generation_is_stopped_mid_way(self):
        item = saved("uno", "A")
        spawned = []
        self.spawn.side_effect = lambda target, *args: spawned.append((target, args))
        self.post()
        real = watch.current_matches

        def second_post_then_real(*args, **kwargs):
            self.change_definition(item)
            self.post()
            return real(*args, **kwargs)

        with mock.patch("stocks.watch_runner.watch.current_matches", side_effect=second_post_then_real):
            target, a = spawned[0]
            target(*a)
        body = self.client.get(URL).json()
        self.assertEqual(body["tests"][0]["status"], "running")
        self.assertEqual(body["tests"][0]["matches"], [])
        target, a = spawned[1]
        target(*a)
        body = self.client.get(URL).json()
        self.assertEqual(body["tests"][0]["status"], "done")
        self.assertEqual(len(body["tests"][0]["matches"]), 1)

    def test_name_and_currency_from_universe_scan_else_null(self):
        saved("uno", "A", "B")
        UniverseScan.objects.create(
            universe="ibex35",
            rows=[
                {"symbol": "A", "name": "Alfa", "currency": "EUR", "ok": True, "price": 99.5, "change_1d": -0.5,
                 "from_52w_high": -0.1, "spark_3m": [1.0, 2.0]},
            ],
        )
        self.post()
        matches = {m["symbol"]: m for m in self.client.get(URL).json()["tests"][0]["matches"]}
        self.assertEqual(matches["A"]["name"], "Alfa")
        self.assertEqual(matches["A"]["currency"], "EUR")
        self.assertEqual(matches["A"]["price"], 99.5)
        self.assertEqual(matches["A"]["spark_3m"], [1.0, 2.0])
        self.assertIsNone(matches["B"]["name"])
        self.assertIsNone(matches["B"]["currency"])
        self.assertEqual(matches["B"]["price"], 94.0)

    def test_name_and_currency_from_watchlist_when_not_in_scan(self):
        saved("uno", "A")
        WatchlistItem.objects.create(symbol="A", name="Alfa SA", currency="USD")
        UniverseScan.objects.create(universe="ibex35", rows=[{"symbol": "A", "ok": False}])
        self.post()
        match = self.client.get(URL).json()["tests"][0]["matches"][0]
        self.assertEqual((match["name"], match["currency"]), ("Alfa SA", "USD"))
        self.assertEqual(match["price"], 94.0)

    def _live(self, now_utc, symbol="A.MC"):
        self.series[symbol] = frame()
        saved("uno", symbol)
        PriceSeries.objects.create(symbol=symbol, updated_at=now_utc, last_session=date(2024, 1, 2))
        with mock.patch("django.utils.timezone.now", return_value=now_utc):
            self.post()
        return self.client.get(URL).json()["tests"][0]

    def test_live_true_at_16_05_madrid_for_mc(self):
        test = self._live(NOW)
        self.assertIs(test["live"], True)
        self.assertEqual(test["data_until"], LAST_DAY)
        self.assertEqual(test["downloaded_at"], "2026-11-06T15:05:00Z")

    def test_live_false_at_18_00_madrid_for_mc(self):
        test = self._live(datetime(2026, 11, 6, 17, 0, tzinfo=dt_timezone.utc))
        self.assertIs(test["live"], False)

    def test_live_false_when_last_session_is_not_today(self):
        test = self._live(datetime(2026, 11, 7, 15, 5, tzinfo=dt_timezone.utc))
        self.assertIs(test["live"], False)

    def _stamp(self, symbol, updated_at):
        PriceSeries.objects.update_or_create(
            symbol=symbol, defaults={"updated_at": updated_at, "last_session": date(2026, 11, 6)}
        )

    def test_symbols_stale_vacio_con_todo_al_dia(self):
        saved("uno", "A")
        self._stamp("A", NOW)
        self.post()
        self.assertEqual(self.client.get(URL).json()["tests"][0]["symbols_stale"], [])

    def test_symbols_stale_lleva_la_accion_vieja(self):
        saved("uno", "B", "C")
        self._stamp("B", NOW - timedelta(hours=30))
        self._stamp("C", NOW)
        self.post()
        self.assertEqual(self.client.get(URL).json()["tests"][0]["symbols_stale"], ["B"])

    def test_symbols_stale_incluye_el_indice(self):
        vs = [[{"type": "vs_index", "side": "above", "pct": 0.1}]]
        SavedBacktest.objects.create(name="vs", definition={**defn("A"), "groups": vs}, watched=True)
        self.series["^GSPC"] = frame()
        self._stamp("A", NOW)
        self._stamp("^GSPC", NOW - timedelta(hours=30))
        self.post()
        self.assertEqual(self.client.get(URL).json()["tests"][0]["symbols_stale"], ["^GSPC"])

    def test_symbols_stale_se_recalcula_en_el_resultado_reutilizado(self):
        vs = [[{"type": "vs_index", "side": "above", "pct": 0.1}]]
        SavedBacktest.objects.create(name="vs", definition={**defn("A"), "groups": vs}, watched=True)
        self.series["^GSPC"] = frame()
        self._stamp("A", NOW)
        self._stamp("^GSPC", NOW - timedelta(hours=30))
        with mock.patch("stocks.watch_runner.watch.current_matches", wraps=watch.current_matches) as spy:
            self.post()
            self.assertEqual(self.client.get(URL).json()["tests"][0]["symbols_stale"], ["^GSPC"])
            self._stamp("^GSPC", NOW)
            self.post()
        self.assertEqual(spy.call_count, 2)
        self.assertEqual(self.client.get(URL).json()["tests"][0]["symbols_stale"], [])

    def test_en_curso_y_error_llevan_lista_vacia(self):
        saved("uno", "A")
        saved("dos", "B")
        spawned = []
        self.spawn.side_effect = lambda target, *args: spawned.append((target, args))
        self.post()
        for test in self.client.get(URL).json()["tests"]:
            self.assertEqual((test["status"], test["symbols_stale"]), ("running", []))
        self._stamp("A", NOW - timedelta(hours=30))
        with mock.patch("stocks.watch_runner.watch.current_matches", side_effect=RuntimeError("roto")):
            target, args = spawned[0]
            target(*args)
        for test in self.client.get(URL).json()["tests"]:
            self.assertEqual((test["status"], test["symbols_stale"]), ("error", []))

    def test_failing_test_is_error_and_others_are_done(self):
        bad = saved("uno", "A")
        good = saved("dos", "B")
        real = watch.current_matches

        def maybe_fail(series, *args, **kwargs):
            if "A" in series:
                raise RuntimeError("se rompió")
            return real(series, *args, **kwargs)

        with mock.patch("stocks.watch_runner.watch.current_matches", side_effect=maybe_fail):
            self.post()
        by_id = {t["id"]: t for t in self.client.get(URL).json()["tests"]}
        self.assertEqual(by_id[bad.id]["status"], "error")
        self.assertIn("se rompió", by_id[bad.id]["error"])
        self.assertEqual(by_id[good.id]["status"], "done")
        self.assertEqual(len(by_id[good.id]["matches"]), 1)

    def test_scan_rows_failure_marks_all_pending_as_error(self):
        first = saved("uno", "A")
        second = saved("dos", "B")
        with mock.patch("stocks.watch_runner._scan_rows", side_effect=RuntimeError("scan roto")) as scan:
            self.post()
        self.assertEqual(scan.call_count, 1)
        by_id = {t["id"]: t for t in self.client.get(URL).json()["tests"]}
        for item in (first, second):
            self.assertEqual(by_id[item.id]["status"], "error")
            self.assertIn("scan roto", by_id[item.id]["error"])

    def test_watched_without_result_does_not_break_the_check(self):
        pinned = saved("fijada", "A", watched=True, result=None)
        saved("sin resultado", "B", watched=None, result=None)
        self.post()
        body = self.client.get(URL).json()
        self.assertEqual([t["id"] for t in body["tests"]], [pinned.id])
        self.assertEqual(body["tests"][0]["status"], "done")

    def test_saved_with_sectors_only_looks_in_that_sector(self):
        from stocks.models import Classification

        Classification.objects.create(key="A", kind="EQUITY", sector_key="technology")
        Classification.objects.create(key="B", kind="EQUITY", sector_key="utilities")
        SavedBacktest.objects.create(
            name="sector", definition={**defn("A", "B", "C"), "sectors": ["technology"]}, watched=True
        )
        with mock.patch("stocks.classification_store.ensure") as ensure:
            self.post()
        ensure.assert_called()
        self.assertEqual(self.get_series.call_args[0][0], ["A"])
        body = self.client.get(URL).json()
        self.assertEqual([m["symbol"] for m in body["tests"][0]["matches"]], ["A"])
