"""Condiciones de las pruebas (backtesting): cada una convierte un OHLCV diario en una serie booleana.

Todas se evalúan al cierre de cada sesión usando solo datos hasta esa sesión (sin mirar al futuro).
Donde falta historia para el indicador, la condición es falsa.
"""
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from . import backtest_structure, geometry, signal_cache
from .history import _rsi


@dataclass
class Context:
    """Lo que algunas condiciones necesitan además de la serie de la acción."""

    benchmark: pd.DataFrame | None = None
    first: int = 0
    last: int | None = None
    cache_dir: Path | None = None


MA_VALUES = (50, 200)
DIRECTIONS_UD = ("up", "down")
SIDES = ("above", "below")
LOW_HIGH = ("high", "low")
PATTERNS = (
    "double_bottom", "double_top", "triple_bottom", "triple_top", "head_shoulders", "inverse_head_shoulders",
    "rectangle", "triangle", "high_tight_flag",
)
ATR_DIRECTIONS = ("up", "down", "any")
VS_INDEX_SESSIONS = 252
WINDOW_52W = 252
VOL_MIN_HISTORY = 252


def total_close(df: pd.DataFrame) -> pd.Series:
    """Cierre con dividendos: `Adj Close` si la columna existe, si no `Close`."""
    return df["Adj Close"] if "Adj Close" in df.columns else df["Close"]


def _ma(close: pd.Series, n: int) -> pd.Series:
    return close.rolling(n).mean()


def _drop_pct(df, c, ctx):
    change = df["Close"] / df["Close"].shift(c["sessions"]) - 1
    return change < -c["pct"]


def _rise_pct(df, c, ctx):
    change = df["Close"] / df["Close"].shift(c["sessions"]) - 1
    return change > c["pct"]


def _below_high(df, c, ctx):
    high = df["Close"].rolling(WINDOW_52W).max()
    return df["Close"] < high * (1 - c["pct"])


def _new_high(df, c, ctx):
    high = df["Close"].rolling(WINDOW_52W).max()
    return df["Close"] >= high


def _touch_ma(df, c, ctx):
    ma = _ma(df["Close"], c["ma"])
    return (df["Low"] <= ma) & (ma < df["Close"])


def _cross_ma(df, c, ctx):
    close = df["Close"]
    ma = _ma(close, c["ma"])
    prev_close, prev_ma = close.shift(1), ma.shift(1)
    if c["direction"] == "up":
        return (prev_close <= prev_ma) & (close > ma)
    return (prev_close >= prev_ma) & (close < ma)


def _ma_cross(df, c, ctx):
    diff = _ma(df["Close"], 50) - _ma(df["Close"], 200)
    prev = diff.shift(1)
    if c["direction"] == "golden":
        return (prev <= 0) & (diff > 0)
    return (prev >= 0) & (diff < 0)


def _dist_ma(df, c, ctx):
    close = df["Close"]
    ma = _ma(close, c["ma"])
    if c["side"] == "above":
        return close > ma * (1 + c["pct"])
    return close < ma * (1 - c["pct"])


def _rsi_cond(df, c, ctx):
    rsi = _rsi(df["Close"].astype(float))
    return rsi < c["threshold"] if c["side"] == "below" else rsi > c["threshold"]


def _macd_cross(df, c, ctx):
    close = df["Close"].astype(float)
    macd = close.ewm(span=12, adjust=False).mean() - close.ewm(span=26, adjust=False).mean()
    diff = macd - macd.ewm(span=9, adjust=False).mean()
    prev = diff.shift(1)
    out = (prev <= 0) & (diff > 0) if c["direction"] == "up" else (prev >= 0) & (diff < 0)
    # Calentamiento: la EMA lenta (26) y la señal (9) necesitan sesiones para significar algo
    warm = pd.Series(np.arange(len(close)) >= 34, index=close.index)
    return out & warm


def _bollinger(df, c, ctx):
    close = df["Close"]
    mean = close.rolling(20).mean()
    std = close.rolling(20).std(ddof=0)
    if c["side"] == "below":
        return close < mean - 2 * std
    return close > mean + 2 * std


def _rel_volume(df, c, ctx):
    avg = df["Volume"].astype(float).shift(1).rolling(50).mean()
    return df["Volume"] > c["mult"] * avg


def _volatility(df, c, ctx):
    rets = np.log(total_close(df).astype(float)).diff()
    vol = rets.rolling(63).std(ddof=1) * math.sqrt(252)
    prior = vol.shift(1)
    if c["level"] == "high":
        return vol > prior.expanding(min_periods=VOL_MIN_HISTORY).quantile(2 / 3)
    return vol < prior.expanding(min_periods=VOL_MIN_HISTORY).quantile(1 / 3)


