import tempfile
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd
from django.test import TestCase, override_settings
from django.utils import timezone

from stocks.backtest_verdict import annotate
from stocks.models import BacktestRun, SavedBacktest

RESULT_KEYS = {
    "symbols_ok",
    "symbols_missing",
    "symbols_stale",
    "used_universes",
    "data_until",
    "start",
    "end",
    "horizons",
    "holdout",
    "holdout_skipped",
    "holdout_years",
    "by_sector",
    "by_industry",
    "by_symbol",
    "cases_total",
    "cases",
    "min_cases",
    "min_blocks",
}


def frame(n=700):
    idx = pd.bdate_range(end=pd.Timestamp.today().normalize(), periods=n)
    close = 100 + np.sin(np.arange(n) / 7) * 10
    return pd.DataFrame(
        {"Open": close, "High": close + 1, "Low": close - 1, "Close": close, "Volume": 1000.0}, index=idx
    )


def definition(**over):
    d = {"symbols": ["AAPL"], "universes": [], "groups": [[{"type": "touch_ma", "ma": 50}]]}
    d.update(over)
    return d


def direct_spawn(target, *args):
    target(*args)


def post(client, url, body):
    return client.post(url, body, content_type="application/json")


class RunApiTests(TestCase):
    def setUp(self):
        mock.patch("stocks.backtest_runner._spawn", side_effect=direct_spawn).start()
        self.get_series = mock.patch(
            "stocks.backtest_runner.price_store.get_series",
            side_effect=lambda symbols, on_progress=None, now=None: ({s: frame() for s in symbols}, []),
        ).start()
        self.addCleanup(mock.patch.stopall)

    def test_post_run_returns_201_running_then_done(self):
        res = post(self.client, "/api/backtests/runs/", definition())
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()["status"], "running")
        got = self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()
        self.assertEqual(got["status"], "done")
        self.assertEqual(set(got["result"]), RESULT_KEYS)
        self.assertEqual(got["progress"]["stage"], "calculando")

    def test_resultado_lleva_symbols_stale(self):
        from stocks.models import PriceSeries

        row = PriceSeries.objects.create(symbol="AAPL", last_session=date(2024, 1, 2), updated_at=timezone.now())
        PriceSeries.objects.filter(pk=row.pk).update(updated_at=timezone.now() - timedelta(hours=30))
        res = post(self.client, "/api/backtests/runs/", definition())
        got = self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()
        self.assertEqual(got["status"], "done")
        self.assertEqual(got["result"]["symbols_missing"], [])
        self.assertEqual(got["result"]["symbols_stale"], ["AAPL"])
        PriceSeries.objects.filter(pk=row.pk).update(updated_at=timezone.now() - timedelta(hours=2))
        res = post(self.client, "/api/backtests/runs/", definition())
        got = self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()
        self.assertEqual(got["result"]["symbols_stale"], [])

    def test_indice_de_referencia_en_symbols_stale(self):
        from stocks.models import PriceSeries

        vs = [[{"type": "vs_index", "side": "above", "pct": 0.1}]]
        rows = {s: PriceSeries.objects.create(symbol=s, last_session=date(2024, 1, 2), updated_at=timezone.now())
                for s in ("AAPL", "^GSPC")}

        def stale_result(aapl_hours, index_hours, groups=None):
            PriceSeries.objects.filter(pk=rows["AAPL"].pk).update(updated_at=timezone.now() - timedelta(hours=aapl_hours))
            PriceSeries.objects.filter(pk=rows["^GSPC"].pk).update(updated_at=timezone.now() - timedelta(hours=index_hours))
            body = definition(groups=groups) if groups else definition()
            res = post(self.client, "/api/backtests/runs/", body)
            return self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()["result"]["symbols_stale"]

        self.assertEqual(stale_result(2, 30, vs), ["^GSPC"])
        self.assertEqual(stale_result(30, 30, vs), ["AAPL", "^GSPC"])
        self.assertEqual(stale_result(30, 30), ["AAPL"])

    def test_universe_resolved_and_merged(self):
        members = [{"symbol": "AAPL"}, {"symbol": "SAN.MC"}, {"symbol": "ITX.MC"}]
        with mock.patch("stocks.backtest_runner.universes.constituents", return_value=members):
            res = post(self.client, "/api/backtests/runs/", definition(universes=["ibex35"]))
        asked = self.get_series.call_args[0][0]
        self.assertEqual(sorted(asked), ["AAPL", "ITX.MC", "SAN.MC"])
        got = self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()
        self.assertEqual(got["result"]["used_universes"], ["ibex35"])

    def test_run_downloads_benchmark_only_when_needed(self):
        vs = [[{"type": "vs_index", "side": "above", "pct": 0.1}]]
        post(self.client, "/api/backtests/runs/", definition(symbols=["AAPL", "SAN.MC"], groups=vs))
        asked = self.get_series.call_args[0][0]
        self.assertIn("^GSPC", asked)
        self.assertIn("^IBEX", asked)
        self.assertEqual(len(asked), 4)
        post(self.client, "/api/backtests/runs/", definition(symbols=["AAPL", "SAN.MC"]))
        asked = self.get_series.call_args[0][0]
        self.assertEqual(sorted(asked), ["AAPL", "SAN.MC"])

    def test_missing_benchmark_goes_to_symbols_missing(self):
        vs = [[{"type": "vs_index", "side": "above", "pct": 0.1}]]
        self.get_series.side_effect = lambda symbols, on_progress=None, now=None: ({"AAPL": frame()}, ["^GSPC"])
        res = post(self.client, "/api/backtests/runs/", definition(groups=vs))
        got = self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()
        self.assertEqual(got["status"], "done")
        self.assertEqual(got["result"]["symbols_missing"], ["^GSPC"])
        self.assertEqual(got["result"]["symbols_ok"], 1)

    def test_runner_uses_signal_cache(self):
        from stocks import backtest_structure

        with tempfile.TemporaryDirectory() as folder:
            with override_settings(BACKTEST_SIGNAL_CACHE=Path(folder)):
                defn = definition(groups=[[{"type": "touch_support"}]])
                post(self.client, "/api/backtests/runs/", defn)
                self.assertTrue(list(Path(folder).glob("*.npy")))
                with mock.patch.object(backtest_structure, "touch_support", wraps=backtest_structure.touch_support) as spy:
                    post(self.client, "/api/backtests/runs/", defn)
                spy.assert_not_called()

    def test_progress_counts_total_chosen(self):
        from stocks.models import PriceSeries

        for sym in ("AAA", "BBB"):
            PriceSeries.objects.create(symbol=sym, updated_at=timezone.now(), last_session=date(2024, 1, 2))
        seen = []

        def fake(symbols, on_progress=None, now=None):
            seen.append(BacktestRun.objects.get().progress)
            return {s: frame() for s in symbols}, []

        self.get_series.side_effect = fake
        post(self.client, "/api/backtests/runs/", definition(symbols=["AAA", "BBB", "CCC"]))
        self.assertEqual((seen[0]["done"], seen[0]["total"]), (2, 3))

    def test_progress_never_exceeds_total(self):
        from stocks import backtest_runner
        from stocks.models import PriceSeries

        for sym in ("AAA", "BBB"):
            PriceSeries.objects.create(symbol=sym, updated_at=timezone.now(), last_session=date(2024, 1, 2))
        seen = []

        def fake(symbols, on_progress=None, now=None):
            on_progress(len(symbols), len(symbols))
            seen.append(BacktestRun.objects.get().progress)
            return {s: frame() for s in symbols}, []

        self.get_series.side_effect = fake
        with mock.patch("stocks.backtest_runner._count_fresh", wraps=backtest_runner._count_fresh) as count:
            post(self.client, "/api/backtests/runs/", definition(symbols=["AAA", "BBB", "CCC"]))
        self.assertEqual(seen[0]["total"], 3)
        self.assertLessEqual(seen[0]["done"], seen[0]["total"])
        self.assertIsNotNone(self.get_series.call_args.kwargs["now"])
        self.assertEqual(count.call_args[0][1], self.get_series.call_args.kwargs["now"])

    def test_progress_during_calculation(self):
        from stocks import backtest

        seen = []
        real = backtest.run

        def spy(series, defn, today, benchmarks=None, on_progress=None, **kwargs):
            def wrapped(done, total):
                on_progress(done, total)
                seen.append(BacktestRun.objects.get().progress)

            return real(series, defn, today, benchmarks, on_progress=wrapped, **kwargs)

        with mock.patch("stocks.backtest_runner.backtest.run", side_effect=spy):
            res = post(self.client, "/api/backtests/runs/", definition(symbols=["AAA", "BBB", "CCC"]))
        self.assertEqual(seen[-1], {"done": 3, "total": 3, "stage": "calculando"})
        got = self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()
        self.assertEqual(got["status"], "done")

    def test_superseded_run_stops_during_calculation(self):
        from stocks import backtest

        real = backtest.bc.evaluate
        calls = []

        def evaluate(*args, **kw):
            calls.append(1)
            if len(calls) == 1:
                with mock.patch("stocks.backtest_runner._spawn"):
                    post(self.client, "/api/backtests/runs/", definition())
            return real(*args, **kw)

        with mock.patch("stocks.backtest.bc.evaluate", side_effect=evaluate):
            first = post(self.client, "/api/backtests/runs/", definition(symbols=["AAA", "BBB", "CCC"]))
        self.assertEqual(len(calls), 1)
        got = self.client.get(f"/api/backtests/runs/{first.json()['id']}/").json()
        self.assertEqual(got["status"], "error")
        self.assertEqual(got["error"], "Sustituida por una prueba más reciente.")
        self.assertIsNone(got["result"])

    def test_validation_400(self):
        bad = [
            definition(groups=[[{"type": "nope"}]]),
            definition(symbols=[]),
            definition(symbols=[f"S{i}" for i in range(601)]),
            definition(cost=0.06),
        ]
        for body in bad:
            res = post(self.client, "/api/backtests/runs/", body)
            self.assertEqual(res.status_code, 400, body)
            self.assertTrue(res.json()["error"])
        self.assertEqual(BacktestRun.objects.count(), 0)

    def test_api_rechaza_reserva_invalida(self):
        res = post(self.client, "/api/backtests/runs/", definition(holdout_years=9))
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"], "Los años reservados deben estar entre 0 y 5.")

    def test_run_with_missing_symbol_done(self):
        self.get_series.side_effect = lambda symbols, on_progress=None, now=None: ({"AAPL": frame()}, ["ZZZ"])
        res = post(self.client, "/api/backtests/runs/", definition(symbols=["AAPL", "ZZZ"]))
        got = self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()
        self.assertEqual(got["status"], "done")
        self.assertEqual(got["result"]["symbols_missing"], ["ZZZ"])
        self.assertEqual(got["result"]["symbols_ok"], 1)

    def test_run_without_any_series_is_error(self):
        self.get_series.side_effect = lambda symbols, on_progress=None, now=None: ({}, list(symbols))
        res = post(self.client, "/api/backtests/runs/", definition(symbols=["ZZZZ"]))
        got = self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()
        self.assertEqual(got["status"], "error")
        self.assertEqual(got["error"], "No se pudieron descargar precios de ninguna acción.")
        self.assertIsNone(got["result"])

    def test_new_run_supersedes_running_one_and_its_thread_writes_nothing(self):
        spawned = []
        with mock.patch("stocks.backtest_runner._spawn", side_effect=lambda target, *args: spawned.append((target, args))):
            first = post(self.client, "/api/backtests/runs/", definition()).json()
            second = post(self.client, "/api/backtests/runs/", definition()).json()
        old = self.client.get(f"/api/backtests/runs/{first['id']}/").json()
        self.assertEqual(old["status"], "error")
        self.assertEqual(old["error"], "Sustituida por una prueba más reciente.")
        self.assertEqual(self.client.get(f"/api/backtests/runs/{second['id']}/").json()["status"], "running")
        for target, args in spawned:
            target(*args)
        old = self.client.get(f"/api/backtests/runs/{first['id']}/").json()
        self.assertEqual(old["status"], "error")
        self.assertEqual(old["error"], "Sustituida por una prueba más reciente.")
        self.assertIsNone(old["result"])
        new = self.client.get(f"/api/backtests/runs/{second['id']}/").json()
        self.assertEqual(new["status"], "done")

    def test_run_exception_sets_error(self):
        with mock.patch("stocks.backtest_runner.backtest.run", side_effect=RuntimeError("se rompió")):
            res = post(self.client, "/api/backtests/runs/", definition())
        got = self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()
        self.assertEqual(got["status"], "error")
        self.assertIn("se rompió", got["error"])
        self.assertIsNone(got["result"])

    def test_stuck_run_reported_error(self):
        run = BacktestRun.objects.create(definition=definition())
        BacktestRun.objects.filter(pk=run.pk).update(updated_at=timezone.now() - timedelta(minutes=31))
        got = self.client.get(f"/api/backtests/runs/{run.pk}/").json()
        self.assertEqual(got["status"], "error")
        self.assertTrue(got["error"])

    def test_recent_running_stays_running(self):
        run = BacktestRun.objects.create(definition=definition())
        BacktestRun.objects.filter(pk=run.pk).update(updated_at=timezone.now() - timedelta(minutes=29))
        self.assertEqual(self.client.get(f"/api/backtests/runs/{run.pk}/").json()["status"], "running")

    def test_keeps_last_10_runs(self):
        for _ in range(12):
            post(self.client, "/api/backtests/runs/", definition())
        self.assertEqual(BacktestRun.objects.count(), 10)
        self.assertEqual(BacktestRun.objects.order_by("id").first().id, BacktestRun.objects.order_by("-id")[9].id)

    def test_unknown_run_404(self):
        res = self.client.get("/api/backtests/runs/999/")
        self.assertEqual(res.status_code, 404)
        self.assertEqual(res.json(), {"error": "No existe esa prueba."})


