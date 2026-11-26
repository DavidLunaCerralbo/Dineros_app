"""Pruebas de condiciones (backtesting): combina condiciones, cuenta casos y compara con días al azar.

Funciones puras sobre pandas. Compra ficticia al cierre de t; resultado a h sesiones =
Adj Close(t+h)/Adj Close(t) - 1 - cost (el cierre con dividendos). Los porcentajes son fracciones.
"""
import math
from datetime import date, timedelta

import numpy as np
import pandas as pd

from . import backtest_conditions as bc
from . import backtest_parallel, backtest_verdict
from .backtest_stats import edge_interval, spread

DEFAULT_HORIZONS = [1, 5, 10, 20, 60, 120, 250]
MAX_CASES = 5000
MIN_CASES = backtest_verdict.MIN_CASES
MIN_BLOCKS = backtest_verdict.MIN_BLOCKS
UNIVERSES = ("ibex35", "sp500")
HOLDOUT_YEARS = 3
MIN_FIT_YEARS = 3


def _parse_date(value):
    if value is None:
        return None
    if isinstance(value, date):
        return value
    return date.fromisoformat(value)


def _years_before(day: date, years: int) -> date:
    """El mismo día `years` años antes (el 29 de febrero pasa al 28)."""
    try:
        return day.replace(year=day.year - years)
    except ValueError:
        return day.replace(year=day.year - years, day=28)


def validate_definition(defn: dict) -> str | None:
    """Motivo en español si la definición no es válida; None si lo es (sin resolver índices ni el tope de 600)."""
    if not isinstance(defn, dict):
        return "La prueba debe ser un objeto."
    symbols = defn.get("symbols", [])
    if not isinstance(symbols, list) or not all(isinstance(s, str) for s in symbols):
        return "Las acciones deben ser una lista de símbolos."
    universes = defn.get("universes", [])
    if not isinstance(universes, list) or any(u not in UNIVERSES for u in universes):
        return "Índice desconocido: usa «ibex35» o «sp500»."

    for field, article, label in (("sectors", "Los", "sectores"), ("industries", "Las", "industrias")):
        keys = defn.get(field)
        if keys is None:
            continue
        if not isinstance(keys, list) or not all(isinstance(k, str) for k in keys):
            return f"{article} {label} deben ser una lista."
        if len(keys) > 50:
            return f"Como mucho 50 {label}."

    groups = defn.get("groups")
    if not isinstance(groups, list) or not 1 <= len(groups) <= 5:
        return "Hace falta entre 1 y 5 grupos de condiciones."
    for group in groups:
        if not isinstance(group, list) or not 1 <= len(group) <= 5:
            return "Cada grupo debe tener entre 1 y 5 condiciones."
        for cond in group:
            reason = bc.validate(cond)
            if reason:
                return reason

    horizons = defn.get("horizons", DEFAULT_HORIZONS)
    if not isinstance(horizons, list) or not 1 <= len(horizons) <= 10:
        return "Hace falta entre 1 y 10 plazos."
    if any(isinstance(h, bool) or not isinstance(h, int) or not 1 <= h <= 1000 for h in horizons):
        return "Cada plazo debe ser un número de sesiones entre 1 y 1000."

    cost = defn.get("cost", 0.002)
    if isinstance(cost, bool) or not isinstance(cost, (int, float)) or not 0 <= cost <= 0.05:
        return "El coste debe estar entre 0 y 5 %."
    cooldown = defn.get("cooldown", 5)
    if isinstance(cooldown, bool) or not isinstance(cooldown, int) or not 0 <= cooldown <= 250:
        return "Los días de espera deben estar entre 0 y 250."

    holdout = defn.get("holdout_years", HOLDOUT_YEARS)
    if isinstance(holdout, bool) or not isinstance(holdout, int) or not 0 <= holdout <= 5:
        return "Los años reservados deben estar entre 0 y 5."

    try:
        start, end = _parse_date(defn.get("start")), _parse_date(defn.get("end"))
    except (ValueError, TypeError):
        return "Las fechas deben tener el formato AAAA-MM-DD."
    if start and end and start >= end:
        return "La fecha de inicio debe ser anterior a la de fin."
    if start and start > date.today():
        return "La fecha de inicio no puede ser futura."
    return None


def _distinct(n: int, blocks: int, edge_low, edge_high) -> bool:
    """Se distingue del azar: al menos 30 casos, 20 periodos y el intervalo de la ventaja no contiene el 0."""
    if n < MIN_CASES or blocks < MIN_BLOCKS or edge_low is None or edge_high is None:
        return False
    return edge_low > 0 or edge_high < 0


