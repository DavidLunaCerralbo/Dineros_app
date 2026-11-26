"""Ejecución en segundo plano de las pruebas de condiciones."""

import threading
import time
from datetime import date, timedelta

from django.conf import settings
from django.db import close_old_connections
from django.utils import timezone

from . import analysis, backtest, classification_store, market_data, price_store, signal_cache, universes
from .models import BacktestRun, PriceSeries

MAX_SYMBOLS = 600
NO_MATCH = "Ninguna acción de la prueba es de los sectores o industrias elegidos."
KEEP_RUNS = 10
# Una ejecución que lleva tanto "en marcha" sin avanzar murió con el servidor
STUCK_AFTER = timedelta(minutes=30)


def _spawn(target, *args):
    threading.Thread(target=target, args=args, daemon=True).start()


def resolve_symbols(defn: dict) -> tuple[list[str], list[str]]:
    """(símbolos sin repetir, índices usados). ValueError con el motivo si no sirve."""
    symbols, seen = [], set()

    def add(raw):
        s = str(raw).strip().upper()
        if s and s not in seen:
            seen.add(s)
            symbols.append(s)

    for s in defn.get("symbols", []):
        add(s)
    used = []
    for universe in defn.get("universes", []):
        if universe in used:
            continue
        used.append(universe)
        for member in universes.constituents(universe):
            add(member["symbol"])
    if not symbols:
        raise ValueError("Elige al menos una acción o un índice.")
    sectors, industries = set(defn.get("sectors") or []), set(defn.get("industries") or [])
    if sectors or industries:
        # Se lanza la lectura de lo que falte; sin clasificación leída, la acción queda fuera
        classification_store.ensure(symbols)
        found = classification_store.get_map(symbols)
        symbols = [
            s for s in symbols
            if s in found and (found[s].sector_key in sectors or found[s].industry_key in industries)
        ]
        if not symbols:
            raise ValueError(NO_MATCH)
    if len(symbols) > MAX_SYMBOLS:
        raise ValueError(f"Demasiadas acciones: el máximo es {MAX_SYMBOLS}.")
    return symbols, used


SUPERSEDED = "Sustituida por una prueba más reciente."
NO_PRICES = "No se pudieron descargar precios de ninguna acción."


class _Superseded(Exception):
    """La ejecución ya no está en marcha (la sustituyó otra o se borró): su hilo deja de trabajar."""


def _update(run_id: int, **fields) -> bool:
    """Solo escribe si la ejecución sigue `running`; False si ya no lo está.

    update() no toca auto_now: updated_at se pone a mano para que el progreso cuente como vida.
    """
    return bool(BacktestRun.objects.filter(pk=run_id, status="running").update(updated_at=timezone.now(), **fields))


def _alive(run_id: int, **fields):
    if not _update(run_id, **fields):
        raise _Superseded


_PRUNE_EVERY = 86400
_last_prune: float | None = None


def _prune_signals() -> None:
    """Limpia la caché de señales como mucho una vez al día por proceso."""
    global _last_prune
    if _last_prune is None or time.monotonic() - _last_prune >= _PRUNE_EVERY:
        _last_prune = time.monotonic()
        signal_cache.prune(settings.BACKTEST_SIGNAL_CACHE)


def _benchmark_map(symbols: list[str]) -> dict[str, str]:
    """Símbolo de la acción -> símbolo de su índice de referencia."""
    return {s: analysis.analysis_benchmark(s, market_data.region_for(s)) for s in symbols}


def _count_fresh(symbols: list[str], now) -> int:
    """Cuántos símbolos ya están guardados y frescos (get_series los reutiliza sin descargar)."""
    limit = now - price_store.FRESH_FOR
    return PriceSeries.objects.filter(symbol__in=symbols, updated_at__gt=limit).count()


def benchmarks_of(symbols: list[str], defn: dict) -> dict[str, str]:
    """Índice de referencia de cada acción, solo si la prueba usa alguno."""
    return _benchmark_map(symbols) if backtest.needs_benchmark(defn) else {}


def wanted_symbols(symbols: list[str], bench_of: dict[str, str]) -> list[str]:
    """Las acciones más sus índices de referencia, sin repetir."""
    return list(dict.fromkeys([*symbols, *bench_of.values()]))