def horizon(days, n, edge=0.003, low=-0.004, high=0.011, distinct=False):
    return {"days": days, "n": n, "mean": 0.01, "edge": edge, "edge_low": low, "edge_high": high, "distinct": distinct}


def small_result(days=(1, 5, 20), **over):
    result = {
        "symbols_ok": 1,
        "symbols_missing": [],
        "used_universes": ["ibex35"],
        "data_until": "2026-11-06",
        "start": "2016-11-07",
        "end": "2026-11-06",
        "horizons": [horizon(d, d * 10) for d in days],
        "by_symbol": [],
        "cases_total": 812,
        "cases": [],
    }
    result.update(over)
    return result


def done_run(result=None, defn=None, run_status="done"):
    if result is None and run_status == "done":
        result = small_result()
    return BacktestRun.objects.create(definition=defn or definition(), status=run_status, result=result)


FULL_KEYS = {"id", "name", "note", "definition", "result", "tested_at", "updated_at", "summary", "watched"}
SUMMARY_KEYS = {
    "days", "n", "edge", "edge_low", "edge_high", "distinct", "cases_total", "start", "end", "used_universes",
    "blocks", "holdout", "verdict", "holds",
}


class SavedApiTests(TestCase):
    URL = "/api/backtests/saved/"

    def patch(self, pk, body):
        return self.client.patch(f"{self.URL}{pk}/", body, content_type="application/json")

    def test_save_copies_run_definition_and_result(self):
        run = done_run(defn=definition(symbols=["MSFT"]))
        res = post(self.client, self.URL, {"name": "Primera", "run_id": run.id})
        self.assertEqual(res.status_code, 201)
        body = res.json()
        self.assertEqual(set(body), FULL_KEYS)
        self.assertEqual(body["definition"], run.definition)
        self.assertEqual(body["result"], annotate(run.result))
        self.assertEqual(body["note"], "")
        self.assertEqual(body["tested_at"], run.updated_at.isoformat().replace("+00:00", "Z"))
        self.assertEqual(SavedBacktest.objects.get().tested_at, run.updated_at)

    def test_guardada_con_nombres_de_sector_en_ingles_se_sirve_en_español(self):
        def group(key, name):
            return {"key": key, "name": name, "symbols": 3, "horizons": [horizon(5, 50)]}

        result = small_result(
            by_sector=[group("technology", "Technology"), group(None, "Sin clasificar")],
            by_industry=[group("banks-regional", "Banks - Regional"), group("zzz-nueva", "Brand New Industry")],
        )
        run = done_run(result=result)
        saved = SavedBacktest.objects.create(name="Con grupos", definition=run.definition, result=result,
                                             tested_at=run.updated_at)
        for body in (
            self.client.get(f"{self.URL}{saved.id}/").json()["result"],
            self.client.get(f"/api/backtests/runs/{run.id}/").json()["result"],
        ):
            self.assertEqual([g["name"] for g in body["by_sector"]], ["Tecnología", "Sin clasificar"])
            names = [g["name"] for g in body["by_industry"]]
            self.assertEqual(names[1], "Brand New Industry")
            self.assertNotEqual(names[0], "Banks - Regional")
            self.assertEqual(body["by_industry"][0]["key"], "banks-regional")
        saved.refresh_from_db()
        self.assertEqual(saved.result["by_sector"][0]["name"], "Technology")
        self.assertEqual(saved.result["by_industry"][0]["name"], "Banks - Regional")

    def test_save_with_note(self):
        res = post(self.client, self.URL, {"name": "Con nota", "run_id": done_run().id, "note": "  hola  "})
        self.assertEqual(res.json()["note"], "hola")

    def test_save_unfinished_run_rejected(self):
        running = done_run(run_status="running")
        failed = done_run(run_status="error")
        for body in (
            {"name": "A", "run_id": running.id},
            {"name": "B", "run_id": failed.id},
            {"name": "C", "run_id": 99999},
            {"name": "D"},
        ):
            res = post(self.client, self.URL, body)
            self.assertEqual(res.status_code, 400, body)
            self.assertEqual(res.json()["error"], "Esa prueba no ha terminado.")
        self.assertEqual(SavedBacktest.objects.count(), 0)

    def test_patch_run_replaces_result(self):
        first = done_run(defn=definition(symbols=["AAA"]))
        saved = post(self.client, self.URL, {"name": "Mía", "run_id": first.id, "note": "nota"}).json()
        second = done_run(result=small_result(cases_total=5), defn=definition(symbols=["BBB"]))
        res = self.patch(saved["id"], {"run_id": second.id})
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["definition"], second.definition)
        self.assertEqual(body["result"]["cases_total"], 5)
        self.assertEqual(body["name"], "Mía")
        self.assertEqual(body["note"], "nota")
        self.assertEqual(SavedBacktest.objects.get().tested_at, second.updated_at)

    def test_patch_unfinished_run_rejected_and_changes_nothing(self):
        saved = post(self.client, self.URL, {"name": "Mía", "run_id": done_run().id}).json()
        running = done_run(run_status="running")
        res = self.patch(saved["id"], {"name": "Otra", "run_id": running.id})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"], "Esa prueba no ha terminado.")
        self.assertEqual(SavedBacktest.objects.get().name, "Mía")

    def test_patch_note_and_name_only(self):
        saved = post(self.client, self.URL, {"name": "Mía", "run_id": done_run().id}).json()
        res = self.patch(saved["id"], {"note": "x"})
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["note"], "x")
        self.assertEqual(body["name"], "Mía")
        self.assertEqual(body["result"], saved["result"])
        self.assertEqual(body["tested_at"], saved["tested_at"])
        self.assertEqual(self.patch(saved["id"], {"name": "Nueva"}).json()["name"], "Nueva")

    def test_patch_definition_rejected(self):
        saved = post(self.client, self.URL, {"name": "Mía", "run_id": done_run().id}).json()
        res = self.patch(saved["id"], {"definition": definition(symbols=["ZZZ"])})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"], "El montaje se guarda volviendo a probar.")
        self.assertEqual(SavedBacktest.objects.get().definition, saved["definition"])

    def test_note_validation(self):
        run = done_run()
        res = post(self.client, self.URL, {"name": "A", "run_id": run.id, "note": "x" * 2001})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"], "La nota es demasiado larga (máximo 2.000 letras).")
        res = post(self.client, self.URL, {"name": "A", "run_id": run.id, "note": 5})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"], "La nota tiene que ser texto.")
        self.assertEqual(SavedBacktest.objects.count(), 0)
        ok = post(self.client, self.URL, {"name": "A", "run_id": run.id, "note": "x" * 2000})
        self.assertEqual(ok.status_code, 201)
        res = self.patch(ok.json()["id"], {"note": "x" * 2001})
        self.assertEqual(res.json()["error"], "La nota es demasiado larga (máximo 2.000 letras).")
        res = self.patch(ok.json()["id"], {"note": None})
        self.assertEqual(res.json()["error"], "La nota tiene que ser texto.")

    def test_saved_full_shape(self):
        saved = post(self.client, self.URL, {"name": "Mía", "run_id": done_run().id}).json()
        res = self.client.get(f"{self.URL}{saved['id']}/")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(set(body), FULL_KEYS)
        self.assertEqual(set(body["summary"]), SUMMARY_KEYS)
        self.assertEqual(body["result"], annotate(small_result()))
        res = self.client.get(f"{self.URL}999/")
        self.assertEqual(res.status_code, 404)
        self.assertEqual(res.json(), {"error": "No existe esa prueba."})

    def test_list_has_summary_without_result(self):
        post(self.client, self.URL, {"name": "Mía", "run_id": done_run().id})
        rows = self.client.get(self.URL).json()
        self.assertEqual(len(rows), 1)
        self.assertEqual(set(rows[0]), FULL_KEYS - {"result"})
        self.assertEqual(
            rows[0]["summary"],
            {
                "days": 20, "n": 200, "edge": 0.003, "edge_low": -0.004, "edge_high": 0.011,
                "distinct": False, "cases_total": 812, "start": "2016-11-07", "end": "2026-11-06",
                "used_universes": ["ibex35"], "blocks": None, "holdout": None,
                "verdict": "same", "holds": "unknown",
            },
        )

    def test_guardada_antigua_se_sirve_con_verdict(self):
        old = SavedBacktest.objects.create(name="Vieja", definition=definition(), result=small_result())
        stored = SavedBacktest.objects.get(pk=old.pk).result
        self.assertNotIn("verdict", stored["horizons"][0])
        self.assertNotIn("min_cases", stored)
        with self.assertNumQueries(1):
            body = self.client.get(f"{self.URL}{old.id}/").json()
        self.assertEqual([r["verdict"] for r in body["result"]["horizons"]], ["few", "same", "same"])
        self.assertEqual(body["result"]["horizons"][0]["holds"], "unknown")
        self.assertEqual((body["result"]["min_cases"], body["result"]["min_blocks"]), (30, 20))
        self.assertEqual(SavedBacktest.objects.get(pk=old.pk).result, stored)

    def test_ejecucion_se_sirve_con_verdict(self):
        run = done_run()
        body = self.client.get(f"/api/backtests/runs/{run.id}/").json()
        self.assertEqual(body["result"]["horizons"][2]["verdict"], "same")
        self.assertEqual(body["result"]["min_cases"], 30)
        self.assertNotIn("verdict", BacktestRun.objects.get(pk=run.id).result["horizons"][0])

    def test_summary_lleva_verdict_y_holds(self):
        run = done_run(result=small_result(horizons=[horizon(20, 200, edge=0.01, distinct=True)]))
        saved = post(self.client, self.URL, {"name": "Gana", "run_id": run.id}).json()
        self.assertEqual((saved["summary"]["verdict"], saved["summary"]["holds"]), ("wins", "unknown"))
        row = self.client.get(self.URL).json()[0]
        self.assertEqual((row["summary"]["verdict"], row["summary"]["holds"]), ("wins", "unknown"))

    def test_watched_no_cambia(self):
        win = post(self.client, self.URL, {"name": "Gana", "run_id": self.winning_run().id}).json()
        self.assertIs(win["watched"], True)
        self.assertEqual(set(win), FULL_KEYS)

    def test_summary_tie_takes_first(self):
        run = done_run(result=small_result(days=(10, 30)))
        saved = post(self.client, self.URL, {"name": "Empate", "run_id": run.id}).json()
        self.assertEqual(saved["summary"]["days"], 10)

    def test_legacy_saved_without_result(self):
        old = SavedBacktest.objects.create(name="Antigua", definition=definition())
        row = self.client.get(self.URL).json()[0]
        self.assertEqual(row["name"], "Antigua")
        self.assertEqual(row["note"], "")
        for key in ("tested_at", "summary"):
            self.assertIsNone(row[key])
        full = self.client.get(f"{self.URL}{old.id}/").json()
        for key in ("result", "tested_at", "summary"):
            self.assertIsNone(full[key])

    def test_saved_crud(self):
        a = post(self.client, self.URL, {"name": "Primera", "run_id": done_run().id})
        self.assertEqual(a.status_code, 201)
        b = post(self.client, self.URL, {"name": "Segunda", "run_id": done_run().id})
        self.assertEqual([r["name"] for r in self.client.get(self.URL).json()], ["Segunda", "Primera"])

        res = self.patch(a.json()["id"], {"name": "Renombrada"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["name"], "Renombrada")
        self.assertEqual([r["name"] for r in self.client.get(self.URL).json()], ["Renombrada", "Segunda"])

        self.assertEqual(self.client.delete(f"{self.URL}{b.json()['id']}/").status_code, 204)
        self.assertEqual(SavedBacktest.objects.count(), 1)

    def test_duplicate_and_empty_name_400(self):
        run = done_run()
        post(self.client, self.URL, {"name": "Uno", "run_id": run.id})
        res = post(self.client, self.URL, {"name": "Uno", "run_id": run.id})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"], "Ya hay una prueba con ese nombre.")
        self.assertEqual(post(self.client, self.URL, {"name": " ", "run_id": run.id}).status_code, 400)

    def test_rename_to_duplicate_400(self):
        run = done_run()
        post(self.client, self.URL, {"name": "Uno", "run_id": run.id})
        b = post(self.client, self.URL, {"name": "Dos", "run_id": run.id}).json()
        res = self.patch(b["id"], {"name": "Uno"})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"], "Ya hay una prueba con ese nombre.")

    def winning_run(self):
        return done_run(result=small_result(horizons=[horizon(20, 200, edge=0.01, distinct=True)]))

    def test_watched_defaults_to_verdict(self):
        win = post(self.client, self.URL, {"name": "Gana", "run_id": self.winning_run().id}).json()
        same = post(self.client, self.URL, {"name": "Igual", "run_id": done_run().id}).json()
        self.assertIs(win["watched"], True)
        self.assertIs(same["watched"], False)
        rows = {r["name"]: r["watched"] for r in self.client.get(self.URL).json()}
        self.assertEqual(rows, {"Gana": True, "Igual": False})

    def test_watched_patch_false_survives_resave(self):
        win = post(self.client, self.URL, {"name": "Gana", "run_id": self.winning_run().id}).json()
        res = self.patch(win["id"], {"watched": False})
        self.assertEqual(res.status_code, 200)
        self.assertIs(res.json()["watched"], False)
        res = self.patch(win["id"], {"run_id": self.winning_run().id})
        self.assertIs(res.json()["watched"], False)
        self.assertIs(self.client.get(f"{self.URL}{win['id']}/").json()["watched"], False)
        res = self.patch(win["id"], {"watched": True})
        self.assertIs(res.json()["watched"], True)

    def test_patch_only_watched_keeps_updated_at(self):
        win = post(self.client, self.URL, {"name": "Gana", "run_id": self.winning_run().id}).json()
        before = SavedBacktest.objects.get(pk=win["id"]).updated_at
        self.patch(win["id"], {"watched": False})
        self.assertEqual(SavedBacktest.objects.get(pk=win["id"]).updated_at, before)
        self.patch(win["id"], {"note": "otra"})
        self.assertGreater(SavedBacktest.objects.get(pk=win["id"]).updated_at, before)

    def test_watched_must_be_boolean(self):
        win = post(self.client, self.URL, {"name": "Gana", "run_id": self.winning_run().id}).json()
        res = self.patch(win["id"], {"watched": "sí"})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json(), {"error": "«watched» debe ser verdadero o falso."})
        self.assertIsNone(SavedBacktest.objects.get().watched)

    def test_watched_false_without_result(self):
        old = SavedBacktest.objects.create(name="Antigua", definition=definition())
        self.assertIs(self.client.get(f"{self.URL}{old.id}/").json()["watched"], False)
        self.assertIs(self.client.get(self.URL).json()[0]["watched"], False)

    def test_unknown_saved_404(self):
        res = self.patch(999, {"name": "A"})
        self.assertEqual(res.status_code, 404)
        self.assertEqual(self.client.delete(f"{self.URL}999/").status_code, 404)


