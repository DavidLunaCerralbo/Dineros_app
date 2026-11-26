"""Qué acciones cumplen hoy la señal de una prueba y desde cuándo. Módulo puro: sin Django ni settings."""
import datetime

import numpy as np
import pandas as pd

from . import backtest_parallel

WINDOW = 260
MAX_LAG = 3


def _streak_start(signal: np.ndarray, first: int) -> int | None:
    """Posición donde empieza la racha que acaba en la última sesión; None si hoy no se cumple.
    Si la racha llega a `first`, devuelve `first` (puede empezar antes)."""
    pos = len(signal) - 1
    if pos < 0 or not signal[pos]:
        return None
    while pos > first and signal[pos - 1]:
        pos -= 1
    return pos


def current_matches(series: dict[str, pd.DataFrame], groups: list, benchmarks: dict[str, pd.DataFrame] | None = None,
                    on_progress=None, workers: int = 1, cache_dir=None,
                    today: datetime.date | None = None) -> dict:
    benchmarks = benchmarks or {}
    total = len(series)
    prepared: dict[str, pd.DataFrame] = {}
    empty = 0
    for symbol, raw in series.items():
        df = raw.sort_index()
        df = df[~df.index.duplicated(keep="last")]
        if df.empty:
            empty += 1
            if on_progress:
                on_progress(empty, total)
            continue
        prepared[symbol] = df
    if not prepared:
        return {"data_until": None, "matches": []}

    calendar = prepared[next(iter(prepared))].index
    for df in prepared.values():
        calendar = calendar.union(df.index)
    data_until = calendar[-1]

    # Solo las que están a MAX_LAG sesiones o menos de la referencia necesitan la señal.
    # Con `today`, la referencia es lo más reciente entre la última sesión y el último día laborable hasta hoy,
    # y el retraso se cuenta en días laborables.
    reference = None
    if today is not None:
        weekday = np.busday_offset(today, 0, roll="backward")
        reference = max(data_until.date(), datetime.date.fromisoformat(str(weekday)))
    eligible = {}
    for symbol, df in prepared.items():
        if reference is not None:
            lag = int(np.busday_count(df.index[-1].date(), reference))
        else:
            lag = len(calendar) - 1 - int(calendar.searchsorted(df.index[-1]))
        if lag <= MAX_LAG:
            eligible[symbol] = df

    def on_done(done, _n):
        if on_progress:
            on_progress(empty + (len(prepared) - len(eligible)) + done, total)

    matches: dict[str, str] = {}
    starts = {s: max(0, len(df) - WINDOW) for s, df in eligible.items()}
    pending = list(eligible)
    first_round = True
    while pending:
        items = [(s, eligible[s], benchmarks.get(s), starts[s], len(eligible[s]) - 1) for s in pending]
        arrays = backtest_parallel.signals(items, groups, cache_dir, workers, on_done if first_round else lambda d, n: None)
        first_round = False
        again = []
        for symbol in pending:
            df = eligible[symbol]
            first = starts[symbol]
            pos = _streak_start(arrays[symbol], first)
            if pos is None:
                continue
            if pos == first and first > 0:
                starts[symbol] = max(0, len(df) - 2 * (len(df) - first))
                again.append(symbol)
            else:
                matches[symbol] = df.index[pos].date().isoformat()
        pending = again

    return {
        "data_until": data_until.date().isoformat(),
        "matches": [{"symbol": s, "since": matches[s]} for s in series if s in matches],
    }
