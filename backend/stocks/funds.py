"""Fondos: cálculos puros y búsqueda en Yahoo."""

import math
import re
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd
import yfinance as yf
from django.core.cache import cache

from . import market_data
from .metrics import TRADING_DAYS, _value_on_or_before

SEARCH_TTL = 6 * 60 * 60
FUND_TYPES = {"MUTUALFUND", "ETF"}
_ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{9}[0-9]$")


def _years_ago(date: pd.Timestamp, years: int) -> pd.Timestamp:
    return date - pd.DateOffset(years=years)


def _empty_metrics(first_date=None) -> dict:
    return {
        "return_1y": None,
        "return_3y": None,
        "return_5y": None,
        "volatility_3y": None,
        "max_drawdown_5y": None,
        "first_date": first_date,
    }


def fund_metrics(closes: pd.Series) -> dict:
    """Rentabilidad anualizada a 1/3/5 años, volatilidad 3a y peor caída 5a.

    `last` es la última fecha con cierre y de ella cuelgan las ventanas. Lo que no tiene historia
    suficiente, o no sale un número finito (un cierre a 0, por ejemplo), es None.
    """
    s = closes.dropna()
    if s.empty:
        return _empty_metrics()
    last = s.index[-1]
    first = s.index[0]
    out = _empty_metrics(first.date().isoformat())

    for n in (1, 3, 5):
        base = _value_on_or_before(s, _years_ago(last, n))
        if base:
            out[f"return_{n}y"] = (float(s.iloc[-1]) / base) ** (1 / n) - 1

    if first <= _years_ago(last, 1):
        w3 = s[s.index > _years_ago(last, 3)]
        out["volatility_3y"] = float(np.log(w3).diff().std() * math.sqrt(TRADING_DAYS))
        w5 = s[s.index > _years_ago(last, 5)]
        out["max_drawdown_5y"] = float((w5 / w5.cummax() - 1).min())
    return {k: (None if isinstance(v, float) and not math.isfinite(v) else v) for k, v in out.items()}


def is_isin(text: str) -> bool:
    return bool(_ISIN_RE.match(text.upper().replace(" ", "")))


def search_candidates(query: str) -> list[dict]:
    q = query.upper().replace(" ", "")
    if not q:
        return []
    if not is_isin(q):
        try:
            data = market_data.lookup(q)
        except Exception:
            return []
        if not data:
            return []
        return [
            {
                "symbol": data["symbol"],
                "name": data["name"],
                "exchange": "",
                "currency": data.get("currency", ""),
                "quote_type": data["kind"],
            }
        ]

    key = f"fundsearch:{q}"
    cached = cache.get(key)
    if cached is not None:
        return cached
    try:
        quotes = yf.Search(q, max_results=10).quotes or []
        funds = [i for i in quotes if i.get("quoteType") in FUND_TYPES and i.get("symbol")]
        with ThreadPoolExecutor(max_workers=4) as pool:
            infos = list(pool.map(lambda i: market_data.get_info(i["symbol"]), funds))
        out = [
            {
                "symbol": item["symbol"],
                "name": item.get("longname") or item.get("shortname") or item["symbol"],
                "exchange": item.get("exchange") or "",
                "currency": info.get("currency") or "",
                "quote_type": item["quoteType"],
            }
            for item, info in zip(funds, infos)
        ]
    except Exception:
        return []
    if out:
        cache.set(key, out, SEARCH_TTL)
    return out
