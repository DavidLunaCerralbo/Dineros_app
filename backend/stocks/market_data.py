"""Acceso a Yahoo Finance (yfinance) con caché (en disco fuera de los tests)."""

import hashlib
import logging
import math
import threading
import warnings
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import yfinance as yf
from django.core.cache import cache

from .metrics import compute_price_metrics, spark
from .models import WatchlistItem

logger = logging.getLogger(__name__)

# yfinance todavía usa APIs de pandas marcadas como obsoletas
warnings.filterwarnings("ignore", module="yfinance")


class _HideInvalidCrumb(logging.Filter):
    """Yahoo rechaza a veces la ficha ampliada con «401 Invalid Crumb». No hace falta avisar en la consola:
    get_info detecta la ficha incompleta y la vuelve a pedir pronto."""

    def filter(self, record):
        return "Invalid Crumb" not in record.getMessage()


logging.getLogger("yfinance").addFilter(_HideInvalidCrumb())

PRICES_TTL = 15 * 60
# Las barras de 5 y 30 minutos cambian durante la sesión: caducan antes que los cierres diarios
INTRADAY_TTL = 5 * 60
INFO_TTL = 6 * 60 * 60
# Ficha a medias (Yahoo dio la cotización pero no el resumen): se guarda poco rato para reintentar
PARTIAL_INFO_TTL = 5 * 60
DIVIDENDS_TTL = 12 * 60 * 60

EU_SUFFIXES = (".MC", ".PA", ".AS", ".DE", ".MI", ".L", ".SW", ".BR", ".LS", ".VI", ".HE", ".CO", ".ST", ".OL", ".IR")


def region_for(symbol: str, country: str | None = None) -> str:
    if any(symbol.upper().endswith(sfx) for sfx in EU_SUFFIXES):
        return "EU"
    if "." not in symbol or country == "United States":
        return "US"
    return "OTHER"


def resolve_symbol(symbol: str) -> tuple[WatchlistItem | None, str, str]:
    """Valor de la lista (o None), su región y su moneda; fuera de la lista, la región se deduce del símbolo."""
    item = WatchlistItem.objects.filter(symbol=symbol).first()
    region = item.region if item else region_for(symbol)
    if item:
        currency = item.currency
    else:
        currency = get_info(symbol).get("currency") or ("EUR" if region == "EU" else "USD")
    return item, region, currency


SUBUNITS = {"GBp": ("GBP", 100), "GBX": ("GBP", 100), "ILA": ("ILS", 100), "ZAc": ("ZAR", 100)}


def major_currency(code: str) -> tuple[str, int]:
    """Moneda principal y divisor: `GBp` cotiza en peniques, así que ("GBP", 100)."""
    return SUBUNITS.get(code, (code, 1))


_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def _key_lock(key: str) -> threading.Lock:
    """Un candado por clave de caché: dos peticiones a la vez por el mismo dato hacen un solo viaje a Yahoo."""
    with _locks_guard:
        return _locks.setdefault(key, threading.Lock())


def get_info(symbol: str) -> dict:
    key = f"info:{symbol}"
    info = cache.get(key)
    if info is not None:
        return info
    with _key_lock(key):
        return _fetch_info(symbol, key)


