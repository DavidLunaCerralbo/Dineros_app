from datetime import date, timedelta
from unittest import mock

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import backtest
from stocks.tests.test_backtest_conditions import make_df

TODAY = date(2026, 11, 5)
DROP1 = {"type": "drop_pct", "pct": 0.05, "sessions": 1}


def defn(groups, symbols=("X",), **kw):
    d = {
        "symbols": list(symbols), "universes": [], "start": None, "end": None,
        "horizons": [1], "cost": 0.0, "cooldown": 0, "groups": groups,
    }
    d.update(kw)
    return d


def run(series, d):
    return backtest.run(series, d, TODAY)


def case_dates(result, symbol="X"):
    return sorted(c["date"] for c in result["cases"] if c["symbol"] == symbol)


def events_df(n, events, low=100.0, base=100.0):
    closes = [base] * n
    for e in events:
        closes[e] = low
    return make_df(closes, start="2021-01-04")


class RunTests(SimpleTestCase):
    def test_run_reports_progress_per_symbol(self):
        series = {s: events_df(60, [30]) for s in ("A", "B", "C")}
        calls = []
        backtest.run(series, defn([[DROP1]], symbols=list(series)), TODAY, on_progress=lambda d, t: calls.append((d, t)))
        self.assertEqual(calls, [(1, 3), (2, 3), (3, 3)])

    def test_run_stops_when_on_progress_raises(self):
        series = {s: events_df(60, [30]) for s in ("A", "B", "C")}
        real = backtest.bc.evaluate

        def stop(done, total):
            if done == 2:
                raise RuntimeError("parar")

        with mock.patch("stocks.backtest.bc.evaluate", side_effect=real) as ev:
            with self.assertRaises(RuntimeError):
                backtest.run(series, defn([[DROP1]], symbols=list(series)), TODAY, on_progress=stop)
        self.assertEqual(ev.call_count, 2)

    def test_run_streak_active_before_start_opens_no_case_at_start(self):
        # Condición de estructura falsa fuera de [first, last] como la real, cierta desde la sesión 8 con historia completa
        df = make_df([100.0] * 60, start="2021-01-04")

        def structure_like(frame, cond, benchmark=None, first=0, last=None, cache_dir=None):
            out = np.zeros(len(frame), dtype=bool)
            out[8:] = True
            out[:first] = False
            if last is not None:
                out[last + 1:] = False
            return pd.Series(out, index=frame.index)

        d = defn([[{"type": "touch_support"}]], start=df.index[10].date().isoformat(), end=df.index[40].date().isoformat())
        with mock.patch("stocks.backtest.bc.evaluate", side_effect=structure_like):
            res = run({"X": df}, d)
        self.assertEqual(case_dates(res), [])

    def test_run_passes_window_positions(self):
        df = make_df([100.0] * 60, start="2021-01-04")
        start, end = df.index[10].date(), df.index[40].date()
        real = backtest.bc.evaluate
        with mock.patch("stocks.backtest.bc.evaluate", wraps=real) as spy:
            run({"X": df}, defn([[DROP1]], start=start.isoformat(), end=end.isoformat()))
        self.assertTrue(spy.called)
        for call in spy.call_args_list:
            self.assertEqual(call.kwargs["first"], 9)  # la víspera del inicio, para el comienzo de racha
            self.assertEqual(call.kwargs["last"], 40)

    def test_groups_or_of_and(self):
        a = {"type": "rise_pct", "pct": 0.02, "sessions": 1}
        b = {"type": "rise_pct", "pct": 0.05, "sessions": 2}
        c = DROP1
        closes = [100, 100, 100, 103, 103, 103, 103, 112, 112, 112, 112, 100, 100, 100]
        df = make_df(closes, start="2021-01-04")
        dates = [d.date().isoformat() for d in df.index]
        res = run({"X": df}, defn([[a, b], [c]]))
        self.assertEqual(case_dates(res), sorted([dates[7], dates[11]]))
        res = run({"X": df}, defn([[a]]))
        self.assertEqual(case_dates(res), sorted([dates[3], dates[7]]))

    def test_streak_first_day_only(self):
        closes = [100.0] * 10 + [90.0] * 3 + [100.0] * 5
        df = make_df(closes, start="2021-01-04")
        res = run({"X": df}, defn([[{"type": "drop_pct", "pct": 0.05, "sessions": 3}]]))
        self.assertEqual(case_dates(res), [df.index[10].date().isoformat()])
        self.assertEqual(res["cases_total"], 1)

    def test_cooldown_5(self):
        def n_cases(between, cooldown=5):
            ev2 = 3 + between + 1
            df = events_df(ev2 + 10, [3, ev2], low=90.0)
            return run({"X": df}, defn([[DROP1]], cooldown=cooldown))["cases_total"]
        self.assertEqual(n_cases(3), 1)
        self.assertEqual(n_cases(4), 1)
        self.assertEqual(n_cases(5), 2)
        self.assertEqual(n_cases(6), 2)
        self.assertEqual(n_cases(3, cooldown=0), 2)

    def test_returns_net_of_cost_and_null_beyond_data(self):
        df = make_df([110, 100, 101, 102, 103, 104, 110], start="2021-01-04")
        res = run({"X": df}, defn([[DROP1]], horizons=[1, 5, 10], cost=0.002))
        self.assertEqual(res["cases_total"], 1)
        case = res["cases"][0]
        self.assertAlmostEqual(case["returns"]["5"], 0.098)
        self.assertAlmostEqual(case["returns"]["1"], 0.01 - 0.002)
        self.assertIsNone(case["returns"]["10"])
        self.assertEqual(case["price"], 100.0)
        h = {x["days"]: x for x in res["horizons"]}
        self.assertEqual(h[5]["n"], 1)
        self.assertAlmostEqual(h[5]["mean"], 0.098)
        self.assertEqual(h[10]["n"], 0)
        self.assertIsNone(h[10]["mean"])
        self.assertIs(h[10]["distinct"], False)

    def test_exit_after_end_allowed(self):
        df = make_df([110, 100, 101, 102, 103, 104, 110, 90, 110], start="2021-01-04")
        end = df.index[1].date().isoformat()
        res = run({"X": df}, defn([[DROP1]], horizons=[5], end=end))
        self.assertEqual(res["cases_total"], 1)
        self.assertAlmostEqual(res["cases"][0]["returns"]["5"], 0.10)
        self.assertEqual(res["end"], end)

    def _drift_df(self, n, base, step, events=()):
        closes = [base + step * i for i in range(n)]
        for e in events:
            closes[e] *= 0.9
        return make_df(closes, start="2021-01-04")

    def _window_mean(self, df):
        return (df["Close"].shift(-1) / df["Close"] - 1).dropna().mean()

    def test_random_weighted_by_cases(self):
        a = self._drift_df(60, 100, 0.1, events=[10, 20, 30])
        b = self._drift_df(60, 50, 0.5, events=[15])
        res = run({"A": a, "B": b}, defn([[DROP1]], symbols=["A", "B"]))
        self.assertEqual(res["cases_total"], 4)
        h = res["horizons"][0]
        self.assertEqual(h["n"], 4)
        mean_a_cases = np.mean([c["returns"]["1"] for c in res["cases"] if c["symbol"] == "A"])
        mean_b_cases = np.mean([c["returns"]["1"] for c in res["cases"] if c["symbol"] == "B"])
        self.assertAlmostEqual(h["mean"], 0.75 * mean_a_cases + 0.25 * mean_b_cases)
        expected = 0.75 * self._window_mean(a) + 0.25 * self._window_mean(b)
        self.assertAlmostEqual(h["random"]["mean"], expected)
        self.assertEqual(h["random"]["n"], 118)
        by = {x["symbol"]: x for x in res["by_symbol"]}
        self.assertEqual(by["A"]["n"], 3)
        self.assertEqual(by["B"]["n"], 1)
        self.assertAlmostEqual(by["A"]["means"]["1"], mean_a_cases)
        self.assertAlmostEqual(by["B"]["means"]["1"], mean_b_cases)

    def test_no_cases_random_equal_weight(self):
        a = self._drift_df(60, 100, 0.1)
        b = self._drift_df(60, 50, 0.5)
        res = run({"A": a, "B": b}, defn([[DROP1]], symbols=["A", "B"]))
        h = res["horizons"][0]
        self.assertEqual(h["n"], 0)
        for key in ("mean", "median", "pct_positive", "p25", "p75", "p10", "p90", "min", "max", "edge", "edge_low", "edge_high"):
            self.assertIsNone(h[key], key)
        self.assertIs(h["distinct"], False)
        self.assertAlmostEqual(h["random"]["mean"], 0.5 * self._window_mean(a) + 0.5 * self._window_mean(b))
        self.assertEqual(res["cases_total"], 0)
        self.assertEqual(res["cases"], [])
        self.assertEqual(res["by_symbol"], [])

    @staticmethod
    def _dip(pos, after=100.0, n=300):
        closes = [100.0] * n
        closes[pos] = 90.0
        closes[pos + 1] = after
        return make_df(closes, start="2021-01-04")

    def _distinct(self, series):
        res = run(series, defn([[DROP1]], symbols=list(series)))
        return res["horizons"][0]

    def test_distinct_uses_interval(self):
        # 40 casos en 40 bloques distintos, todos con +11 %
        spread = {f"S{i}": self._dip(10 + 6 * i) for i in range(40)}
        h = self._distinct(spread)
        self.assertEqual(h["n"], 40)
        self.assertIs(h["distinct"], True)
        self.assertGreater(h["edge_low"], 0)
        # 40 casos en 2 bloques, con medias distintas por bloque
        conc = {f"A{i}": self._dip(10) for i in range(20)}
        conc.update({f"B{i}": self._dip(30, after=86.0) for i in range(20)})
        h = self._distinct(conc)
        self.assertEqual(h["n"], 40)
        self.assertIs(h["distinct"], False)
        # 20 casos: menos de 30
        few = {f"S{i}": self._dip(10 + 6 * i) for i in range(20)}
        h = self._distinct(few)
        self.assertEqual(h["n"], 20)
        self.assertIs(h["distinct"], False)

    def test_blocks_cuenta_periodos(self):
        # 6 casos repartidos en 3 bloques de 5 sesiones (dos símbolos por posición)
        series = {f"S{i}": self._dip(10 + 6 * (i % 3)) for i in range(6)}
        res = run(series, defn([[DROP1]], symbols=list(series), horizons=[1, 400]))
        h = {x["days"]: x for x in res["horizons"]}
        self.assertEqual(h[1]["n"], 6)
        self.assertEqual(h[1]["blocks"], 3)
        self.assertEqual(h[400]["n"], 0)
        self.assertEqual(h[400]["blocks"], 0)

    def test_pocos_periodos_no_distingue(self):
        # 30 casos en 10 bloques, todos con +11 %: ventaja clara, pero pocos periodos
        series = {f"S{i}": self._dip(10 + 6 * (i % 10)) for i in range(30)}
        h = self._distinct(series)
        self.assertEqual(h["n"], 30)
        self.assertEqual(h["blocks"], 10)
        self.assertGreater(h["edge_low"], 0)
        self.assertIs(h["distinct"], False)

    def test_veinte_periodos_distingue(self):
        series = {f"S{i}": self._dip(10 + 6 * (i % 20)) for i in range(40)}
        h = self._distinct(series)
        self.assertEqual(h["n"], 40)
        self.assertEqual(h["blocks"], 20)
        self.assertGreater(h["edge_low"], 0)
        self.assertIs(h["distinct"], True)

    def test_run_horizon_has_edge_fields(self):
        a = self._drift_df(60, 100, 0.1, events=[10, 20, 30, 40])
        b = self._drift_df(60, 50, 0.5, events=[15, 25, 35, 45])
        res = run({"A": a, "B": b}, defn([[DROP1]], symbols=["A", "B"]))
        h = res["horizons"][0]
        self.assertNotIn("sd", h)
        for key in ("p10", "p90", "min", "max", "edge", "edge_low", "edge_high"):
            self.assertIn(key, h)
        for key in ("p10", "p25", "p75", "p90", "min", "max", "median", "mean"):
            self.assertIsNotNone(h["random"][key], key)
        self.assertNotIn("sd", h["random"])
        self.assertAlmostEqual(h["edge"], h["mean"] - h["random"]["mean"])

    def test_by_symbol_random_means(self):
        a = self._drift_df(60, 100, 0.1, events=[10, 20])
        res = run({"A": a}, defn([[DROP1]], symbols=["A"], horizons=[1, 5]))
        by = res["by_symbol"][0]
        expected = (a["Close"].shift(-5) / a["Close"] - 1).dropna().mean()
        self.assertAlmostEqual(by["random_means"]["5"], expected)
        self.assertEqual(set(by["random_means"]), {"1", "5"})

    def test_by_symbol_lleva_ns_por_plazo(self):
        # El caso de la sesión 1 llega a 5 sesiones pero no a 60: el plazo largo no tiene resultado
        df = make_df([110, 100, 101, 102, 103, 104, 110], start="2021-01-04")
        res = run({"X": df}, defn([[DROP1]], horizons=[5, 60]))
        by = res["by_symbol"][0]
        self.assertEqual(by["n"], 1)
        self.assertEqual(set(by["ns"]), set(by["means"]))
        self.assertEqual(by["ns"]["5"], by["n"])
        self.assertLess(by["ns"]["60"], by["n"])
        self.assertEqual(by["ns"]["60"], 0)

    def test_future_start_rejected(self):
        tomorrow = (date.today() + timedelta(days=1)).isoformat()
        self.assertEqual(
            backtest.validate_definition(defn([[DROP1]], start=tomorrow)),
            "La fecha de inicio no puede ser futura.",
        )

    def test_cases_capped_5000_sorted_desc(self):
        closes = [100.0, 90.0] * 6000
        df = make_df(closes, start="1980-01-01")
        res = run({"X": df}, defn([[DROP1]], start="1970-01-01", holdout_years=0))
        self.assertEqual(res["cases_total"], 6000)
        self.assertEqual(len(res["cases"]), 5000)
        dates = [c["date"] for c in res["cases"]]
        self.assertEqual(dates, sorted(dates, reverse=True))
        self.assertEqual(dates[0], df.index[-1].date().isoformat())
        self.assertEqual(res["horizons"][0]["n"], 5999)

    def test_by_symbol(self):
        a = self._drift_df(60, 100, 0.1, events=[10, 20])
        b = self._drift_df(60, 50, 0.5, events=[15])
        res = run({"A": a, "B": b}, defn([[DROP1]], symbols=["A", "B"], horizons=[1, 5]))
        by = {x["symbol"]: x for x in res["by_symbol"]}
        self.assertEqual(by["A"]["n"], 2)
        self.assertEqual(set(by["A"]["means"]), {"1", "5"})
        self.assertEqual(by["B"]["n"], 1)
        self.assertEqual(res["data_until"], a.index[-1].date().isoformat())


