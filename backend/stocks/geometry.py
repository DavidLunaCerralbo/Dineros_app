"""Geometría de la gráfica: ATR, pivotes, zonas de soporte/resistencia y huecos."""

from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from datetime import date
from typing import Literal

import numpy as np
import pandas as pd


@dataclass
class Pivot:
    date: pd.Timestamp
    confirmed: pd.Timestamp
    price: float
    kind: Literal["high", "low"]


GAP_MIN_ATR = 0.5
MAX_GAPS = 3

# Zonas de soporte/resistencia (parámetros de partida; ver la spec de soportes históricos)
NEAR_PCT = 0.15  # los pivotes menores solo cuentan a menos de este % del precio
MAJOR_MIN_PCT = 0.08  # giro mínimo del ZigZag
MAJOR_ATR_MULT = 3  # ... o este múltiplo del ATR% local, el mayor de los dos
MAJOR_W_MAX = 8  # peso máximo de un pivote mayor (tramo menor entre vecinos / ATR% local)
HALF_WIDTH_ATR = 0.5  # semiancho de zona en ATR% local
HALF_WIDTH_MIN = 0.0075
HALF_WIDTH_MAX = 0.025
MAX_CANDIDATES = 20
HALF_LIFE_YEARS = 2
EXTREME_BONUS = 1.5
BREAK_CLOSES = 2  # cierres seguidos fuera de un borde que rompen la zona
BREAK_ATR = 1  # o un cierre a más de este múltiplo del ATR% local
MERGE_PCT = 0.02
PRICE_ZONE_ATR = 0.5
SHOW_ZONES = 6
MIN_TOUCHES_NEAR = 2
MIN_TOUCHES_FAR = 3
BOUNCE_EXCLUDE = 5  # sesiones alrededor de un pivote en que un rebote no se cuenta aparte
WEEKS_52 = 252  # sesiones


def wilder(values: pd.Series, n: int) -> pd.Series:
    """Media de Wilder: NaN hasta el n-ésimo dato no nulo, ahí la media simple de los n primeros y después
    prev + (x - prev) / n. Los datos nulos intermedios mantienen el valor anterior."""
    ok = values.notna().to_numpy()
    raw = values.to_numpy(dtype=float)
    out = np.full(len(raw), np.nan)
    at = np.flatnonzero(ok)
    if at.size < n:
        return pd.Series(out, index=values.index)
    x = raw[at[n - 1 :]].copy()
    x[0] = raw[at[:n]].mean()
    # y_k = (1 - a) y_{k-1} + a x_k con a = 1/n: la recursión lineal es un filtro de un polo
    smooth = pd.Series(x).ewm(alpha=1 / n, adjust=False).mean().to_numpy()
    out[at[n - 1 :]] = smooth
    # Entre datos nulos el valor se mantiene
    return pd.Series(out, index=values.index).ffill()


def atr(ohlc: pd.DataFrame, n: int = 14) -> pd.Series:
    """ATR de Wilder sobre el rango verdadero: NaN las n - 1 primeras barras y, en la n-ésima, la media simple."""
    prev_close = ohlc["Close"].shift(1)
    ranges = pd.concat(
        [
            ohlc["High"] - ohlc["Low"],
            (ohlc["High"] - prev_close).abs(),
            (ohlc["Low"] - prev_close).abs(),
        ],
        axis=1,
    )
    true_range = ranges.max(axis=1, skipna=True)
    return wilder(true_range, n)


def pivots(ohlc: pd.DataFrame, k: int = 5) -> list[Pivot]:
    """Pivotes con ventana ±k, fechados al confirmarse (k sesiones después)."""
    highs = ohlc["High"].to_numpy(dtype=float)
    lows = ohlc["Low"].to_numpy(dtype=float)
    index = ohlc.index
    found: list[Pivot] = []
    for i in range(k, len(ohlc) - k):
        window_high = highs[i - k : i + k + 1]
        window_low = lows[i - k : i + k + 1]
        if np.isnan(window_high).any() or np.isnan(window_low).any():
            continue
        # En una meseta solo cuenta la primera sesión.
        if highs[i] == window_high.max() and (highs[i - k : i] < highs[i]).all():
            found.append(Pivot(index[i], index[i + k], float(highs[i]), "high"))
        if lows[i] == window_low.min() and (lows[i - k : i] > lows[i]).all():
            found.append(Pivot(index[i], index[i + k], float(lows[i]), "low"))
    return found


