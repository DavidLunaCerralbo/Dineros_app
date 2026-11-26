"""Buscador de símbolos: lista local (índices, watchlist, cartera) mezclada con Yahoo."""

import difflib
import functools
import re
import unicodedata
from concurrent.futures import ThreadPoolExecutor

import yfinance as yf
from django.core.cache import cache

from .models import Position, WatchlistItem
from .universes import constituents

MIN_CHARS = 2
MAX_RESULTS = 8
YAHOO_TIMEOUT = 3
CACHE_TTL = 3600
TYPES = {"EQUITY", "ETF", "MUTUALFUND"}
PRIMARY_EXCHANGES = {"MCE", "NYQ", "NMS", "NGM", "NCM", "ASE", "PCX", "BTS"}
STOPWORDS = {"sa", "inc", "corp", "co", "plc", "ag", "se", "nv", "ltd", "the", "ord", "sponsored", "adr"}

EXCHANGES = {
    "MCE": "Madrid", "NMS": "Nasdaq", "NGM": "Nasdaq", "NCM": "Nasdaq", "NYQ": "NYSE",
    "ASE": "NYSE American", "PCX": "NYSE Arca", "BTS": "Cboe", "GER": "Xetra", "FRA": "Fráncfort",
    "MUN": "Múnich", "STU": "Stuttgart", "DUS": "Düsseldorf", "HAN": "Hannover", "LSE": "Londres",
    "PAR": "París", "AMS": "Ámsterdam", "MIL": "Milán", "EBS": "Suiza", "PNK": "OTC",
    "TOR": "Toronto", "NEO": "Cboe Canadá",
}
SUFFIXES = {
    ".MC": "Madrid", ".DE": "Xetra", ".F": "Fráncfort", ".PA": "París", ".L": "Londres",
    ".AS": "Ámsterdam", ".MI": "Milán", ".SW": "Suiza", ".LS": "Lisboa", ".BR": "Bruselas",
}


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = re.sub(r"[^a-z0-9]+", " ", text)
    text = re.sub(r"\bs a\b", " ", f" {text} ")
    return " ".join(w for w in text.split() if w not in STOPWORDS)


@functools.lru_cache(maxsize=1)
def _local_constituents() -> tuple:
    rows = []
    for universe in ("ibex35", "sp500"):
        rows.extend((c["symbol"], c["name"]) for c in constituents(universe))
    for _, name in rows:
        _name_parts(name)  # precalienta los nombres normalizados
    return tuple(rows)


def _kind_to_type(kind: str) -> str:
    return {"ETF": "ETF", "FUND": "MUTUALFUND"}.get(kind, "EQUITY")


def _local_rows() -> dict:
    """Una fila por símbolo: constituents, watchlist y posiciones, con sus marcas."""
    rows = {}
    for symbol, name in _local_constituents():
        rows.setdefault(symbol, {"symbol": symbol, "name": name, "type": None})
    watch = set()
    for item in WatchlistItem.objects.all():
        watch.add(item.symbol)
        row = rows.setdefault(item.symbol, {"symbol": item.symbol, "name": item.name, "type": None})
        row["name"] = row["name"] or item.name
        row["type"] = row["type"] or _kind_to_type(item.kind)
    port = set()
    for pos in Position.objects.filter(source="YAHOO").exclude(symbol=""):
        port.add(pos.symbol)
        row = rows.setdefault(pos.symbol, {"symbol": pos.symbol, "name": pos.name, "type": None})
        row["name"] = row["name"] or pos.name
        row["type"] = row["type"] or _kind_to_type(pos.kind)
    for symbol, row in rows.items():
        row["in_watchlist"] = symbol in watch
        row["in_portfolio"] = symbol in port
    return rows


def _yahoo_fetch(q: str) -> list:
    return list(yf.Search(q, max_results=10).quotes)


