"""Detección de patrones chartistas sobre la secuencia alternada de pivotes.

Describe formas, no predice: cada patrón lleva un nivel de confirmación y otro de
anulación, y un estado según el primer cierre posterior al patrón que rompe alguno.
"""

from statistics import median

import numpy as np
import pandas as pd

from . import geometry
from .geometry import Pivot

RECENT_SESSIONS = 126  # el patrón debe terminar en las últimas ~6 meses
MAX_PATTERNS = 2

# Dos extremos cuentan como "el mismo nivel" si distan menos de 1 ATR (dobles y triples).
EQUAL_LEVEL_ATR = 1.0
# Altura mínima de un patrón (entre extremos y cuello/borde): 2 ATR, para descartar ruido.
MIN_HEIGHT_ATR = 2.0
# Sesiones mínimas entre dos extremos de un doble o triple (2 semanas).
MIN_SEPARATION = 10
# Hombros parecidos: a menos de 1,5 ATR entre sí.
SHOULDER_TOL_ATR = 1.5
# La cabeza sobresale de los hombros al menos 1 ATR.
HEAD_ATR = 1.0
# Tendencia previa al hombro izquierdo: al menos 2 ATR en las 60 sesiones anteriores.
PRIOR_TREND_ATR = 2.0
PRIOR_SESSIONS = 60
# Rectángulos y triángulos: entre 5 y 8 pivotes (≥ 3 toques en una línea y 2 en la otra).
CHANNEL_MIN_PIVOTS = 5
CHANNEL_MAX_PIVOTS = 8
# Cada pivote queda a menos de 0,75 ATR de la línea que lo une a sus iguales.
CHANNEL_TOL_ATR = 0.75
# Una línea es plana si cambia menos de 1 ATR a lo largo del patrón; inclinada, si cambia 1,5 ATR o más.
FLAT_ATR = 1.0
SLOPED_ATR = 1.5
# El triángulo converge: su anchura final es como mucho el 70 % de la inicial.
CONVERGENCE = 0.7
# Duración mínima de un rectángulo o triángulo (3 semanas).
CHANNEL_MIN_SESSIONS = 15
# Bandera alta y estrecha: subida de ≥ 90 % en ≤ 42 sesiones (2 meses), bandera de 4 a 15
# sesiones (< 3 semanas) con un retroceso de como mucho el 25 % del máximo del mástil.
HTF_RISE = 1.9
HTF_RISE_SESSIONS = 42
HTF_FLAG_MIN = 4
HTF_FLAG_MAX = 15
HTF_MAX_PULLBACK = 0.25
# Un canal caduca cuando sus rectas distan menos de 1 ATR o cuando se ha recorrido el 75 % del camino al vértice.
EXHAUST_ATR = 1.0
EXHAUST_PATH = 0.75

LABELS = {
    "double_top": "Doble techo",
    "double_bottom": "Doble suelo",
    "triple_top": "Triple techo",
    "triple_bottom": "Triple suelo",
    "head_shoulders": "Hombro-cabeza-hombro",
    "inverse_head_shoulders": "Hombro-cabeza-hombro invertido",
    "rectangle": "Rectángulo",
    "triangle_asc": "Triángulo ascendente",
    "triangle_desc": "Triángulo descendente",
    "triangle_sym": "Triángulo simétrico",
    "high_tight_flag": "Bandera alta y estrecha",
}

# Con solapes de 2 o más pivotes gana el patrón de mayor prioridad (el más específico).
PRIORITY = {
    "rectangle": 0,
    "triangle_asc": 1,
    "triangle_desc": 1,
    "triangle_sym": 1,
    "head_shoulders": 2,
    "inverse_head_shoulders": 2,
    "triple_top": 3,
    "triple_bottom": 3,
    "double_top": 4,
    "double_bottom": 4,
    "high_tight_flag": 5,
}


def _alternate(pivots: list[Pivot]) -> list[Pivot]:
    """Secuencia alta-baja-alta…: de dos pivotes seguidos del mismo tipo se queda el más extremo."""
    seq: list[Pivot] = []
    for p in sorted(pivots, key=lambda p: p.date):
        if seq and seq[-1].kind == p.kind:
            better = p.price > seq[-1].price if p.kind == "high" else p.price < seq[-1].price
            if better:
                seq[-1] = p
        else:
            seq.append(p)
    return seq