def swings(ohlc: pd.DataFrame, atr_pct: pd.Series) -> list[Pivot]:
    """Pivotes mayores: ZigZag sobre log(High)/log(Low).

    Un giro se registra cuando el precio se da la vuelta al menos max(8 %, 3 x ATR% local) desde el
    último extremo (sin ATR% aún, no se confirma nada). Si ese extremo es el de la propia vela, el giro se mide contra su cierre (no contra el
    extremo contrario de la misma vela); si es de una vela anterior, contra el extremo de hoy. El último
    tramo, sin confirmar, no da pivote.
    """
    highs = ohlc["High"].to_numpy(dtype=float)
    lows = ohlc["Low"].to_numpy(dtype=float)
    with np.errstate(divide="ignore", invalid="ignore"):
        log_high = np.log(highs)
        log_low = np.log(lows)
        log_close = np.log(ohlc["Close"].to_numpy(dtype=float))
    pct = atr_pct.to_numpy(dtype=float)
    floor = np.log1p(MAJOR_MIN_PCT)
    index = ohlc.index
    found: list[Pivot] = []
    direction = 0  # 0 sin decidir, 1 rastreando un máximo, -1 rastreando un mínimo
    hi_i = lo_i = None
    for t in range(len(ohlc)):
        h, low_t, close_t = log_high[t], log_low[t], log_close[t]
        if not (np.isfinite(h) and np.isfinite(low_t)):
            continue
        threshold = max(floor, MAJOR_ATR_MULT * pct[t]) if np.isfinite(pct[t]) else None
        if hi_i is None:
            hi_i = lo_i = t
            continue
        if direction >= 0 and h > log_high[hi_i]:
            hi_i = t
        if direction <= 0 and low_t < log_low[lo_i]:
            lo_i = t
        if threshold is None or not np.isfinite(close_t):
            continue  # en el calentamiento del ATR (o con un cierre no finito) no se confirma nada
        drop = close_t if hi_i == t else low_t
        rise = close_t if lo_i == t else h
        if direction >= 0 and log_high[hi_i] - drop >= threshold:
            found.append(Pivot(index[hi_i], index[t], float(highs[hi_i]), "high"))
            direction, lo_i = -1, t
        elif direction <= 0 and rise - log_low[lo_i] >= threshold:
            found.append(Pivot(index[lo_i], index[t], float(lows[lo_i]), "low"))
            direction, hi_i = 1, t
    return found


def _major_weights(majors: list[Pivot], atr_pct: np.ndarray) -> np.ndarray:
    """Peso de cada pivote mayor: el menor de sus dos tramos (en log, hasta los mayores vecinos) entre el ATR%
    de su fecha, entre 1 y MAJOR_W_MAX. Sin siguiente vale el tramo anterior; sin anterior, el siguiente; sin
    ninguno, 1."""
    n = len(majors)
    weight = np.ones(n)
    if n < 2:
        return weight
    with np.errstate(divide="ignore", invalid="ignore"):
        legs = np.abs(np.diff(np.log([p.price for p in majors])))
        before = np.concatenate([[np.inf], legs])
        after = np.concatenate([legs, [np.inf]])
        leg = np.minimum(before, after)
        ratio = np.where(atr_pct > 0, leg / atr_pct, 1.0)
    return np.clip(np.nan_to_num(ratio, nan=1.0, posinf=MAJOR_W_MAX), 1.0, MAJOR_W_MAX)


def _half_width(atr_pct: float) -> float:
    if not np.isfinite(atr_pct):
        return HALF_WIDTH_MIN
    return float(min(max(HALF_WIDTH_ATR * atr_pct, HALF_WIDTH_MIN), HALF_WIDTH_MAX))


def _edges(prices: list[float], half: float) -> tuple[float, float]:
    """Bordes de una zona: mínimo y máximo de sus pivotes, con al menos el semiancho alrededor del centro."""
    low, high = min(prices), max(prices)
    log_low, log_high = np.log(low), np.log(high)
    if log_high - log_low < 2 * half:
        centre = (log_low + log_high) / 2
        return float(np.exp(centre - half)), float(np.exp(centre + half))
    return low, high


def _decay(age_years):
    return np.exp(-np.log(2) * age_years / HALF_LIFE_YEARS)


def _distance(low: float, high: float, price: float, atr_now: float) -> float:
    if low <= price <= high:
        return 0.0
    if high < price:
        return (price - high) / atr_now
    return (low - price) / atr_now


