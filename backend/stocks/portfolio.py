from dataclasses import dataclass, field
from datetime import date

import pandas as pd


@dataclass
class MovementData:
    date: date
    type: str  # BUY | SELL
    units: float | None
    amount_eur: float


@dataclass
class PositionData:
    id: int
    source: str  # YAHOO | MANUAL
    movements: list[MovementData]
    valuations: list[tuple[date, float]]
    dividends: list[tuple[date, float]] = field(default_factory=list)  # (fecha, euros cobrados)


def split_factor(splits: pd.Series, day: date) -> float:
    """Producto de los ratios de los splits con fecha estrictamente posterior a `day`."""
    if splits is None or len(splits) == 0:
        return 1.0
    later = splits[pd.DatetimeIndex(splits.index).date > day]
    return float(later.prod()) if len(later) else 1.0


def _signed(m: MovementData, field: str) -> float:
    v = m.units if field == "units" else m.amount_eur
    return float(v or 0) * (1 if m.type == "BUY" else -1)


def net_invested(movements) -> float:
    """Aportado neto: compras/aportaciones menos ventas/reembolsos, en euros."""
    return sum(_signed(m, "amount_eur") for m in movements)


def contributed(movements) -> float:
    """Capital aportado: suma de compras/aportaciones, en euros."""
    return sum(float(m.amount_eur) for m in movements if m.type == "BUY")


def live_units(movements):
    """Participaciones vivas: compradas menos vendidas. Sin pasar por float, para que
    0,1 + 0,2 − 0,3 dé exactamente 0 con los Decimal de la base de datos."""
    return sum(((m.units or 0) * (1 if m.type == "BUY" else -1) for m in movements), 0)


def units_never_negative(movements) -> bool:
    """Recorre los movimientos en orden de fecha (compras antes que ventas el mismo día) y
    comprueba que las participaciones vivas no bajan de cero. Vale con Decimal o float."""
    ordered = sorted(movements, key=lambda m: (m.date, 0 if m.type == "BUY" else 1, getattr(m, "id", None) or 0))
    held = 0
    for m in ordered:
        units = m.units or 0
        held += units if m.type == "BUY" else -units
        if held < 0:
            return False
    return True


def _cumulative_at(moves: list[MovementData], field: str, points: pd.DatetimeIndex) -> pd.Series:
    """Suma acumulada (con signo) de `field` hasta cada fecha de `points`, inclusive."""
    if not moves:
        return pd.Series(0.0, index=points)
    df = pd.DataFrame({"d": pd.to_datetime([m.date for m in moves]), "v": [_signed(m, field) for m in moves]})
    daily = df.groupby("d")["v"].sum().sort_index().cumsum()
    wide = daily.reindex(daily.index.union(points)).ffill().fillna(0.0)
    return wide.reindex(points)


def position_series(p: PositionData, dates: pd.DatetimeIndex, closes_eur: pd.Series | None) -> pd.DataFrame:
    """Valor e invertido (aportado neto) de la posición en cada fecha de `dates`."""
    idx = pd.DatetimeIndex(dates)
    out = pd.DataFrame({"value": 0.0, "invested": 0.0}, index=idx)
    if len(idx) == 0 or (not p.movements and not p.valuations):
        return out

    out["invested"] = _cumulative_at(p.movements, "amount_eur", idx)

    if p.source == "MANUAL":
        if not p.valuations:
            out["value"] = out["invested"]
            return out
        vals = pd.DataFrame(
            sorted(p.valuations, key=lambda v: v[0]), columns=["vd", "val"]
        ).astype({"val": float})
        vals["vd"] = pd.to_datetime(vals["vd"]).astype("datetime64[ns]")
        vals["cum"] = _cumulative_at(p.movements, "amount_eur", pd.DatetimeIndex(vals["vd"])).to_numpy()
        left = pd.DataFrame({"d": idx.astype("datetime64[ns]")})
        merged = pd.merge_asof(left, vals, left_on="d", right_on="vd", direction="backward")
        invested = out["invested"].to_numpy()
        carried = merged["val"].to_numpy() + invested - merged["cum"].to_numpy()
        out["value"] = pd.Series(carried, index=idx).where(merged["val"].notna().to_numpy(), out["invested"])
        return out

    units = _cumulative_at(p.movements, "units", idx)
    if closes_eur is None or closes_eur.dropna().empty:
        prices = pd.Series(0.0, index=idx)
    else:
        c = closes_eur.dropna().astype(float).sort_index()
        prices = c.reindex(c.index.union(idx)).ffill().bfill().reindex(idx)
    out["value"] = units * prices
    return out


def xirr(flows: list[tuple[date, float]]) -> float | None:
    if len(flows) < 2:
        return None
    d0 = min(d for d, _ in flows)
    if all(d == d0 for d, _ in flows):
        return None
    if not any(a > 0 for _, a in flows) or not any(a < 0 for _, a in flows):
        return None
    pts = [((d - d0).days / 365.0, float(a)) for d, a in flows]

    def f(r):
        return sum(a / (1 + r) ** t for t, a in pts)

    def df(r):
        return sum(-t * a / (1 + r) ** (t + 1) for t, a in pts)

    r = 0.1
    for _ in range(100):
        try:
            fr, d = f(r), df(r)
            if d == 0:
                break
            nxt = r - fr / d
        except (OverflowError, ZeroDivisionError):
            break
        if nxt <= -0.999999 or nxt != nxt:
            break
        if abs(nxt - r) < 1e-10:
            return nxt
        r = nxt

    lo, hi = -0.999, 1e4
    try:
        flo, fhi = f(lo), f(hi)
    except (OverflowError, ZeroDivisionError):
        return None
    if flo * fhi > 0:
        return None
    for _ in range(300):
        mid = (lo + hi) / 2
        fm = f(mid)
        if abs(fm) < 1e-9 or (hi - lo) < 1e-12:
            return mid
        if flo * fm < 0:
            hi = mid
        else:
            lo, flo = mid, fm
    return (lo + hi) / 2


def dividends_total(dividends) -> float:
    """Suma de los importes de una lista de (fecha, importe)."""
    return sum(a for _, a in dividends)


def figures(p: PositionData, series: pd.DataFrame, today: date) -> dict:
    capital = contributed(p.movements)
    invested = net_invested(p.movements)
    value = float(series["value"].iloc[-1]) if len(series) and (p.movements or p.valuations) else 0.0
    div = dividends_total(p.dividends)
    gain = value - invested + div
    gain_pct = round(gain / capital, 4) if capital else None
    annualized = None
    if p.source == "MANUAL" and p.valuations and not capital:
        # Un valor apuntado sin nada aportado no da ganancia: no se sabe cuánto costó
        gain = gain_pct = None
    elif p.movements:
        flows = [(m.date, -_signed(m, "amount_eur")) for m in p.movements]
        flows.extend(p.dividends)
        flows.append((today, value))
        r = xirr(flows)
        annualized = None if r is None else round(r, 4)
    return {
        "value": round(value, 2),
        "invested": round(invested, 2),
        "contributed": round(capital, 2),
        "gain": None if gain is None else round(gain, 2),
        "gain_pct": gain_pct,
        "annualized_return": annualized,
        "dividends_total": round(div, 2),
    }
