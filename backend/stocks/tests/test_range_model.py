import fcntl
import json
import os
import shutil
from datetime import date, timedelta
from unittest import mock

import numpy as np
import pandas as pd
from django.conf import settings
from django.test import SimpleTestCase, override_settings

from stocks import range_model
from stocks.range_features import market_group

N = 1500
IDX = pd.bdate_range("2018-01-01", periods=N)
SYMS = [f"V{i}.MC" if i < 10 else f"V{i}" for i in range(20)]
ANN = list(range(40, N, 63))
LGB = {"n_estimators": 20, "min_child_samples": 20, "learning_rate": 0.3}
NOW = IDX[-1].date()


def _frame(c: np.ndarray, seed: int) -> pd.DataFrame:
    r = np.random.default_rng(seed)
    return pd.DataFrame({"Open": c, "High": c * 1.01, "Low": c * 0.99, "Close": c,
                         "Volume": r.integers(1_000, 100_000, len(c)).astype(float)}, index=IDX[:len(c)])


def _walk(seed: int, vol: float, n: int = N, boost: list[int] | None = None, start: float = 100.0) -> np.ndarray:
    r = np.random.default_rng(seed).normal(0, vol, n)
    for p in boost or []:
        if p < n:
            r[p] *= 3
    return start * np.exp(np.cumsum(r))


def _data() -> dict[str, pd.DataFrame]:
    d = {}
    for i, s in enumerate(SYMS):
        vol = 0.01 + 0.02 * (i / 19)
        d[s] = _frame(_walk(i, vol, boost=ANN), i)
    d["^IBEX"] = _frame(_walk(901, 0.01), 901)
    d["^GSPC"] = _frame(_walk(902, 0.01), 902)
    d["^VIX"] = _frame(_walk(903, 0.02, start=20), 903)
    return d


def _earnings(symbols, refresh=True):
    ts = [pd.Timestamp(IDX[k]).tz_localize("UTC") + pd.Timedelta(hours=7) for k in ANN]
    ts += [pd.Timestamp(IDX[N - 1] + pd.offsets.BDay(3)).tz_localize("UTC") + pd.Timedelta(hours=7)]
    return {s: list(ts) for s in symbols}


def _vols(refresh=True):
    return (pd.Series(_walk(904, 0.02, start=90), index=IDX), pd.Series(_walk(905, 0.02, start=20), index=IDX))


def _meta():
    return {s: {"group": market_group(s), "sector": "S1" if i % 2 else "S2", "industry": "I1"}
            for i, s in enumerate(SYMS)}