def _fetch_info(symbol: str, key: str) -> dict:
    # Otra petición pudo traerlo mientras se esperaba el candado
    info = cache.get(key)
    if info is None:
        try:
            info = yf.Ticker(symbol).info or {}
        except Exception:
            # Sin caché: si Yahoo nos limita, se vuelve a intentar en la próxima petición
            return {}
        if info:
            # `maxAge` solo llega con el resumen de Yahoo (quoteSummary); sin él faltan sector, país, descripción…
            complete = "maxAge" in info
            if not complete:
                logger.info("Ficha incompleta de %s (Yahoo rechazó el resumen); se reintenta en %d min", symbol, PARTIAL_INFO_TTL // 60)
            cache.set(key, info, INFO_TTL if complete else PARTIAL_INFO_TTL)
    return info


def _cached_series(prefix: str, symbol: str, attr: str) -> pd.Series | None:
    """Serie de Ticker (dividends, splits) cacheada; None si Yahoo falla (sin cachear el fallo)."""
    key = f"{prefix}:{symbol}"
    series = cache.get(key)
    if series is None:
        try:
            series = getattr(yf.Ticker(symbol), attr)
        except Exception:
            return None
        if series is None:
            return pd.Series(dtype=float)
        if getattr(series.index, "tz", None) is not None:
            series = series.tz_localize(None)
        cache.set(key, series, DIVIDENDS_TTL)
    return series


def get_dividends(symbol: str) -> pd.Series:
    """Pagos de dividendo históricos; serie vacía si Yahoo falla (sin cachear el fallo)."""
    divs = _cached_series("divs", symbol, "dividends")
    return pd.Series(dtype=float) if divs is None else divs


def get_splits(symbol: str) -> pd.Series | None:
    """Splits históricos (fecha → ratio); None si Yahoo falla (sin cachear el fallo), vacía si no hay."""
    return _cached_series("splits", symbol, "splits")


QUOTE_URL = "https://query1.finance.yahoo.com/v7/finance/quote"
QUOTE_CHUNK = 100


def _bulk_quotes(symbols: list[str]) -> dict[str, dict]:
    """Cotizaciones de muchos símbolos en pocas peticiones (100 por petición)."""
    from yfinance.data import YfData

    data = YfData()
    out = {}
    for i in range(0, len(symbols), QUOTE_CHUNK):
        chunk = symbols[i : i + QUOTE_CHUNK]
        res = data.get_raw_json(QUOTE_URL, params={"symbols": ",".join(chunk), "formatted": "false"})
        for q in (res.get("quoteResponse") or {}).get("result") or []:
            out[q["symbol"]] = q
    return out


def get_fundamentals(symbols: list[str]) -> dict[str, dict]:
    """PER, PER adelantado, capitalización y dividendo de cada símbolo.

    Primero en bloque; lo que falte, uno a uno. Solo se cachea lo que llega con datos.
    """
    out = {s: cache.get(f"fund:{s}") for s in symbols}
    missing = [s for s, v in out.items() if v is None]
    if missing:
        try:
            quotes = _bulk_quotes(missing)
        except Exception as e:
            logger.warning("Cotizaciones en bloque no disponibles (%s); se piden una a una", e)
            quotes = {}
        for s in missing:
            if s in quotes:
                out[s] = fundamentals(quotes[s])
        rest = [s for s in missing if out[s] is None]
        with ThreadPoolExecutor(max_workers=4) as pool:
            for s, info in zip(rest, pool.map(get_info, rest)):
                out[s] = fundamentals(info) if info else None
        for s in missing:
            if out[s] is not None:
                cache.set(f"fund:{s}", out[s], INFO_TTL)
    return {s: v or fundamentals({}) for s, v in out.items()}


def today_pe(symbols: list[str]) -> dict[str, float | None]:
    """PER de hoy por símbolo. Tolera fallos de Yahoo: lo no numérico o no finito es None."""
    if not symbols:
        return {}
    try:
        data = get_fundamentals(symbols)
    except Exception:
        return {}
    out = {}
    for s in symbols:
        try:
            pe = float((data.get(s) or {}).get("pe"))
        except (TypeError, ValueError):
            pe = None
        out[s] = pe if pe is not None and math.isfinite(pe) else None
    return out


OHLC_FIELDS = ["Open", "High", "Low", "Close", "Adj Close", "Volume"]

# Por encima de esto la lista de símbolos va resumida en un hash (memcached no admite claves de más de 250 caracteres)
MAX_SYMBOLS_IN_KEY = 120


def _symbols_key(symbols: list[str]) -> str:
    """Parte de la clave de caché con los símbolos: tal cual si es corta; si no, su sha1 (misma lista, misma clave)."""
    joined = ",".join(sorted(symbols))
    if len(joined) <= MAX_SYMBOLS_IN_KEY:
        return joined
    return f"sha1-{len(symbols)}-{hashlib.sha1(joined.encode()).hexdigest()}"


def _download(symbols: list[str], period: str, interval: str = "1d") -> pd.DataFrame:
    """Descarga cruda (siempre con `auto_adjust=False`), cacheada por periodo, intervalo y símbolos.
    Solo se guardan Open, High, Low, Close (solo splits), Adj Close (con dividendos) y Volume."""
    key = f"ohlcv2:{period}:{_symbols_key(symbols)}" + ("" if interval == "1d" else f":{interval}")
    raw = cache.get(key)
    if raw is not None:
        return raw
    with _key_lock(key):
        return _fetch_download(symbols, period, interval, key)


def _fetch_download(symbols: list[str], period: str, interval: str, key: str) -> pd.DataFrame:
    raw = cache.get(key)
    if raw is None:
        kwargs = {} if interval == "1d" else {"interval": interval}
        raw = yf.download(symbols, period=period, auto_adjust=False, progress=False, threads=True, **kwargs)
        if raw is None:
            raw = pd.DataFrame()
        if not raw.empty:
            raw = raw[[f for f in OHLC_FIELDS if f in raw]]
            cache.set(key, raw, PRICES_TTL if interval == "1d" else INTRADAY_TTL)
    return raw


def _field(raw: pd.DataFrame, symbols: list[str], field: str) -> pd.DataFrame:
    if raw.empty or field not in raw:
        return pd.DataFrame()
    df = raw[field]
    if isinstance(df, pd.Series):
        df = df.to_frame(symbols[0])
    return df


def get_closes(symbols: list[str], period: str = "2y", adjusted: bool = True) -> pd.DataFrame:
    """Cierres, una columna por símbolo: `Adj Close` (splits y dividendos; `Close` si falta), o con `adjusted=False` `Close` (solo splits).
    Las dos bases salen de la misma descarga."""
    raw = _download(symbols, period)
    if adjusted and "Adj Close" in raw:
        return _field(raw, symbols, "Adj Close")
    return _field(raw, symbols, "Close")


def get_volumes(symbols: list[str], period: str = "2y") -> pd.DataFrame:
    """Volumen diario, una columna por símbolo (misma descarga que los cierres)."""
    return _field(_download(symbols, period), symbols, "Volume")


def get_ohlc(symbols: list[str], period: str) -> dict[str, pd.DataFrame]:
    """Open, High, Low, Close, Adj Close (si lo trae) y Volume por símbolo (misma descarga que los cierres); los que no traen datos no aparecen."""
    return _ohlc_frames(_download(symbols, period), symbols)


TAIL_PERIOD = "5d"

# (símbolo, primera fecha de la cola) cuya serie entera ya se rehízo sin que la cola encajara: no se repite
_REDONE: set[tuple[str, pd.Timestamp]] = set()
_redone_lock = threading.Lock()


def stored_ohlc(symbols: list[str], period: str) -> dict[str, pd.DataFrame]:
    """Las series de `stored_ohlc_status`, sin el conjunto de símbolos sin conexión."""
    return stored_ohlc_status(symbols, period)[0]


def stored_ohlc_status(symbols: list[str], period: str) -> tuple[dict[str, pd.DataFrame], set[str]]:
    """Como `get_ohlc`, pero leyendo la serie del almacén de precios (ficheros npz en backend/.cache/prices, índice en PriceSeries; se renueva cada 24 h) y
    poniéndole encima las últimas sesiones (descarga corta, en caché 15 min) para que hoy salga al día.

    Así una gráfica de 10 años no vuelve a descargar 10 años de Yahoo cada 15 minutos ni tras reiniciar.
    Lo que el almacén no tenga (Yahoo falló) se descarga como antes, con el periodo pedido.
    Devuelve también los símbolos sin conexión: aquellos cuya cola o serie entera no se pudo bajar y se sirvió lo guardado.
    """
    from . import price_store

    try:
        # Dos rangos pedidos seguidos del mismo valor no deben descargar dos veces la serie entera
        with _key_lock("store:" + ",".join(sorted(symbols))):
            stored, _ = price_store.get_series(symbols)
    except Exception:
        stored = {}
    out: dict[str, pd.DataFrame] = {}
    have = [s for s in symbols if s in stored]
    tail = _ohlc_frames(_download(have, TAIL_PERIOD), have) if have else {}
    years = int(period.rstrip("y"))

    def cut(df):
        # Mismo tramo que daría la descarga con ese periodo, para que medias e indicadores no cambien
        return df[df.index > df.index[-1] - pd.DateOffset(years=years)]

    # La cola solo se pega si solapa con lo guardado: si no, quedaría un hueco de sesiones
    no_tail = [s for s in have if s not in tail]
    stale = set(price_store.stale(no_tail)) if no_tail else set()
    gapped = [s for s in have if (s in tail and tail[s].index[0] > stored[s].index[-1]) or s in stale]
    redone = get_ohlc(gapped, period) if gapped else {}
    # Sin conexión: se sirve lo guardado porque ni la cola ni la serie entera se pudieron bajar (no se deduce por la antigüedad: daría avisos falsos en festivos)
    offline = {s for s in have if s not in redone and (s not in tail or s in gapped)}
    for sym in have:
        df = stored[sym]
        if sym in redone:
            out[sym] = redone[sym]
            continue
        if sym in tail and sym not in gapped:
            spliced = _splice(df, tail[sym])
            if spliced is None:
                key = (sym, tail[sym].index[0])
                with _redone_lock:
                    already = key in _REDONE
                if already:
                    # Esa cola ya no encajó ni con la serie recién bajada: se sirve lo guardado sin cola
                    out[sym] = cut(df)
                    continue
                # Split o revisión de Yahoo: la serie entera se baja de nuevo
                try:
                    whole, _ = price_store.get_series([sym], full=[sym])
                except Exception:
                    whole = {}
                if sym in whole:
                    # La serie entera ya es reciente: se usa sin cola; si la cola sigue sin encajar, se recuerda
                    if _splice(whole[sym], tail[sym]) is None:
                        with _redone_lock:
                            _REDONE.add(key)
                    out[sym] = cut(whole[sym])
                else:
                    out.update(get_ohlc([sym], period))
                continue
            df = spliced
        out[sym] = cut(df)
    rest = [s for s in symbols if s not in stored]
    if rest:
        out.update(get_ohlc(rest, period))
    return out, offline


def _splice(stored: pd.DataFrame, tail: pd.DataFrame) -> pd.DataFrame | None:
    """Lo guardado más la cola, sin saltos. None si el `Close` nominal de la primera fecha común no coincide (split o revisión)."""
    from . import price_store

    common = stored.index.intersection(tail.index)
    if len(common):
        d = common[0]
        old_c, new_c = stored.at[d, "Close"], tail.at[d, "Close"]
        if not price_store.closes_match(old_c, new_c):
            return None
        if "Adj Close" in stored and "Adj Close" in tail:
            old_a, new_a = stored.at[d, "Adj Close"], tail.at[d, "Adj Close"]
            if all(math.isfinite(v) and v for v in (old_a, new_a)):
                # El ajuste por un dividendo nuevo es multiplicativo y común a todo lo anterior
                stored = stored.copy()
                stored["Adj Close"] = stored["Adj Close"] * ((new_a / new_c) / (old_a / old_c))
    df = pd.concat([stored, tail])
    return df[~df.index.duplicated(keep="last")].sort_index()


def _ohlc_frames(raw: pd.DataFrame, symbols: list[str]) -> dict[str, pd.DataFrame]:
    frames = {f: _field(raw, symbols, f) for f in OHLC_FIELDS}
    out = {}
    for sym in symbols:
        fields = [f for f in OHLC_FIELDS if f != "Adj Close" or sym in frames[f]]
        if any(sym not in frames[f] for f in fields):
            continue
        df = pd.DataFrame({f: frames[f][sym] for f in fields}).dropna(how="all")
        if not df.empty:
            out[sym] = df
    return out


def lookup(symbol: str) -> dict | None:
    """Datos básicos de un símbolo, o None si Yahoo no lo conoce."""
    hist = get_closes([symbol], period="5d")
    if hist.empty or hist[symbol].dropna().empty:
        return None
    info = get_info(symbol)
    quote_type = info.get("quoteType", "")
    return {
        "symbol": symbol,
        "name": info.get("longName") or info.get("shortName") or symbol,
        "region": region_for(symbol, info.get("country")),
        "kind": quote_type if quote_type in ("EQUITY", "ETF") else "OTHER",
        "currency": info.get("currency", ""),
    }


def fundamentals(info: dict) -> dict:
    """Sirve tanto para Ticker.info como para una cotización de /v7/finance/quote."""
    # yfinance ya devuelve dividendYield en porcentaje (0.32 = 0,32 %)
    div = info.get("dividendYield")
    if div is None and info.get("yield") is not None:
        div = info["yield"] * 100
    return {
        "pe": info.get("trailingPE"),
        "forward_pe": info.get("forwardPE"),
        "market_cap": info.get("marketCap") or info.get("totalAssets") or info.get("netAssets"),
        "dividend_yield": div / 100 if div is not None else None,
    }


def watchlist_metrics(symbols: list[str]) -> list[dict]:
    if not symbols:
        return []
    closes = get_closes(symbols, adjusted=False)
    adjusted = get_closes(symbols)
    funds = get_fundamentals(symbols)
    rows = []
    for sym in symbols:
        series = closes[sym].dropna().astype(float) if sym in closes else None
        adj = adjusted[sym].dropna().astype(float) if sym in adjusted else None
        prices = compute_price_metrics(series, adj) if series is not None else {}
        rows.append({"symbol": sym, **prices, **funds[sym], "spark_3m": spark(series) if series is not None else None, "ok": bool(prices)})
    return rows


BENCHMARKS = {
    "^GSPC": "S&P 500",
    "^NDX": "Nasdaq 100",
    "^STOXX50E": "Euro Stoxx 50",
    "^STOXX": "Stoxx Europe 600",
    "^IBEX": "IBEX 35",
}
DEFAULT_BENCHMARK = {"US": "^GSPC", "EU": "^STOXX50E"}


# Rangos intradía: intervalo de las barras, periodo descargado (con margen para las medias) y sesiones que se ven
INTRADAY = {"1d": ("5m", "5d", 1), "1s": ("30m", "1mo", 5)}


def intraday_history(symbol: str, range_key: str, benchmark: str) -> dict | None:
    """Como `history`, pero con barras de 5 o 30 minutos de las últimas sesiones (sin pasar por el almacén).

    El valor y el índice se descargan por separado: juntos, Yahoo mezcla husos horarios en un solo índice.
    Las horas salen en UTC; la sesión se cuenta en la hora de la bolsa del valor.
    """
    from . import price_store
    from .history import build_history

    interval, period, sessions = INTRADAY[range_key]
    syms = list(dict.fromkeys([symbol, benchmark]))
    with ThreadPoolExecutor(max_workers=2) as pool:
        raws = pool.map(lambda sym: _download([sym], period, interval=interval), syms)
        frames = {sym: df for sym, raw in zip(syms, raws) if (df := _ohlc_frames(raw, [sym]).get(sym)) is not None}
    ohlc = frames.get(symbol)
    if ohlc is None or ohlc["Close"].dropna().empty:
        return None
    bench = price_store.total_close(frames[benchmark]) if benchmark in frames else None
    nominal, total = price_store.nominal(ohlc), price_store.adjusted(ohlc)["Close"]
    return build_history(nominal["Close"], bench, 0, nominal["Volume"], nominal, sessions=sessions, adjusted=total)


def history(symbol: str, months: int, benchmark: str | None, peers: list[str] | None = None) -> dict | None:
    """Con `peers` (las demás empresas de un sector o industria) la referencia es su media, sin índice.

    Los pares se leen solo del almacén de precios, aunque estén viejos, y no se descargan aquí:
    quien llama lanza su refresco en segundo plano (compare_runner). Los que no tienen serie quedan fuera.
    """
    from . import compare_runner, price_store
    from .history import build_history, with_group

    # Margen suficiente antes de la ventana para que exista la media de 200 sesiones
    # (más de 60 meses: un año más que los 10 de la ventana para la media de 200 sesiones)
    period = "5y" if months <= 24 else "10y" if months <= 60 else "15y"
    frames, offline = stored_ohlc_status([s for s in [symbol, benchmark] if s], period)
    ohlc = frames.get(symbol)
    if ohlc is None or ohlc["Close"].dropna().empty:
        return None
    bench = price_store.total_close(frames[benchmark]) if benchmark in frames else None
    nominal, total = price_store.nominal(ohlc), price_store.adjusted(ohlc)["Close"]
    data = build_history(nominal["Close"], bench, months, nominal["Volume"], nominal, adjusted=total)
    if symbol in offline:
        data = {**data, "offline": True, "stored_until": ohlc.index[-1].strftime("%Y-%m-%d")}
    if peers is not None:
        data = with_group(data, symbol, total, compare_runner.stored_closes(peers))
    return data