class _Series:
    """Rebotes, rupturas y puntuación de zonas sobre una serie (con caché por zona)."""

    def __init__(self, ohlc: pd.DataFrame, atr_pct: np.ndarray, top: float, bottom: float):
        self.high = ohlc["High"].to_numpy(dtype=float)
        self.low = ohlc["Low"].to_numpy(dtype=float)
        with np.errstate(divide="ignore", invalid="ignore"):
            self.log_close = np.log(ohlc["Close"].to_numpy(dtype=float))
        self.atr_pct = atr_pct
        self.index = ohlc.index
        self.last = ohlc.index[-1]
        recent = slice(max(0, len(ohlc) - WEEKS_52), None)
        self.marks = (top, bottom, float(np.nanmax(self.high[recent])), float(np.nanmin(self.low[recent])))
        self.cache: dict[tuple, dict] = {}

    def years(self, stamp: pd.Timestamp) -> float:
        return (self.last - stamp).days / 365.25

    def _scan(self, low: float, high: float) -> dict:
        """Parte de las estadísticas que solo depende de la zona (low, high): entradas, rebotes y rupturas."""
        key = (round(low, 9), round(high, 9))
        if key in self.cache:
            return self.cache[key]
        n = len(self.high)
        # Rebotes: el precio entra en la zona y sale por el mismo lado.
        inside = (self.low <= high) & (self.high >= low)
        edge = np.diff(inside.astype(np.int8), prepend=0, append=0)
        starts = np.flatnonzero(edge == 1)
        ends = np.flatnonzero(edge == -1)  # primera sesión tras salir de la zona
        keep = (starts >= 1) & (ends < n)
        starts, ends = starts[keep], ends[keep]
        bounced = ((self.low[starts - 1] > high) & (self.low[ends] > high)) | (
            (self.high[starts - 1] < low) & (self.high[ends] < low)
        )
        # Rupturas: cambios del lado en que el precio se confirma fuera de la zona.
        with np.errstate(invalid="ignore"):
            over = self.log_close - np.log(high)
            under = np.log(low) - self.log_close
            out_up, out_down = over > 0, under > 0
            run_up, run_down = out_up.copy(), out_down.copy()
            for shift in range(1, BREAK_CLOSES):
                run_up[shift:] &= out_up[:-shift]
                run_up[:shift] = False
                run_down[shift:] &= out_down[:-shift]
                run_down[:shift] = False
            side = np.zeros(n, dtype=np.int8)
            side[run_up | (over > BREAK_ATR * self.atr_pct)] = 1
            side[run_down | (under > BREAK_ATR * self.atr_pct)] = -1
        marked = np.flatnonzero(side)
        events: list[tuple[int, int]] = []
        if marked.size:
            values = side[marked]
            events = [(int(marked[k]), int(values[k])) for k in np.flatnonzero(values[1:] != values[:-1]) + 1]
        result = {
            "entries": list(zip(starts[bounced].tolist(), ends[bounced].tolist())),
            "events": events,
            "last_break": events[-1][1] if events else 0,
        }
        self.cache[key] = result
        return result

    def stats(self, low: float, high: float, pivot_pos: tuple[int, ...]) -> dict:
        scan = self._scan(low, high)
        positions = np.asarray(pivot_pos, dtype=int)
        bounce_ages: list[float] = []
        bounce_at: list[int] = []
        for s, e in scan["entries"]:
            # Un rebote pegado a un pivote de la zona ya es un toque: no se cuenta aparte
            if positions.size and ((positions >= s - BOUNCE_EXCLUDE) & (positions <= e - 1 + BOUNCE_EXCLUDE)).any():
                continue
            bounce_ages.append(self.years(self.index[e - 1]))
            bounce_at.append(int(e))
        # Dos rupturas seguidas (siempre de sentidos opuestos) sin rebote ni toque entre ellas: congestión.
        touched = bounce_at + [int(p) for p in pivot_pos]
        events = scan["events"]
        congested = any(not any(a < t < b for t in touched) for (a, _), (b, _) in zip(events, events[1:]))
        return {"bounce_ages": bounce_ages, "last_break": scan["last_break"], "congested": congested}

    def score(self, low: float, high: float, members: list[dict]) -> float:
        stats = self.stats(low, high, tuple(sorted(m["pos"] for m in members)))
        total = sum(m["w"] * _decay(m["age"]) for m in members)
        total += sum(_decay(age) for age in stats["bounce_ages"])
        if any(low <= mark <= high for mark in self.marks):
            total *= EXTREME_BONUS
        if stats["congested"]:
            total /= 2
        return float(total)


