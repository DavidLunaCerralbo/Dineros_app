"""Almacén de series diarias completas (un .npz por símbolo; el índice, en SQLite), descargadas de Yahoo en tandas."""

import math
import os
import tempfile
import threading
import time
import zipfile
from collections import OrderedDict
from collections.abc import Callable, Iterable
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import quote

import numpy as np
import pandas as pd
import yfinance as yf
from django.conf import settings
from django.utils import timezone

from .backtest_conditions import total_close  # noqa: F401  (se define allí: los procesos de backtest no cargan Django)
from .models import PriceSeries

BATCH = 50
FRESH_FOR = timedelta(hours=24)
PAUSE = 1
REFRESH_TOLERANCE = 1e-4
OVERLAP_DAYS = 10
MIN_OVERLAP = 3


def closes_match(old: float, new: float) -> bool:
    """Si dos `Close` nominales de la misma sesión coinciden (sin split ni revisión de Yahoo)."""
    if not (old and new) or not math.isfinite(old) or not math.isfinite(new):
        return False
    return abs(new / old - 1) <= REFRESH_TOLERANCE

# Cuántas series bajó enteras y cuántas de forma incremental la última llamada a get_series
LAST_RUN = {"entire": 0, "incremental": 0}
RETRY_PAUSE = 5
FIELDS = ["Open", "High", "Low", "Close", "Adj Close", "Volume"]
PRICE_COLUMNS = ["Open", "High", "Low", "Close", "Volume"]
# Dos pruebas a la vez no deben escribir en SQLite al mismo tiempo
_WRITE_LOCK = threading.Lock()
# símbolo -> (updated_at de la fila, DataFrame leído): evita releer los ficheros
_CACHE: OrderedDict[str, tuple[datetime, pd.DataFrame]] = OrderedDict()
_CACHE_LOCK = threading.Lock()
CACHE_SIZE = 150


def _remember(symbol: str, stamp: datetime, df: pd.DataFrame) -> None:
    """Guarda en la caché como la más reciente y expulsa las menos usadas hasta CACHE_SIZE."""
    with _CACHE_LOCK:
        _CACHE[symbol] = (stamp, df)
        _CACHE.move_to_end(symbol)
        while len(_CACHE) > CACHE_SIZE:
            _CACHE.popitem(last=False)


def _clean(df: pd.DataFrame) -> pd.DataFrame:
    """Saneado común: sin filas sin Close, ordenada, sin fechas repetidas y sin zona horaria."""
    df = df.copy()
    df.index = pd.DatetimeIndex(df.index)
    if df.index.tz is not None:
        df.index = df.index.tz_localize(None)
    df = df.dropna(subset=["Close"]).sort_index()
    return df[~df.index.duplicated(keep="last")]


def _path(symbol: str) -> Path:
    return Path(settings.PRICE_STORE_DIR) / (quote(symbol, safe="") + ".npz")


def _write_file(symbol: str, df: pd.DataFrame) -> None:
    """Escritura atómica: temporal en la misma carpeta y os.replace."""
    path = _path(symbol)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as fh:
            np.savez_compressed(
                fh,
                index=df.index.as_unit("ns").asi8,
                values=df.to_numpy(dtype="float64"),
                columns=np.array([str(c) for c in df.columns], dtype="U"),
            )
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def _read_file(symbol: str) -> pd.DataFrame:
    """La serie guardada (FileNotFoundError si no hay fichero)."""
    with np.load(_path(symbol), allow_pickle=False) as z:
        index = pd.DatetimeIndex(z["index"].astype("datetime64[ns]"))
        df = pd.DataFrame(z["values"], index=index, columns=[str(c) for c in z["columns"]])
    return _clean(df)


def clear_cache() -> None:
    with _CACHE_LOCK:
        _CACHE.clear()


def _drop_row(symbol: str) -> None:
    with _CACHE_LOCK:
        _CACHE.pop(symbol, None)
    with _WRITE_LOCK:
        PriceSeries.objects.filter(symbol=symbol).delete()


def _read(stamps: dict[str, datetime]) -> dict[str, pd.DataFrame]:
    """Las series de esos símbolos (con la fecha de su fila): de la caché si no ha cambiado, y si no del fichero.
    Una fila sin fichero se borra del índice y no aparece."""
    out: dict[str, pd.DataFrame] = {}
    for sym, stamp in stamps.items():
        if not _path(sym).exists():
            _drop_row(sym)
            continue
        with _CACHE_LOCK:
            cached = _CACHE.get(sym)
            if cached is not None and cached[0] == stamp:
                _CACHE.move_to_end(sym)
                out[sym] = cached[1]
                continue
        try:
            df = _read_file(sym)
        except (FileNotFoundError, ValueError, KeyError, zipfile.BadZipFile, EOFError):
            _drop_row(sym)
            continue
        if df.empty:
            _drop_row(sym)
            continue
        _remember(sym, stamp, df)
        out[sym] = df
    return out