def _momentum(df, c, ctx):
    close = total_close(df)
    mom = close.shift(21) / close.shift(252) - 1
    return mom > c["pct"] if c["side"] == "above" else mom < c["pct"]


def _touch_support(df, c, ctx):
    return backtest_structure.touch_support(df, ctx.first, ctx.last)


def _break_resistance(df, c, ctx):
    return backtest_structure.break_resistance(df, ctx.first, ctx.last)


def _pattern_confirmed(df, c, ctx):
    return backtest_structure.pattern_confirmed(df, c["pattern"], ctx.first, ctx.last)


def _gap(df, c, ctx):
    """Hueco como en la ficha (`geometry.gaps`): el mínimo de hoy supera el máximo de ayer (o el máximo de hoy queda
    bajo el mínimo de ayer) en más de GAP_MIN_ATR veces el ATR de ayer."""
    prev_atr = geometry.atr(df).shift(1)
    margin = geometry.GAP_MIN_ATR * prev_atr
    valid = prev_atr > 0
    if c["direction"] == "up":
        return valid & (df["Low"] - df["High"].shift(1) > margin)
    return valid & (df["Low"].shift(1) - df["High"] > margin)


def _atr_move(df, c, ctx):
    close = df["Close"]
    prev_close = close.shift(1)
    change = close / prev_close - 1
    threshold = c["mult"] * geometry.atr(df).shift(1) / prev_close
    if c["direction"] == "up":
        return change > threshold
    if c["direction"] == "down":
        return -change > threshold
    return change.abs() > threshold


def _vs_index(df, c, ctx):
    """Rentabilidad a 252 sesiones de la acción menos la del índice; sin índice, falso."""
    benchmark = ctx.benchmark
    if benchmark is None or benchmark.empty:
        return pd.Series(False, index=df.index)
    bench = total_close(benchmark).astype(float)
    bench = bench[~bench.index.duplicated(keep="last")].sort_index()
    aligned = bench.reindex(df.index, method="ffill")
    close = total_close(df).astype(float)
    diff = (close / close.shift(VS_INDEX_SESSIONS) - 1) - (aligned / aligned.shift(VS_INDEX_SESSIONS) - 1)
    return diff > c["pct"] if c["side"] == "above" else diff < -c["pct"]


_EVALUATORS = {
    "drop_pct": _drop_pct,
    "rise_pct": _rise_pct,
    "below_high": _below_high,
    "new_high": _new_high,
    "touch_ma": _touch_ma,
    "cross_ma": _cross_ma,
    "ma_cross": _ma_cross,
    "dist_ma": _dist_ma,
    "rsi": _rsi_cond,
    "macd_cross": _macd_cross,
    "bollinger": _bollinger,
    "rel_volume": _rel_volume,
    "volatility": _volatility,
    "momentum": _momentum,
    "touch_support": _touch_support,
    "break_resistance": _break_resistance,
    "pattern_confirmed": _pattern_confirmed,
    "gap": _gap,
    "atr_move": _atr_move,
    "vs_index": _vs_index,
}

CONDITION_TYPES = tuple(_EVALUATORS)
# Las demás condiciones tardan milisegundos: no se guardan.
CACHED_TYPES = ("touch_support", "break_resistance", "pattern_confirmed")


def evaluate(ohlcv: pd.DataFrame, cond: dict, benchmark: pd.DataFrame | None = None,
             first: int = 0, last: int | None = None, cache_dir: Path | None = None) -> pd.Series:
    """Serie booleana (mismo índice) de los días en que se cumple la condición.

    Con `cache_dir`, las tres condiciones de estructura se leen de la caché en disco o se guardan en ella.

    `first` y `last` (posiciones, ambas incluidas) acotan el periodo de la prueba: las condiciones de estructura
    solo se calculan dentro y son falsas fuera; las demás los ignoran."""
    cached = cache_dir is not None and cond["type"] in CACHED_TYPES
    if cached:
        key = signal_cache.make_key(signal_cache.fingerprint(ohlcv), cond, first, last)
        hit = signal_cache.get(cache_dir, key)
        if hit is not None and len(hit) == len(ohlcv):
            return pd.Series(hit, index=ohlcv.index)
    with np.errstate(divide="ignore", invalid="ignore"):
        out = _EVALUATORS[cond["type"]](ohlcv, cond, Context(benchmark, first, last, cache_dir))
    out = out.fillna(False).astype(bool)
    if cached:
        signal_cache.put(cache_dir, key, out.to_numpy())
    return out


