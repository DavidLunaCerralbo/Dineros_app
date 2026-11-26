from datetime import date, datetime, timedelta, timezone
from math import sqrt

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import market_data, range_model
from .range_features import HORIZONS

# Los cuantiles que se enseñan: del 10 al 90 % de los que entrena el modelo
QUANTILES = tuple(q for q in range_model.QLEVELS if 0.1 <= q <= 0.9)
NAMES = tuple(f"q{round(q * 100)}" for q in QUANTILES)
FAN_STEPS = max(HORIZONS)


def _interp(s, known):
    """Interpola linealmente en √s entre los pasos conocidos (dict paso -> valor)."""
    steps = sorted(known)
    for a, b in zip(steps, steps[1:]):
        if a <= s <= b:
            t = (sqrt(s) - sqrt(a)) / (sqrt(b) - sqrt(a))
            return known[a] + (known[b] - known[a]) * t
    return known[steps[-1]]


def _offsets(s, offs, session):
    """Desplazamiento de un cuantil respecto a q50 en el paso s (offs: horizonte -> valor)."""
    if session is None or session <= 1:
        return _interp(s, offs)
    free = offs[1] * sqrt(s)  # el camino sin anuncio
    if s < session:
        return free
    after = {h: v for h, v in offs.items() if h >= session}
    first = min(after)
    v = after[first] * sqrt(s) / sqrt(first) if s < first else _interp(s, after)
    # Con resultados la banda nunca queda por debajo de la del camino sin ellos
    return max(v, free) if free >= 0 else min(v, free)


def _next_weekdays(as_of, n):
    out, d = [], as_of
    while len(out) < n:
        d += timedelta(days=1)
        if d.weekday() < 5:
            out.append(d)
    return out


def _fan(pred):
    qs = pred["quantiles"]
    session = pred.get("earnings_session")
    q50 = {h: qs[h][0.5] for h in HORIZONS}
    offs = {q: {h: qs[h][q] - qs[h][0.5] for h in HORIZONS} for q in QUANTILES if q != 0.5}
    rows = []
    for s, day in enumerate(_next_weekdays(pred["as_of"], FAN_STEPS), start=1):
        mid = _interp(s, q50)
        row = {"date": day.isoformat(), "step": s}
        for q, name in zip(QUANTILES, NAMES):
            row[name] = mid if q == 0.5 else mid + _offsets(s, offs[q], session)
        rows.append(row)
    return rows


def _ex_date(value):
    """La fecha de exDividendDate (segundos desde la época, UTC) o None."""
    try:
        return datetime.fromtimestamp(float(value), tz=timezone.utc).date()
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def _dividend(info, pred, fan):
    """(fecha, importe) del dividendo previsto dentro del abanico, o None si no aplica."""
    ex = _ex_date(info.get("exDividendDate"))
    amount = info.get("lastDividendValue")
    close = pred["last_close"]
    if ex is None or isinstance(amount, bool) or not isinstance(amount, (int, float)):
        return None
    if market_data.major_currency(info.get("currency") or "")[1] != 1:
        return None
    if not (pred["as_of"] < ex <= date.fromisoformat(fan[-1]["date"])):
        return None
    if not (0 < amount < 0.25 * close):
        return None
    return ex, float(amount)


def _only(symbol, state):
    return Response({"symbol": symbol, "status": state})


@api_view(["GET"])
def range_view(request, symbol):
    symbol = symbol.upper()
    info = market_data.get_info(symbol)
    qtype = info.get("quoteType")
    if not qtype and market_data.lookup(symbol) is None:
        return Response({"error": f"No se encuentra el símbolo {symbol} en Yahoo Finance."}, status=status.HTTP_404_NOT_FOUND)
    if qtype == "MUTUALFUND":
        return _only(symbol, "no_aplica")
    model = range_model.load()
    if model is None:
        return _only(symbol, "entrenando" if range_model.training_now() else "sin_modelo")
    if not model.ok:
        return _only(symbol, "calidad_insuficiente")
    pred = range_model.predict(symbol, model)
    if pred is None:
        return _only(symbol, "sin_datos")
    if pred["quantiles"] is None:
        return Response({"symbol": symbol, "status": "datos_atrasados", "as_of": pred["as_of"].isoformat()})
    fan = _fan(pred)
    session = pred.get("earnings_session")
    earnings = {"date": pred["earnings_date"].isoformat(), "session": session} if session and 1 <= session <= FAN_STEPS else None
    horizons = [{"h": h, **{n: pred["quantiles"][h][q] for q, n in zip(QUANTILES, NAMES)}} for h in HORIZONS]
    div = _dividend(info, pred, fan)
    dividend = None
    if div is not None:
        ex, amount = div
        f = 1 - amount / pred["last_close"]
        for row in fan:
            if date.fromisoformat(row["date"]) >= ex:
                for n in NAMES:
                    row[n] *= f
        days = _next_weekdays(pred["as_of"], FAN_STEPS)
        for hz in horizons:
            if days[hz["h"] - 1] >= ex:
                for n in NAMES:
                    hz[n] *= f
        dividend = {"date": ex.isoformat(), "amount": amount}
    return Response({
        "symbol": symbol,
        "status": "ok",
        "as_of": pred["as_of"].isoformat(),
        "behind": int(pred.get("behind", 0)),
        "last_close": pred["last_close"],
        "extrapolated": bool(pred.get("extrapolated")),
        "earnings": earnings,
        "horizons": horizons,
        "fan": fan,
        "dividend": dividend,
        "model": {"trained": model.trained.isoformat(), "coverage80": model.coverage80, "coverage50": model.coverage50,
                  "stale_inputs": model.stale_inputs,
                  "stale": (date.today() - model.trained).days > range_model.STALE_MODEL_DAYS},
    })
