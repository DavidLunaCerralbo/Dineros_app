"""Cálculo de las señales de una prueba, repartido entre procesos (sin Django: lo importan los procesos hijos)."""
import multiprocessing
from concurrent.futures import ProcessPoolExecutor, as_completed
from concurrent.futures.process import BrokenProcessPool

import numpy as np

from . import backtest_conditions, signal_cache

MIN_ITEMS = 20
# Benchmarks de la prueba en curso, por clave; los procesos hijos los reciben una sola vez (initializer)
_BENCHMARKS: dict = {}


def _init_worker(benchmarks):
    global _BENCHMARKS
    _BENCHMARKS = benchmarks


def _one(job, benchmarks=None):
    """Señal de una acción (se ejecuta en el proceso hijo o en el mismo hilo)."""
    from . import backtest

    symbol, df, bench_key, first, last, groups, cache_dir = job
    benchmark = (_BENCHMARKS if benchmarks is None else benchmarks).get(bench_key)
    return symbol, backtest._signal(df, groups, benchmark, first, last, cache_dir).to_numpy()


def _heavy(groups) -> list[dict]:
    return [c for group in groups for c in group if c.get("type") in backtest_conditions.CACHED_TYPES]


def _all_cached(job, heavy) -> bool:
    """True si las señales caras de la acción ya están en la caché en disco."""
    _symbol, df, _bench, first, last, _groups, cache_dir = job
    if cache_dir is None:
        return False
    fp = signal_cache.fingerprint(df)
    for cond in heavy:
        hit = signal_cache.get(cache_dir, signal_cache.make_key(fp, cond, first, last))
        if hit is None or len(hit) != len(df):
            return False
    return True


def signals(items, groups, cache_dir, workers, on_done) -> dict[str, np.ndarray]:
    """items = [(símbolo, df, benchmark, first, last)]; devuelve símbolo -> array bool de la señal.

    `on_done(done, total)` se llama al acabar cada acción; si lanza, se cancelan las pendientes y la excepción sale.
    Si los procesos fallan, lo que falte se calcula en el mismo hilo."""
    benchmarks: dict[int, object] = {}
    jobs = []
    for sym, df, bench, first, last in items:
        key = None
        if bench is not None:
            key = id(bench)
            benchmarks[key] = bench
        jobs.append((sym, df, key, first, last, groups, cache_dir))
    total = len(jobs)
    out: dict[str, np.ndarray] = {}

    def finish(symbol, arr):
        out[symbol] = arr
        on_done(len(out), total)

    def serial(rest):
        for job in rest:
            finish(*_one(job, benchmarks))

    heavy = _heavy(groups)
    pending = jobs
    if workers > 1 and total >= MIN_ITEMS and heavy:
        # Las que ya están en la caché en disco se resuelven aquí, sin mandarlas a los procesos
        cached = {job[0] for job in jobs if _all_cached(job, heavy)}
        pending = [job for job in jobs if job[0] not in cached]
        if len(pending) >= MIN_ITEMS:
            serial([job for job in jobs if job[0] in cached])
            _in_pool(pending, benchmarks, workers, finish, out)
    serial([job for job in jobs if job[0] not in out])
    return out


def _in_pool(pending, benchmarks, workers, finish, out) -> None:
    """Reparte `pending` entre procesos; lo que no llegue a hacerse queda fuera de `out` para el mismo hilo."""
    pool = None
    try:
        pool = ProcessPoolExecutor(
            workers, mp_context=multiprocessing.get_context("spawn"),
            initializer=_init_worker, initargs=({k: benchmarks[k] for k in {j[2] for j in pending} if k is not None},),
        )
        futures = [pool.submit(_one, job) for job in pending]
    except (OSError, BrokenProcessPool):
        if pool is not None:
            pool.shutdown(wait=False, cancel_futures=True)
        return
    try:
        for future in as_completed(futures):
            try:
                symbol, arr = future.result()
            except BrokenProcessPool:
                pool.shutdown(wait=False, cancel_futures=True)
                return
            finish(symbol, arr)
    except BaseException:
        pool.shutdown(wait=False, cancel_futures=True)
        raise
    pool.shutdown()


def _probe():
    """Para el test: ¿ha cargado Django este proceso tras importar lo que usa el trabajo?"""
    import sys

    from . import backtest  # noqa: F401

    return "django" in sys.modules