def path_status(mode: str, closes: np.ndarray, confirm, invalidate) -> tuple[str, int | None, str | None]:
    """Primer suceso de los cierres: (estado, posición en `closes`, lado por el que cerró ese día).

    up: cierre sobre `confirm` confirma y bajo `invalidate` anula; down, al revés; both: cualquier ruptura confirma
    (`confirm` es el borde superior e `invalidate` el inferior). Los niveles son números o arrays del largo de
    `closes` (rectas evaluadas en cada fecha). Los NaN de los cierres se saltan."""
    c = np.asarray(closes, dtype=float)
    with np.errstate(invalid="ignore"):  # un NaN no compara: ni confirma ni anula
        if mode == "up":
            events = ((c > confirm, "confirmado", "up"), (c < invalidate, "anulado", "down"))
        elif mode == "down":
            events = ((c < confirm, "confirmado", "down"), (c > invalidate, "anulado", "up"))
        else:
            events = ((c > confirm, "confirmado", "up"), (c < invalidate, "confirmado", "down"))
    best = None
    for hit, status, side in events:
        if hit.any():
            k = int(hit.argmax())
            if best is None or k < best[1]:
                best = (status, k, side)
    return best if best is not None else ("sin confirmar", None, None)


def _iso(ts: pd.Timestamp) -> str:
    return ts.date().isoformat()


def levels(line, pos):
    """Valor de una recta (pendiente, ordenada) en las posiciones `pos`; si es plana, el nivel sin más."""
    slope, intercept = line
    return intercept if slope == 0.0 else slope * pos + intercept


def _candidate(
    type_, idxs, start, end, end_pos, low, high, confirm, invalidate, mode, ctx, first=None, apex=None,
    *, start_pos=None, atr=None, channel=False,
):
    """`confirm` e `invalidate` son rectas (pendiente, ordenada) en posiciones de la serie, planas con pendiente 0.

    El estado sale de los cierres desde la posición `first` (por defecto, la sesión siguiente a `end_pos`) y hasta
    antes del vértice `apex` o de que el canal caduque (`expires_at`, con el ATR `atr` de la serie); sus niveles son
    los de la recta en cada fecha. `confirm` e `invalidate` del patrón son los niveles el día del suceso o, sin él,
    en la última sesión. `expired`: sin suceso, el canal ya está caducado hoy y no se enseña."""
    index, closes = ctx
    n = len(closes)
    first = end_pos + 1 if first is None else first
    track = {
        "mode": mode, "confirm": confirm, "invalidate": invalidate, "from": first, "apex": apex,
        "start": end_pos if start_pos is None else start_pos, "channel": channel,
    }
    expiry = expires_at(track, atr) if channel and atr is not None else None
    stop = min(x for x in (n, apex, expiry) if x is not None)
    pos = np.arange(first, stop, dtype=float)
    status, k, side = path_status(mode, closes[first:stop], levels(confirm, pos), levels(invalidate, pos))
    where = n - 1 if k is None else first + k
    return {
        "idxs": frozenset(idxs),
        "end_pos": end_pos,
        "track": track,
        "expired": status == "sin confirmar" and expiry is not None,
        "pattern": {
            "type": type_,
            "label": LABELS[type_],
            "start": _iso(start),
            "end": _iso(end),
            "low": float(low),
            "high": float(high),
            "status": status,
            "status_date": None if k is None else _iso(index[where]),
            "broke": side,
            "confirm": float(confirm[0] * where + confirm[1]),
            "invalidate": float(invalidate[0] * where + invalidate[1]),
        },
    }


def _flat(level):
    return (0.0, float(level))


def _unit(pcts, prices):
    """Unidad de las tolerancias de un patrón: la mediana del ATR% de la fecha de sus pivotes por su precio medio."""
    return median(pcts) * (sum(prices) / len(prices))