def load_series(symbols: list[str], defn: dict, on_progress=None, now=None, bench_of=None):
    """Descarga (o lee) los precios de las acciones y de sus índices de referencia.

    Devuelve (series de las acciones con precios, benchmarks de esas acciones, símbolos sin datos).
    """
    if bench_of is None:
        bench_of = benchmarks_of(symbols, defn)
    wanted = wanted_symbols(symbols, bench_of)
    all_series, missing = price_store.get_series(wanted, on_progress=on_progress, now=now)
    series = {s: all_series[s] for s in symbols if s in all_series}
    benchmarks = {s: all_series[b] for s, b in bench_of.items() if s in series and b in all_series}
    return series, benchmarks, missing


class NoPrices(Exception):
    """Ninguna acción de la prueba tiene precios."""


def compute(symbols: list[str], used_universes: list[str], defn: dict, on_download=None, on_calc=None) -> dict:
    """Descarga precios, clasifica y calcula. NoPrices si ninguna acción tiene precios.

    on_download(done, total) y on_calc(done, n) son opcionales y pueden lanzar para parar.
    on_calc se llama con (0, n) al empezar a calcular.
    """
    bench_of = benchmarks_of(symbols, defn)
    wanted = wanted_symbols(symbols, bench_of)
    total = len(wanted)
    now = timezone.now()
    fresh = _count_fresh(wanted, now)
    if on_download:
        on_download(fresh, total)

    def on_progress(done, count):
        if on_download:
            on_download(min(fresh + done, total), total)

    series, benchmarks, missing = load_series(symbols, defn, on_progress=on_progress, now=now, bench_of=bench_of)
    if not series:
        raise NoPrices(NO_PRICES)
    if on_calc:
        on_calc(0, len(series))
    _prune_signals()
    classification_store.ensure(list(series))
    groups_of = {
        key: {"sector_key": c.sector_key, "sector": c.sector, "industry_key": c.industry_key, "industry": c.industry}
        for key, c in classification_store.get_map(list(series)).items()
    }
    result = backtest.run(series, defn, date.today(), benchmarks, on_progress=on_calc,
                          workers=settings.BACKTEST_WORKERS, cache_dir=settings.BACKTEST_SIGNAL_CACHE,
                          groups_of=groups_of)
    used_benchmarks = [bench_of[s] for s in series if s in bench_of]
    result.update(symbols_ok=len(series), symbols_missing=list(missing),
                  symbols_stale=price_store.stale([*series, *used_benchmarks], now), used_universes=used_universes)
    return result


def _run(run_id: int, symbols: list[str], used_universes: list[str], defn: dict):
    close_old_connections()
    try:
        last_write = time.monotonic()

        def on_download(done, total):
            _alive(run_id, progress={"done": done, "total": total, "stage": "descargando"})

        def on_calc(done, n):
            nonlocal last_write
            moment = time.monotonic()
            if done in (0, n) or moment - last_write >= 1:
                _alive(run_id, progress={"done": done, "total": n, "stage": "calculando"})
                last_write = moment
            else:
                # Sin escribir el progreso, pero parando si la prueba ya no está en marcha (una lectura, sin UPDATE)
                if not BacktestRun.objects.filter(pk=run_id, status="running").exists():
                    raise _Superseded

        result = compute(symbols, used_universes, defn, on_download=on_download, on_calc=on_calc)
        _update(run_id, status="done", result=result, error="")
    except _Superseded:
        pass
    except NoPrices:
        _update(run_id, status="error", error=NO_PRICES)
    except Exception as e:
        _update(run_id, status="error", error=str(e)[:500] or e.__class__.__name__)
    finally:
        close_old_connections()


def start_run(defn: dict) -> BacktestRun:
    """Crea la ejecución y lanza el cálculo. ValueError si no hay acciones o son demasiadas."""
    symbols, used = resolve_symbols(defn)
    # Una sola prueba trabaja a la vez: las que sigan en marcha quedan sustituidas y sus hilos se paran
    BacktestRun.objects.filter(status="running").update(status="error", error=SUPERSEDED, updated_at=timezone.now())
    run = BacktestRun.objects.create(
        definition=defn, progress={"done": 0, "total": len(symbols), "stage": "descargando"}
    )
    keep = list(BacktestRun.objects.order_by("-id").values_list("id", flat=True)[:KEEP_RUNS])
    BacktestRun.objects.exclude(id__in=keep).delete()
    _spawn(_run, run.id, symbols, used, defn)
    return run