_DAY_NS = 86_400_000_000_000


class ZoneContext:
    """Lo que no depende del corte de una serie, para calcular zonas en muchos cortes (`zones_at`).

    Las zonas de un corte (las primeras `cut` sesiones) usan solo datos de esas sesiones. Aquí se guarda lo que
    se puede reutilizar sin mirar más allá: los arrays, los pivotes mayores (el ZigZag es incremental: los del
    corte son los de la serie entera ya confirmados) y, por zona, los rebotes y rupturas de toda la serie (los
    de un corte son los que terminan antes de él).
    """

    def __init__(self, ohlc: pd.DataFrame, atr_series: pd.Series | None = None, fallback: float | None = None):
        self.ohlc = ohlc
        self.index = ohlc.index
        self.high = ohlc["High"].to_numpy(dtype=float)
        self.low = ohlc["Low"].to_numpy(dtype=float)
        with np.errstate(divide="ignore", invalid="ignore"):
            self.log_close = np.log(ohlc["Close"].to_numpy(dtype=float))
        if atr_series is None:
            atr_series = atr(ohlc)
        self.atr_series = atr_series
        with np.errstate(divide="ignore", invalid="ignore"):
            self.atr_pct_series = atr_series / ohlc["Close"]
        raw = self.atr_pct_series.to_numpy(dtype=float)
        finite = np.isfinite(raw)
        # El calentamiento (NaN antes del primer ATR válido) no depende del corte: se rellena con ese primer
        # valor. Solo los huecos posteriores dependen del corte (relleno con `fallback`) y se cuentan aparte.
        self.first_valid = int(np.argmax(finite)) if finite.any() else len(raw)
        bad = ~finite
        bad[: self.first_valid] = False
        self.unfinite = np.cumsum(bad)
        filled = raw.copy()
        filled[: self.first_valid] = raw[self.first_valid] if self.first_valid < len(raw) else np.nan
        self.atr_pct = filled if fallback is None else np.where(np.isfinite(filled), filled, fallback)
        self.ns = self.index.as_unit("ns").asi8
        self.pos = {ts: i for i, ts in enumerate(self.index)}
        self.majors = swings(ohlc, self.atr_pct_series)
        self.major_at = [self.pos[p.confirmed] for p in self.majors]
        self._scans: dict[tuple, tuple] = {}
        self._zones: dict[tuple, tuple] = {}
        self._held: dict[int, Pivot] = {}  # los pivotes vistos, para que su id no se reutilice
        self._candidates: dict[tuple, tuple] = {}

    def scan(self, low: float, high: float) -> tuple:
        """Rebotes (inicio y fin de cada entrada que sale por el mismo lado) y rupturas de la zona, en toda la serie."""
        key = (low, high)
        hit = self._scans.get(key)
        if hit is not None:
            return hit
        n = len(self.high)
        inside = (self.low <= high) & (self.high >= low)
        edge = np.diff(inside.astype(np.int8), prepend=0, append=0)
        starts = np.flatnonzero(edge == 1)
        ends = np.flatnonzero(edge == -1)  # primera sesión tras salir de la zona
        keep = (starts >= 1) & (ends < n)
        starts, ends = starts[keep], ends[keep]
        bounced = ((self.low[starts - 1] > high) & (self.low[ends] > high)) | (
            (self.high[starts - 1] < low) & (self.high[ends] < low)
        )
        starts, ends = starts[bounced], ends[bounced]
        # Rupturas: cambios del lado en que el precio se confirma fuera de la zona.
        with np.errstate(invalid="ignore"):
            over = self.log_close - np.log(high)
            under = np.log(low) - self.log_close
            out_up, out_down = over > 0, under > 0
            run_up, run_down = out_up.copy(), out_down.copy()
            for shift in range(1, BREAK_CLOSES):
                run_up[shift:] &= out_up[:-shift]
                run_up[:shift] = False
                run_down[shift:] &= out_down[:-shift]
                run_down[:shift] = False
            side = np.zeros(n, dtype=np.int8)
            side[run_up | (over > BREAK_ATR * self.atr_pct)] = 1
            side[run_down | (under > BREAK_ATR * self.atr_pct)] = -1
        marked = np.flatnonzero(side)
        values = side[marked]
        change = np.flatnonzero(values[1:] != values[:-1]) + 1
        result = (starts, ends, marked[change], values[change])
        self._scans[key] = result
        return result

    def zone(self, low: float, high: float, positions: tuple[int, ...]) -> tuple:
        """De una zona con esos pivotes: fines de sus rebotes, rupturas (posición, lado) y desde qué sesión hay congestión.

        Un rebote pegado a un pivote de la zona ya es un toque y no cuenta aparte. Dos rupturas seguidas (siempre
        de sentidos opuestos) sin rebote ni toque entre ellas son congestión.
        """
        key = (low, high, positions)
        hit = self._zones.get(key)
        if hit is not None:
            return hit
        starts, ends, ev_pos, ev_side = self.scan(low, high)
        touches = np.asarray(positions, dtype=int)
        if touches.size and ends.size:
            i = np.searchsorted(touches, starts - BOUNCE_EXCLUDE, side="left")
            near = touches[np.minimum(i, touches.size - 1)] <= ends - 1 + BOUNCE_EXCLUDE
            ends = ends[~((i < touches.size) & near)]
        congested_from = np.inf
        if ev_pos.size > 1:
            touched = np.sort(np.concatenate([ends, touches]))
            between = np.searchsorted(touched, ev_pos[1:], side="left") - np.searchsorted(touched, ev_pos[:-1], side="right")
            empty = np.flatnonzero(between == 0)
            if empty.size:
                congested_from = int(ev_pos[1:][empty[0]])
        result = (ends, ends - 1, ev_pos, ev_side, congested_from)
        self._zones[key] = result
        return result


