from datetime import timedelta
from pathlib import Path
from unittest import mock
from urllib.parse import quote

import numpy as np
import pandas as pd
from django.conf import settings
from django.test import TestCase
from django.utils import timezone

from stocks import price_store
from stocks.models import PriceSeries

FIELDS = ["Open", "High", "Low", "Close", "Adj Close", "Volume"]


def frame(symbols, n=10):
    """Simula la salida de yf.download multi-símbolo con auto_adjust=False (columnas MultiIndex campo/símbolo)."""
    idx = pd.date_range("2024-01-01", periods=n, tz="UTC")
    cols = pd.MultiIndex.from_product([FIELDS, symbols])
    df = pd.DataFrame(np.arange(1, n * len(cols) + 1, dtype=float).reshape(n, len(cols)), index=idx, columns=cols)
    for sym in symbols:
        df[("Adj Close", sym)] = df[("Close", sym)] * 0.9
    return df


def fake_download(chunk, **kwargs):
    return frame(list(chunk))


def store_path(symbol):
    return Path(settings.PRICE_STORE_DIR) / (quote(symbol, safe="") + ".npz")


@mock.patch("stocks.price_store.time.sleep")
@mock.patch("stocks.price_store.yf.download")
class PriceStoreTests(TestCase):
    def setUp(self):
        price_store.clear_cache()
        for f in Path(settings.PRICE_STORE_DIR).glob("*"):
            f.unlink()

    def test_lectura_usa_cache_en_memoria(self, dl, sleep):
        dl.side_effect = fake_download
        price_store.get_series(["AAA", "BBB"])
        PriceSeries.objects.update(updated_at=timezone.now() - timedelta(hours=2))
        price_store.clear_cache()
        with mock.patch("stocks.price_store.np.load", wraps=np.load) as load:
            first, _ = price_store.get_series(["AAA", "BBB"])
            second, _ = price_store.get_series(["AAA", "BBB"])
        self.assertEqual(load.call_count, 2)
        self.assertIs(first["AAA"], second["AAA"])

    def test_newer_row_is_read_again(self, dl, sleep):
        dl.side_effect = fake_download
        price_store.get_series(["AAA"])
        with mock.patch("stocks.price_store.np.load", wraps=np.load) as load:
            old, _ = price_store.get_series(["AAA"])
            self.assertEqual(load.call_count, 0)
            new_df = frame(["AAA"], n=15).xs("AAA", axis=1, level=1)
            new_df.index = new_df.index.tz_localize(None)
            price_store.save("AAA", new_df, timezone.now() + timedelta(seconds=5))
            price_store.clear_cache()
            load.reset_mock()
            series, _ = price_store.get_series(["AAA"], now=timezone.now() + timedelta(seconds=6))
        self.assertEqual(load.call_count, 1)
        self.assertEqual(len(old["AAA"]), 10)
        self.assertEqual(len(series["AAA"]), 15)

    def test_guarda_fichero_npz_y_fila_sin_datos(self, dl, sleep):
        dl.side_effect = fake_download
        series, _ = price_store.get_series(["AAA"])
        self.assertTrue(store_path("AAA").exists())
        row = PriceSeries.objects.get(symbol="AAA")
        self.assertEqual(row.last_session, series["AAA"].index[-1].date())
        self.assertNotIn("data", [f.name for f in PriceSeries._meta.get_fields()])
        with np.load(store_path("AAA"), allow_pickle=False) as z:
            self.assertEqual(sorted(z.files), ["columns", "index", "values"])
            self.assertEqual(z["index"].dtype, np.int64)
            self.assertEqual(z["values"].dtype, np.float64)

    def test_simbolo_con_circunflejo(self, dl, sleep):
        dl.side_effect = fake_download
        price_store.get_series(["^IBEX"])
        self.assertTrue((Path(settings.PRICE_STORE_DIR) / "%5EIBEX.npz").exists())
        price_store.clear_cache()
        self.assertEqual(len(price_store.stored(["^IBEX"])["^IBEX"][1]), 10)

    def test_ajustada_igual_que_auto_adjust(self, dl, sleep):
        idx = pd.date_range("2024-01-01", periods=3)
        df = pd.DataFrame(
            {"Open": [10.0, 11.0, 12.0], "High": [11.0, 12.0, 13.0], "Low": [9.0, 10.0, 11.0], "Close": [10.0, 10.0, 9.3],
             "Adj Close": [9.3, 9.3, 9.3], "Volume": [5.0, 6.0, 7.0]},
            index=idx,
        )
        adj = price_store.adjusted(df)
        ratio = df["Adj Close"] / df["Close"]
        self.assertEqual(list(adj.columns), ["Open", "High", "Low", "Close", "Volume"])
        pd.testing.assert_series_equal(adj["Close"], df["Adj Close"], check_names=False)
        for col in ("Open", "High", "Low"):
            pd.testing.assert_series_equal(adj[col], df[col] * ratio, check_names=False)
        pd.testing.assert_series_equal(adj["Volume"], df["Volume"])
        nom = price_store.nominal(df)
        self.assertNotIn("Adj Close", nom.columns)
        pd.testing.assert_series_equal(nom["Close"], df["Close"])

    def test_serie_solo_close(self, dl, sleep):
        idx = pd.date_range("2024-01-01", periods=4)
        df = pd.DataFrame({"Close": [1.0, 2.0, 3.0, 4.0]}, index=idx)
        price_store.save("@VVIX", df, timezone.now())
        price_store.clear_cache()
        got = price_store.stored(["@VVIX"])["@VVIX"][1]
        self.assertEqual(list(got.columns), ["Close"])
        self.assertTrue(price_store.adjusted(got).equals(price_store.nominal(got)))

    def test_fila_sin_fichero_se_baja(self, dl, sleep):
        dl.side_effect = fake_download
        price_store.get_series(["AAA"])
        store_path("AAA").unlink()
        self.assertEqual(price_store.stored(["AAA"]), {})
        self.assertFalse(PriceSeries.objects.filter(symbol="AAA").exists())
        dl.reset_mock()
        series, missing = price_store.get_series(["AAA"])
        dl.assert_called_once()
        self.assertIn("AAA", series)
        self.assertEqual(missing, [])

    def test_downloads_and_stores(self, dl, sleep):
        dl.side_effect = fake_download
        series, missing = price_store.get_series(["AAA"])
        self.assertEqual(missing, [])
        self.assertEqual(list(series["AAA"].columns), FIELDS)
        self.assertTrue(series["AAA"].index.is_monotonic_increasing)
        self.assertIsNone(series["AAA"].index.tz)
        self.assertEqual(PriceSeries.objects.filter(symbol="AAA").count(), 1)
        kw = dl.call_args.kwargs
        self.assertEqual(kw["period"], "max")
        self.assertFalse(kw["auto_adjust"])

    def test_fresh_not_downloaded(self, dl, sleep):
        dl.side_effect = fake_download
        price_store.get_series(["AAA"])
        PriceSeries.objects.update(updated_at=timezone.now() - timedelta(hours=2))
        dl.reset_mock()
        series, missing = price_store.get_series(["AAA"])
        dl.assert_not_called()
        self.assertIn("AAA", series)
        self.assertEqual(missing, [])

    def test_stale_se_actualiza_de_forma_incremental(self, dl, sleep):
        dl.side_effect = fake_download
        price_store.get_series(["AAA"])
        PriceSeries.objects.update(updated_at=timezone.now() - timedelta(hours=25))
        dl.reset_mock()
        dl.side_effect = lambda chunk, **kw: frame(list(chunk), n=20)
        series, _ = price_store.get_series(["AAA"])
        dl.assert_called_once()
        self.assertNotIn("period", dl.call_args.kwargs)
        self.assertIn("start", dl.call_args.kwargs)
        self.assertEqual(len(series["AAA"]), 20)
        self.assertEqual(PriceSeries.objects.count(), 1)
        self.assertGreater(PriceSeries.objects.get(symbol="AAA").updated_at, timezone.now() - timedelta(hours=1))

    def test_batches_of_50_with_progress(self, dl, sleep):
        dl.side_effect = fake_download
        symbols = [f"S{i}" for i in range(120)]
        progress = mock.Mock()
        series, missing = price_store.get_series(symbols, on_progress=progress)
        self.assertEqual([len(c.args[0]) for c in dl.call_args_list], [50, 50, 20])
        self.assertEqual(progress.call_args_list, [mock.call(50, 120), mock.call(100, 120), mock.call(120, 120)])
        self.assertEqual(len(series), 120)
        self.assertEqual(missing, [])

    def test_failed_batch_retried_once_then_missing(self, dl, sleep):
        def download(chunk, **kw):
            if "S0" in chunk:
                raise RuntimeError("boom")
            return frame(list(chunk))

        dl.side_effect = download
        symbols = [f"S{i}" for i in range(60)]
        series, missing = price_store.get_series(symbols)
        self.assertEqual(sorted(missing), sorted(symbols[:50]))
        self.assertEqual(sorted(series), sorted(symbols[50:]))
        # primera tanda: 2 intentos; segunda: 1
        self.assertEqual(dl.call_count, 3)

    def _store_old(self, symbol="AAA", hours=30):
        dl_frame = frame([symbol]).xs(symbol, axis=1, level=1)
        price_store.save(symbol, price_store._clean(dl_frame), timezone.now() - timedelta(hours=hours))
        price_store.clear_cache()
        return PriceSeries.objects.get(symbol=symbol).updated_at

    def test_descarga_fallida_usa_la_guardada(self, dl, sleep):
        stamp = self._store_old()
        dl.side_effect = RuntimeError("boom")
        series, missing = price_store.get_series(["AAA"])
        self.assertEqual(missing, [])
        self.assertIn("AAA", series)
        self.assertEqual(len(series["AAA"]), 10)
        self.assertEqual(PriceSeries.objects.get(symbol="AAA").updated_at, stamp)

    def test_descarga_vacia_usa_la_guardada(self, dl, sleep):
        stamp = self._store_old()
        dl.side_effect = lambda chunk, **kw: frame(["OTRO"])
        series, missing = price_store.get_series(["AAA"])
        self.assertEqual(missing, [])
        self.assertIn("AAA", series)
        self.assertEqual(PriceSeries.objects.get(symbol="AAA").updated_at, stamp)

    def test_descarga_fallida_sin_guardada_sigue_missing(self, dl, sleep):
        dl.side_effect = RuntimeError("boom")
        series, missing = price_store.get_series(["AAA"])
        self.assertEqual(missing, ["AAA"])
        self.assertEqual(series, {})

    def test_stale_lista_los_viejos(self, dl, sleep):
        self._store_old("AAA", hours=30)
        self._store_old("BBB", hours=2)
        self._store_old("CCC", hours=24)
        now = timezone.now() + timedelta(seconds=1)
        self.assertEqual(price_store.stale(["CCC", "ZZZ", "BBB", "AAA"], now), ["CCC", "AAA"])
        self.assertEqual(price_store.stale(["BBB"], now), [])

    def test_empty_download_without_exception_is_retried(self, dl, sleep):
        dl.side_effect = [pd.DataFrame(), frame(["AAA"])]
        series, missing = price_store.get_series(["AAA"])
        self.assertEqual(dl.call_count, 2)
        sleep.assert_called_once_with(price_store.RETRY_PAUSE)
        self.assertEqual(missing, [])
        self.assertIn("AAA", series)

    def test_batch_without_any_symbol_data_fails_after_retry(self, dl, sleep):
        dl.side_effect = lambda chunk, **kw: pd.DataFrame()
        series, missing = price_store.get_series(["AAA", "BBB"])
        self.assertEqual(dl.call_count, 2)
        self.assertEqual(sorted(missing), ["AAA", "BBB"])
        self.assertEqual(series, {})

    def test_rows_without_close_are_dropped_everywhere(self, dl, sleep):
        def download(chunk, **kw):
            raw = frame(list(chunk))
            raw.loc[raw.index[3], ("Close", "AAA")] = np.nan
            raw.loc[raw.index[3], ("Volume", "AAA")] = 500.0
            return raw

        dl.side_effect = download
        series, _ = price_store.get_series(["AAA"])
        self.assertEqual(len(series["AAA"]), 9)
        self.assertFalse(series["AAA"]["Close"].isna().any())
        with np.load(store_path("AAA"), allow_pickle=False) as z:
            self.assertEqual(len(z["index"]), 9)
            self.assertFalse(np.isnan(z["values"][:, list(z["columns"]).index("Close")]).any())

    def test_stored_dirty_series_is_cleaned_on_read(self, dl, sleep):
        df = frame(["AAA"]).xs("AAA", axis=1, level=1)
        df.index = df.index.tz_localize(None)
        df = pd.concat([df, df.iloc[[2]]]).iloc[::-1]
        df.iloc[0, df.columns.get_loc("Close")] = np.nan
        with open(store_path("AAA"), "wb") as fh:
            np.savez_compressed(
                fh, index=df.index.as_unit("ns").asi8, values=df.to_numpy(dtype="float64"), columns=np.array(list(df.columns), dtype="U")
            )
        PriceSeries.objects.create(symbol="AAA", updated_at=timezone.now(), last_session=df.index.max().date())
        series, _ = price_store.get_series(["AAA"])
        dl.assert_not_called()
        out = series["AAA"]
        self.assertTrue(out.index.is_monotonic_increasing)
        self.assertTrue(out.index.is_unique)
        self.assertFalse(out["Close"].isna().any())

    def test_downloaded_series_matches_stored(self, dl, sleep):
        from stocks import signal_cache

        def precise(chunk, **kwargs):
            raw = frame(list(chunk))
            return raw / 3.0 + 1 / 7.0  # muchos decimales

        dl.side_effect = precise
        series, _ = price_store.get_series(["AAA"])
        price_store.clear_cache()
        stored = price_store.stored(["AAA"])["AAA"][1]
        self.assertEqual(signal_cache.fingerprint(series["AAA"]), signal_cache.fingerprint(stored))

    def test_missing_symbol_listed(self, dl, sleep):
        dl.side_effect = lambda chunk, **kw: frame(["AAA"])
        series, missing = price_store.get_series(["AAA", "ZZZ"])
        self.assertEqual(missing, ["ZZZ"])
        self.assertIn("AAA", series)
        self.assertFalse(PriceSeries.objects.filter(symbol="ZZZ").exists())


