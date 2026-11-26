"""Condiciones de zonas y patrones para las pruebas, día a día y sin mirar al futuro.

Un pivote de ±K sesiones solo existe a partir de K sesiones después de su fecha. Las zonas se recalculan
cada STEP sesiones (valen desde la sesión siguiente al recálculo hasta el siguiente), y los
patrones cada vez que se confirma un pivote (la bandera alta y estrecha, que no usa pivotes, cada día).
"""
import numpy as np
import pandas as pd

from stocks import geometry, patterns, signal_cache

K = 5
STEP = 5
MIN_HISTORY = 252
PATTERN_LOOKBACK = 250  # sesiones de margen antes del inicio del periodo al buscar patrones

_FAMILIES = {
    "double_bottom": ("double_bottom",),
    "double_top": ("double_top",),
    "triple_bottom": ("triple_bottom",),
    "triple_top": ("triple_top",),
    "head_shoulders": ("head_shoulders",),
    "inverse_head_shoulders": ("inverse_head_shoulders",),
    "rectangle": ("rectangle",),
    "triangle": ("triangle_asc", "triangle_desc", "triangle_sym"),
    "high_tight_flag": ("high_tight_flag",),
}

_cache: dict = {}


def _key(df: pd.DataFrame) -> bytes:
    return signal_cache.digest(df, ("High", "Low", "Close"))


def _prepared(df: pd.DataFrame) -> dict:
    """Lo que no cambia entre recálculos: ATR, pivotes (con la posición en que se confirman) y cierres."""
    key = _key(df)
    hit = _cache.get(("prep", key))
    if hit is not None:
        return hit
    atr = geometry.atr(df)
    pivs = geometry.pivots(df, K)
    pos = {ts: i for i, ts in enumerate(df.index)}
    confirmed_at = [pos[p.confirmed] for p in pivs]
    order = sorted(range(len(pivs)), key=lambda i: confirmed_at[i])
    prep = {
        "atr": atr,
        "context": geometry.ZoneContext(df, atr),
        "pivots": [pivs[i] for i in order],
        "confirmed_at": [confirmed_at[i] for i in order],
        "close": df["Close"].to_numpy(dtype=float),
        "low": df["Low"].to_numpy(dtype=float),
    }
    _cache.clear()
    _cache[("prep", key)] = prep
    return prep


def _known(prep: dict, p: int) -> list:
    """Pivotes confirmados hasta la posición p."""
    n = int(np.searchsorted(prep["confirmed_at"], p, side="right"))
    return prep["pivots"][:n]


def _bounds(n: int, first: int, last: int | None) -> tuple[int, int]:
    """Periodo [first, last] recortado a la serie; sin sesiones, first > last."""
    return max(first, 0), n - 1 if last is None else min(last, n - 1)


def _zone_segments(df: pd.DataFrame, first: int = 0, last: int | None = None) -> list[tuple[int, int, list, list]]:
    """(desde, hasta, soportes, resistencias): zonas vigentes en cada tramo entre recálculos que toca el periodo.

    Cada recálculo solo mira el pasado, así que saltarse los de fuera del periodo no cambia los de dentro."""
    n = len(df)
    first, last = _bounds(n, first, last)
    key = _key(df)
    hit = _cache.get(("zones", key, first, last))
    if hit is not None:
        return hit
    prep = _prepared(df)
    atr = prep["atr"]
    close = prep["close"]
    segments = []
    for p in range(MIN_HISTORY - 1, n, STEP):
        # El tramo [p + 1, p + 1 + STEP) no toca el periodo
        if p + 1 + STEP <= first or p + 1 > last:
            continue
        atr_now = atr.iloc[p]
        price = close[p]
        cut = p + 1 - K
        found, _ = geometry.zones_at(prep["context"], cut, _known(prep, p), atr_now, price)
        supports = [(z["low"], z["high"]) for z in found if z["role"] == "support"]
        resistances = [(z["low"], z["high"]) for z in found if z["role"] == "resistance"]
        # Valen desde el día siguiente: el cierre de p ya decidió de qué lado quedan las zonas, y una ruptura
        # ese mismo día nunca saldría
        segments.append((p + 1, min(p + 1 + STEP, n), supports, resistances))
    _cache[("zones", key, first, last)] = segments
    return segments


def _empty(df: pd.DataFrame) -> pd.Series:
    return pd.Series(False, index=df.index)


