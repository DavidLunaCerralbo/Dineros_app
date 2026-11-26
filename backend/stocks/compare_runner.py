"""Carga en segundo plano de precios para Comparar, y caché de sus resultados."""

import logging
import threading
from datetime import timedelta

import pandas as pd
from django.db import close_old_connections
from django.utils import timezone

from . import price_store
from .models import PriceSeries

log = logging.getLogger(__name__)

# Un símbolo que Yahoo no dio no se vuelve a pedir en este tiempo (si no, la pantalla esperaría para siempre)
NO_DATA_FOR = timedelta(hours=1)

_LOCK = threading.Lock()
_JOBS: dict[str, dict] = {}  # símbolo que se está descargando -> progreso del trabajo que lo baja
_NO_DATA: dict[str, object] = {}  # símbolo -> cuándo se probó sin éxito
_ERRORED: set[str] = set()  # los de _NO_DATA cuya descarga lanzó una excepción (fallo pasajero)
_RESULTS: dict[tuple, dict] = {}


def _spawn(target, *args):
    threading.Thread(target=target, args=args, daemon=True).start()


def reset() -> None:
    with _LOCK:
        _JOBS.clear()
        _NO_DATA.clear()
        _ERRORED.clear()
        _RESULTS.clear()


def _skipped(now) -> set[str]:
    with _LOCK:
        return {s for s, t in _NO_DATA.items() if now - t < NO_DATA_FOR}


def pending(symbols: list[str]) -> list[str]:
    """Los símbolos que hay que descargar: ni frescos en el almacén ni dados por sin datos hace poco."""
    now = timezone.now()
    fresh = set(
        PriceSeries.objects.filter(symbol__in=symbols, updated_at__gt=now - price_store.FRESH_FOR)
        .values_list("symbol", flat=True)
    )
    skipped = _skipped(now)
    return [s for s in dict.fromkeys(symbols) if s not in fresh and s not in skipped]


def errored(symbols: list[str]) -> set[str]:
    """Los símbolos cuya última descarga falló con una excepción y aún se dan por sin datos."""
    with _LOCK:
        return {s for s in symbols if s in _ERRORED and s in _NO_DATA}


def skipped(symbols: list[str]) -> set[str]:
    """Los símbolos que ahora se dan por sin datos (se probaron hace poco sin éxito)."""
    return set(symbols) & _skipped(timezone.now())


def _run(symbols: list[str], job: dict) -> None:
    close_old_connections()
    failed = False
    try:
        def on_progress(done, count):
            job["done"] = done

        price_store.get_series(symbols, on_progress=on_progress)
    except Exception:
        failed = True
        log.exception("Fallo descargando precios para Comparar")
    finally:
        try:
            # Lo que sigue sin estar guardado no se pide otra vez enseguida
            left = pending(symbols)
            now = timezone.now()
            with _LOCK:
                for s in left:
                    _NO_DATA[s] = now
                    if failed:
                        _ERRORED.add(s)
                    else:
                        _ERRORED.discard(s)
        finally:
            with _LOCK:
                job["done"] = job["total"]
                for s in symbols:
                    if _JOBS.get(s) is job:
                        del _JOBS[s]
            close_old_connections()


def start(symbols: list[str]) -> dict:
    """Lanza la descarga de lo que nadie está bajando ya y devuelve su progreso {done, total}.

    Un símbolo que otro trabajo está descargando no se pide otra vez, aunque el conjunto sea otro:
    el progreso suma el de los trabajos que cubren los símbolos pedidos.
    """
    symbols = list(dict.fromkeys(symbols))
    with _LOCK:
        new = [s for s in symbols if s not in _JOBS]
        job = None
        if new:
            job = {"done": 0, "total": len(new)}
            for s in new:
                _JOBS[s] = job
        jobs = {id(j): j for j in (_JOBS.get(s) for s in symbols) if j is not None}.values()
        done = sum(j["done"] for j in jobs)
        total = sum(j["total"] for j in jobs)
    if job is not None:
        _spawn(_run, new, job)
    return {"done": done, "total": total}


def stored_closes(symbols: list[str]) -> dict[str, pd.Series]:
    """Cierres ajustados guardados de cada símbolo, aunque tengan más de 24 h; los que no tienen serie no salen."""
    symbols = list(dict.fromkeys(symbols))
    if not symbols:
        return {}
    return {sym: price_store.adjusted(df)["Close"].astype(float) for sym, (_, df) in price_store.stored(symbols).items()}


def load_closes(symbols: list[str]) -> dict[str, pd.Series]:
    """Cierres de cada símbolo con datos. Los dados por sin datos no se descargan, pero si hay una serie
    guardada (aunque vieja) se usa: un refresco fallido no la convierte en «sin datos»."""
    symbols = list(dict.fromkeys(symbols))
    gone = skipped(symbols)
    wanted = [s for s in symbols if s not in gone]
    out: dict[str, pd.Series] = {}
    if wanted:
        series, _ = price_store.get_series(wanted)
        out = {s: price_store.adjusted(df)["Close"].astype(float) for s, df in series.items()}
    out.update(stored_closes(list(gone)))
    return out


def cached(key: tuple):
    with _LOCK:
        return _RESULTS.get(key)


def store(key: tuple, body: dict) -> None:
    """Guarda el resultado hasta el día siguiente (la fecha de datos va en la clave)."""
    with _LOCK:
        for old in [k for k in _RESULTS if k[-1] != key[-1]]:
            del _RESULTS[old]
        _RESULTS[key] = body