class ValidateDefinitionTests(SimpleTestCase):
    def test_valid_and_invalid(self):
        good = defn([[DROP1]], start="2020-01-01", end="2021-01-01")
        self.assertIsNone(backtest.validate_definition(good))
        self.assertIsNone(backtest.validate_definition(defn([[DROP1]])))
        bad = [
            defn([]),
            defn([[]]),
            defn([[DROP1]] * 6),
            defn([[DROP1] * 6]),
            defn([[{"type": "nope"}]]),
            defn([[DROP1]], horizons=[]),
            defn([[DROP1]], horizons=list(range(1, 12))),
            defn([[DROP1]], horizons=[0]),
            defn([[DROP1]], horizons=[1001]),
            defn([[DROP1]], cost=0.06),
            defn([[DROP1]], cooldown=251),
            defn([[DROP1]], start="2021-01-01", end="2021-01-01"),
            defn([[DROP1]], start="no-fecha"),
            defn([[DROP1]], universes=["nasdaq"]),
        ]
        for d in bad:
            self.assertIsNotNone(backtest.validate_definition(d), d)


def tech(name="Technology"):
    return {"sector_key": "technology", "sector": name, "industry_key": "software", "industry": "Software"}


def util():
    return {"sector_key": "utilities", "sector": "Utilities", "industry_key": "electric", "industry": "Electric"}


