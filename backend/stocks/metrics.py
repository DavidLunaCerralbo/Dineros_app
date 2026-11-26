"""Cálculo de métricas a partir de una serie de cierres diarios."""

import math

import numpy as np
import pandas as pd

TRADING_DAYS = 252
HIGH_52W_SESSIONS = 252


def high_52w(closes: pd.Series) -> float | None:
    """Máximo de los últimos `HIGH_52W_SESSIONS` cierres no nulos; None si no hay ninguno."""
    s = closes.dropna()
    if s.empty:
        return None
    return float(s.iloc[-HIGH_52W_SESSIONS:].astype(float).max())


def _value_on_or_before(s: pd.Series, date: pd.Timestamp):
    """Último cierre en o antes de `date`, o None si la serie no llega tan atrás."""
    past = s[s.index <= date]
    if past.empty or s.index[0] > date:
        return None
    return float(past.iloc[-1])


def _return_since(s: pd.Series, date: pd.Timestamp):
    base = _value_on_or_before(s, date)
    if not base:
        return None
    return float(s.iloc[-1]) / base - 1


def _clean(x):
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return None
    return float(x)


def spark(closes: pd.Series, n: int = 63) -> list[float] | None:
    """Últimos `n` cierres a 4 cifras significativas, para un minigráfico. `closes` ya viene sin NaN y en float."""
    if len(closes) < 2:
        return None
    return [float(f"{x:.4g}") for x in closes.iloc[-n:]]


def _times_normal(change_5d, log_rets):
    """|ln(1 + cambio a 5 sesiones)| en múltiplos de σ_diaria·√5; None si no hay base fiable."""
    if change_5d is None or len(log_rets) < 20:
        return None
    sigma = float(log_rets.std(ddof=1))
    if not math.isfinite(sigma) or sigma == 0:
        return None
    return _clean(abs(math.log(1 + change_5d)) / (sigma * math.sqrt(5)))


def compute_price_metrics(nominal: pd.Series, adjusted: pd.Series | None = None) -> dict:
    """Niveles y cambios cortos con la serie nominal (solo splits); rentabilidades y volatilidad con la
    ajustada por dividendos (o la nominal si no se da)."""
    s = nominal.dropna().astype(float)
    if s.empty:
        return {}
    a = s if adjusted is None else adjusted.dropna().astype(float)
    last_date = s.index[-1]
    price = float(s.iloc[-1])

    last_year = s[s.index > last_date - pd.DateOffset(years=1)]
    log_rets = np.log(last_year).diff().dropna()
    running_max = last_year.cummax()
    high = high_52w(s)
    change_5d = float(s.iloc[-1] / s.iloc[-6] - 1) if len(s) > 5 else None

    if a.empty:
        a_rets = log_rets.iloc[0:0]
        a_last = last_date
    else:
        a_last = a.index[-1]
        a_rets = np.log(a[a.index > a_last - pd.DateOffset(years=1)]).diff().dropna()

    return {
        "price": price,
        "as_of": last_date.date().isoformat(),
        "change_1d": float(s.iloc[-1] / s.iloc[-2] - 1) if len(s) > 1 else None,
        "change_5d": change_5d,
        "times_normal": _times_normal(change_5d, log_rets),
        "return_1m": _return_since(a, a_last - pd.DateOffset(months=1)) if not a.empty else None,
        "return_3m": _return_since(a, a_last - pd.DateOffset(months=3)) if not a.empty else None,
        # YTD: contra el último cierre del año anterior
        "return_ytd": _return_since(a, pd.Timestamp(year=a_last.year, month=1, day=1) - pd.Timedelta(days=1)) if not a.empty else None,
        "return_1y": _return_since(a, a_last - pd.DateOffset(years=1)) if not a.empty else None,
        "volatility_1y": _clean(a_rets.std(ddof=1) * math.sqrt(TRADING_DAYS)) if len(a_rets) > 1 else None,
        "max_drawdown_1y": float((last_year / running_max - 1).min()),
        "high_52w": high,
        "low_52w": float(last_year.min()),
        "from_52w_high": price / high - 1,
    }