class FilterApiTests(TestCase):
    def setUp(self):
        mock.patch("stocks.backtest_runner._spawn", side_effect=direct_spawn).start()
        self.get_series = mock.patch(
            "stocks.backtest_runner.price_store.get_series",
            side_effect=lambda symbols, on_progress=None, now=None: ({s: frame() for s in symbols}, []),
        ).start()
        self.ensure = mock.patch("stocks.classification_store.ensure").start()
        members = [{"symbol": s} for s in ("JPM", "AAPL", "KEY", "MSFT")]
        mock.patch("stocks.backtest_runner.universes.constituents", return_value=members).start()
        self.addCleanup(mock.patch.stopall)

    def test_industry_filter_keeps_only_those_symbols(self):
        from stocks.models import Classification

        for key in ("JPM", "KEY"):
            Classification.objects.create(
                key=key, kind="EQUITY", industry_key="banks-regional", industry="Banks - Regional"
            )
        Classification.objects.create(key="AAPL", kind="EQUITY", industry_key="consumer-electronics")
        res = post(
            self.client, "/api/backtests/runs/",
            definition(symbols=[], universes=["sp500"], industries=["banks-regional"]),
        )
        self.assertEqual(res.status_code, 201)
        got = self.client.get(f"/api/backtests/runs/{res.json()['id']}/").json()
        self.assertEqual(got["progress"]["total"], 2)
        self.assertEqual(sorted(self.get_series.call_args[0][0]), ["JPM", "KEY"])
        self.assertEqual([g["key"] for g in got["result"]["by_industry"]], ["banks-regional"])
        self.ensure.assert_called()

    def test_filter_with_no_stock_left_is_400_and_triggers_read(self):
        res = post(
            self.client, "/api/backtests/runs/",
            definition(symbols=[], universes=["sp500"], industries=["banks-regional"]),
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"], "Ninguna acción de la prueba es de los sectores o industrias elegidos.")
        self.ensure.assert_called()
        self.assertEqual(BacktestRun.objects.count(), 0)

    def test_sector_or_industry_matches_either(self):
        from stocks.models import Classification

        Classification.objects.create(key="AAPL", kind="EQUITY", sector_key="technology")
        Classification.objects.create(key="KEY", kind="EQUITY", industry_key="banks-regional")
        Classification.objects.create(key="MSFT", kind="EQUITY", sector_key="technology", industry_key="software")
        post(
            self.client, "/api/backtests/runs/",
            definition(symbols=[], universes=["sp500"], sectors=["technology"], industries=["banks-regional"]),
        )
        self.assertEqual(sorted(self.get_series.call_args[0][0]), ["AAPL", "KEY", "MSFT"])

    def test_without_filter_same_symbols_and_reads_classification(self):
        res = post(self.client, "/api/backtests/runs/", definition(symbols=["AAPL"]))
        self.assertEqual(res.status_code, 201)
        self.assertEqual(self.get_series.call_args[0][0], ["AAPL"])
        self.ensure.assert_called_once_with(["AAPL"])
