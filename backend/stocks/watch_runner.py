"""Comprobación en segundo plano de las pruebas vigiladas.

Nunca crea, sustituye ni lee BacktestRun: el estado vive en memoria, con una generación global.
Cada POST sube la generación; el hilo de una generación vieja ya no escribe y se para entre acción y acción.
"""

import json
import math
import threading
from datetime import time as dtime
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import close_old_connections
from django.utils import timezone

from . import backtest, backtest_runner, backtest_verdict, metrics, price_store, watch
from .backtest_views import _iso
from .models import PriceSeries, SavedBacktest, UniverseScan, WatchlistItem

MADRID = ZoneInfo("Europe/Madrid")
LIVE_BEFORE_MC = dtime(17, 45)
LIVE_BEFORE_OTHER = dtime(22, 15)

_lock = threading.Lock()
_generation = 0
_entries: dict[int, dict] = {}
# Última comprobación terminada de cada prueba: id -> (clave, campos). Decisión 5: si la clave coincide, no se recalcula
_done: dict[int, tuple[str, dict]] = {}
# Qué se está comprobando ahora: (id, definición serializada) de cada prueba, para no reiniciar lo idéntico
_inflight: list[tuple[int, str]] = []


_Superseded = backtest_runner._Superseded
_spawn = backtest_runner._spawn


def reset() -> None:
    global _generation
    with _lock:
        _generation += 1
        _entries.clear()
        _done.clear()
        _inflight.clear()


def _empty_entry(test_id: int, total: int = 0) -> dict:
    return {
        "id": test_id,
        "status": "running",
        "progress": {"done": 0, "total": total},
        "error": "",
        "data_until": None,
        "live": False,
        "downloaded_at": None,
        "matches": [],
        "symbols_stale": [],
    }


def _write(gen: int, test_id: int, key: str | None = None, **fields) -> None:
    with _lock:
        if gen != _generation:
            raise _Superseded
        _entries[test_id].update(fields)
        if key is not None:
            _done[test_id] = (key, fields)


def _num(value):
    if value is None:
        return None
    value = float(value)
    return value if math.isfinite(value) else None


def _scan_rows() -> dict[str, dict]:
    rows: dict[str, dict] = {}
    for scan in UniverseScan.objects.all():
        for row in scan.rows or []:
            if row.get("ok"):
                rows.setdefault(row["symbol"], row)
    return rows


def _match_data(symbol: str, since: str, series, scans: dict, watchlist: dict) -> dict:
    out = {"symbol": symbol, "name": None, "since": since, "price": None, "currency": None,
           "change_1d": None, "from_52w_high": None, "spark_3m": None}
    row = scans.get(symbol)
    if row:
        for field in ("name", "currency", "price", "change_1d", "from_52w_high", "spark_3m"):
            out[field] = row.get(field)
        return out
    frame = series[symbol]
    closes = frame["Close"].dropna().astype(float)
    adjusted = frame["Adj Close"].dropna().astype(float) if "Adj Close" in frame else None
    computed = metrics.compute_price_metrics(closes, adjusted)
    out["price"] = _num(computed.get("price"))
    out["change_1d"] = _num(computed.get("change_1d"))
    out["from_52w_high"] = _num(computed.get("from_52w_high"))
    out["spark_3m"] = metrics.spark(closes)
    item = watchlist.get(symbol)
    if item:
        out["name"] = item.name or None
        out["currency"] = item.currency or None
    return out


def _live(symbols: list[str], data_until: str | None, updated):
    if not data_until or updated is None:
        return False
    now = timezone.now().astimezone(MADRID)
    local = updated.astimezone(MADRID)
    if data_until != now.date().isoformat() or local.date() != now.date():
        return False
    limit = LIVE_BEFORE_MC if all(s.endswith(".MC") for s in symbols) else LIVE_BEFORE_OTHER
    return local.time() < limit