def _is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _num_in(v, lo, hi, lo_open=False) -> bool:
    if not _is_num(v):
        return False
    return (v > lo if lo_open else v >= lo) and v <= hi


# tipo -> {parámetro: (comprobación, motivo)}
_PARAMS = {
    "drop_pct": {"pct": (lambda v: _num_in(v, 0, 0.9, True), "El porcentaje debe ser mayor que 0 y como mucho 90 %."),
                 "sessions": (lambda v: _is_int(v) and 1 <= v <= 250, "Las sesiones deben estar entre 1 y 250.")},
    "rise_pct": {"pct": (lambda v: _num_in(v, 0, 0.9, True), "El porcentaje debe ser mayor que 0 y como mucho 90 %."),
                 "sessions": (lambda v: _is_int(v) and 1 <= v <= 250, "Las sesiones deben estar entre 1 y 250.")},
    "below_high": {"pct": (lambda v: _num_in(v, 0, 0.95, True), "El porcentaje debe ser mayor que 0 y como mucho 95 %.")},
    "new_high": {},
    "touch_ma": {"ma": (lambda v: _is_int(v) and v in MA_VALUES, "La media debe ser de 50 o de 200 sesiones.")},
    "cross_ma": {"ma": (lambda v: _is_int(v) and v in MA_VALUES, "La media debe ser de 50 o de 200 sesiones."),
                 "direction": (lambda v: v in DIRECTIONS_UD, "La dirección debe ser «up» o «down».")},
    "ma_cross": {"direction": (lambda v: v in ("golden", "death"), "La dirección debe ser «golden» o «death».")},
    "dist_ma": {"ma": (lambda v: _is_int(v) and v in MA_VALUES, "La media debe ser de 50 o de 200 sesiones."),
                "side": (lambda v: v in SIDES, "El lado debe ser «above» o «below»."),
                "pct": (lambda v: _num_in(v, 0, 2, True), "El porcentaje debe ser mayor que 0 y como mucho 200 %.")},
    "rsi": {"side": (lambda v: v in SIDES, "El lado debe ser «below» o «above»."),
            "threshold": (lambda v: _num_in(v, 1, 99), "El umbral del RSI debe estar entre 1 y 99.")},
    "macd_cross": {"direction": (lambda v: v in DIRECTIONS_UD, "La dirección debe ser «up» o «down».")},
    "bollinger": {"side": (lambda v: v in SIDES, "El lado debe ser «below» o «above».")},
    "rel_volume": {"mult": (lambda v: _num_in(v, 1, 50, True), "El múltiplo de volumen debe ser mayor que 1 y como mucho 50.")},
    "volatility": {"level": (lambda v: v in LOW_HIGH, "El nivel debe ser «high» o «low».")},
    "momentum": {"side": (lambda v: v in SIDES, "El lado debe ser «above» o «below»."),
                 "pct": (lambda v: _num_in(v, -1, 10), "El momentum debe estar entre −100 % y 1000 %.")},
    "touch_support": {},
    "break_resistance": {},
    "pattern_confirmed": {"pattern": (lambda v: v in PATTERNS, "El patrón no es válido.")},
    "gap": {"direction": (lambda v: v in DIRECTIONS_UD, "La dirección debe ser «up» o «down».")},
    "vs_index": {"side": (lambda v: v in SIDES, "El lado debe ser «above» o «below»."),
                 "pct": (lambda v: _num_in(v, 0, 1, True), "El porcentaje debe ser mayor que 0 y como mucho 100 %.")},
    "atr_move": {"mult": (lambda v: _num_in(v, 0, 20, True), "El múltiplo del ATR debe ser mayor que 0 y como mucho 20."),
                 "direction": (lambda v: v in ATR_DIRECTIONS, "La dirección debe ser «up», «down» o «any».")},
}


def validate(cond: dict) -> str | None:
    """Motivo en español si la condición no es válida; None si lo es."""
    if not isinstance(cond, dict):
        return "Cada condición debe ser un objeto."
    ctype = cond.get("type")
    if not isinstance(ctype, str) or ctype not in _PARAMS:
        return f"Condición desconocida: {ctype}."
    params = _PARAMS[ctype]
    extra = set(cond) - set(params) - {"type"}
    if extra:
        return f"Parámetro desconocido en {ctype}: {sorted(extra)[0]}."
    for name, (check, reason) in params.items():
        if name not in cond:
            return f"Falta el parámetro «{name}» en {ctype}."
        value = cond[name]
        try:
            ok = check(value)
        except TypeError:
            ok = False
        if not ok:
            return reason
    return None