def _values(dates, close_mult=1.0, adj_mult=1.0):
    """Valores deterministas por fecha, para que lo guardado y lo descargado coincidan en las fechas comunes."""
    days = np.array([(d - pd.Timestamp("2024-01-01")).days for d in dates], dtype=float)
    close = (100.0 + days) * close_mult
    return pd.DataFrame(
        {"Open": close - 1, "High": close + 1, "Low": close - 2, "Close": close, "Adj Close": (100.0 + days) * 0.9 * adj_mult,
         "Volume": 1000.0 + days},
        index=pd.DatetimeIndex(dates),
    )


def _raw(symbols, dates, **kw):
    """Salida simulada de yf.download multi-símbolo (MultiIndex campo/símbolo, con zona horaria)."""
    per = {s: _values(dates, **kw) for s in symbols}
    df = pd.concat({f: pd.DataFrame({s: per[s][f] for s in symbols}) for f in FIELDS}, axis=1)
    df.index = df.index.tz_localize("UTC")
    return df


@mock.patch("stocks.price_store.time.sleep")
@mock.patch("stocks.price_store.yf.download")
class IncrementalTests(TestCase):
    NOW = timezone.make_aware(pd.Timestamp("2024-03-02 12:00").to_pydatetime())

    def setUp(self):
        price_store.clear_cache()
        for f in Path(settings.PRICE_STORE_DIR).glob("*"):
            f.unlink()

    def _store(self, symbol="AAA", hours=25):
        old = pd.date_range("2024-01-01", "2024-03-01")
        price_store.save(symbol, _values(old), self.NOW - timedelta(hours=hours))
        price_store.clear_cache()

    def _router(self, short_dates, full_dates=None, **short_kw):
        full_dates = full_dates if full_dates is not None else pd.date_range("2023-06-01", "2024-03-05")

        def download(chunk, **kw):
            if kw.get("period") == "max":
                return _raw(list(chunk), full_dates)
            return _raw(list(chunk), short_dates, **short_kw)

        return download

    @staticmethod
    def _full_calls(dl):
        return [c for c in dl.call_args_list if c.kwargs.get("period") == "max"]

    def test_incremental_pide_solo_los_ultimos_dias(self, dl, sleep):
        self._store()
        dl.side_effect = self._router(pd.date_range("2024-02-20", "2024-03-05"))
        series, missing = price_store.get_series(["AAA"], now=self.NOW)
        self.assertEqual(dl.call_count, 1)
        kw = dl.call_args.kwargs
        self.assertEqual(str(kw["start"])[:10], "2024-02-20")
        self.assertNotIn("period", kw)
        self.assertFalse(kw["auto_adjust"])
        df = series["AAA"]
        self.assertEqual(missing, [])
        self.assertEqual(df.index[0], pd.Timestamp("2024-01-01"))
        self.assertEqual(df.index[-1], pd.Timestamp("2024-03-05"))
        self.assertEqual(len(df), 65)
        self.assertEqual(PriceSeries.objects.get(symbol="AAA").last_session.isoformat(), "2024-03-05")

    def test_dividendo_nuevo_baja_entera(self, dl, sleep):
        self._store()
        dl.side_effect = self._router(pd.date_range("2024-02-20", "2024-03-05"), adj_mult=0.98)
        series, _ = price_store.get_series(["AAA"], now=self.NOW)
        self.assertEqual(len(self._full_calls(dl)), 1)
        self.assertEqual(dl.call_count, 2)
        self.assertIn("start", dl.call_args_list[0].kwargs)
        self.assertEqual(series["AAA"].index[0], pd.Timestamp("2023-06-01"))
        self.assertEqual(len(series["AAA"]), len(pd.date_range("2023-06-01", "2024-03-05")))

    def test_split_baja_entera(self, dl, sleep):
        self._store()
        dl.side_effect = self._router(pd.date_range("2024-02-20", "2024-03-05"), close_mult=0.1)
        series, _ = price_store.get_series(["AAA"], now=self.NOW)
        self.assertEqual(len(self._full_calls(dl)), 1)
        self.assertEqual(dl.call_count, 2)
        self.assertIn("start", dl.call_args_list[0].kwargs)
        self.assertEqual(series["AAA"].index[0], pd.Timestamp("2023-06-01"))

    def test_ultima_fila_guardada_no_cuenta(self, dl, sleep):
        self._store()

        def download(chunk, **kw):
            self.assertNotEqual(kw.get("period"), "max")
            raw = _raw(list(chunk), pd.date_range("2024-02-20", "2024-03-05"))
            raw.loc[raw.index[10], ("Close", "AAA")] = 1.0  # 2024-03-01, la última guardada
            return raw

        dl.side_effect = download
        series, _ = price_store.get_series(["AAA"], now=self.NOW)
        self.assertEqual(dl.call_count, 1)
        self.assertEqual(series["AAA"].loc["2024-03-01", "Close"], 1.0)
        self.assertEqual(series["AAA"].index[-1], pd.Timestamp("2024-03-05"))

    def test_poco_solape_baja_entera(self, dl, sleep):
        self._store()
        # sesiones comunes sin la última guardada: 02-28 y 02-29 (menos de 3)
        dl.side_effect = self._router(pd.DatetimeIndex(["2024-02-28", "2024-02-29", "2024-03-01", "2024-03-04"]))
        series, _ = price_store.get_series(["AAA"], now=self.NOW)
        self.assertEqual(len(self._full_calls(dl)), 1)
        self.assertEqual(dl.call_count, 2)
        self.assertIn("start", dl.call_args_list[0].kwargs)
        self.assertEqual(series["AAA"].index[0], pd.Timestamp("2023-06-01"))

    def test_full_fuerza_entera(self, dl, sleep):
        self._store(hours=2)
        self._store("BBB", hours=2)
        dl.side_effect = self._router(pd.date_range("2024-02-20", "2024-03-05"))
        series, _ = price_store.get_series(["AAA", "BBB"], now=self.NOW, full=["AAA"])
        self.assertEqual(dl.call_count, 1)
        self.assertEqual(dl.call_args.kwargs["period"], "max")
        self.assertEqual(list(dl.call_args.args[0]), ["AAA"])
        self.assertEqual(series["AAA"].index[0], pd.Timestamp("2023-06-01"))
        self.assertEqual(series["BBB"].index[0], pd.Timestamp("2024-01-01"))

    def test_refresh_baja_lo_reciente_y_sustituye_la_barra_parcial(self, dl, sleep):
        self._store(hours=2)  # guardado hace poco: sin refresh se reutilizaría tal cual
        dl.side_effect = self._router(pd.date_range("2024-02-20", "2024-03-05"))
        price_store.get_series(["AAA"], now=self.NOW)
        self.assertEqual(dl.call_count, 0)
        series, missing = price_store.get_series(["AAA"], now=self.NOW, refresh=True)
        self.assertEqual(dl.call_count, 1)
        self.assertNotIn("period", dl.call_args.kwargs)
        self.assertEqual(missing, [])
        self.assertEqual(series["AAA"].index[-1], pd.Timestamp("2024-03-05"))
        self.assertEqual(PriceSeries.objects.get(symbol="AAA").updated_at, self.NOW)

    def test_refresh_cambia_la_ultima_barra_guardada_por_la_descargada(self, dl, sleep):
        dl.side_effect = self._router(pd.date_range("2024-02-20", "2024-03-01"))
        want = _values(pd.DatetimeIndex(["2024-03-01"])).loc["2024-03-01", "Close"]
        partial = _values(pd.date_range("2024-01-01", "2024-03-01"))  # la última barra (03-01) es la parcial del día
        partial.loc["2024-03-01", ["Close", "Adj Close"]] = [want * 1.00005, want * 0.9 * 1.00005]
        price_store.save("AAA", partial, self.NOW - timedelta(hours=2))
        price_store.clear_cache()
        series, _ = price_store.get_series(["AAA"], now=self.NOW, refresh=True)
        self.assertEqual(series["AAA"].loc["2024-03-01", "Close"], want)
        self.assertEqual(len(series["AAA"]), 61)

    def test_yahoo_falla_queda_lo_guardado(self, dl, sleep):
        self._store()
        dl.side_effect = RuntimeError("boom")
        series, missing = price_store.get_series(["AAA"], now=self.NOW)
        self.assertEqual(missing, [])
        self.assertEqual(series["AAA"].index[-1], pd.Timestamp("2024-03-01"))

    def test_descarga_sin_adj_close_se_guarda(self, dl, sleep):
        raw = _raw(["AAA"], pd.date_range("2024-01-01", periods=5)).drop(columns="Adj Close", level=0)
        dl.return_value = raw
        series, missing = price_store.get_series(["AAA"], now=self.NOW)
        self.assertEqual(missing, [])
        self.assertEqual(list(series["AAA"].columns), ["Open", "High", "Low", "Close", "Volume"])
        self.assertTrue(price_store.adjusted(series["AAA"]).equals(price_store.nominal(series["AAA"])))


