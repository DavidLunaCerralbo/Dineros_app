"""Alineación y cifras de series sueltas y grupos (media y franja p25-p75). Sin Django."""

import math

import numpy as np
import pandas as pd

YEARS = {"1a": 1, "3a": 3, "5a": 5, "10a": 10, "max": None}

ENTRY_GAP_DAYS = 5


def _iso(d) -> str:
    return d.date().isoformat()


def _member_scaled(s: pd.Series, start, dates: pd.DatetimeIndex) -> pd.Series | None:
    """Miembro en base 100 sobre `dates`, o None si no tiene cierre en start (ni 5 días antes)."""
    before = s.loc[:start]
    if before.empty or (start - before.index[-1]).days > ENTRY_GAP_DAYS:
        return None
    base = float(before.iloc[-1])
    full = s.reindex(s.index.union(dates)).ffill().reindex(dates)
    return full / base * 100


def _half_date(series: list[pd.Series]):
    """Primera fecha con precio en al menos ceil(n/2) de los n miembros."""
    firsts = sorted(s.index[0] for s in series)
    return firsts[math.ceil(len(firsts) / 2) - 1]


def align(singles, groups, years):
    clean = {i: s.dropna() for i, s in singles.items()}
    if any(s.empty for s in clean.values()):
        return None
    gclean = {g: {m: s.dropna() for m, s in ms.items()} for g, ms in groups.items()}
    gclean = {g: {m: s for m, s in ms.items() if not s.empty} for g, ms in gclean.items()}
    gclean = {g: ms for g, ms in gclean.items() if ms}
    if not clean and not gclean:
        return None
    all_group_series = [s for ms in gclean.values() for s in ms.values()]

    # Fin
    if clean:
        common = None
        for s in clean.values():
            common = s.index if common is None else common.intersection(s.index)
        if len(common) == 0:
            return None
        end = common.max()
    else:
        end = max(s.index[-1] for s in all_group_series)

    # Inicio
    firsts = {i: s.index[0] for i, s in clean.items()}
    latest_first = max(firsts.values()) if firsts else None
    all_firsts = list(firsts.values()) + [s.index[0] for s in all_group_series]
    if years is None:
        if clean:
            period_start = min(all_firsts)
        else:
            period_start = max(_half_date(list(ms.values())) for ms in gclean.values())
    else:
        period_start = end - pd.DateOffset(years=years)
    start = period_start if latest_first is None else max(period_start, latest_first)

    clipped_by = None
    if latest_first is not None and latest_first > period_start:
        clipped_by = next(i for i in clean if firsts[i] == latest_first)

    # Fechas
    if clean:
        frame = pd.DataFrame(clean).sort_index().ffill().loc[start:end].dropna()
        dates = frame.index
    else:
        union = pd.DatetimeIndex(sorted(set().union(*[set(s.index) for s in all_group_series])))
        dates = union[(union >= start) & (union <= end)]
    if len(dates) == 0:
        return None
    start = dates[0]

    singles_out = {}
    if clean:
        scaled = (frame / frame.iloc[0] * 100).round(4)
        singles_out = {i: [float(v) for v in scaled[i]] for i in clean}

    groups_out = {}
    any_members = False
    for g, ms in groups.items():
        total = len(ms)
        rows = {}
        for m, s in gclean.get(g, {}).items():
            scaled_m = _member_scaled(s, start, dates)
            if scaled_m is not None:
                rows[m] = scaled_m
        if rows:
            any_members = True
            matrix = np.vstack([r.to_numpy(dtype=float) for r in rows.values()])
            mean = np.nanmean(matrix, axis=0)
            p25 = np.nanpercentile(matrix, 25, axis=0)
            p75 = np.nanpercentile(matrix, 75, axis=0)
            groups_out[g] = {
                "mean": [round(float(v), 4) for v in mean],
                "p25": [round(float(v), 4) for v in p25],
                "p75": [round(float(v), 4) for v in p75],
                "members_in": len(rows),
                "members_total": total,
                "member_totals": {m: float(r.iloc[-1]) / 100 - 1 for m, r in rows.items()},
            }
        else:
            empty = [None] * len(dates)
            groups_out[g] = {
                "mean": list(empty),
                "p25": list(empty),
                "p75": list(empty),
                "members_in": 0,
                "members_total": total,
                "member_totals": {},
            }
    if groups and not any_members:
        return None

    return {
        "start": _iso(dates[0]),
        "end": _iso(dates[-1]),
        "clipped_by": clipped_by,
        "dates": [_iso(d) for d in dates],
        "singles": singles_out,
        "groups": groups_out,
    }


def series_figures(values, dates):
    pairs = [(v, d) for v, d in zip(values, dates) if v is not None]
    empty = {"total_return": None, "annualized": None, "volatility": None, "max_drawdown": None}
    if len(pairs) < 2:
        return empty
    vals = np.array([float(v) for v, _ in pairs])
    total = float(vals[-1]) / 100 - 1
    days = (pd.Timestamp(pairs[-1][1]) - pd.Timestamp(pairs[0][1])).days
    annualized = None
    if days >= 365 and total > -1:
        annualized = (1 + total) ** (365.25 / days) - 1
    volatility = None
    if np.all(vals > 0) and len(vals) >= 3:
        rets = np.diff(np.log(vals))
        volatility = float(np.std(rets, ddof=1) * math.sqrt(252))
    drawdown = float(np.min(vals / np.maximum.accumulate(vals) - 1))
    return {
        "total_return": total,
        "annualized": annualized,
        "volatility": volatility,
        "max_drawdown": drawdown,
    }


def rank(own_total, peer_totals, own_symbol):
    others = [t for sym, t in peer_totals.items() if sym != own_symbol]
    return {"better_than": sum(1 for t in others if t < own_total), "of": len(others)}
