from concurrent.futures import Future, ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
import multiprocessing
from unittest import mock

import numpy as np
from django.test import SimpleTestCase, override_settings

from stocks import backtest_parallel as bp
from stocks.tests.test_backtest_structure import random_walk

HEAVY = [[{"type": "touch_support"}], [{"type": "drop_pct", "pct": 0.02, "sessions": 3}]]


def items_for(n):
    out = []
    for i in range(n):
        df = random_walk(1200, seed=i)
        out.append((f"S{i}", df, None, 600, len(df) - 1))
    return out


@override_settings(BACKTEST_WORKERS=1)
class ParallelTests(SimpleTestCase):
    def test_parallel_equals_serial(self):
        items = items_for(24)
        serial = bp.signals(items, HEAVY, None, 1, lambda d, t: None)
        parallel = bp.signals(items, HEAVY, None, 2, lambda d, t: None)
        self.assertEqual(set(serial), set(parallel))
        self.assertTrue(any(v.any() for v in serial.values()))
        for s in serial:
            np.testing.assert_array_equal(serial[s], parallel[s])

    def test_small_or_simple_runs_stay_in_process(self):
        with mock.patch.object(bp, "ProcessPoolExecutor") as pool:
            bp.signals(items_for(5), HEAVY, None, 2, lambda d, t: None)
            bp.signals(items_for(24), [[{"type": "rsi", "side": "below", "threshold": 30}]], None, 2, lambda d, t: None)
        pool.assert_not_called()

    def test_on_done_raising_cancels(self):
        calls = []

        def boom(done, total):
            calls.append(done)
            raise RuntimeError("parar")

        with self.assertRaises(RuntimeError):
            bp.signals(items_for(24), HEAVY, None, 2, boom)
        self.assertEqual(calls, [1])

    def test_pool_failure_falls_back_to_serial(self):
        items = items_for(24)
        serial = bp.signals(items, HEAVY, None, 1, lambda d, t: None)
        with mock.patch.object(bp, "ProcessPoolExecutor", side_effect=OSError("sin procesos")):
            got = bp.signals(items, HEAVY, None, 2, lambda d, t: None)
        for s in serial:
            np.testing.assert_array_equal(serial[s], got[s])

    def test_broken_pool_falls_back_to_serial(self):
        items = items_for(24)
        serial = bp.signals(items, HEAVY, None, 1, lambda d, t: None)
        pools = []

        class BrokenPool:
            def __init__(self, *a, **k):
                self.shut = False
                pools.append(self)

            def submit(self, fn, *args):
                f = Future()
                f.set_exception(BrokenProcessPool("hijo muerto"))
                return f

            def shutdown(self, wait=True, cancel_futures=False):
                self.shut = True

        calls = []
        with mock.patch.object(bp, "ProcessPoolExecutor", BrokenPool):
            got = bp.signals(items, HEAVY, None, 2, lambda d, t: calls.append((d, t)))
        self.assertEqual(set(serial), set(got))
        for s in serial:
            np.testing.assert_array_equal(serial[s], got[s])
        self.assertEqual(calls, [(i, 24) for i in range(1, 25)])
        self.assertTrue(pools[0].shut)

    def test_submit_oserror_shuts_down_pool(self):
        items = items_for(24)
        serial = bp.signals(items, HEAVY, None, 1, lambda d, t: None)
        pools = []

        class FlakyPool:
            def __init__(self, *a, **k):
                self.n = 0
                self.shut = None
                pools.append(self)

            def submit(self, fn, *args):
                self.n += 1
                if self.n == 3:
                    raise OSError("sin procesos")
                return Future()

            def shutdown(self, wait=True, cancel_futures=False):
                self.shut = (wait, cancel_futures)

        with mock.patch.object(bp, "ProcessPoolExecutor", FlakyPool):
            got = bp.signals(items, HEAVY, None, 2, lambda d, t: None)
        self.assertEqual(pools[0].shut, (False, True))
        for s in serial:
            np.testing.assert_array_equal(serial[s], got[s])

    def test_submit_broken_pool_falls_back_to_serial(self):
        items = items_for(24)
        serial = bp.signals(items, HEAVY, None, 1, lambda d, t: None)
        pools = []

        class DyingPool:
            def __init__(self, *a, **k):
                self.n = 0
                self.shut = None
                pools.append(self)

            def submit(self, fn, *args):
                self.n += 1
                if self.n == 3:
                    raise BrokenProcessPool("hijo muerto al arrancar")
                return Future()

            def shutdown(self, wait=True, cancel_futures=False):
                self.shut = (wait, cancel_futures)

        calls = []
        with mock.patch.object(bp, "ProcessPoolExecutor", DyingPool):
            got = bp.signals(items, HEAVY, None, 2, lambda d, t: calls.append((d, t)))
        self.assertEqual(pools[0].shut, (False, True))
        self.assertEqual(set(serial), set(got))
        for s in serial:
            np.testing.assert_array_equal(serial[s], got[s])
        self.assertEqual(calls, [(i, 24) for i in range(1, 25)])

    def test_worker_imports_no_django(self):
        with ProcessPoolExecutor(1, mp_context=multiprocessing.get_context("spawn")) as pool:
            self.assertFalse(pool.submit(bp._probe).result())