NONE_GROUP = {"sector_key": "", "sector": "", "industry_key": "", "industry": ""}


def mean_window(df):
    c = df["Close"].to_numpy()
    return float(np.mean(c[1:] / c[:-1] - 1))


class BreakdownTests(SimpleTestCase):
    def series(self):
        return {
            "A": events_df(60, [30], low=90.0),
            "B": events_df(60, [30], low=80.0),
            "C": events_df(60, [30], low=95.0),
            "D": events_df(60, [30], low=85.0),
        }

    def test_without_groups_of_breakdown_is_empty(self):
        res = backtest.run(self.series(), defn([[DROP1]], symbols="ABCD"), TODAY)
        self.assertEqual(res["by_sector"], [])
        self.assertEqual(res["by_industry"], [])

    def test_global_horizons_identical_with_and_without_groups_of(self):
        series, d = self.series(), defn([[DROP1]], symbols="ABCD", horizons=[1, 5])
        groups_of = {"A": tech(), "B": tech(), "C": util(), "D": util()}
        plain = backtest.run(series, d, TODAY)
        with_groups = backtest.run(series, d, TODAY, groups_of=groups_of)
        self.assertEqual(with_groups["horizons"], plain["horizons"])
        self.assertEqual(with_groups["by_symbol"], plain["by_symbol"])

    def test_one_group_per_sector_with_own_mean_and_random(self):
        series, d = self.series(), defn([[DROP1]], symbols="ABCD")
        groups_of = {"A": tech(), "B": tech(), "C": util(), "D": util()}
        res = backtest.run(series, d, TODAY, groups_of=groups_of)
        by_key = {g["key"]: g for g in res["by_sector"]}
        self.assertEqual(set(by_key), {"technology", "utilities"})
        t = by_key["technology"]
        self.assertEqual((t["name"], t["symbols"]), ("Technology", 2))
        self.assertEqual(
            set(t["horizons"][0]),
            {"days", "n", "blocks", "mean", "random_mean", "edge", "edge_low", "edge_high", "distinct"},
        )
        self.assertEqual(t["horizons"][0]["n"], 2)
        self.assertAlmostEqual(t["horizons"][0]["mean"], (100 / 90 - 1 + 100 / 80 - 1) / 2)
        self.assertAlmostEqual(
            t["horizons"][0]["random_mean"], (mean_window(series["A"]) + mean_window(series["B"])) / 2
        )
        u = by_key["utilities"]
        self.assertAlmostEqual(u["horizons"][0]["mean"], (100 / 95 - 1 + 100 / 85 - 1) / 2)
        self.assertAlmostEqual(
            u["horizons"][0]["random_mean"], (mean_window(series["C"]) + mean_window(series["D"])) / 2
        )
        self.assertEqual(len(res["by_industry"]), 2)

    def test_unclassified_goes_last_with_null_key(self):
        series, d = self.series(), defn([[DROP1]], symbols="ABCD")
        groups_of = {"A": tech(), "B": tech(), "C": util(), "D": NONE_GROUP}
        res = backtest.run(series, d, TODAY, groups_of=groups_of)
        last = res["by_sector"][-1]
        self.assertEqual((last["key"], last["name"], last["symbols"]), (None, "Sin clasificar", 1))
        self.assertEqual([g["key"] for g in res["by_sector"][:-1]], ["technology", "utilities"])
        missing = backtest.run(series, d, TODAY, groups_of={"A": tech()})
        self.assertEqual(missing["by_sector"][-1]["key"], None)
        self.assertEqual(missing["by_sector"][-1]["symbols"], 3)

    def test_order_enough_cases_by_edge_then_rest_by_n_then_unclassified(self):
        def busy(low):
            return events_df(200, list(range(10, 190, 3)), low=low)

        series = {"A": busy(90.0), "B": busy(93.0), "C": busy(95.0), "E": events_df(200, [100], low=90.0),
                  "F": events_df(200, [50, 120], low=90.0), "G": busy(97.0)}
        groups_of = {
            "A": tech(), "B": util(), "C": {**util(), "sector_key": "energy", "sector": "Energy"},
            "E": {**util(), "sector_key": "basic", "sector": "Basic"},
            "F": {**util(), "sector_key": "other-small", "sector": "Small"}, "G": NONE_GROUP,
        }
        d = defn([[DROP1]], symbols=list(series), horizons=[20])
        res = backtest.run(series, d, TODAY, groups_of=groups_of)
        groups = res["by_sector"]
        rows = [g["horizons"][0] for g in groups]
        self.assertEqual(groups[-1]["key"], None)
        enough = [(g, r) for g, r in zip(groups[:-1], rows[:-1]) if r["n"] >= backtest.MIN_CASES]
        rest = [(g, r) for g, r in zip(groups[:-1], rows[:-1]) if r["n"] < backtest.MIN_CASES]
        self.assertEqual(len(enough), 3)
        self.assertEqual(groups[:-1], [g for g, _ in enough] + [g for g, _ in rest])
        edges = [r["edge"] for _, r in enough]
        self.assertEqual(edges, sorted(edges, reverse=True))
        self.assertEqual([g["key"] for g, _ in rest], ["other-small", "basic"])