def _serie(n=5):
    idx = pd.date_range("2024-01-01", periods=n)
    base = np.arange(1, n + 1, dtype=float)
    return pd.DataFrame(
        {"Open": base, "High": base, "Low": base, "Close": base, "Adj Close": base * 0.9, "Volume": base}, index=idx
    )


@mock.patch("stocks.price_store.time.sleep")
@mock.patch("stocks.price_store.yf.download")
class CacheTopeTests(TestCase):
    def setUp(self):
        price_store.clear_cache()
        for f in Path(settings.PRICE_STORE_DIR).glob("*"):
            f.unlink()

    def test_cache_conserva_150_series(self, dl, sleep):
        self.assertEqual(price_store.CACHE_SIZE, 150)
        now = timezone.now()
        for i in range(151):
            price_store.save(f"S{i}", _serie(2), now)
        self.assertEqual(len(price_store._CACHE), 150)
        self.assertNotIn("S0", price_store._CACHE)

    def test_leer_rejuvenece_la_serie(self, dl, sleep):
        now = timezone.now()
        with mock.patch.object(price_store, "CACHE_SIZE", 3, create=True):
            for s in ("A", "B", "C"):
                price_store.save(s, _serie(), now)
            price_store.stored(["A"])
            price_store.save("D", _serie(), now)
        self.assertEqual(set(price_store._CACHE), {"A", "C", "D"})

    def test_npz_ilegible_se_baja_de_nuevo(self, dl, sleep):
        now = timezone.now()
        price_store.save("A", _serie(), now)
        store_path("A").write_bytes(b"basura que no es un zip")
        price_store.clear_cache()
        self.assertEqual(price_store.stored(["A"]), {})
        self.assertFalse(PriceSeries.objects.filter(symbol="A").exists())
        price_store.save("A", _serie(), now)
        store_path("A").write_bytes(b"basura que no es un zip")
        price_store.clear_cache()
        dl.side_effect = fake_download
        series, missing = price_store.get_series(["A"], now=now)
        self.assertEqual(dl.call_count, 1)
        self.assertEqual(missing, [])
        self.assertIn("A", series)
        price_store.clear_cache()
        self.assertIn("A", price_store.stored(["A"]))

    def test_serie_vacia_no_entra_en_la_cache(self, dl, sleep):
        df = _serie()
        df["Close"] = np.nan
        price_store._write_file("A", df)
        PriceSeries.objects.create(symbol="A", updated_at=timezone.now(), last_session=df.index[-1].date())
        self.assertEqual(price_store.stored(["A"]), {})
        self.assertNotIn("A", price_store._CACHE)

    def test_adjusted_cae_al_nominal_si_el_ajustado_es_nan_y_no_hay_ratio_previo(self, dl, sleep):
        df = _serie()
        df.iloc[0, df.columns.get_loc("Adj Close")] = np.nan
        out = price_store.adjusted(df)
        self.assertEqual(out["Close"].iloc[0], df["Close"].iloc[0])
        for i in (1, 2, 3, 4):
            self.assertEqual(out["Close"].iloc[i], df["Adj Close"].iloc[i])
        for col in ("Open", "High", "Low"):
            self.assertFalse(np.isnan(out[col].iloc[0]))

    def test_adjusted_nan_intermedio_usa_el_ratio_del_dia_anterior(self, dl, sleep):
        df = _serie()
        df.iloc[2, df.columns.get_loc("Adj Close")] = np.nan
        out = price_store.adjusted(df)
        self.assertAlmostEqual(out["Close"].iloc[2], 0.9 * df["Close"].iloc[2])
        for col in ("Open", "High", "Low"):
            self.assertAlmostEqual(out[col].iloc[2], 0.9 * df[col].iloc[2])

    def test_oserror_pasajero_no_borra_la_fila(self, dl, sleep):
        price_store.save("A", _serie(), timezone.now())
        price_store.clear_cache()
        with mock.patch.object(price_store, "_read_file", side_effect=PermissionError("denegado")):
            with self.assertRaises(PermissionError):
                price_store.stored(["A"])
        self.assertTrue(PriceSeries.objects.filter(symbol="A").exists())
        self.assertTrue(store_path("A").exists())