def _reversals(seq, xs, pct, ohlc, ctx):
    """Dobles, triples y hombro-cabeza-hombro. Los techos son los suelos con el precio cambiado de signo.

    `pct`: ATR% de cada sesión (por posición); cada patrón mide sus tolerancias con el de la fecha de sus pivotes."""
    found = []
    pv = [float(pct[x]) for x in xs]
    pr = [p.price for p in seq]
    for extreme, s in (("low", 1), ("high", -1)):
        bottoms = extreme == "low"
        for i in range(len(seq)):
            # Doble: extremo, cuello, extremo.
            w = seq[i : i + 3]
            if len(w) == 3 and w[0].kind == extreme:
                v = [s * p.price for p in w]
                unit = _unit(pv[i : i + 3], pr[i : i + 3])
                if (
                    unit > 0
                    and abs(v[0] - v[2]) <= EQUAL_LEVEL_ATR * unit
                    and v[1] - max(v[0], v[2]) >= MIN_HEIGHT_ATR * unit
                    and xs[i + 2] - xs[i] >= MIN_SEPARATION
                ):
                    confirm = w[1].price
                    invalidate = s * min(v[0], v[2])
                    found.append(
                        _candidate(
                            "double_bottom" if bottoms else "double_top",
                            range(i, i + 3), w[0].date, w[2].date, xs[i + 2],
                            min(confirm, invalidate), max(confirm, invalidate),
                            _flat(confirm), _flat(invalidate), "up" if bottoms else "down", ctx, start_pos=xs[i],
                        )
                    )
            w = seq[i : i + 5]
            if len(w) < 5 or w[0].kind != extreme:
                continue
            v = [s * p.price for p in w]
            prices = [p.price for p in w]
            unit = _unit(pv[i : i + 5], pr[i : i + 5])
            if unit <= 0:
                continue
            # Triple: tres extremos al mismo nivel y dos cuellos por encima.
            ext = [v[0], v[2], v[4]]
            if (
                max(ext) - min(ext) <= EQUAL_LEVEL_ATR * unit
                and min(v[1], v[3]) - max(ext) >= MIN_HEIGHT_ATR * unit
                and all(xs[i + j + 2] - xs[i + j] >= MIN_SEPARATION for j in (0, 2))
            ):
                # Cuello más exigente: el más lejano de los dos.
                confirm = s * max(v[1], v[3])
                invalidate = s * min(ext)
                found.append(
                    _candidate(
                        "triple_bottom" if bottoms else "triple_top",
                        range(i, i + 5), w[0].date, w[4].date, xs[i + 4],
                        min(prices), max(prices), _flat(confirm), _flat(invalidate),
                        "up" if bottoms else "down", ctx, start_pos=xs[i],
                    )
                )
            # Hombro-cabeza-hombro: cabeza más extrema que los hombros, hombros parecidos.
            if (
                min(v[0], v[4]) - v[2] >= HEAD_ATR * unit
                and abs(v[0] - v[4]) <= SHOULDER_TOL_ATR * unit
                and min(v[1], v[3]) - max(v[0], v[4]) >= MIN_HEIGHT_ATR * unit
                and _prior_trend(ohlc, xs[i], w[0].price, bottoms, float(pct[xs[i]]) * w[0].price)
            ):
                confirm = s * max(v[1], v[3])
                found.append(
                    _candidate(
                        "inverse_head_shoulders" if bottoms else "head_shoulders",
                        range(i, i + 5), w[0].date, w[4].date, xs[i + 4],
                        min(prices), max(prices), _flat(confirm), _flat(w[2].price),
                        "up" if bottoms else "down", ctx, start_pos=xs[i],
                    )
                )
    return found


def _prior_trend(ohlc, x0, shoulder, bottoms, unit):
    """Antes del hombro izquierdo el precio venía de más arriba (suelo) o de más abajo (techo).

    `unit`: el ATR de la fecha del hombro izquierdo (su ATR% por su precio)."""
    lo = max(0, x0 - PRIOR_SESSIONS)
    if x0 == lo:
        return False
    if bottoms:
        move = float(ohlc["High"].iloc[lo : x0 + 1].max()) - shoulder
    else:
        move = shoulder - float(ohlc["Low"].iloc[lo : x0 + 1].min())
    return move >= PRIOR_TREND_ATR * unit


def _line(px, py):
    """Recta de mínimos cuadrados (pendiente, ordenada) por la fórmula directa; sin variación en x, pendiente 0."""
    mx = px.mean()
    my = py.mean()
    dx = px - mx
    sxx = float((dx * dx).sum())
    if sxx == 0.0:
        return 0.0, float(my)
    slope = float((dx * (py - my)).sum()) / sxx
    return slope, float(my) - slope * float(mx)


def _apex(upper, lower):
    """Primera posición entera en que la recta superior deja de estar por encima de la inferior; None si no se cruzan."""
    (sh, ih), (sl, il) = upper, lower
    gap = sh - sl
    if gap >= 0:
        return None
    cross = (il - ih) / gap if gap != 0 else float("inf")
    if not np.isfinite(cross) or cross > 1e9:
        return None
    x = int(np.floor(cross))
    while gap * x + (ih - il) > 0:
        x += 1
    while gap * (x - 1) + (ih - il) <= 0:
        x -= 1
    return x