def zones(
    ohlc: pd.DataFrame, pivots: list[Pivot], atr_now: float, price: float, atr_series: pd.Series | None = None
) -> tuple[list[dict], dict | None]:
    """Zonas de soporte/resistencia por fuerza sobre toda la serie, y la zona donde está el precio."""
    if ohlc.empty or atr_now is None or not np.isfinite(atr_now) or atr_now <= 0 or not price > 0:
        return [], None
    context = ZoneContext(ohlc, atr_series, fallback=atr_now / price)
    return _zones_in(context, len(ohlc), pivots, atr_now, price)


def zones_at(
    context: ZoneContext, cut: int, pivots: list[Pivot], atr_now: float, price: float
) -> tuple[list[dict], dict | None]:
    """`zones` sobre las primeras `cut` sesiones de la serie del contexto, sin usar nada posterior.

    `pivots` son los conocidos en ese corte. Da lo mismo que `zones(ohlc.iloc[:cut], pivots, atr_now, price,
    atr_series.iloc[:cut])`, pero reutilizando el precálculo entre cortes.
    """
    if cut <= 0 or atr_now is None or not np.isfinite(atr_now) or atr_now <= 0 or not price > 0:
        return [], None
    if cut <= context.first_valid or context.unfinite[cut - 1]:
        # Sin ATR en el corte, o con huecos tras el primero, el relleno depende de este corte: se calcula
        # aparte y sin compartir nada
        alone = ZoneContext(context.ohlc.iloc[:cut], context.atr_series.iloc[:cut], fallback=atr_now / price)
        return _zones_in(alone, cut, pivots, atr_now, price)
    return _zones_in(context, cut, pivots, atr_now, price)