def _check_one(gen: int, test_id: int, defn: dict, scans: dict) -> None:
    symbols, _ = backtest_runner.resolve_symbols(defn)
    _write(gen, test_id, progress={"done": 0, "total": len(symbols)})
    bench_of = backtest_runner.benchmarks_of(symbols, defn)
    series, benchmarks, _missing = backtest_runner.load_series(symbols, defn, bench_of=bench_of)
    if not series:
        raise ValueError(backtest_runner.NO_PRICES)
    index_symbols = list(dict.fromkeys(bench_of[s] for s in benchmarks))
    # Una sola lectura de las fechas de acciones e índices; `late` se recalcula aunque el resultado se reutilice
    stamps = dict(
        PriceSeries.objects.filter(symbol__in=[*series, *index_symbols]).values_list("symbol", "updated_at")
    )
    now = timezone.now()
    late = [s for s in [*series, *index_symbols] if s in stamps and now - stamps[s] >= price_store.FRESH_FOR]
    last_days = [df.index.max() for df in series.values() if not df.empty]
    data_until = max(last_days).date().isoformat() if last_days else None
    updated = max((stamps[s] for s in series if s in stamps), default=None)
    index_updated = max((stamps[s] for s in index_symbols if s in stamps), default=None)
    today = now.astimezone(MADRID).date()
    key = json.dumps([
        test_id, json.dumps(defn, sort_keys=True), data_until, _iso(updated), _iso(index_updated), today.isoformat(),
    ])
    with _lock:
        previous = _done.get(test_id)
    if previous and previous[0] == key:
        _write(gen, test_id, key, **{**previous[1], "symbols_stale": late})
        return

    def on_progress(done, total):
        _write(gen, test_id, progress={"done": done, "total": total})  # _Superseded para el hilo

    found = watch.current_matches(
        series, defn["groups"], benchmarks, on_progress=on_progress,
        workers=settings.BACKTEST_WORKERS, cache_dir=settings.BACKTEST_SIGNAL_CACHE, today=today,
    )
    watchlist = {i.symbol: i for i in WatchlistItem.objects.filter(symbol__in=[m["symbol"] for m in found["matches"]])}
    matches = [_match_data(m["symbol"], m["since"], series, scans, watchlist) for m in found["matches"]]
    _write(
        gen, test_id, key,
        status="done", error="", matches=matches, data_until=found["data_until"],
        live=_live(list(series), found["data_until"], updated), downloaded_at=_iso(updated),
        progress={"done": len(series), "total": len(series)}, symbols_stale=late,
    )


def _check(gen: int, tests: list[tuple[int, dict]]) -> None:
    close_old_connections()
    try:
        try:
            scans = _scan_rows()
        except _Superseded:
            raise
        except Exception as e:
            for test_id, _defn in tests:
                _write(gen, test_id, status="error", error=str(e)[:500] or e.__class__.__name__)
            return
        for test_id, defn in tests:
            try:
                _check_one(gen, test_id, defn, scans)
            except _Superseded:
                raise
            except Exception as e:
                _write(gen, test_id, status="error", error=str(e)[:500] or e.__class__.__name__)
        try:
            backtest_runner._prune_signals()
        except Exception:
            pass  # limpiar la caché no debe tumbar el hilo ya con los resultados escritos
    except _Superseded:
        pass
    finally:
        close_old_connections()


def start_check() -> None:
    """Sube la generación y lanza la comprobación de las pruebas vigiladas, una tras otra, en orden de id."""
    global _generation
    tests = [(s.id, s.definition) for s in SavedBacktest.objects.order_by("id") if backtest_verdict.is_watched(s)]
    wanted = [(test_id, json.dumps(defn, sort_keys=True)) for test_id, defn in tests]
    with _lock:
        if wanted == _inflight and any(e["status"] == "running" for e in _entries.values()):
            return  # ya se comprueba justo eso: no se aborta
        _inflight[:] = wanted
        _generation += 1
        gen = _generation
        _entries.clear()
        for test_id, _defn in tests:
            _entries[test_id] = _empty_entry(test_id)
        for test_id in set(_done) - set(_entries):
            del _done[test_id]
    _spawn(_check, gen, tests)


def snapshot() -> dict:
    with _lock:
        return {"tests": [json.loads(json.dumps(_entries[i])) for i in sorted(_entries)]}