def _yahoo(q: str, key: str) -> list[dict]:
    """Filas de Yahoo ya filtradas (symbol, name, exchange code, type); [] si falla o tarda."""
    cache_key = f"symsearch:{key}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached
    pool = ThreadPoolExecutor(max_workers=1)
    try:
        quotes = pool.submit(_yahoo_fetch, q).result(timeout=YAHOO_TIMEOUT)
    except Exception:
        return []
    finally:
        pool.shutdown(wait=False)
    rows = []
    for quote in quotes or []:
        if quote.get("quoteType") not in TYPES or not quote.get("symbol"):
            continue
        rows.append({
            "symbol": quote["symbol"],
            "name": quote.get("longname") or quote.get("shortname") or "",
            "exchange": quote.get("exchange") or "",
            "type": quote["quoteType"],
        })
    if rows:
        cache.set(cache_key, rows, CACHE_TTL)
    return rows


def _base(symbol: str) -> str:
    return symbol.rsplit(".", 1)[0] if "." in symbol else symbol


@functools.lru_cache(maxsize=4096)
def _name_parts(name: str) -> tuple:
    """Nombre normalizado y sus palabras, calculados una sola vez por nombre."""
    normalized = normalize(name)
    return normalized, tuple(normalized.split())


def _local_score(row: dict, nq: str, sym_q: str, base_exact_ok: bool) -> float:
    symbol = row["symbol"].lower()
    if symbol == sym_q or (base_exact_ok and "." in symbol and _base(symbol) == sym_q):
        return 100
    if symbol.startswith(sym_q):
        return 80
    if not nq:
        return 0
    name, words = _name_parts(row["name"])
    if any(w.startswith(nq) for w in words) or name.startswith(nq):
        return 70
    if nq in name:
        return 60
    best = 0.0
    for cand in [*words, name]:
        ratio = difflib.SequenceMatcher(None, nq, cand).ratio()
        if ratio >= 0.75:
            best = max(best, 40 + ratio * 10)
    return best


def _exchange_from_suffix(symbol: str) -> str:
    if "." not in symbol:
        return "EE. UU."
    suffix = "." + symbol.rsplit(".", 1)[1]
    return SUFFIXES.get(suffix.upper(), suffix[1:])


def search(q: str) -> list[dict]:
    q = (q or "").strip()
    if len(q) < MIN_CHARS:
        return []
    nq = normalize(q)  # vacío si q es solo stopwords (SE, AG): se busca solo por símbolo
    sym_q = q.lower()

    yrows = _yahoo(q, nq or sym_q)
    local = _local_rows()
    all_symbols = {r["symbol"].lower() for r in local.values()} | {r["symbol"].lower() for r in yrows}
    base_exact_ok = sym_q not in all_symbols

    merged = {}  # símbolo -> datos de la fila, en orden de llegada
    for i, y in enumerate(yrows):
        loc = local.get(y["symbol"])
        score = max(_local_score(r, nq, sym_q, base_exact_ok) for r in (loc, y) if r)
        merged[y["symbol"]] = {"yahoo": y, "local": loc, "order": i, "score": score}
    for symbol, row in local.items():
        if symbol in merged:
            continue
        score = _local_score(row, nq, sym_q, base_exact_ok)
        if score > 0:
            merged[symbol] = {"yahoo": None, "local": row, "order": len(merged), "score": score}

    out = []
    for symbol, m in merged.items():
        y, loc = m["yahoo"], m["local"]
        score = m["score"]
        exchange_code = y["exchange"] if y else ""
        name = (loc or {}).get("name") or (y or {}).get("name") or symbol
        exchange = (EXCHANGES.get(exchange_code, exchange_code) if exchange_code else "") or _exchange_from_suffix(symbol)
        type_ = (y or {}).get("type") or (loc or {}).get("type") or "EQUITY"
        in_w = bool(loc and loc["in_watchlist"])
        in_p = bool(loc and loc["in_portfolio"])
        key = (score >= 100, in_w or in_p, score, exchange_code in PRIMARY_EXCHANGES, -m["order"])
        out.append((key, {
            "symbol": symbol, "name": name, "exchange": exchange, "type": type_,
            "in_watchlist": in_w, "in_portfolio": in_p,
        }))
    out.sort(key=lambda t: t[0], reverse=True)
    return [row for _, row in out[:MAX_RESULTS]]
