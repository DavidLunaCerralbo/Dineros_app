import math
from datetime import datetime
from zoneinfo import ZoneInfo

import pandas as pd
from django.core.cache import cache

from . import geometry, market_data, patterns, price_store, risk

CACHE_SECONDS = 15 * 60
PERIOD = "10y"
# Sube al cambiar la forma de la respuesta: la caché es de fichero y sobrevive a los despliegues
CACHE_VERSION = 5

# (zona horaria, hora de cierre en minutos desde medianoche); None = se descarta siempre si es de hoy
CLOSES = {
    "EU": (ZoneInfo("Europe/Madrid"), 17 * 60 + 45),
    "US": (ZoneInfo("America/New_York"), 16 * 60 + 15),
    "OTHER": (ZoneInfo("UTC"), None),
}


def analysis_benchmark(symbol: str, region: str) -> str:
    # H19: un europeo no español contra ^STOXX50E tiene otra divisa y otros festivos (relleno hacia delante en el índice); efecto casi nulo.
    if symbol.upper().endswith(".MC"):
        return "^IBEX"
    if region == "EU":
        return "^STOXX50E"
    return "^GSPC"


def _local_session(now: datetime, region: str) -> tuple[datetime, bool]:
    """Hora local del mercado y si la sesión de hoy ya cerró."""
    tz, close_minute = CLOSES.get(region, CLOSES["OTHER"])
    local = now.astimezone(tz) if now.tzinfo else now.replace(tzinfo=tz)
    closed = close_minute is not None and local.hour * 60 + local.minute >= close_minute
    return local, closed


def last_closed(ohlc: pd.DataFrame, now: datetime, region: str) -> pd.DataFrame:
    """Quita la última fila si es de hoy y el mercado aún no ha cerrado."""
    if ohlc.empty:
        return ohlc
    local, closed = _local_session(now, region)
    if ohlc.index[-1].date() != local.date() or closed:
        return ohlc
    return ohlc.iloc[:-1]


def _iso(ts) -> str:
    return pd.Timestamp(ts).strftime("%Y-%m-%d")


def _session_state(now: datetime, region: str) -> tuple[str, str]:
    """Fecha local y si la sesión de hoy ya cerró, con la misma regla que `last_closed`."""
    local, closed = _local_session(now, region)
    return local.date().isoformat(), "cerrada" if closed else "abierta"


def _all_time_high(symbol: str, nominal: pd.DataFrame, now: datetime, region: str) -> dict:
    """Máximo (High nominal) de toda la serie guardada, sumada la ventana por si lo supera, con su fecha y la
    primera fecha guardada; todo `None` si el símbolo no está en el almacén."""
    empty = {"ath": None, "ath_date": None, "history_from": None}
    try:
        entry = price_store.stored([symbol]).get(symbol)
    except Exception:
        return empty
    if entry is None or entry[1].empty:
        return empty
    stored = last_closed(entry[1], now, region)
    if stored.empty:
        return empty
    common = stored.index.intersection(nominal.index)
    if len(common):
        old_c, new_c = stored.at[common[0], "Close"], nominal.at[common[0], "Close"]
        if not price_store.closes_match(old_c, new_c):
            return empty  # split o revisión en la cola: el máximo de lo guardado no es comparable
    highs = pd.concat([stored["High"], nominal["High"]]).dropna().astype(float)
    if highs.empty:
        return empty
    return {
        "ath": float(highs.max()),
        "ath_date": _iso(highs.idxmax()),
        "history_from": _iso(stored.index[0]),
    }


def analyze(symbol: str, now: datetime | None = None) -> dict | None:
    _, region, currency = market_data.resolve_symbol(symbol)
    now = now or datetime.now(ZoneInfo("UTC"))
    local_date, state = _session_state(now, region)
    key = f"analysis:v{CACHE_VERSION}:{symbol}:{local_date}:{state}"
    cached = cache.get(key)
    if cached is not None:
        return cached

    bench_symbol = analysis_benchmark(symbol, region)

    frames = market_data.stored_ohlc([symbol, bench_symbol], PERIOD)
    ohlc = frames.get(symbol)
    if ohlc is None:
        return None
    ohlc = last_closed(ohlc, now, region)
    if ohlc.empty:
        return None
    bench = frames.get(bench_symbol)
    bench_close = price_store.adjusted(last_closed(bench, now, region))["Close"] if bench is not None else None
    if bench_close is not None and bench_close.empty:
        bench_close = None

    # Niveles, geometría y patrones con los precios cotizados; rentabilidades con dividendos
    total = price_store.adjusted(ohlc)["Close"]
    ohlc = price_store.nominal(ohlc)
    atr_series = geometry.atr(ohlc)
    atr_val = atr_series.iloc[-1] if len(atr_series) else float("nan")
    atr_now = None if pd.isna(atr_val) else float(atr_val)
    price = float(ohlc["Close"].iloc[-1])
    pivs = geometry.pivots(ohlc)
    dividends = market_data.get_dividends(symbol)
    exclude = {pd.Timestamp(d).date() for d in dividends.index}

    if atr_now:
        zones, price_zone = geometry.zones(ohlc, pivs, atr_now, price, atr_series)
        found = patterns.detect(ohlc, pivs, atr_now, atr_series=atr_series)
        gaps = geometry.gaps(ohlc, atr_series, exclude)
    else:
        zones, price_zone, found, gaps = [], None, [], []

    ath = _all_time_high(symbol, ohlc, now, region)
    if ath["ath"] is not None:
        for zone in [*zones, price_zone]:
            if zone is not None and zone["extreme"] == "max" and zone["low"] <= ath["ath"] <= zone["high"]:
                zone["extreme"] = "ath"

    result = {
        "symbol": symbol,
        "currency": currency,
        "as_of": _iso(ohlc.index[-1]),
        "benchmark": {"symbol": bench_symbol, "name": market_data.BENCHMARKS[bench_symbol]},
        "summary": {**risk.summary(ohlc["Close"], ohlc["Volume"], atr_now, bench_close, total), **ath},
        "zones": zones,
        "price_zone": price_zone,
        "patterns": found,
        "gaps": gaps,
    }
    cache.set(key, result, CACHE_SECONDS)
    return result