def _f(x):
    """float finito o None."""
    if x is None:
        return None
    x = float(x)
    return x if math.isfinite(x) else None


def needs_benchmark(defn: dict) -> bool:
    """True si alguna condición compara con el índice (vs_index)."""
    return any(c.get("type") == "vs_index" for group in defn.get("groups", []) for c in group)


def _signal(df: pd.DataFrame, groups: list, benchmark: pd.DataFrame | None = None,
            first: int = 0, last: int | None = None, cache_dir=None) -> pd.Series:
    out = pd.Series(False, index=df.index)
    for group in groups:
        part = pd.Series(True, index=df.index)
        for cond in group:
            part &= bc.evaluate(df, cond, benchmark=benchmark, first=first, last=last, cache_dir=cache_dir)
        out |= part
    return out


def _case_positions(signal: pd.Series, in_window: np.ndarray, cooldown: int) -> list[int]:
    """Primer día de cada racha dentro del periodo, respetando los días de espera."""
    first = (signal & ~signal.shift(1, fill_value=False)).to_numpy() & in_window
    kept, last = [], None
    for pos in np.flatnonzero(first):
        if last is None or pos - last > cooldown:
            kept.append(int(pos))
            last = pos
    return kept


UNCLASSIFIED = "Sin clasificar"
GROUP_FIELDS = ("days", "n", "blocks", "mean", "random_mean", "edge", "edge_low", "edge_high", "distinct")


def _breakdown(symbols: list[str], groups_of: dict, kind: str, horizons: list[int], case_returns: dict,
               windows: dict, case_dates: dict, calendar: pd.DatetimeIndex) -> list[dict]:
    """Cifras por plazo de cada sector o industria (kind), más «Sin clasificar» al final."""
    members: dict[str | None, list[str]] = {}
    names: dict[str | None, str] = {}
    for s in symbols:
        info = groups_of.get(s) or {}
        key = info.get(f"{kind}_key") or None
        members.setdefault(key, []).append(s)
        if key is not None:
            names.setdefault(key, info.get(kind) or key)
    ref = min(horizons, key=lambda h: (abs(h - backtest_verdict.SUMMARY_DAYS), h))
    out = {}
    for key, subset in members.items():
        rows = []
        for h in horizons:
            stats = _horizon_stats(h, subset, case_returns, windows, case_dates, calendar)
            stats["random_mean"] = stats["random"]["mean"]
            rows.append({k: stats[k] for k in GROUP_FIELDS})
        out[key] = {"key": key, "name": names.get(key, UNCLASSIFIED), "symbols": len(subset), "horizons": rows}

    def ref_row(group):
        return next(r for r in group["horizons"] if r["days"] == ref)

    def edge_of(group):
        e = ref_row(group)["edge"]
        return float("-inf") if e is None else e

    classified = [g for k, g in out.items() if k is not None]
    enough = sorted((g for g in classified if ref_row(g)["n"] >= MIN_CASES), key=lambda g: (-edge_of(g), g["name"]))
    rest = sorted((g for g in classified if ref_row(g)["n"] < MIN_CASES), key=lambda g: (-ref_row(g)["n"], g["name"]))
    return enough + rest + ([out[None]] if None in out else [])


