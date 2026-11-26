"""Métricas del resumen del análisis técnico (funciones puras sobre pandas)."""
import math

import numpy as np
import pandas as pd

from .metrics import high_52w

KEYS = (
    "price", "momentum_12_1", "last_month", "ma200", "dist_ma200", "high_52w",
    "dist_high_52w", "volatility", "volatility_pct", "volatility_level", "atr_pct",
    "drawdown", "max_drawdown", "max_drawdown_date", "days_below_high", "beta",
    "rel_strength_12m", "rel_volume",
)

YEAR = 252
VOL_WINDOW = 63
REL_VOLUME_MIN_PRIOR = 20


def _num(x) -> float | None:
    """Número finito como float; si no, None."""
    try:
        f = float(x)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _ratio(a, b) -> float | None:
    a, b = _num(a), _num(b)
    if a is None or b is None or b == 0:
        return None
    return _num(a / b)


def _minus1(r: float | None) -> float | None:
    return None if r is None else r - 1


def _volatility(close: pd.Series) -> tuple[float | None, float | None, str | None]:
    logret = np.log(close / close.shift(1)).replace([np.inf, -np.inf], np.nan).dropna()
    roll = (logret.rolling(VOL_WINDOW).std(ddof=1) * math.sqrt(YEAR)).dropna()
    if roll.empty:
        return None, None, None
    vol = _num(roll.iloc[-1])
    if vol is None:
        return None, None, None
    pct = _num((roll <= roll.iloc[-1]).mean())
    level = None
    if pct is not None:
        level = "baja" if pct < 0.33 else "alta" if pct > 0.66 else "normal"
    return vol, pct, level


def _beta_and_rel(close: pd.Series, bench: pd.Series | None) -> tuple[float | None, float | None]:
    if bench is None or len(close) < YEAR + 1:
        return None, None
    b = bench.dropna().astype(float)
    if b.empty:
        return None, None
    b = b.reindex(close.index.union(b.index)).ffill().reindex(close.index)
    pair = pd.concat([close, b], axis=1, keys=["s", "b"]).iloc[-(YEAR + 1):]
    if pair.isna().any().any():
        return None, None
    rets = pair.pct_change().dropna()
    var = rets["b"].var(ddof=1)
    beta = _ratio(rets["s"].cov(rets["b"]), var)
    rel = _num((pair["s"].iloc[-1] / pair["s"].iloc[0] - 1) - (pair["b"].iloc[-1] / pair["b"].iloc[0] - 1))
    return beta, rel


def _rel_volume(volume: pd.Series | None) -> float | None:
    if volume is None:
        return None
    v = volume.astype(float)
    if len(v) < 2:
        return None
    prior = v.iloc[-51:-1]
    if prior.notna().sum() < REL_VOLUME_MIN_PRIOR:
        return None
    mean = prior.mean()
    if _num(mean) is None or mean <= 0:
        return None
    last = _num(v.iloc[-1])
    return None if not last else _ratio(last, mean)


def summary(close: pd.Series, volume: pd.Series | None, atr_now: float | None,
            bench: pd.Series | None, adjusted: pd.Series | None = None) -> dict:
    """Niveles (precio, medias, máximos, caídas, ATR) con `close` nominal; rentabilidades, volatilidad,
    beta y fuerza relativa con `adjusted` (con dividendos), o con `close` si es `None`."""
    out = {k: None for k in KEYS}
    close = close.dropna().astype(float)
    if close.empty:
        return out
    total = close if adjusted is None else adjusted.dropna().astype(float)
    n = len(close)
    price = _num(close.iloc[-1])
    out["price"] = price

    m = len(total)
    if m >= YEAR + 1:
        out["momentum_12_1"] = _num(total.iloc[-22] / total.iloc[-YEAR - 1] - 1)
    if m >= 22:
        out["last_month"] = _num(total.iloc[-1] / total.iloc[-22] - 1)
    if n >= 200:
        out["ma200"] = _num(close.iloc[-200:].mean())
        out["dist_ma200"] = _minus1(_ratio(price, out["ma200"]))
    if n >= YEAR:
        out["high_52w"] = _num(high_52w(close))
        out["dist_high_52w"] = _minus1(_ratio(price, out["high_52w"]))

    out["volatility"], out["volatility_pct"], out["volatility_level"] = _volatility(total)
    atr_ratio = _ratio(atr_now, price)
    out["atr_pct"] = atr_ratio

    peak = close.cummax()
    dd = close / peak - 1
    out["drawdown"] = _num(dd.iloc[-1])
    out["max_drawdown"] = _num(dd.min())
    if out["max_drawdown"] is not None:
        out["max_drawdown_date"] = pd.Timestamp(dd.idxmin()).strftime("%Y-%m-%d")
    last_peak = int(np.flatnonzero(close.to_numpy() == peak.to_numpy()[-1])[-1])
    out["days_below_high"] = n - 1 - last_peak

    out["beta"], out["rel_strength_12m"] = _beta_and_rel(total, bench)
    out["rel_volume"] = _rel_volume(volume.reindex(close.index) if volume is not None else None)
    return out