class ValidateGroupsTests(SimpleTestCase):
    def base(self, **kw):
        return {"symbols": ["A"], "groups": [[DROP1]], **kw}

    def test_valid_filters_pass(self):
        self.assertIsNone(backtest.validate_definition(self.base(sectors=["technology"], industries=[])))

    def test_sectors_must_be_list(self):
        self.assertEqual(
            backtest.validate_definition(self.base(sectors="technology")), "Los sectores deben ser una lista."
        )

    def test_industries_must_be_list(self):
        self.assertEqual(backtest.validate_definition(self.base(industries="x")), "Las industrias deben ser una lista.")

    def test_too_many_keys(self):
        self.assertEqual(
            backtest.validate_definition(self.base(sectors=[f"s{i}" for i in range(51)])), "Como mucho 50 sectores."
        )
        self.assertEqual(
            backtest.validate_definition(self.base(industries=[f"s{i}" for i in range(51)])),
            "Como mucho 50 industrias.",
        )
        self.assertIsNone(backtest.validate_definition(self.base(sectors=[f"s{i}" for i in range(50)])))


class DividendosTests(SimpleTestCase):
    def test_rentabilidad_con_dividendos_precio_nominal(self):
        closes = [21.0, 20.0, 19.3] + [19.3] * 20
        df = make_df(closes, start="2021-01-04")
        df["Adj Close"] = [21.0, 20.0, 20.0] + [20.0] * 20
        cond = {"type": "drop_pct", "pct": 0.04, "sessions": 1}
        res = run({"X": df}, defn([[cond]], horizons=[1]))
        self.assertEqual(res["cases_total"], 1)
        case = res["cases"][0]
        self.assertEqual(case["price"], 20.0)
        self.assertAlmostEqual(case["returns"]["1"], 0.0)