def _horizon_stats(h: int, subset: list[str], case_returns: dict, windows: dict,
                   case_dates: dict, calendar: pd.DatetimeIndex) -> dict:
    """Cifras de un plazo para las acciones de `subset` (el calendario es el de todas)."""
    vals_by_symbol = {s: case_returns[s][h][~np.isnan(case_returns[s][h])] for s in subset}
    all_vals = np.concatenate(list(vals_by_symbol.values())) if vals_by_symbol else np.array([])
    block_size = max(h, 5)
    all_blocks = np.concatenate([
        calendar.get_indexer(case_dates[s][~np.isnan(case_returns[s][h])]) // block_size
        for s in subset
    ]) if subset else np.array([], dtype=int)
    n = len(all_vals)
    blocks = int(len(np.unique(all_blocks)))
    if n:
        mean = _f(all_vals.mean())
        median = _f(np.median(all_vals))
        pct_pos = _f((all_vals > 0).mean())
        dispersion = {k: _f(v) for k, v in spread(all_vals).items()}
    else:
        mean = median = pct_pos = None
        dispersion = spread(all_vals)

    # Azar: cada ventana pesa w_s / N_s; w_s = n_s / n (o igual por acción sin casos)
    with_windows = [s for s in subset if len(windows[s][h])]
    parts_v, parts_w = [], []
    for s in with_windows:
        w_s = len(vals_by_symbol[s]) / n if n else 1 / len(with_windows)
        if w_s <= 0:
            continue
        arr = windows[s][h]
        parts_v.append(arr)
        parts_w.append(np.full(len(arr), w_s / len(arr)))
    total_windows = sum(len(windows[s][h]) for s in with_windows)
    if parts_v:
        rv, rw = np.concatenate(parts_v), np.concatenate(parts_w)
        rw = rw / rw.sum()
        random_spread = {k: _f(v) for k, v in spread(rv, rw).items()}
        random_out = {
            "n": int(total_windows),
            "mean": _f(np.dot(rv, rw)),
            "median": random_spread["median"],
            "pct_positive": _f(rw[rv > 0].sum()),
            **{k: random_spread[k] for k in ("p10", "p25", "p75", "p90", "min", "max")},
        }
    else:
        random_out = {"n": 0, "mean": None, "median": None, "pct_positive": None,
                      **{k: None for k in ("p10", "p25", "p75", "p90", "min", "max")}}

    random_mean = random_out["mean"]
    edge = _f(mean - random_mean) if mean is not None and random_mean is not None else None
    edge_low = edge_high = None
    if n and random_mean is not None:
        edge_low, edge_high = edge_interval(all_vals, all_blocks, random_mean)

    return {
        "days": h, "n": int(n), "blocks": blocks, "mean": mean, "median": median, "pct_positive": pct_pos,
        **{k: dispersion[k] for k in ("p10", "p25", "p75", "p90", "min", "max")},
        "edge": edge, "edge_low": edge_low, "edge_high": edge_high,
        "distinct": _distinct(int(n), blocks, edge_low, edge_high),
        "random": random_out,
    }