def _channels(seq, xs, pct, ctx, atr=None):
    """Rectángulo y triángulos: líneas por los máximos y por los mínimos de ventanas de 5 a 8 pivotes.

    `pct`: ATR% de cada sesión; `atr`: el ATR de cada sesión, con el que un canal caduca (None: no caduca)."""
    found = []
    pv = [float(pct[x]) for x in xs]
    pr = [p.price for p in seq]
    for i in range(len(seq)):
        for size in range(CHANNEL_MIN_PIVOTS, CHANNEL_MAX_PIVOTS + 1):
            w = seq[i : i + size]
            if len(w) < size:
                break
            wx = xs[i : i + size]
            span = wx[-1] - wx[0]
            if span < CHANNEL_MIN_SESSIONS:
                continue
            unit = _unit(pv[i : i + size], pr[i : i + size])
            if unit <= 0:
                continue
            lines = {}
            for kind in ("high", "low"):
                px = np.array([x for x, p in zip(wx, w) if p.kind == kind], dtype=float)
                py = np.array([p.price for p in w if p.kind == kind])
                slope, intercept = _line(px, py)
                if np.abs(py - (slope * px + intercept)).max() > CHANNEL_TOL_ATR * unit:
                    break
                lines[kind] = (slope, intercept)
            else:
                (sh, ih), (sl, il) = lines["high"], lines["low"]
                dh, dl = sh * span / unit, sl * span / unit
                width0 = (sh * wx[0] + ih) - (sl * wx[0] + il)
                width1 = (sh * wx[-1] + ih) - (sl * wx[-1] + il)
                if width0 < MIN_HEIGHT_ATR * unit or width1 <= 0:
                    continue
                flat_h, flat_l = abs(dh) <= FLAT_ATR, abs(dl) <= FLAT_ATR
                converging = width1 <= CONVERGENCE * width0
                if flat_h and flat_l and width1 >= MIN_HEIGHT_ATR * unit:
                    kind, confirm, invalidate, mode = "rectangle", (sh, ih), (sl, il), "both"
                elif not converging:
                    continue
                elif flat_h and dl >= SLOPED_ATR:
                    kind, confirm, invalidate, mode = "triangle_asc", (sh, ih), (sl, il), "up"
                elif flat_l and dh <= -SLOPED_ATR:
                    kind, confirm, invalidate, mode = "triangle_desc", (sl, il), (sh, ih), "down"
                elif dh <= -SLOPED_ATR and dl >= SLOPED_ATR:
                    kind, confirm, invalidate, mode = "triangle_sym", (sh, ih), (sl, il), "both"
                else:
                    continue
                prices = [p.price for p in w]
                cand = _candidate(
                    kind, range(i, i + size), w[0].date, w[-1].date, wx[-1],
                    min(prices), max(prices), confirm, invalidate, mode, ctx, apex=_apex((sh, ih), (sl, il)),
                    start_pos=wx[0], atr=atr, channel=True,
                )
                # Sin ruptura, un canal caducado hoy (agotado o con las rectas casi juntas) no se enseña
                if cand["expired"]:
                    continue
                found.append(cand)
    return found


def _high_tight_flag(ohlc, ctx):
    """Mástil de ≥ 90 % en ≤ 2 meses y bandera corta y poco profunda que llega hasta hoy."""
    n = len(ohlc)
    if n < HTF_FLAG_MIN + 2:
        return []
    high = ohlc["High"].to_numpy(dtype=float)
    low = ohlc["Low"].to_numpy(dtype=float)
    # Máximo del mástil: el más alto de la ventana reciente, sin contar la última sesión (que puede ser la ruptura).
    first = max(0, n - 1 - HTF_FLAG_MAX)
    top = first + int(np.nanargmax(high[first : n - 1]))
    flag_len = n - 1 - top
    if not HTF_FLAG_MIN <= flag_len <= HTF_FLAG_MAX:
        return []
    start = max(0, top - HTF_RISE_SESSIONS)
    base = int(np.nanargmin(low[start : top + 1])) + start
    if not low[base] > 0 or high[top] < HTF_RISE * low[base]:
        return []
    flag_low = float(np.nanmin(low[top + 1 : n - 1]))
    if flag_low < (1 - HTF_MAX_PULLBACK) * high[top]:
        return []
    return [
        _candidate(
            "high_tight_flag", (), ohlc.index[base], ohlc.index[-1], n - 1,
            low[base], high[top], _flat(high[top]), _flat(flag_low), "up", ctx, first=top + 1, start_pos=base,
        )
    ]


