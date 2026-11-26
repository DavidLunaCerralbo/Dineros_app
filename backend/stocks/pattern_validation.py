"""Validación de patrones y zonas contra el azar (sin Django: lo importan los procesos hijos).

Mide, por universo, si «toca soporte», «rompe resistencia» y cada familia de patrón se distinguen del azar en las
series reales y en las mismas series con las velas barajadas, y con qué frecuencia el detector de la ficha encuentra
alguna figura en unas y otras.
"""
from concurrent.futures import ProcessPoolExecutor
from datetime import date

import numpy as np
import pandas as pd

from . import backtest, backtest_conditions, backtest_structure, backtest_verdict, patterns

DEFAULT_SEED = 20261110
YEARS = 10
DETECTION_STEP = 21
HORIZONS = [5, 20, 60]
COST = 0.002
COOLDOWN = 5
HOLDOUT_YEARS = backtest.HOLDOUT_YEARS
DIGITS = 4

_ZONES = {"zone:touch_support": ("touch_support", "Toca soporte"),
          "zone:break_resistance": ("break_resistance", "Rompe resistencia")}
_FAMILIES = backtest_conditions.PATTERNS
_FAMILY_LABELS = {**patterns.LABELS, "triangle": "Triángulo"}
CONDITIONS = [*_ZONES, *(f"pattern:{f}" for f in _FAMILIES)]
_CANDLE = ("Open", "High", "Low", "Close")


def shuffle(df: pd.DataFrame, seed: int, index: int) -> pd.DataFrame:
    """La serie con las velas (relativas al cierre anterior, con su volumen) en otro orden.

    Los precios se reconstruyen desde el primer cierre; `Adj Close` es el `Close` barajado."""
    out = df.copy()
    n = len(df)
    if n < 2:
        return out
    prev = df["Close"].shift(1).to_numpy(dtype=float)[1:]
    rel = {c: df[c].to_numpy(dtype=float)[1:] / prev for c in _CANDLE}
    volume = df["Volume"].to_numpy(dtype=float)[1:] if "Volume" in df.columns else None
    order = np.random.default_rng([seed, index]).permutation(n - 1)
    close = np.empty(n)
    close[0] = float(df["Close"].iloc[0])
    close[1:] = close[0] * np.cumprod(rel["Close"][order])
    before = close[:-1]
    out["Close"] = close
    for c in ("Open", "High", "Low"):
        values = df[c].to_numpy(dtype=float).copy()
        values[1:] = before * rel[c][order]
        out[c] = values
    if volume is not None:
        values = df["Volume"].to_numpy(dtype=float).copy()
        values[1:] = volume[order]
        out["Volume"] = values
    out["Adj Close"] = out["Close"]
    return out


def evidence_of(verdict: str, holds: str) -> str:
    """"yes" | "unconfirmed" | "few" | "no"."""
    if verdict in ("wins", "loses"):
        return "yes" if holds == "yes" else "unconfirmed"
    if verdict == "same":
        return "no"
    return "few"


def _round(x):
    return None if x is None else round(float(x), DIGITS)


def _definition(key: str) -> tuple[dict, dict]:
    """(condición de la prueba, lo que lleva la salida de la condición)."""
    if key in _ZONES:
        type_, label = _ZONES[key]
        return {"type": type_}, {"type": type_, "label": label}
    family = key.split(":", 1)[1]
    return ({"type": "pattern_confirmed", "pattern": family},
            {"type": "pattern_confirmed", "pattern": family, "label": _FAMILY_LABELS[family]})


def _row(row: dict | None) -> dict:
    row = row or {}
    return {"days": backtest_verdict.SUMMARY_DAYS if not row else row["days"], "n": row.get("n", 0),
            "blocks": row.get("blocks", 0), "edge": _round(row.get("edge")), "edge_low": _round(row.get("edge_low")),
            "edge_high": _round(row.get("edge_high")), "distinct": bool(row.get("distinct", False))}


def _measure_condition(key, real, shuffled, defn_base, today, workers, cache_dir, sessions):
    cond, meta = _definition(key)
    defn = {**defn_base, "groups": [[cond]]}
    result = backtest.run(real, defn, today, workers=workers, cache_dir=cache_dir)
    summary = backtest_verdict._summary(result)
    verdict = backtest_verdict.verdict(summary)
    holds = backtest_verdict.holds(summary)
    control = backtest.run(shuffled, defn, today, workers=workers, cache_dir=None)
    control_cases = control["cases_total"]
    per_1000 = lambda cases: _round(cases / sessions * 1000) if sessions else 0.0  # noqa: E731
    fit = {**_row(summary), "verdict": verdict}
    reserved = {**_row((summary or {}).get("holdout")), "holds": holds}
    return {
        **meta,
        "real_per_1000": per_1000(result["cases_total"]),
        "shuffled_per_1000": per_1000(control_cases),
        "fit": fit,
        "reserved": reserved,
        "shuffled": {"verdict": backtest_verdict.verdict(backtest_verdict._summary(control))},
        "evidence": evidence_of(verdict, holds),
    }