@override_settings(RANGE_LGB_PARAMS=LGB)
class RangeModelTests(SimpleTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.data = _data()

    def setUp(self):
        range_model._reset()
        for f in settings.RANGE_MODEL_DIR.glob("*"):
            shutil.rmtree(f) if f.is_dir() else f.unlink()
        self.symbols_asked = []

        def get_series(symbols, on_progress=None, now=None):
            self.symbols_asked.append(list(symbols))
            return ({s: self.data[s] for s in symbols if s in self.data},
                    [s for s in symbols if s not in self.data])

        self.live = {}  # símbolo -> serie con la cola en vivo que añade stored_ohlc

        self.stored_asked = []
        self.stored_until = None  # si se pone, el almacén solo llega a esa fecha
        self.stale_symbols = []  # lo que devuelve price_store.stale

        def stored(symbols):
            self.stored_asked.append(list(symbols))
            cut = (lambda df: df) if self.stored_until is None else (lambda df: df.loc[:self.stored_until])
            return {s: (NOW, cut(self.data[s])) for s in symbols if s in self.data}

        def stored_ohlc(symbols, period):
            return {s: self.live.get(s, self.data[s]) for s in symbols if s in self.data}

        def resolve_symbol(symbol):
            return None, ("EU" if symbol.endswith((".MC", ".DE")) else "US"), "EUR"

        for target, new in (("stocks.range_model.market_data.resolve_symbol", resolve_symbol),
                            ("stocks.range_model.price_store.get_series", get_series),
                            ("stocks.range_model.price_store.stored", stored),
                            ("stocks.range_model.price_store.stale", self._stale),
                            ("stocks.range_model.market_data.stored_ohlc", stored_ohlc),
                            ("stocks.range_model.earnings_for", _earnings),
                            ("stocks.range_model.vol_indices", _vols),
                            ("stocks.range_model.universe_meta", _meta)):
            p = mock.patch(target, side_effect=new)
            p.start()
            self.addCleanup(p.stop)

    def _stale(self, symbols, now=None):
        return [s for s in self.stale_symbols if s in symbols]

    def _train(self):
        return range_model.train(now=NOW)

    def _meta_path(self, meta):
        return settings.RANGE_MODEL_DIR / "models" / meta["dir"] / "meta.json"

    def test_train_anota_las_series_viejas(self):
        two = list(_meta())[:2]
        self.stale_symbols = [*two, "^VIX"]
        meta = self._train()
        self.assertEqual(meta["stale_inputs"], 3)
        self.assertEqual(meta["stale_refs"], ["^VIX"])
        written = json.loads(self._meta_path(meta).read_text())
        self.assertEqual(written["stale_inputs"], 3)
        self.assertEqual(written["stale_refs"], ["^VIX"])
        self.assertEqual(range_model.load().stale_inputs, 3)

    def test_train_sin_series_viejas(self):
        meta = self._train()
        written = json.loads(self._meta_path(meta).read_text())
        self.assertEqual(written["stale_inputs"], 0)
        self.assertEqual(written["stale_refs"], [])
        self.assertEqual(range_model.load().stale_inputs, 0)

    def test_meta_antiguo_sin_stale_inputs(self):
        self.stale_symbols = list(_meta())[:2]
        meta = self._train()
        path = self._meta_path(meta)
        written = json.loads(path.read_text())
        self.assertEqual(written["stale_inputs"], 2)
        del written["stale_inputs"], written["stale_refs"]
        path.write_text(json.dumps(written))
        range_model._reset()
        model = range_model.load()
        self.assertIsNotNone(model)
        self.assertEqual(model.stale_inputs, 0)

    def _current_dir(self):
        name = json.loads((settings.RANGE_MODEL_DIR / "current.json").read_text())["dir"]
        return settings.RANGE_MODEL_DIR / "models" / name

    def test_entrena_y_guarda(self):
        meta = self._train()
        for key in ("trained", "k", "coverage80", "coverage50", "ok", "dir"):
            self.assertIn(key, meta)
        self.assertEqual(meta["trained"], NOW.isoformat())
        self.assertEqual(set(meta["k"]), {"1", "5", "20"})
        for h in meta["k"].values():
            self.assertEqual(set(h), {"0", "1"})
            for v in h.values():
                self.assertTrue(0.8 <= v <= 3.0)
        folder = self._current_dir()
        self.assertEqual(folder.name, meta["dir"])
        self.assertEqual(len(list(folder.glob("*.joblib"))), 21)
        self.assertTrue((folder / "meta.json").exists())
        self.assertEqual(range_model.load().trained, NOW)

    def test_puntero_cambia_al_final(self):
        events = []
        real_dump, real_replace = range_model.joblib.dump, os.replace

        def dump(obj, path, *a, **k):
            events.append("dump")
            return real_dump(obj, path, *a, **k)

        def replace(src, dst, *a, **k):
            if str(dst).endswith("current.json"):
                folders = list((settings.RANGE_MODEL_DIR / "models").iterdir())
                new = max(folders, key=lambda f: f.stat().st_mtime_ns)
                events.append(("puntero", events.count("dump"), (new / "meta.json").exists()))
            return real_replace(src, dst, *a, **k)

        with mock.patch("stocks.range_model.joblib.dump", side_effect=dump), \
                mock.patch("stocks.range_model.os.replace", side_effect=replace):
            self._train()
        self.assertEqual(events[-1], ("puntero", 21, True))
        self.assertEqual(events.count("dump"), 21)
        first = range_model.load()
        self.assertEqual(first.trained, NOW)
        later = NOW + timedelta(days=1)
        range_model.train(now=later)
        self.assertEqual(range_model.load().trained, later)
        range_model.train(now=NOW + timedelta(days=2))
        self.assertLessEqual(len(list((settings.RANGE_MODEL_DIR / "models").iterdir())), 2)
        self.assertEqual(range_model.load().trained, NOW + timedelta(days=2))

    def test_modelo_ilegible_es_none(self):
        self._train()
        self.assertIsNotNone(range_model.load())
        next(self._current_dir().glob("*.joblib")).write_bytes(b"")
        os.utime(settings.RANGE_MODEL_DIR / "current.json",
                 ns=(1, (settings.RANGE_MODEL_DIR / "current.json").stat().st_mtime_ns + 10_000_000))
        self.assertIsNone(range_model.load())

    def test_segundo_entreno_ocupado(self):
        settings.RANGE_MODEL_DIR.mkdir(parents=True, exist_ok=True)
        with open(settings.RANGE_MODEL_DIR / "training.lock", "a") as f:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertTrue(range_model.training_now())
            with self.assertRaises(range_model.TrainingBusy):
                self._train()
            self.assertFalse((settings.RANGE_MODEL_DIR / "models").exists())
        self.assertFalse(range_model.training_now())

    def test_control_fuera_de_muestra(self):
        panels = []
        real_panel = range_model.build_panel

        def spy(*a, **kw):
            out = real_panel(*a, **kw)
            panels.append(out)
            return out

        got = {"k": [], "cov": []}
        real_k, real_cov = range_model._best_k, range_model._coverages

        def best_k(y, Q):
            got["k"].append(np.array(y))
            return real_k(y, Q)

        def cov(ys, qs):
            got["cov"].extend(ys)
            return real_cov(ys, qs)

        with mock.patch("stocks.range_model.build_panel", side_effect=spy), \
                mock.patch("stocks.range_model._best_k", side_effect=best_k), \
                mock.patch("stocks.range_model._coverages", side_effect=cov):
            self._train()
        panel = panels[0]
        by_value: dict[float, set] = {}
        for h in (1, 5, 20):
            for d, y in zip(panel["date"], panel[f"y_{h}"]):
                if not np.isnan(y):
                    by_value.setdefault(float(y), set()).add(d)

        def dates_of(arrays):
            out = set()
            for arr in arrays:
                for y in arr:
                    out |= by_value[float(y)]
            return out

        calib, test = dates_of(got["k"]), dates_of(got["cov"])
        self.assertTrue(calib and test)
        self.assertLess(max(calib), min(test))
        self.assertFalse(calib & test)

    def test_cuantiles_ordenados(self):
        self._train()
        model = range_model.load()
        self.assertIsNotNone(model)
        pred = range_model.predict("V3.MC", model)
        self.assertIsNotNone(pred)
        self.assertFalse(pred["extrapolated"])
        widths = []
        for h in (1, 5, 20):
            q = pred["quantiles"][h]
            vals = [q[a] for a in (0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95)]
            self.assertEqual(vals, sorted(vals))
            widths.append(q[0.9] - q[0.1])
        self.assertLess(widths[0], widths[1])
        self.assertLess(widths[1], widths[2])

    def test_banda_mas_ancha_con_resultados(self):
        self._train()
        model = range_model.load()
        with_res = range_model.predict("V12", model)
        self.assertEqual(with_res["earnings_session"], 3)
        self.assertEqual(with_res["earnings_date"], (IDX[N - 1] + pd.offsets.BDay(3)).date())
        with mock.patch("stocks.range_model.earnings_for",
                        side_effect=lambda s, refresh=True: {x: [] for x in s}):
            without = range_model.predict("V12", model)
        self.assertIsNone(without["earnings_session"])
        # el anuncio cae a 3 sesiones: res_en_1 es 0; se compara el horizonte 5 y, con el anuncio a 1, el 1
        w5 = with_res["quantiles"][5][0.9] - with_res["quantiles"][5][0.1]
        n5 = without["quantiles"][5][0.9] - without["quantiles"][5][0.1]
        self.assertGreater(w5, n5)

    def test_banda_a_una_sesion_con_resultados(self):
        self._train()
        model = range_model.load()

        def earn(symbols, refresh=True):
            ann = pd.Timestamp(IDX[N - 1] + pd.offsets.BDay(1)).tz_localize("UTC") + pd.Timedelta(hours=7)
            return {s: [ann] for s in symbols}

        with mock.patch("stocks.range_model.earnings_for", side_effect=earn):
            with_res = range_model.predict("V12", model)
        with mock.patch("stocks.range_model.earnings_for",
                        side_effect=lambda s, refresh=True: {x: [] for x in s}):
            without = range_model.predict("V12", model)
        self.assertEqual(with_res["earnings_session"], 1)
        w = with_res["quantiles"][1][0.9] - with_res["quantiles"][1][0.1]
        n = without["quantiles"][1][0.9] - without["quantiles"][1][0.1]
        self.assertGreaterEqual(w, 1.5 * n)

    def _con_fila_de_hoy(self, price=123.0):
        df = self.data["V3.MC"]
        nxt = IDX[-1] + pd.offsets.BDay(1)
        row = df.iloc[[-1]].copy()
        row.index = pd.DatetimeIndex([nxt])
        row[["Open", "High", "Low", "Close"]] = price
        self.live["V3.MC"] = pd.concat([df, row])
        return nxt

    @staticmethod
    def _madrid(day, hour):
        return pd.Timestamp(day).tz_localize("Europe/Madrid").replace(hour=hour).to_pydatetime()

    def test_nace_en_el_ultimo_cierre_de_la_grafica(self):
        self._train()
        model = range_model.load()
        nxt = self._con_fila_de_hoy()
        pred = range_model.predict("V3.MC", model, now=self._madrid(nxt, 18))
        # el resto del grupo llega a IDX[-1]: el abanico nace en el corte común, con una sesión de desfase
        self.assertEqual(pred["as_of"], IDX[-1].date())
        self.assertEqual(pred["behind"], 1)
        self.assertEqual(pred["last_close"], float(self.data["V3.MC"]["Close"].iloc[-1]))

    def test_sesion_abierta_no_cuenta(self):
        self._train()
        model = range_model.load()
        nxt = self._con_fila_de_hoy()
        pred = range_model.predict("V3.MC", model, now=self._madrid(nxt, 12))
        self.assertEqual(pred["as_of"], IDX[-1].date())
        self.assertEqual(pred["last_close"], float(self.data["V3.MC"]["Close"].iloc[-1]))
        self.assertNotEqual(pred["last_close"], 123.0)

    def test_cola_en_vivo_no_cambia_la_prediccion(self):
        self._train()
        model = range_model.load()
        nxt = self._con_fila_de_hoy(123.0)
        now = self._madrid(nxt, 12)
        with mock.patch("stocks.range_model.build_panel", wraps=range_model.build_panel) as bp:
            a = range_model.predict("V3.MC", model, now=now)
            self._con_fila_de_hoy(131.0)
            b = range_model.predict("V3.MC", model, now=now)
        self.assertEqual(bp.call_count, 1)
        self.assertEqual(a, b)

    def test_prediccion_en_cache_y_sin_descargar(self):
        self._train()
        model = range_model.load()
        self.symbols_asked.clear()
        with mock.patch("stocks.range_model.build_panel", wraps=range_model.build_panel) as bp:
            a = range_model.predict("V3.MC", model)
            b = range_model.predict("V3.MC", model)
        self.assertEqual(bp.call_count, 1)
        self.assertEqual(a, b)
        self.assertEqual(self.symbols_asked, [])

    def test_pred_cache_200(self):
        self.assertEqual(range_model.PRED_CACHE_SIZE, 200)
        self._train()
        model = range_model.load()
        with mock.patch.object(range_model, "PRED_CACHE_SIZE", 3):
            for sym in ("V1.MC", "V2.MC", "V3.MC", "V4.MC"):
                range_model.predict(sym, model)
        self.assertEqual(len(range_model._PRED_CACHE), 3)
        self.assertNotIn("V1.MC", range_model._PRED_CACHE)

    def _con_dividendo(self):
        df = self.data["V3.MC"]
        ratio = np.where(np.arange(len(df)) < N - 100, 0.9, 1.0)
        six = df.copy()
        six["Adj Close"] = six["Close"] * ratio
        self.data = dict(self.data)
        self.data["V3.MC"] = six
        return six

    def test_entradas_iguales_a_auto_adjust(self):
        from stocks import price_store
        self._train()
        model = range_model.load()
        six = self._con_dividendo()
        panels = []
        real = range_model.build_panel

        def spy(*a, **kw):
            out = real(*a, **kw)
            panels.append(out)
            return out

        with mock.patch("stocks.range_model.build_panel", side_effect=spy):
            range_model.predict("V3.MC", model)
            range_model._PRED_CACHE.clear()
            self.data["V3.MC"] = price_store.adjusted(six)  # la misma serie ya ajustada, sin Adj Close
            range_model.predict("V3.MC", model)
        pd.testing.assert_frame_equal(panels[0], panels[1])

    def test_ancla_nominal(self):
        self._train()
        model = range_model.load()
        six = self._con_dividendo()
        pred = range_model.predict("V3.MC", model)
        self.assertEqual(pred["last_close"], float(six["Close"].iloc[-1]))

    def _cierre(self, day):
        return self._madrid(day, 20)

    def test_entradas_iguales_al_entrenamiento(self):
        from stocks import price_store
        self.stored_until = IDX[-2]
        row, ctx = range_model.prediction_row("V0.MC", now=self._cierre(IDX[-1]))
        self.assertEqual(ctx["as_of"], IDX[-2].date())
        self.assertEqual(ctx["behind"], 1)
        prices = {s: price_store.adjusted(self.data[s].loc[:IDX[-2]]) for s in SYMS if s != "V0.MC"}
        prices["V0.MC"] = price_store.adjusted(self.data["V0.MC"])  # una sesión más cerrada
        refs = range_model._refs({r: self.data[r].loc[:IDX[-2]] for r in range_model.REFS})
        panel = range_model.training_panel(prices, refs, _meta(), _earnings(list(prices)))
        want = panel[(panel["date"] == IDX[-2]) & (panel["symbol"] == "V0.MC")]
        self.assertEqual(len(want), 1)
        from stocks.range_features import FEATURES
        np.testing.assert_allclose(row[FEATURES].to_numpy(float), want[FEATURES].to_numpy(float),
                                   rtol=1e-9, equal_nan=True)

    def test_prediccion_descarta_los_valores_del_grupo_con_poca_historia(self):
        short = dict(self.data)
        short["VS.MC"] = _frame(_walk(77, 0.01, n=200), 77)  # menos de MIN_SESSIONS sesiones
        self.data = short
        meta = {**_meta(), "VS.MC": {"group": "ibex", "sector": "S1", "industry": "I1"}}
        panels = []
        real = range_model.build_panel

        def spy(prices, *a, **kw):
            panels.append(set(prices))
            return real(prices, *a, **kw)

        with mock.patch("stocks.range_model.universe_meta", side_effect=lambda: meta), \
                mock.patch("stocks.range_model.build_panel", side_effect=spy):
            self.assertIsNotNone(range_model.prediction_row("V0.MC"))
        self.assertEqual(len(panels), 1)
        self.assertNotIn("VS.MC", panels[0])
        self.assertIn("V1.MC", panels[0])

    def test_dos_entrenamientos_el_mismo_dia_no_comparten_cache(self):
        self._train()
        first = range_model.predict("V0.MC", range_model.load())
        range_model.train(now=NOW, lgb_params={**LGB, "n_estimators": 3, "learning_rate": 0.05})
        second = range_model.predict("V0.MC", range_model.load())
        self.assertEqual(range_model.load().trained, NOW)
        self.assertNotEqual(first["quantiles"], second["quantiles"])

    def test_valor_por_delante_del_universo(self):
        self._train()
        model = range_model.load()
        self.stored_until = IDX[-2]
        pred = range_model.predict("V0.MC", model, now=self._cierre(IDX[-1]))
        self.assertEqual(pred["behind"], 1)
        self.assertEqual(pred["as_of"], IDX[-2].date())
        self.assertEqual(pred["last_close"], float(self.data["V0.MC"]["Close"].loc[IDX[-2]]))
        range_model._PRED_CACHE.clear()
        self.stored_until = IDX[-4]
        pred = range_model.predict("V0.MC", model, now=self._cierre(IDX[-1]))
        self.assertIsNone(pred["quantiles"])
        self.assertEqual(pred["behind"], 3)
        self.assertEqual(pred["as_of"], IDX[-4].date())

    def test_corte_ignora_un_rezagado(self):
        T = IDX[-1]
        back = IDX[-6]
        self.assertEqual(range_model.group_cut([T] * 9 + [back], T), T)
        self.assertEqual(range_model.group_cut([T] * 8 + [back] * 2, T), back)
        self.assertEqual(range_model.group_cut([T] * 10, IDX[-2]), IDX[-2])

    def test_prediccion_solo_lee_su_grupo(self):
        self._train()
        model = range_model.load()
        self.stored_asked.clear()
        self.assertIsNotNone(range_model.predict("V0.MC", model))
        asked = {s for call in self.stored_asked for s in call}
        self.assertTrue(asked)
        self.assertLessEqual(asked, {s for s in SYMS if s.endswith(".MC")} | set(range_model.REFS))

    def test_calidad_insuficiente(self):
        with mock.patch("stocks.range_model._coverages", return_value=(0.60, 0.50)):
            meta = self._train()
        self.assertEqual(meta["coverage80"], 0.60)
        self.assertFalse(meta["ok"])

    def test_poca_historia(self):
        self._train()
        model = range_model.load()
        short = dict(self.data)
        short["SHORT"] = _frame(_walk(77, 0.01, n=200), 77)
        self.data = short
        self.assertIsNone(range_model.predict("SHORT", model))

    def test_extrapolado(self):
        self._train()
        model = range_model.load()
        extra = dict(self.data)
        extra["XYZ.DE"] = _frame(_walk(78, 0.015), 78)
        self.data = extra
        pred = range_model.predict("XYZ.DE", model)
        self.assertTrue(pred["extrapolated"])
