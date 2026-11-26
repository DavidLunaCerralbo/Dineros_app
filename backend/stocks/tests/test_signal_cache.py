import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from stocks import backtest_conditions as bc
from stocks import backtest_structure, signal_cache

BACKEND = Path(__file__).resolve().parents[2]


def frame(n=600, seed=5):
    rng = np.random.default_rng(seed)
    close = 100 * np.exp(np.cumsum(rng.normal(0, 0.01, n)))
    return pd.DataFrame(
        {"Open": close, "High": close * 1.004, "Low": close * 0.996, "Close": close, "Volume": 1000.0},
        index=pd.bdate_range("2020-01-02", periods=n),
    )


class SignalCacheTests(SimpleTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def test_second_evaluate_reads_cache(self):
        df = frame()
        cond = {"type": "touch_support"}
        real = backtest_structure.touch_support
        with mock.patch.object(backtest_structure, "touch_support", wraps=real) as m:
            a = bc.evaluate(df, cond, first=300, last=599, cache_dir=self.folder)
            self.assertEqual(m.call_count, 1)
            b = bc.evaluate(df, cond, first=300, last=599, cache_dir=self.folder)
            self.assertEqual(m.call_count, 1)
        pd.testing.assert_series_equal(a, b)

    def test_key_changes_with_data_condition_and_window(self):
        df = frame()
        cond = {"type": "pattern_confirmed", "pattern": "triangle"}
        real = backtest_structure.pattern_confirmed
        with mock.patch.object(backtest_structure, "pattern_confirmed", wraps=real) as m:
            bc.evaluate(df, cond, first=300, last=599, cache_dir=self.folder)
            self.assertEqual(m.call_count, 1)
            df2 = df.copy()
            df2.iloc[10, df2.columns.get_loc("Close")] += 1
            bc.evaluate(df2, cond, first=300, last=599, cache_dir=self.folder)
            self.assertEqual(m.call_count, 2)
            bc.evaluate(df, {"type": "pattern_confirmed", "pattern": "double_top"}, first=300, last=599,
                        cache_dir=self.folder)
            self.assertEqual(m.call_count, 3)
            bc.evaluate(df, cond, first=301, last=599, cache_dir=self.folder)
            self.assertEqual(m.call_count, 4)
            bc.evaluate(df, cond, first=300, last=598, cache_dir=self.folder)
            self.assertEqual(m.call_count, 5)
            bc.evaluate(df, cond, first=300, last=599, cache_dir=self.folder)
            self.assertEqual(m.call_count, 5)

    def test_corrupt_file_is_a_miss(self):
        df = frame()
        cond = {"type": "break_resistance"}
        real = backtest_structure.break_resistance
        with mock.patch.object(backtest_structure, "break_resistance", wraps=real) as m:
            bc.evaluate(df, cond, first=300, last=599, cache_dir=self.folder)
            files = list(self.folder.glob("*.npy"))
            self.assertEqual(len(files), 1)
            data = files[0].read_bytes()
            files[0].write_bytes(data[: len(data) // 2])
            bc.evaluate(df, cond, first=300, last=599, cache_dir=self.folder)
            self.assertEqual(m.call_count, 2)
            self.assertEqual(files[0].read_bytes(), data)
            bc.evaluate(df, cond, first=300, last=599, cache_dir=self.folder)
            self.assertEqual(m.call_count, 2)

    def test_put_get_roundtrip(self):
        key = signal_cache.make_key(signal_cache.fingerprint(frame()), {"type": "pattern_confirmed", "pattern": "triangle"}, 2000, 2599)
        arr = np.array([True, False, True], dtype=bool)
        self.assertIsNone(signal_cache.get(self.folder, key))
        signal_cache.put(self.folder, key, arr)
        np.testing.assert_array_equal(signal_cache.get(self.folder, key), arr)

    def test_prune_removes_old_files(self):
        old, new = self.folder / "old.npy", self.folder / "new.npy"
        old.write_bytes(b"x")
        new.write_bytes(b"x")
        now = time.time()
        os.utime(old, (now - 8 * 86400, now - 8 * 86400))
        os.utime(new, (now - 86400, now - 86400))
        signal_cache.prune(self.folder)
        self.assertFalse(old.exists())
        self.assertTrue(new.exists())

    def test_simple_conditions_not_cached(self):
        bc.evaluate(frame(), {"type": "rsi", "side": "below", "threshold": 30}, cache_dir=self.folder)
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_no_django_import(self):
        code = ("import sys; import stocks.signal_cache, stocks.backtest_conditions; "
                "assert 'django' not in sys.modules, 'django importado'")
        env = {k: v for k, v in os.environ.items() if k != "DJANGO_SETTINGS_MODULE"}
        r = subprocess.run([sys.executable, "-c", code], cwd=BACKEND, env=env, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


class AdjCloseHuellaTests(SimpleTestCase):
    def test_huella_no_cambia_con_adj_close(self):
        df = frame()
        a = df.copy()
        a["Adj Close"] = a["Close"]
        b = df.copy()
        b["Adj Close"] = a["Close"] * 0.9
        self.assertEqual(signal_cache.fingerprint(a), signal_cache.fingerprint(b))
        self.assertEqual(signal_cache.SIGNAL_VERSION, 4)
