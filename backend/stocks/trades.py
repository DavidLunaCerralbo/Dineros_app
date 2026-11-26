"""Viajes (entrada -> salida) de una posición, métricas a fecha y patrones. Todo puro, sin Django."""
from dataclasses import dataclass
from datetime import date

import pandas as pd


@dataclass
class TradeMovement:
    id: int
    date: date
    type: str
    units: float
    price: float
    amount_eur: float
    pe: float | None


_EPS = 1e-9
PE_THRESHOLD = 15
HIGH_THRESHOLD = -0.10
DAYS_THRESHOLD = 90
MIN_SELLS = 3
WEAK_SELLS = 5
MIN_DIFF = 0.05


def _trip(status, sell_id, units, buy, exit_date, exit_price, exit_pe, cost, proceeds):
    days = (exit_date - buy.date).days
    gain_pct = proceeds / cost - 1 if cost else 0.0
    annualized = None
    if days >= 30 and 1 + gain_pct > 0:
        annualized = (1 + gain_pct) ** (365 / days) - 1
    return {
        "status": status,
        "sell_id": sell_id,
        "units": units,
        "entry": {"date": buy.date, "price": buy.price, "dist_ma200": None, "from_high": None, "pe": buy.pe},
        "exit": {"date": exit_date, "price": exit_price, "dist_ma200": None, "from_high": None, "pe": exit_pe},
        "days": days,
        "cost_eur": cost,
        "proceeds_eur": proceeds,
        "gain_eur": proceeds - cost,
        "gain_pct": gain_pct,
        "annualized": annualized,
    }


def match_fifo(moves, last, today_pe):
    """Empareja compras y ventas por orden de llegada. Cada venta consume los lotes vivos más antiguos."""
    ordered = sorted(moves, key=lambda m: (m.date, 0 if m.type == "BUY" else 1, m.id))
    lots: list[list] = []  # [compra, participaciones vivas]
    trips: list[dict] = []
    for m in ordered:
        if m.type == "BUY":
            lots.append([m, m.units])
            continue
        to_sell = m.units
        while to_sell > _EPS and lots:
            buy, alive = lots[0]
            u = min(alive, to_sell)
            cost = buy.amount_eur * u / buy.units
            proceeds = m.amount_eur * u / m.units
            trips.append(_trip("closed", m.id, u, buy, m.date, m.price, m.pe, cost, proceeds))
            to_sell -= u
            if alive - u <= _EPS:
                lots.pop(0)
            else:
                lots[0][1] = alive - u
    if last is not None:
        last_date, last_native, last_eur = last
        for buy, alive in lots:
            cost = buy.amount_eur * alive / buy.units
            # una compra posterior al último cierre no puede salir antes de entrar
            exit_date = max(last_date, buy.date)
            trips.append(_trip("open", None, alive, buy, exit_date, last_native, today_pe, cost, alive * last_eur))
    return trips


def metrics_at(closes, day):
    """Distancia a la MM200 y caída desde el máximo de 52 semanas en el último cierre en o antes de `day`."""
    empty = {"dist_ma200": None, "from_high": None}
    series = closes.dropna()
    series = series[series.index <= pd.Timestamp(day)]
    if series.empty:
        return empty
    last_ts = series.index[-1]
    last = float(series.iloc[-1])
    dist = None
    if len(series) >= 200:
        ma = float(series.iloc[-200:].mean())
        dist = last / ma - 1 if ma else None
    window = series[series.index > last_ts - pd.Timedelta(days=365)]
    high = float(window.max())
    return {"dist_ma200": dist, "from_high": last / high - 1 if high else None}


def enrich(trip, closes):
    """Rellena dist_ma200 y from_high de la entrada y la salida; sin cierres quedan en None."""
    if closes is None:
        return trip
    for side in ("entry", "exit"):
        trip[side].update(metrics_at(closes, trip[side]["date"]))
    return trip


# dimensión -> (valor del viaje, ¿pertenece al grupo "below"?)
_DIMENSIONS = {
    "dist_ma200": (lambda t: t["entry"]["dist_ma200"], lambda v: v < 0),
    "from_high": (lambda t: t["entry"]["from_high"], lambda v: v <= HIGH_THRESHOLD),
    "pe": (lambda t: t["entry"]["pe"], lambda v: v < PE_THRESHOLD),
    "days": (lambda t: t["days"], lambda v: v < DAYS_THRESHOLD),
}


def _group_stats(group):
    cost = sum(t["cost_eur"] for t in group)
    if not group or cost <= 0:
        return None, 0
    avg = sum(t["gain_pct"] * t["cost_eur"] for t in group) / cost
    return avg, len({t["sell_id"] for t in group})


def _split_groups(trips, dim):
    value, is_below = _DIMENSIONS[dim]
    below, above = [], []
    for t in trips:
        if t["status"] != "closed":
            continue
        v = value(t)
        if v is None:
            continue
        (below if is_below(v) else above).append(t)
    return below, above


def _enough_groups(trips):
    """Por cada dimensión con al menos MIN_SELLS ventas en cada uno de sus dos grupos:
    (dimensión, media y ventas de "below", media y ventas de "above")."""
    for dim in _DIMENSIONS:
        below, above = _split_groups(trips, dim)
        b_avg, b_n = _group_stats(below)
        a_avg, a_n = _group_stats(above)
        if b_avg is None or a_avg is None or b_n < MIN_SELLS or a_n < MIN_SELLS:
            continue
        yield dim, b_avg, b_n, a_avg, a_n


def comparable(trips):
    """¿Alguna dimensión tiene al menos MIN_SELLS ventas en cada uno de sus dos grupos?"""
    return next(_enough_groups(trips), None) is not None


def find_patterns(trips):
    out = []
    for dim, b_avg, b_n, a_avg, a_n in _enough_groups(trips):
        if abs(b_avg - a_avg) < MIN_DIFF - _EPS:
            continue
        if b_avg >= a_avg:
            better, better_avg, better_n, worse_avg, worse_n = "below", b_avg, b_n, a_avg, a_n
        else:
            better, better_avg, better_n, worse_avg, worse_n = "above", a_avg, a_n, b_avg, b_n
        out.append({
            "dimension": dim, "better": better,
            "better_avg": better_avg, "better_n": better_n,
            "worse_avg": worse_avg, "worse_n": worse_n,
            "weak": min(better_n, worse_n) < WEAK_SELLS,
        })
    out.sort(key=lambda p: p["better_avg"] - p["worse_avg"], reverse=True)
    return out


def summarize(trips):
    closed = [t for t in trips if t["status"] == "closed"]
    opened = [t for t in trips if t["status"] == "open"]
    wins = sum(1 for t in closed if t["gain_eur"] > 0)
    return {
        "closed": len(closed),
        "open": len(opened),
        "sells": len({t["sell_id"] for t in closed}),
        "win_rate": wins / len(closed) if closed else None,
        "realized_eur": sum(t["gain_eur"] for t in closed),
        "unrealized_eur": sum(t["gain_eur"] for t in opened),
    }
