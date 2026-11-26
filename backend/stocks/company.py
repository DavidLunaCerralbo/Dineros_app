"""Ficha de empresa: de Ticker.info y la serie de dividendos al JSON de la API."""

import math
from datetime import date, datetime, timezone

import pandas as pd

from . import analysis, market_data, metrics, price_store
from .group_names import group_name
from .market_data import fundamentals

KINDS = ("EQUITY", "ETF", "MUTUALFUND")
YEARS = 10


def _num(value) -> float | None:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def _pct(value) -> float | None:
    """Yahoo da estos campos en porcentaje (4.1 = 4,1 %); la API los da en fracción."""
    n = _num(value)
    return n / 100 if n is not None else None


def _ex_date(value) -> str | None:
    n = _num(value)
    if n is None:
        return None
    try:
        return datetime.fromtimestamp(n, tz=timezone.utc).date().isoformat()
    except (OverflowError, OSError, ValueError):
        return None


def _text(value) -> str | None:
    return value if isinstance(value, str) and value else None


def _by_year(dividends: pd.Series, today: date) -> list[dict]:
    if dividends is None or dividends.empty:
        return []
    clean = dividends.dropna()
    totals = clean.groupby(clean.index.year).sum()
    paid = sorted(int(y) for y in totals.index if int(y) <= today.year)
    if not paid:
        return []
    # Acaba en el último año con pago, o en el año pasado si la suspensión llega hasta hoy
    end = max(paid[-1], today.year - 1)
    start = max(paid[0], end - YEARS + 1)
    if not any(start <= y <= end for y in paid):
        return []
    # Los años sin pago dentro de la ventana salen con 0
    return [
        {"year": y, "total": round(float(totals[y]), 6) if y in totals.index else 0, "partial": y == today.year}
        for y in range(start, end + 1)
    ]


def _group(info: dict, kind: str) -> str | None:
    """Sector o industria de Yahoo en español, por su clave; sin tabla, el nombre inglés."""
    english = _text(info.get(kind))
    key = _text(info.get(f"{kind}Key"))
    if key is None:
        return english
    return group_name(kind, key, english or "") or None


def closed_high_52w(symbol: str, region: str, now: datetime) -> float | None:
    """Máximo de 52 semanas de los cierres nominales de la serie guardada, sin la sesión de hoy si no ha cerrado;
    el mismo que usan Seguimiento y el análisis. None si falta la serie o algo falla."""
    try:
        ohlc = market_data.stored_ohlc([symbol], "2y").get(symbol)
        if ohlc is None:
            return None
        ohlc = analysis.last_closed(ohlc, now, region)
        if ohlc.empty:
            return None
        return metrics.high_52w(price_store.nominal(ohlc)["Close"])
    except Exception:
        return None


def build_company(symbol: str, info: dict, dividends: pd.Series, today: date, high_52w: float | None = None) -> dict:
    quote_type = info.get("quoteType")
    # Capitalización y rentabilidad con las alternativas de ETF y fondos que usa la lista de Seguimiento
    keys = ("marketCap", "totalAssets", "netAssets", "dividendYield", "yield")
    common = fundamentals({k: _num(info.get(k)) for k in keys})
    return {
        "symbol": symbol,
        "name": info.get("longName") or info.get("shortName") or symbol,
        "kind": quote_type if quote_type in KINDS else "OTHER",
        "currency": _text(info.get("currency")),
        "financial_currency": _text(info.get("financialCurrency")),
        "price": _num(info.get("regularMarketPrice") if info.get("regularMarketPrice") is not None else info.get("currentPrice")),
        "change_pct": _pct(info.get("regularMarketChangePercent")),
        "sector": _group(info, "sector"),
        "industry": _group(info, "industry"),
        "country": _text(info.get("country")),
        "fundamentals": {
            "market_cap": common["market_cap"],
            "pe": _num(info.get("trailingPE")),
            "forward_pe": _num(info.get("forwardPE")),
            "eps": _num(info.get("trailingEps")),
            "revenue": _num(info.get("totalRevenue")),
            "profit_margin": _num(info.get("profitMargins")),
            "debt_to_equity": _pct(info.get("debtToEquity")),
            "roe": _num(info.get("returnOnEquity")),
            "beta": _num(info.get("beta")),
            "high_52w": _num(high_52w),
            "low_52w": _num(info.get("fiftyTwoWeekLow")),
        },
        "dividends": {
            "yield": common["dividend_yield"],
            "payout": _num(info.get("payoutRatio")),
            "last_amount": _num(info.get("lastDividendValue")),
            "last_ex_date": _ex_date(info.get("exDividendDate")),
            "by_year": _by_year(dividends, today),
        },
    }