def _detect_counts(df: pd.DataFrame, start: pd.Timestamp, end: pd.Timestamp) -> tuple[int, dict[str, int]]:
    """(cortes, cuántos con cada tipo y con alguno ("any")) de una serie: un corte cada DETECTION_STEP sesiones."""
    counts = {"any": 0, **{t: 0 for t in patterns.LABELS}}
    inside = np.flatnonzero((df.index >= start) & (df.index <= end))
    cuts = inside[::DETECTION_STEP]
    if not len(cuts):
        return 0, counts
    prep = backtest_structure._prepared(df)
    atr = prep["atr"]
    for t in cuts:
        t = int(t)
        found = patterns.detect(
            df.iloc[: t + 1], backtest_structure._known(prep, t), atr.iloc[t], limit=None, atr_series=atr.iloc[: t + 1]
        )
        if found:
            counts["any"] += 1
        for kind in {item["type"] for item in found}:
            counts[kind] += 1
    return len(cuts), counts


def _detect_job(job):
    df, seed, index, start, end = job
    real = _detect_counts(df, start, end)
    return real, _detect_counts(shuffle(df, seed, index), start, end)


def _detection(series: dict[str, pd.DataFrame], seed: int, start, end, workers: int) -> dict:
    jobs = [(df, seed, i, start, end) for i, (_s, df) in enumerate(sorted(series.items()))]
    if workers > 1 and len(jobs) > 1:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            parts = list(pool.map(_detect_job, jobs))
    else:
        parts = [_detect_job(job) for job in jobs]
    out = {}
    for name in ("any", *patterns.LABELS):
        entry = {}
        for which, label in ((0, "real"), (1, "shuffled")):
            cuts = sum(p[which][0] for p in parts)
            hits = sum(p[which][1][name] for p in parts)
            entry[label] = _round(hits / cuts) if cuts else 0.0
        out[name] = entry
    return out


STALE_SESSIONS = 5


def split_stale(
    series: dict[str, pd.DataFrame], max_lag: int = STALE_SESSIONS
) -> tuple[dict[str, pd.DataFrame], list[tuple[str, int]], pd.Timestamp]:
    """(series que se quedan, (símbolo, días laborables de retraso) de las descartadas, fecha del universo).

    La fecha del universo es la mediana inferior de las últimas fechas; se descartan las series cuya última
    sesión va más de `max_lag` días laborables por detrás."""
    last = {s: df.index[-1].normalize() for s, df in series.items()}
    ordered = sorted(last.values())
    universe_date = ordered[(len(ordered) - 1) // 2]
    kept, dropped = {}, []
    for s in sorted(series):
        lag = int(np.busday_count(last[s].date(), universe_date.date()))
        if lag > max_lag:
            dropped.append((s, lag))
        else:
            kept[s] = series[s]
    return kept, dropped, universe_date


def measure(series: dict[str, pd.DataFrame], today: date, seed: int = DEFAULT_SEED, workers: int = 1,
            conditions: list[str] | None = None, years: int = YEARS, cache_dir=None,
            universe_date: pd.Timestamp | None = None) -> dict:
    """El bloque de un universo del fichero de evidencia.

    Con `universe_date` las series ya vienen filtradas (por `split_stale`, que avisa de las descartadas) y no se
    vuelve a filtrar: una segunda pasada movería la mediana y descartaría series sin aviso."""
    conditions = list(CONDITIONS if conditions is None else conditions)
    series = {s: df.sort_index() for s, df in series.items()}
    if universe_date is None:
        series, _dropped, universe_date = split_stale(series)
    names = sorted(series)
    data_until = universe_date.date()
    start = backtest._years_before(data_until, years)
    start_ts, end_ts = pd.Timestamp(start), pd.Timestamp(data_until)
    shuffled = {s: shuffle(series[s], seed, i) for i, s in enumerate(names)}
    sessions = sum(int(((df.index >= start_ts) & (df.index <= end_ts)).sum()) for df in series.values())
    defn_base = {"horizons": HORIZONS, "cost": COST, "cooldown": COOLDOWN, "holdout_years": HOLDOUT_YEARS,
                 "start": start.isoformat(), "end": data_until.isoformat()}
    return {
        "symbols": len(series),
        "data_until": data_until.isoformat(),
        "start": start.isoformat(),
        "holdout_years": HOLDOUT_YEARS,
        "conditions": {
            key: _measure_condition(key, series, shuffled, defn_base, today, workers, cache_dir, sessions)
            for key in conditions
        },
        "detection": _detection(series, seed, start_ts, end_ts, workers),
    }