def touch_support(df: pd.DataFrame, first: int = 0, last: int | None = None) -> pd.Series:
    """El mínimo del día entra en una zona de soporte vigente y el cierre queda por encima de su borde inferior."""
    out = np.zeros(len(df), dtype=bool)
    first, last = _bounds(len(df), first, last)
    if len(df) >= MIN_HISTORY and first <= last:
        prep = _prepared(df)
        low, close = prep["low"], prep["close"]
        for start, stop, supports, _ in _zone_segments(df, first, last):
            for zl, zh in supports:
                out[start:stop] |= (low[start:stop] >= zl) & (low[start:stop] <= zh) & (close[start:stop] >= zl)
        out[:first] = False
        out[last + 1 :] = False
    return pd.Series(out, index=df.index)


def break_resistance(df: pd.DataFrame, first: int = 0, last: int | None = None) -> pd.Series:
    """Cierre sobre el borde superior de una zona de resistencia vigente, y el de ayer no lo estaba."""
    out = np.zeros(len(df), dtype=bool)
    first, last = _bounds(len(df), first, last)
    if len(df) >= MIN_HISTORY and first <= last:
        close = _prepared(df)["close"]
        for start, stop, _, resistances in _zone_segments(df, first, last):
            for _, zh in resistances:
                today = close[start:stop]
                yesterday = close[start - 1 : stop - 1]
                out[start:stop] |= (today > zh) & (yesterday <= zh)
        out[:first] = False
        out[last + 1 :] = False
    return pd.Series(out, index=df.index)


def pattern_confirmed(df: pd.DataFrame, pattern: str, first: int = 0, last: int | None = None) -> pd.Series:
    """Primer día con cierre que confirma un patrón detectado antes, sin que antes lo anule.

    Un patrón se vigila solo si, al conocerse su último pivote, su estado con memoria sigue "sin confirmar"; su
    primer suceso lo resuelve `patterns.path_status` con las mismas rectas que la ficha. Un canal (rectángulo o
    triángulo) se vigila solo hasta que caduca (`patterns.expires_at`) o llega al vértice."""
    types = _FAMILIES.get(pattern)
    if types is None:
        raise ValueError(f"Patrón desconocido: {pattern}")
    out = np.zeros(len(df), dtype=bool)
    n = len(df)
    first, last = _bounds(n, first, last)
    if n < MIN_HISTORY or first > last:
        return pd.Series(out, index=df.index)
    # Se busca desde un año antes del inicio para no perder los patrones que se forman antes y se confirman dentro
    begin = max(MIN_HISTORY - 1, first - PATTERN_LOOKBACK)
    prep = _prepared(df)
    close = prep["close"]
    atr = prep["atr"]
    atr_all = atr.to_numpy(dtype=float)  # atr[p] incluye el rango de la propia sesión p: se decide en su cierre
    flag = pattern == "high_tight_flag"
    # La bandera alta y estrecha no depende de pivotes: se busca cada día; los demás, al confirmarse un pivote
    check_days = range(begin, last + 1) if flag else sorted({int(c) for c in prep["confirmed_at"] if begin <= c <= last})
    seen: set[tuple] = set()
    for t in check_days:
        # Sin pivotes para la bandera (detect no los necesita y sale más barato); sin tope para los demás
        known = [] if flag else _known(prep, t)
        found = patterns.detect(
            df.iloc[: t + 1], known, atr.iloc[t], limit=None, track=True, atr_series=atr.iloc[: t + 1]
        )
        for item in found:
            if item["type"] not in types or item["status"] != "sin confirmar":
                continue
            # La bandera "termina" hoy y cada día es otra fecha: se identifica por su inicio y su máximo
            ident = (item["type"], item["start"], item["high"] if flag else item["end"])
            if ident in seen:
                continue
            seen.add(ident)
            track = item["track"]
            expiry = patterns.expires_at(track, atr_all[: last + 1])
            stop = min(x for x in (last + 1, track["apex"], expiry) if x is not None)
            if stop <= t + 1:
                continue
            pos = np.arange(t + 1, stop, dtype=float)
            status, k, _ = patterns.path_status(
                track["mode"], close[t + 1 : stop],
                patterns.levels(track["confirm"], pos), patterns.levels(track["invalidate"], pos),
            )
            if status == "confirmado" and t + 1 + k >= first:
                out[t + 1 + k] = True
    return pd.Series(out, index=df.index)