def stored(symbols: list[str]) -> dict[str, tuple[datetime, pd.DataFrame]]:
    """Lo guardado (fecha de la fila, serie) sin mirar su edad y sin descargar nada."""
    stamps = dict(PriceSeries.objects.filter(symbol__in=list(dict.fromkeys(symbols))).values_list("symbol", "updated_at"))
    return {sym: (stamps[sym], df) for sym, df in _read(stamps).items()}


def save(symbol: str, df: pd.DataFrame, now: datetime) -> pd.DataFrame:
    """Guarda la serie ya saneada (fichero y después fila) y devuelve la que se leería del fichero."""
    with _WRITE_LOCK:
        _write_file(symbol, df)
        PriceSeries.objects.update_or_create(
            symbol=symbol, defaults={"updated_at": now, "last_session": df.index[-1].date()}
        )
    df = _read_file(symbol)
    _remember(symbol, now, df)
    return df


def nominal(df: pd.DataFrame) -> pd.DataFrame:
    """Precios cotizados (solo splits): Open, High, Low, Close y Volume, las que haya."""
    return df[[c for c in PRICE_COLUMNS if c in df.columns]]


def adjusted(df: pd.DataFrame) -> pd.DataFrame:
    """Rentabilidad total: Close = Adj Close y Open/High/Low × Adj Close / Close; sin Adj Close, igual que nominal.
    Un día sin Adj Close usa el ratio del día anterior (sin ratio previo, el nominal)."""
    out = nominal(df)
    if "Adj Close" not in df.columns:
        return out
    ratio = (df["Adj Close"] / df["Close"]).ffill().fillna(1.0)
    out = out.copy()
    for col in ("Open", "High", "Low"):
        if col in out.columns:
            out[col] = df[col] * ratio
    out["Close"] = df["Adj Close"].fillna(df["Close"] * ratio)
    return out


def _field(raw: pd.DataFrame, symbols: list[str], field: str) -> pd.DataFrame:
    if raw.empty or field not in raw:
        return pd.DataFrame()
    df = raw[field]
    if isinstance(df, pd.Series):
        df = df.to_frame(symbols[0])
    return df


def _frames(raw: pd.DataFrame, symbols: list[str]) -> dict[str, pd.DataFrame]:
    """De la descarga cruda, una tabla por símbolo con las columnas que haya (exige Close); sin datos, no aparece."""
    columns = {f: _field(raw, symbols, f) for f in FIELDS}
    out = {}
    for sym in symbols:
        if sym not in columns["Close"]:
            continue
        df = pd.DataFrame({f: columns[f][sym] for f in FIELDS if sym in columns[f]}).dropna(how="all")
        if not df.empty:
            out[sym] = df
    return out


def _download_chunk(chunk: list[str], start: str | None = None) -> dict[str, pd.DataFrame] | None:
    """Una tanda con un reintento tras 5 s (entera, o desde `start`); None si falla las dos veces."""
    when = {"period": "max"} if start is None else {"start": start}
    for attempt in range(2):
        try:
            raw = yf.download(chunk, auto_adjust=False, progress=False, threads=True, **when)
            frames = _frames(raw, chunk)
            # yfinance suele tragarse los fallos (p. ej. el límite de Yahoo) y devolver la tabla vacía sin lanzar nada
            if frames:
                return frames
        except Exception:
            pass
        if attempt == 0:
            time.sleep(RETRY_PAUSE)
    return None


def stale(symbols: list[str], now: datetime | None = None) -> list[str]:
    """Los símbolos con fila guardada cuya fecha tiene 24 h o más (FRESH_FOR), en el orden recibido."""
    now = now or timezone.now()
    stamps = dict(PriceSeries.objects.filter(symbol__in=list(dict.fromkeys(symbols))).values_list("symbol", "updated_at"))
    return [sym for sym in dict.fromkeys(symbols) if sym in stamps and now - stamps[sym] >= FRESH_FOR]