def expires_at(track: dict, atr: np.ndarray) -> int | None:
    """Primera posición `p >= track["from"]` en que un canal ya no cuenta: sus rectas distan menos de
    EXHAUST_ATR * atr[p], o `p` pasa el EXHAUST_PATH (75 %) del camino desde su primer pivote al vértice.

    None si no es un canal o si no caduca dentro de `atr` (el ATR de cada sesión, por posición)."""
    if not track.get("channel"):
        return None
    atr = np.asarray(atr, dtype=float)
    first = track["from"]
    if first >= len(atr):
        return None
    pos = np.arange(first, len(atr), dtype=float)
    gap = np.abs(levels(track["confirm"], pos) - levels(track["invalidate"], pos)) + np.zeros(len(pos))
    with np.errstate(invalid="ignore"):  # un ATR sin valor no agota nada
        done = gap < EXHAUST_ATR * atr[first:]
        if track["apex"] is not None:
            done |= pos >= track["start"] + EXHAUST_PATH * (track["apex"] - track["start"])
    return first + int(done.argmax()) if done.any() else None


def detect(
    ohlc: pd.DataFrame, pivots: list[Pivot], atr_now: float, limit: int | None = MAX_PATTERNS, track: bool = False,
    *, atr_series: pd.Series | None = None,
) -> list[dict]:
    """Patrones que terminan en las últimas 126 sesiones; como mucho `limit` (2), los más recientes; `None` los da todos.

    Las tolerancias de cada patrón usan el ATR% de la fecha de sus pivotes (`atr_series` entre el cierre; sin
    `atr_series`, `geometry.atr(ohlc)`), y el de la última sesión (`atr_now` entre su cierre) donde no hay valor.
    Con `track=True` cada patrón lleva además `track`: el modo, las rectas de confirmación y anulación (pendiente,
    ordenada) en posiciones de `ohlc`, la primera sesión que cuenta, el vértice (None si no hay), la posición del
    primer pivote (`start`) y si es un canal, que caduca (`channel`)."""
    n = len(ohlc)
    if n < 2 or atr_now is None or not np.isfinite(atr_now) or atr_now <= 0:
        return []
    closes = ohlc["Close"].to_numpy(dtype=float)
    if not np.isfinite(closes[-1]):
        return []
    ctx = (ohlc.index, closes)
    atr = np.asarray(geometry.atr(ohlc) if atr_series is None else atr_series, dtype=float)
    seq = _alternate(pivots)
    pct = None  # solo lo usan los patrones con pivotes: la bandera alta, que se busca cada día sin ellos, lo evita
    if seq:
        with np.errstate(invalid="ignore", divide="ignore"):
            pct = atr / closes
        pct = np.where(np.isfinite(pct), pct, atr_now / closes[-1])
    # Solo cuentan los patrones que acaban en las últimas 126 sesiones: se parte de siete pivotes antes del primero reciente
    cutoff = ohlc.index[max(0, n - RECENT_SESSIONS)]
    first_recent = next((k for k, p in enumerate(seq) if p.date >= cutoff), len(seq))
    seq = seq[max(0, first_recent - (CHANNEL_MAX_PIVOTS - 1)) :]
    xs = [ohlc.index.get_loc(p.date) for p in seq]
    found = _reversals(seq, xs, pct, ohlc, ctx)
    found += _channels(seq, xs, pct, ctx, atr)
    found += _high_tight_flag(ohlc, ctx)
    found = [c for c in found if c["end_pos"] >= n - RECENT_SESSIONS]
    # Prioridad al patrón más específico y, a igualdad, al que usa más pivotes.
    found.sort(key=lambda c: (PRIORITY[c["pattern"]["type"]], -len(c["idxs"])))
    accepted: list[dict] = []
    for c in found:
        if all(len(c["idxs"] & a["idxs"]) < 2 for a in accepted):
            accepted.append(c)
    accepted.sort(key=lambda c: c["end_pos"], reverse=True)
    return [
        {"id": f"p{i}", **c["pattern"], **({"track": c["track"]} if track else {})}
        for i, c in enumerate(accepted[:limit], start=1)
    ]
