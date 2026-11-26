"""Universos de valores para buscar oportunidades: componentes de índices."""

import io
import json
import re
import urllib.request
from pathlib import Path

import pandas as pd

DATA_FILE = Path(__file__).parent / "data" / "constituents.json"

UNIVERSES = {
    "ibex35": {"name": "IBEX 35", "currency": "EUR", "region": "EU"},
    "sp500": {"name": "S&P 500", "currency": "USD", "region": "US"},
}


def _html(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Dineros, uso personal)"})
    return urllib.request.urlopen(req, timeout=30).read().decode()


def _table_with(url: str, column: str) -> pd.DataFrame:
    for t in pd.read_html(io.StringIO(_html(url))):
        if column in t.columns:
            return t
    raise ValueError(f"No encuentro la tabla de componentes en {url}")


def _clean(name) -> str:
    """Quita las notas de Wikipedia, como «[es]» o «[1]»."""
    return re.sub(r"\s*\[[^\]]*\]", "", str(name)).strip()


def fetch_constituents() -> dict:
    """Descarga de Wikipedia los componentes actuales, con símbolos de Yahoo."""
    sp = _table_with("https://en.wikipedia.org/wiki/List_of_S%26P_500_companies", "GICS Sector")
    ibex = _table_with("https://en.wikipedia.org/wiki/IBEX_35", "Ticker")
    return {
        # Yahoo usa guion en las clases de acciones (BRK.B -> BRK-B)
        "sp500": [
            {"symbol": s.replace(".", "-"), "name": _clean(n), "sector": sec}
            for s, n, sec in zip(sp["Symbol"], sp["Security"], sp["GICS Sector"])
        ],
        "ibex35": [
            {"symbol": t if t.endswith(".MC") else f"{t}.MC", "name": _clean(n), "sector": sec}
            for t, n, sec in zip(ibex["Ticker"].astype(str).str.strip(), ibex["Company"], ibex["Sector"])
        ],
    }


def constituents(universe: str) -> list[dict]:
    return json.loads(DATA_FILE.read_text())[universe]


def symbols_of(names) -> list[str]:
    """Los símbolos de varios índices, sin repetidos y en orden de aparición."""
    return list(dict.fromkeys(m["symbol"] for u in names for m in constituents(u)))