def _merge(old: pd.DataFrame, new: pd.DataFrame) -> pd.DataFrame | None:
    """Lo guardado más la descarga corta, o None si no concuerdan en las fechas comunes (sin la última guardada)."""
    if "Close" not in old.columns or ("Adj Close" in old.columns) != ("Adj Close" in new.columns):
        return None
    common = new.index.intersection(old.index[:-1])
    if len(common) < MIN_OVERLAP:
        return None
    for col in ("Close", "Adj Close"):
        if col in old.columns:
            ratio = new.loc[common, col] / old.loc[common, col] - 1
            if not (ratio.abs() <= REFRESH_TOLERANCE).all():
                return None
    kept = old[~old.index.isin(new.index)]
    return pd.concat([kept, new[[c for c in old.columns if c in new.columns]]]).sort_index()


def get_series(
    symbols: list[str],
    on_progress: Callable[[int, int], None] | None = None,
    now: datetime | None = None,
    full: Iterable[str] = (),
    refresh: bool = False,
) -> tuple[dict[str, pd.DataFrame], list[str]]:
    """(series por símbolo con Open, High, Low, Close, Adj Close, Volume; símbolos sin datos).

    Lo guardado hace menos de 24 h se reutiliza; lo guardado más viejo se actualiza con una descarga corta si concuerda
    con lo ya guardado (si no, se baja entero); lo que no está guardado o va en `full`, se baja entero.
    Con `refresh`, todo lo guardado se actualiza con la descarga corta sea cual sea su edad: así la barra parcial
    del día que guardó la web se sustituye por el cierre.
    """
    now = now or timezone.now()
    symbols = list(dict.fromkeys(symbols))
    force = set(full)
    stamps = dict(PriceSeries.objects.filter(symbol__in=symbols).values_list("symbol", "updated_at"))
    out: dict[str, pd.DataFrame] = {}
    entire: list[str] = []
    short: list[str] = []
    fresh: dict[str, datetime] = {}
    for sym in symbols:
        stamp = stamps.get(sym)
        if stamp is None or sym in force:
            entire.append(sym)
        elif refresh or now - stamp >= FRESH_FOR:
            short.append(sym)
        else:
            fresh[sym] = stamp
    out.update(_read(fresh))
    # Una fila sin fichero cuenta como no guardada
    for sym in fresh:
        if sym not in out:
            stamps.pop(sym, None)
            entire.append(sym)
    old = _read({sym: stamps[sym] for sym in short})
    for sym in short:
        if sym not in old:
            stamps.pop(sym, None)
            entire.append(sym)
    short = [sym for sym in short if sym in old]

    LAST_RUN.update(entire=0, incremental=0)
    missing: list[str] = []
    fallback: list[str] = []
    redo: list[str] = []
    total = len(entire) + len(short)
    done = 0
    downloads = 0

    def run(chunk: list[str], start: str | None):
        nonlocal downloads
        if downloads:
            time.sleep(PAUSE)
        downloads += 1
        return _download_chunk(chunk) if start is None else _download_chunk(chunk, start=start)

    def store_entire(sym: str, df: pd.DataFrame | None):
        if df is not None and not df.empty:
            df = _clean(df)
        if df is None or df.empty:
            (fallback if sym in stamps else missing).append(sym)
            return
        out[sym] = save(sym, df, now)
        LAST_RUN["entire"] += 1

    for i in range(0, len(entire), BATCH):
        chunk = entire[i : i + BATCH]
        frames = run(chunk, None)
        for sym in chunk:
            store_entire(sym, None if frames is None else frames.get(sym))
        done += len(chunk)
        if on_progress:
            on_progress(done, total)
    for i in range(0, len(short), BATCH):
        chunk = short[i : i + BATCH]
        first = min(old[sym].index[-1] for sym in chunk).date() - timedelta(days=OVERLAP_DAYS)
        frames = run(chunk, first.isoformat())
        for sym in chunk:
            df = None if frames is None else frames.get(sym)
            if df is not None and not df.empty:
                df = _clean(df)
            if df is None or df.empty:
                fallback.append(sym)
                continue
            merged = _merge(old[sym], df)
            if merged is None:
                redo.append(sym)
                continue
            out[sym] = save(sym, merged, now)
            LAST_RUN["incremental"] += 1
        done += len(chunk)
        if on_progress:
            on_progress(done, total)
    # Lo que no concuerda (dividendo, split, revisión) se baja entero en la misma pasada
    for i in range(0, len(redo), BATCH):
        chunk = redo[i : i + BATCH]
        frames = run(chunk, None)
        for sym in chunk:
            store_entire(sym, None if frames is None else frames.get(sym))
    # Si Yahoo falla, vale la serie guardada aunque sea vieja (sin tocar su fecha)
    if fallback:
        back = _read({sym: stamps[sym] for sym in fallback})
        out.update(back)
        missing.extend(sym for sym in fallback if sym not in back)
    return out, missing