def _zones_in(
    ctx: ZoneContext, cut: int, pivots: list[Pivot], atr_now: float, price: float
) -> tuple[list[dict], dict | None]:
    """El cálculo de `zones_at`, con el contexto ya sin huecos en el ATR% (o con ellos rellenados)."""
    atr_pct = ctx.atr_pct[:cut]
    highs, lows = ctx.high[:cut], ctx.low[:cut]
    top, bottom = float(np.nanmax(highs)), float(np.nanmin(lows))
    recent = slice(max(0, cut - WEEKS_52), None)
    marks = (top, bottom, float(np.nanmax(highs[recent])), float(np.nanmin(lows[recent])))
    decay = _decay(((ctx.ns[cut - 1] - ctx.ns[:cut]) // _DAY_NS) / 365.25)

    # Pivotes: mayores (ZigZag) y menores sin los que repiten un mayor; los menores solo cerca del precio.
    majors = ctx.majors[: bisect_left(ctx.major_at, cut)]
    major_keys = {(p.date, p.kind) for p in majors}
    minors = [p for p in pivots if (p.date, p.kind) not in major_keys]
    near = [abs(p.price / price - 1) <= NEAR_PCT for p in minors]
    every = majors + [p for p, f in zip(minors, near) if f] + [p for p, f in zip(minors, near) if not f]
    n_entries = len(majors) + sum(near)
    pos = np.fromiter((ctx.pos[p.date] for p in every), dtype=int, count=len(every))
    prices = np.fromiter((p.price for p in every), dtype=float, count=len(every))
    with np.errstate(divide="ignore", invalid="ignore"):
        lp = np.where(prices > 0, np.log(prices), np.nan)
        atr_e = atr_pct[pos]
        weight = np.ones(len(every))
        weight[: len(majors)] = _major_weights(majors, atr_e[: len(majors)])
    ids = [id(p) for p in every]
    ctx._held.update(zip(ids, every))

    def zone_value(low: float, high: float, member_pos: np.ndarray, member_weight: np.ndarray, zone: tuple) -> float:
        """Puntuación de una zona: pesos de sus pivotes y sus rebotes, con decaimiento por antigüedad."""
        ends, ends_before, _, _, congested_from = zone
        # Sumas secuenciales en el orden de los pivotes (como antes): un empate casi exacto entre candidatos
        # se resuelve según el orden de suma, y la salida tiene que coincidir con la de siempre.
        total = 0.0
        for w, d in zip(member_weight.tolist(), decay[member_pos].tolist()):
            total += w * d
        bounces = 0.0
        for d in decay[ends_before[: ends.searchsorted(cut, side="left")]].tolist():
            bounces += d  # no `sum()`: en Python 3.12 suma con compensación y daría otro último decimal
        total += bounces
        if any(low <= mark <= high for mark in marks):
            total *= EXTREME_BONUS
        if congested_from < cut:
            total /= 2
        return total

    def score(low: float, high: float, members: np.ndarray) -> float:
        member_pos = pos[members]
        zone = ctx.zone(low, high, tuple(sorted(member_pos.tolist())))
        return zone_value(low, high, member_pos, weight[members], zone)

    # Agrupación voraz: cada pivote siembra un candidato; se toma el mejor y se retiran sus pivotes.
    entry_ids = np.flatnonzero(np.isfinite(lp[:n_entries]))
    pool = entry_ids[np.argsort(lp[entry_ids], kind="stable")]
    chosen: list[dict] = []
    if pool.size:
        pool_lp = lp[pool]
        pool_atr = atr_e[pool]
        pool_price = prices[pool].tolist()
        pool_atr_list = pool_atr.tolist()
        half = np.where(
            np.isfinite(pool_atr), np.clip(HALF_WIDTH_ATR * pool_atr, HALF_WIDTH_MIN, HALF_WIDTH_MAX), HALF_WIDTH_MIN
        )
        slack = half * 1e-9 + 1e-12
        first = np.searchsorted(pool_lp, pool_lp - half - slack, side="left")
        last = np.searchsorted(pool_lp, pool_lp + half + slack, side="right")
        # Miembros exactos: los de la ventana a distancia <= half (un tramo contiguo en el orden por lp)
        while True:
            low_bad = np.abs(pool_lp[first] - pool_lp) > half
            high_bad = np.abs(pool_lp[last - 1] - pool_lp) > half
            if not (low_bad.any() or high_bad.any()):
                break
            first = first + low_bad
            last = last - high_bad
        total = pool.size
        alive = np.ones(total, dtype=bool)
        removed = np.zeros(total + 1, dtype=np.int64)  # removed[j] = retirados entre las posiciones < j

        pool_ids = [ids[j] for j in pool.tolist()]
        firsts, lasts = first.tolist(), last.tolist()

        def candidate(members: list[int], key: tuple[int, ...]) -> tuple[float, float, float] | None:
            """(bajo, alto, puntuación) del candidato, o None si no llega al mínimo de toques.

            Lo que solo depende de los pivotes (bordes, rebotes y rupturas de la zona) se guarda en el
            contexto para los demás cortes; la puntuación se recalcula porque cambian las edades y los pesos
            (el peso de un mayor depende de los vecinos ya confirmados en el corte).
            """
            # `entries` (índices en `every`) cambia de un corte a otro: se recalcula, no se guarda
            entries = np.sort(pool[members])
            member_pos = pos[entries]
            static = ctx._candidates.get(key)
            if static is None:
                atrs = sorted(pool_atr_list[j] for j in members)
                mid = len(atrs) // 2
                median = atrs[mid] if len(atrs) % 2 else (atrs[mid - 1] + atrs[mid]) / 2
                low, high = _edges([pool_price[j] for j in members], _half_width(median))
                zone = ctx.zone(low, high, tuple(sorted(member_pos.tolist())))
                static = ctx._candidates[key] = (low, high, (low * high) ** 0.5, zone)
            low, high, centre, zone = static
            needed = MIN_TOUCHES_NEAR if abs(centre / price - 1) <= NEAR_PCT else MIN_TOUCHES_FAR
            if len(members) < needed:
                return None
            return low, high, zone_value(low, high, member_pos, weight[entries], zone)

        # Ronda 1: todas las semillas; la clave de dedup es el tramo (first, last)
        scores = np.full(total, -np.inf)
        by_run: dict[tuple[int, int], tuple | None] = {}
        details: list[tuple | None] = [None] * total
        for i in range(total):
            run = (firsts[i], lasts[i])
            if run not in by_run:
                by_run[run] = candidate(list(range(*run)), tuple(pool_ids[run[0] : run[1]]))
            details[i] = by_run[run]
            if details[i] is not None:
                scores[i] = details[i][2]
        regrouped: dict[int, list[int]] = {}  # semillas con algún miembro ya retirado: sus miembros que quedan
        again: dict[tuple[int, ...], tuple | None] = {}
        for round_no in range(MAX_CANDIDATES):
            if round_no:
                for i in np.flatnonzero(alive & (removed[last] - removed[first] > 0)).tolist():
                    members = [j for j in range(firsts[i], lasts[i]) if alive[j]]
                    key = tuple(members)
                    if key not in again:
                        again[key] = candidate(members, tuple(pool_ids[j] for j in members))
                    regrouped[i] = members
                    details[i] = again[key]
                    scores[i] = again[key][2] if again[key] is not None else -np.inf
            live = np.where(alive, scores, -np.inf)
            i = int(np.argmax(live))
            if not np.isfinite(live[i]):
                break
            low, high, strength = details[i]
            members = regrouped[i] if i in regrouped else list(range(firsts[i], lasts[i]))
            chosen.append({"low": low, "high": high, "members": pool[members].tolist(), "score": strength})
            alive[members] = False
            removed[1:] = np.cumsum(~alive)
            if not alive.any():
                break

    # Fusionar zonas con centros a menos del 2 %: queda la de más puntuación, con los toques sumados.
    chosen.sort(key=lambda z: -z["score"])
    merged: list[dict] = []
    for z in chosen:
        centre = (z["low"] * z["high"]) ** 0.5
        for kept in merged:
            if abs(centre / kept["centre"] - 1) < MERGE_PCT:
                kept["members"] = kept["members"] + z["members"]
                break
        else:
            merged.append({**z, "centre": centre})

    def info_of(z: dict) -> dict:
        members = list(z["members"])
        _, _, ev_pos, ev_side, _ = ctx.zone(z["low"], z["high"], tuple(sorted(pos[members].tolist())))
        k = int(np.searchsorted(ev_pos, cut, side="left"))
        last_break = int(ev_side[k - 1]) if k else 0
        role = "support" if z["centre"] <= price else "resistance"
        flipped = (last_break == -1 and role == "resistance") or (last_break == 1 and role == "support")
        broken_at = None
        if flipped:
            # Solo cuenta una ruptura reciente y una zona hecha sobre todo de pivotes del tipo contrario a su papel
            against = "high" if role == "support" else "low"
            mostly_against = 2 * sum(every[m].kind == against for m in members) > len(members)
            at = int(ev_pos[k - 1])
            flipped = mostly_against and cut - 1 - at < WEEKS_52
            if flipped:
                broken_at = ctx.index[at].date().isoformat()
        extreme = None
        if z["low"] <= top <= z["high"]:
            extreme = "max"
        elif z["low"] <= bottom <= z["high"]:
            extreme = "min"
        stamps = [every[m].date for m in members]
        return {
            "role": role,
            "low": z["low"],
            "high": z["high"],
            "touches": len(members),
            "score": z["score"],
            "last_touch": max(stamps).date().isoformat() if stamps else None,
            "flipped": bool(flipped),
            "broken_at": broken_at,
            "extreme": extreme,
            "distance_atr": _distance(z["low"], z["high"], price, atr_now),
        }

    price_zone = None
    price_z = None  # la zona (con sus pivotes) de la que sale price_zone
    valid: list[dict] = []
    for z in merged:
        info = info_of(z)
        if info["distance_atr"] < PRICE_ZONE_ATR:
            if price_zone is None or info["score"] > price_zone["score"]:
                price_zone, price_z = info, z
        else:
            valid.append(info)

    # Extremos: el máximo y el mínimo de toda la serie dan siempre una zona.
    for label, value, at in (("max", top, int(np.nanargmax(highs))), ("min", bottom, int(np.nanargmin(lows)))):
        if any(i["extreme"] == label for i in valid) or (price_zone is not None and price_zone["low"] <= value <= price_zone["high"]):
            continue
        half_extreme = _half_width(float(atr_pct[at]))
        low, high = float(value * np.exp(-half_extreme)), float(value * np.exp(half_extreme))
        members = np.flatnonzero((prices >= low) & (prices <= high)).tolist()
        z = {"low": low, "high": high, "members": members, "centre": (low * high) ** 0.5}
        z["score"] = score(low, high, np.asarray(members, dtype=int)) if members else 0.0
        info = info_of(z)
        info["extreme"] = label
        if info["distance_atr"] < PRICE_ZONE_ATR:
            if price_zone is None:
                price_zone, price_z = info, z
            else:
                # El extremo cae junto al precio, fuera de la zona del precio: se funden en una (toques sumados)
                members = list(price_z["members"]) + [m for m in z["members"] if m not in price_z["members"]]
                low, high = min(price_z["low"], z["low"]), max(price_z["high"], z["high"])
                price_z = {"low": low, "high": high, "members": members, "centre": (low * high) ** 0.5, "score": max(price_z["score"], z["score"])}
                price_zone = info_of(price_z)
        else:
            valid.append(info)

    # Selección: SHOW_ZONES por puntuación, con la más fuerte de cada lado, más los extremos.
    ranked = sorted(valid, key=lambda i: -i["score"])
    shown = []
    for role in ("support", "resistance"):
        best = next((i for i in ranked if i["role"] == role), None)
        if best is not None:
            shown.append(best)
    for i in ranked:
        if len(shown) >= SHOW_ZONES:
            break
        if i not in shown:
            shown.append(i)
    shown += [i for i in ranked if i["extreme"] is not None and i not in shown]
    top_score = max((i["score"] for i in shown), default=0.0)
    out = []
    for n, i in enumerate(sorted(shown, key=lambda i: i["distance_atr"]), start=1):
        item = {k: v for k, v in i.items() if k != "score"}
        item["strength"] = float(i["score"] / top_score) if top_score > 0 else 1.0
        out.append({"id": f"z{n}", **item})
    if price_zone is not None:
        price_zone = {
            "id": "zp",
            "low": price_zone["low"],
            "high": price_zone["high"],
            "touches": price_zone["touches"],
            "extreme": price_zone["extreme"],
        }
    return out, price_zone


def gaps(ohlc: pd.DataFrame, atr: pd.Series, exclude_dates: set[date]) -> list[dict]:
    """Huecos de más de 0,5 ATR sin cerrar, sin días con dividendo; los 3 más recientes."""
    high = ohlc["High"].to_numpy(dtype=float)
    low = ohlc["Low"].to_numpy(dtype=float)
    # Un fondo (H = L) no tiene huecos reales.
    if len(ohlc) < 2 or np.nanmax(high - low) == 0:
        return []
    atr_values = atr.to_numpy(dtype=float)
    # Mínimo y máximo de lo que queda tras cada sesión (sin contar NaN): cerrar un hueco es una consulta
    after_low = np.append(np.fmin.accumulate(low[::-1])[::-1][1:], np.inf)
    after_high = np.append(np.fmax.accumulate(high[::-1])[::-1][1:], -np.inf)
    found = []
    # De la sesión más reciente hacia atrás, solo las últimas WEEKS_52: se para en el tercer hueco abierto
    n = len(ohlc)
    for t in range(n - 1, max(1, n - WEEKS_52) - 1, -1):
        size_ref = atr_values[t - 1]
        if not np.isfinite(size_ref) or size_ref <= 0:
            continue
        day = ohlc.index[t].date()
        if day in exclude_dates:
            continue
        if low[t] > high[t - 1] and low[t] - high[t - 1] > GAP_MIN_ATR * size_ref:
            direction, g_low, g_high = "up", high[t - 1], low[t]
            closed = after_low[t] <= g_low
        elif high[t] < low[t - 1] and low[t - 1] - high[t] > GAP_MIN_ATR * size_ref:
            direction, g_low, g_high = "down", high[t], low[t - 1]
            closed = after_high[t] >= g_high
        else:
            continue
        if closed:
            continue
        found.append(
            {
                "date": day.isoformat(),
                "direction": direction,
                "low": float(g_low),
                "high": float(g_high),
                "sessions_ago": n - 1 - t,
            }
        )
        if len(found) == MAX_GAPS:
            break
    return [{"id": f"g{i}", **g} for i, g in enumerate(found, start=1)]