HOLDOUT_END = date(2026, 11, 5)
CUTOFF = date(2023, 11, 5)
LONG_N = len(pd.bdate_range("2015-06-01", HOLDOUT_END))


def long_df(events, low=90.0):
    closes = [100.0] * LONG_N
    for e in events:
        closes[e] = low
    return make_df(closes, start="2015-06-01")


def periodic(step=40, first=100):
    return list(range(first, LONG_N - 5, step))


def holdout_defn(**kw):
    base = {"start": "2016-11-05", "end": HOLDOUT_END.isoformat()}
    base.update(kw)
    return defn([[DROP1]], **base)


class HoldoutTests(SimpleTestCase):
    def test_valida_reserva(self):
        message = "Los años reservados deben estar entre 0 y 5."
        for bad in (6, -1, True, "3"):
            self.assertEqual(backtest.validate_definition(defn([[DROP1]], holdout_years=bad)), message, bad)
        for good in (0, 5):
            self.assertIsNone(backtest.validate_definition(defn([[DROP1]], holdout_years=good)), good)
        self.assertIsNone(backtest.validate_definition(defn([[DROP1]])))

    def test_reparte_por_fecha(self):
        df = long_df(periodic())
        res = run({"X": df}, holdout_defn(holdout_years=3))
        self.assertEqual(res["holdout"]["years"], 3)
        self.assertEqual(res["holdout"]["start"], CUTOFF.isoformat())
        self.assertEqual(res["holdout"]["end"], HOLDOUT_END.isoformat())
        self.assertFalse(res["holdout_skipped"])
        cut = CUTOFF.isoformat()
        before = [c for c in res["cases"] if c["date"] < cut]
        after = [c for c in res["cases"] if c["date"] >= cut]
        self.assertTrue(before and after)
        self.assertTrue(all(c.get("reserved") is True for c in after))
        self.assertTrue(all("reserved" not in c for c in before))
        c_pos = df.index.searchsorted(pd.Timestamp(CUTOFF))
        in_fit = [e for e in periodic() if df.index[e] >= pd.Timestamp("2016-11-05") and e + 1 < c_pos]
        in_res = [e for e in periodic() if e >= c_pos and e + 1 < len(df)]
        self.assertEqual(res["horizons"][0]["n"], len(in_fit))
        self.assertEqual(res["holdout"]["horizons"][0]["n"], len(in_res))
        self.assertEqual(res["cases_total"], len(before) + len(after))
        self.assertEqual(
            set(res["holdout"]["horizons"][0]),
            {"days", "n", "blocks", "mean", "random_mean", "edge", "edge_low", "edge_high", "distinct"},
        )

    def test_montaje_sin_precios_del_reservado(self):
        df = long_df([])
        c_pos = int(df.index.searchsorted(pd.Timestamp(CUTOFF)))
        first = int(df.index.searchsorted(pd.Timestamp("2016-11-05")))
        events = list(range(first + 100, c_pos - 50, 100)) + [c_pos - 10]
        df = long_df(events)
        res = run({"X": df}, holdout_defn(holdout_years=3, horizons=[5, 20]))
        by_h = {h["days"]: h for h in res["horizons"]}
        self.assertEqual(by_h[5]["n"], len(events))
        self.assertEqual(by_h[20]["n"], len(events) - 1)
        self.assertEqual(by_h[20]["random"]["n"], c_pos - 20 - first)

    def test_periodo_corto_sin_reserva(self):
        df = long_df(periodic())
        short = {"start": "2021-11-05"}
        res = run({"X": df}, holdout_defn(holdout_years=3, **short))
        base = run({"X": df}, holdout_defn(holdout_years=0, **short))
        self.assertIsNone(res["holdout"])
        self.assertIs(res["holdout_skipped"], True)
        self.assertEqual(res["holdout_years"], 3)
        self.assertEqual(base["holdout_years"], 0)
        self.assertEqual(res["horizons"], base["horizons"])
        self.assertTrue(all("reserved" not in c for c in res["cases"]))

    def test_periodo_corto_trae_los_anos_pedidos(self):
        res = run({"X": long_df(periodic())}, holdout_defn(holdout_years=5, start="2021-11-05"))
        self.assertIs(res["holdout_skipped"], True)
        self.assertEqual(res["holdout_years"], 5)

    def test_sin_campo_reserva_3(self):
        res = run({"X": long_df(periodic())}, holdout_defn())
        self.assertEqual(res["holdout"]["years"], 3)

    def test_reserva_cero_como_antes(self):
        df = long_df(periodic())
        res = run({"X": df}, holdout_defn(holdout_years=0))
        self.assertIsNone(res["holdout"])
        self.assertIs(res["holdout_skipped"], False)
        first = int(df.index.searchsorted(pd.Timestamp("2016-11-05")))
        expected = [e for e in periodic() if e >= first and e + 1 < len(df)]
        self.assertEqual(res["horizons"][0]["n"], len(expected))
        self.assertEqual(res["cases_total"], len([e for e in periodic() if e >= first]))
