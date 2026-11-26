"""Datos externos del rango esperado: fechas de resultados y VVIX/VSTOXX."""

import io
import time
from datetime import timedelta

import pandas as pd
import requests
import yfinance as yf
from django.db import transaction
from django.db.models import Max
from django.utils import timezone

from .models import EarningsDate, PriceSeries
from . import price_store
from .price_store import FRESH_FOR, _clean

PAUSE = 0.5
HEADERS = {"User-Agent": "Mozilla/5.0"}
VVIX_URL = "https://cdn.cboe.com/api/global/us_indices/daily_prices/VVIX_History.csv"
VSTOXX_URL = "https://www.stoxx.com/document/Indices/Current/HistoricalData/h_v2tx.txt"
VVIX_SYMBOL = "@VVIX"
VSTOXX_SYMBOL = "@VSTOXX"
# Símbolos que Yahoo contestó sin ninguna fecha: EarningsDate no puede recordarlo (no tiene filas), así que se apunta aquí
_ATTEMPTED: dict[str, object] = {}
# Fuentes o símbolos cuya descarga falló: no se vuelve a pedir hasta pasado RETRY_AFTER (lo guardado sigue sirviendo)
_FAILED: dict[str, object] = {}
RETRY_AFTER = timedelta(hours=1)


def _fetch_earnings(symbol: str) -> list[pd.Timestamp]:
    df = yf.Ticker(symbol).get_earnings_dates(limit=100)
    if df is None or len(df) == 0:
        return []
    idx = pd.DatetimeIndex(df.index)
    idx = idx.tz_localize("UTC") if idx.tz is None else idx.tz_convert("UTC")
    return list(idx)


def _fetch_vvix() -> pd.Series:
    v = pd.read_csv(io.StringIO(requests.get(VVIX_URL, headers=HEADERS, timeout=30).text))
    return pd.Series(v["VVIX"].to_numpy(), index=pd.to_datetime(v["DATE"], format="%m/%d/%Y"), name="vvix")


def _fetch_vstoxx() -> pd.Series:
    s = pd.read_csv(io.StringIO(requests.get(VSTOXX_URL, headers=HEADERS, timeout=30).text), sep=";")
    return pd.Series(s["Indexvalue"].to_numpy(), index=pd.to_datetime(s["Date"], format="%d.%m.%Y"), name="vstoxx")


def _stored(symbol: str) -> list[pd.Timestamp]:
    rows = EarningsDate.objects.filter(symbol=symbol).order_by("ts_utc").values_list("ts_utc", flat=True)
    return [pd.Timestamp(t).tz_convert("UTC") for t in rows]


def earnings_for(symbols: list[str], refresh: bool = True) -> dict[str, list[pd.Timestamp]]:
    """Fechas de resultados por símbolo. Con refresh, baja de Yahoo los que llevan más de 24 h sin bajarse."""
    symbols = list(dict.fromkeys(symbols))
    if refresh:
        now = timezone.now()
        last = dict(EarningsDate.objects.filter(symbol__in=symbols).values("symbol").annotate(m=Max("fetched_at")).values_list("symbol", "m"))
        first = True
        for sym in symbols:
            stamp = max((t for t in (last.get(sym), _ATTEMPTED.get(sym)) if t is not None), default=None)
            if stamp is not None and now - stamp < FRESH_FOR:
                continue
            failed = _FAILED.get(sym)
            if failed is not None and now - failed < RETRY_AFTER:
                continue
            if not first:
                time.sleep(PAUSE)
            first = False
            try:
                dates = _fetch_earnings(sym)
            except Exception:
                _FAILED[sym] = now
                continue
            _ATTEMPTED[sym] = now
            if dates:
                # Una descarga correcta sustituye todas las fechas del símbolo
                with transaction.atomic():
                    EarningsDate.objects.filter(symbol=sym).delete()
                    EarningsDate.objects.bulk_create(
                        [EarningsDate(symbol=sym, ts_utc=ts.to_pydatetime(), fetched_at=now) for ts in dates],
                        ignore_conflicts=True,
                    )
    return {sym: _stored(sym) for sym in symbols}


def _load_or_fetch(symbol: str, fetch, refresh: bool, now=None) -> pd.Series:
    row = price_store.stored([symbol]).get(symbol)
    now = now or timezone.now()
    if row is not None and (not refresh or now - row[0] < FRESH_FOR):
        return row[1]["Close"]
    failed = _FAILED.get(symbol)
    if refresh and (failed is None or now - failed >= RETRY_AFTER):
        try:
            s = fetch()
            df = _clean(pd.DataFrame({"Close": s.astype(float)}))
            if not df.empty:
                return price_store.save(symbol, df, now)["Close"]
        except Exception:
            pass
        _FAILED[symbol] = now
    if row is not None:
        return row[1]["Close"]
    return pd.Series(dtype=float, index=pd.DatetimeIndex([]))


def vol_indices(refresh: bool = True, now=None) -> tuple[pd.Series, pd.Series]:
    """(VVIX, VSTOXX) diarios; refrescados como mucho cada 24 h. Un fallo de red deja lo guardado."""
    return (
        _load_or_fetch(VVIX_SYMBOL, _fetch_vvix, refresh, now),
        _load_or_fetch(VSTOXX_SYMBOL, _fetch_vstoxx, refresh, now),
    )