def run(series: dict[str, pd.DataFrame], defn: dict, today: date,
        benchmarks: dict[str, pd.DataFrame] | None = None, on_progress=None,
        workers: int = 1, cache_dir=None,
        groups_of: dict[str, dict] | None = None) -> dict:
    benchmarks = benchmarks or {}
    horizons = sorted(set(defn.get("horizons") or DEFAULT_HORIZONS))
    cost = float(defn.get("cost", 0.002))
    cooldown = int(defn.get("cooldown", 5))
    groups = defn["groups"]
    start = _parse_date(defn.get("start")) or today - timedelta(days=3652)
    end = _parse_date(defn.get("end")) or today
    start_ts, end_ts = pd.Timestamp(start), pd.Timestamp(end)
    holdout_years = defn.get("holdout_years", HOLDOUT_YEARS)
    cutoff = _years_before(end, holdout_years) if holdout_years > 0 else None
    holdout_skipped = False
    if cutoff is not None and start > _years_before(cutoff, MIN_FIT_YEARS):
        cutoff, holdout_skipped = None, True
    cutoff_ts = pd.Timestamp(cutoff) if cutoff is not None else None

    cases: list[dict] = []
    case_returns: dict[str, dict[int, np.ndarray]] = {}  # símbolo -> plazo -> retornos de sus casos (NaN si no hay)
    windows: dict[str, dict[int, np.ndarray]] = {}  # símbolo -> plazo -> retornos de todas las ventanas
    case_dates: dict[str, pd.DatetimeIndex] = {}  # símbolo -> fechas de sus casos
    res_returns: dict[str, dict[int, np.ndarray]] = {}  # lo mismo para el tramo reservado
    res_windows: dict[str, dict[int, np.ndarray]] = {}
    res_dates: dict[str, pd.DatetimeIndex] = {}
    all_dates: list[pd.DatetimeIndex] = []
    data_until = None

    total = len(series)
    prepared: dict[str, pd.DataFrame] = {}
    items = []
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
        first = int(df.index.searchsorted(start_ts, side="left"))
        last_pos = int(df.index.searchsorted(end_ts, side="right")) - 1
        # Una sesión antes del inicio: el comienzo de racha mira la víspera, y una racha ya activa no abre caso
        items.append((symbol, df, benchmarks.get(symbol), max(0, first - 1), last_pos))

    def on_done(done, _n):
        if on_progress:
            on_progress(empty + done, total)

    signal_arrays = backtest_parallel.signals(items, groups, cache_dir, workers, on_done)

    for symbol, df in prepared.items():
        all_dates.append(df.index)
        last = df.index[-1]
        data_until = last if data_until is None or last > data_until else data_until
        close = df["Close"].astype(float)
        total = bc.total_close(df).astype(float)
        in_window = ((df.index >= start_ts) & (df.index <= end_ts))
        signal = pd.Series(signal_arrays[symbol], index=df.index)
        positions = _case_positions(signal, in_window, cooldown)

        rets = {}
        for h in horizons:
            with np.errstate(divide="ignore", invalid="ignore"):
                rets[h] = (total.shift(-h) / total - 1 - cost).to_numpy()
        if cutoff_ts is None:
            cut_pos = len(df)
        else:
            cut_pos = int(df.index.searchsorted(cutoff_ts, side="left"))
        fit_positions = [p for p in positions if p < cut_pos]
        res_positions = [p for p in positions if p >= cut_pos]
        in_fit = in_window & (np.arange(len(df)) < cut_pos)
        in_res = in_window & (np.arange(len(df)) >= cut_pos)
        # Montaje sin precios del tramo reservado: el retorno a h sesiones vale solo si t + h < cut_pos
        fit_rets = {}
        for h, r in rets.items():
            if cutoff_ts is None:
                fit_rets[h] = r
            else:
                masked = r.copy()
                masked[np.arange(len(df)) + h >= cut_pos] = np.nan
                fit_rets[h] = masked
        windows[symbol] = {h: r[in_fit][~np.isnan(r[in_fit])] for h, r in fit_rets.items()}
        case_returns[symbol] = {h: fit_rets[h][fit_positions] for h in horizons}
        case_dates[symbol] = df.index[fit_positions]
        res_windows[symbol] = {h: r[in_res][~np.isnan(r[in_res])] for h, r in rets.items()}
        res_returns[symbol] = {h: rets[h][res_positions] for h in horizons}
        res_dates[symbol] = df.index[res_positions]
        for pos in positions:
            case = {
                "symbol": symbol,
                "date": df.index[pos].date().isoformat(),
                "price": round(float(close.iloc[pos]), 2),
                "returns": {str(h): _f(rets[h][pos] if pos >= cut_pos else fit_rets[h][pos]) for h in horizons},
            }
            if pos >= cut_pos:
                case["reserved"] = True
            cases.append(case)

    calendar = all_dates[0] if all_dates else pd.DatetimeIndex([])
    for idx in all_dates[1:]:
        calendar = calendar.union(idx)

    everyone = list(case_returns)
    horizon_out = [_horizon_stats(h, everyone, case_returns, windows, case_dates, calendar) for h in horizons]
    by_sector, by_industry = [], []
    if groups_of is not None:
        by_sector = _breakdown(everyone, groups_of, "sector", horizons, case_returns, windows, case_dates, calendar)
        by_industry = _breakdown(everyone, groups_of, "industry", horizons, case_returns, windows, case_dates, calendar)

    holdout_out = None
    if cutoff_ts is not None:
        rows = []
        for h in horizons:
            stats = _horizon_stats(h, everyone, res_returns, res_windows, res_dates, calendar)
            stats["random_mean"] = stats["random"]["mean"]
            rows.append({k: stats[k] for k in GROUP_FIELDS})
        holdout_out = {"years": holdout_years, "start": cutoff.isoformat(), "end": end.isoformat(), "horizons": rows}

    by_symbol = []
    for s, per_h in case_returns.items():
        count = len(per_h[horizons[0]])
        if not count:
            continue
        means, random_means, ns = {}, {}, {}
        for h in horizons:
            vals = per_h[h][~np.isnan(per_h[h])]
            ns[str(h)] = int(len(vals))
            means[str(h)] = _f(vals.mean()) if len(vals) else None
            win = windows[s][h]
            random_means[str(h)] = _f(win.mean()) if len(win) else None
        by_symbol.append({"symbol": s, "n": count, "ns": ns, "means": means, "random_means": random_means})
    by_symbol.sort(key=lambda x: (-x["n"], x["symbol"]))

    cases.sort(key=lambda c: c["symbol"])
    cases.sort(key=lambda c: c["date"], reverse=True)
    return {
        "data_until": data_until.date().isoformat() if data_until is not None else None,
        "start": start.isoformat(),
        "end": end.isoformat(),
        "horizons": horizon_out,
        "holdout": holdout_out,
        "holdout_skipped": holdout_skipped,
        "holdout_years": holdout_years,
        "by_sector": by_sector,
        "by_industry": by_industry,
        "by_symbol": by_symbol,
        "cases_total": len(cases),
        "cases": cases[:MAX_CASES],
    }
