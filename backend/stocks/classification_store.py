"""Lectura y caché de la clasificación (sector, industria, tipo) desde Yahoo."""

import functools
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

import yfinance as yf
from django.db import close_old_connections
from django.utils import timezone

from . import classification
from .group_names import group_name
from .models import Classification

log = logging.getLogger(__name__)

STALE_AFTER = timedelta(days=30)
RETRY_AFTER = timedelta(hours=1)
WORKERS = 6
POSITION_PREFIX = "position:"

READER_ENABLED = True  # los tests lo apagan en tests/__init__.py; mock.patch.stopall no lo deshace

_lock = threading.Lock()
_queue: list[str] = []  # claves por leer, sin repetidos y en orden de llegada
_inflight: set[str] = set()
_worker_running = False
_failed: dict[str, datetime] = {}  # clave -> cuándo falló su última lectura


def stale_keys(keys: list[str]) -> list[str]:
    """Las claves sin clasificar o con la lectura vieja, sin repetidos y en el orden dado."""
    wanted = list(dict.fromkeys(keys))
    limit = timezone.now() - STALE_AFTER
    fresh = set(Classification.objects.filter(key__in=wanted, fetched_at__gt=limit).values_list("key", flat=True))
    return [k for k in wanted if k not in fresh]


def _readable(key: str) -> bool:
    return not key.startswith(POSITION_PREFIX)


def _spawn() -> None:
    if not READER_ENABLED:
        # Interruptor apagado (los tests): no se lee de Yahoo; la cola se vacía como si el hilo ya hubiera acabado
        with _lock:
            _queue.clear()
            global _worker_running
            _worker_running = False
        return
    threading.Thread(target=_work, daemon=True).start()


def _work() -> None:
    global _worker_running
    close_old_connections()
    try:
        while True:
            with _lock:
                batch = list(_queue)
                _queue.clear()
                if not batch:
                    _worker_running = False
                    return
                _inflight.update(batch)
            try:
                refresh_now(batch)
            except Exception:
                log.exception("Fallo leyendo la clasificación")
            finally:
                with _lock:
                    _inflight.difference_update(batch)
    except BaseException:
        with _lock:
            _worker_running = False
        raise
    finally:
        close_old_connections()


def ensure(keys: list[str], force: bool = False) -> None:
    """Encola las claves que faltan o están viejas y vuelve al momento."""
    wanted = list(dict.fromkeys(k for k in keys if _readable(k)))
    if not wanted:
        return
    todo = wanted if force else stale_keys(wanted)
    global _worker_running
    with _lock:
        retry_limit = timezone.now() - RETRY_AFTER
        queued = set(_queue)
        for k in todo:
            if k in queued or k in _inflight:
                continue
            if not force and _failed.get(k, retry_limit) > retry_limit:
                continue  # falló hace poco: no se reintenta todavía
            _queue.append(k)
            queued.add(k)
        start = bool(_queue) and not _worker_running
        if start:
            _worker_running = True
    if start:
        _spawn()


def _read_one(key: str):
    """Lee de Yahoo (sin tocar la base); None si falla el símbolo."""
    try:
        t = yf.Ticker(key)
        parsed = classification.parse_info(t.info)
    except Exception:
        log.exception("Yahoo no da la clasificación de %s", key)
        return None
    funds = None
    funds_failed = False
    if parsed["kind"] in ("ETF", "FUND"):
        try:
            fd = t.funds_data
            funds = classification.parse_funds_data(fd.sector_weightings, fd.asset_classes)
        except Exception:
            log.exception("Yahoo no da funds_data de %s", key)
            funds_failed = True
    return key, parsed, funds, funds_failed


def refresh_now(keys: list[str]) -> None:
    """Lee en el hilo actual; las lecturas van en paralelo y la base se escribe aquí."""
    keys = list(dict.fromkeys(k for k in keys if _readable(k)))
    if not keys:
        return
    with ThreadPoolExecutor(WORKERS) as pool:
        results = list(pool.map(_read_one, keys))
    for key, res in zip(keys, results):
        if res is None:
            with _lock:
                _failed[key] = timezone.now()
            continue
        _, parsed, funds, funds_failed = res
        with _lock:
            if funds_failed:
                _failed[key] = timezone.now()  # se reintenta pasada RETRY_AFTER, como un fallo de lectura
            else:
                _failed.pop(key, None)
        c, _ = Classification.objects.get_or_create(key=key)
        for field in ("kind", "sector", "sector_key", "industry", "industry_key"):
            if parsed[field]:
                setattr(c, field, parsed[field])
        if parsed["expense_ratio"] is not None:
            c.expense_ratio = parsed["expense_ratio"]
        if funds is not None:
            sectors, classes = funds
            # Una lectura vacía no borra lo que Yahoo dio antes
            if sectors:
                c.yahoo_sectors = sectors
            if any(classes.values()):
                c.yahoo_asset_classes = classes
        if not funds_failed:  # sin funds_data la lectura no está hecha: no se da por fresca
            c.fetched_at = timezone.now()
        c.save()


def pending_keys(keys: list[str]) -> set[str]:
    """Las claves que están en cola o leyéndose, en una sola pasada."""
    with _lock:
        waiting = set(_queue) | _inflight
    return waiting.intersection(keys)


def is_pending(keys: list[str]) -> bool:
    return bool(pending_keys(keys))


def get_map(keys: list[str]) -> dict[str, Classification]:
    return {c.key: c for c in Classification.objects.filter(key__in=list(keys))}


@functools.cache
def sector_options() -> list[dict]:
    """Los 11 sectores de Yahoo con su nombre en español y en inglés, por orden alfabético del español.
    Se calcula una vez: la lista es la misma en cada respuesta (quien la use no la modifica)."""
    options = [
        {"key": k, "name": group_name("sector", k, en), "name_en": en} for k, en in classification.SECTOR_NAMES.items()
    ]
    return sorted(options, key=lambda o: o["name"])


def to_json(c: Classification | None, key: str) -> dict:
    if c is None:
        return {
            "key": key, "kind": "", "sector": "", "sector_key": "", "industry": "", "industry_key": "",
            "asset_class": None, "asset_class_source": None, "sectors": [], "sectors_source": None,
            "sector_options": sector_options(), "fetched_at": None, "pending": is_pending([key]),
        }
    asset_class = classification.asset_class(c.kind, c.manual_asset_class, c.yahoo_asset_classes)
    asset_source = "manual" if c.manual_asset_class else ("yahoo" if asset_class else None)
    split = classification.sector_split(c.kind, c.sector_key, c.manual_sectors, c.yahoo_sectors)
    if c.kind != "EQUITY" and c.manual_sectors is not None:
        sectors_source = "manual"
    else:
        sectors_source = "yahoo" if split else None
    return {
        "key": c.key, "kind": c.kind,
        "sector": group_name("sector", c.sector_key, c.sector) if c.sector_key else c.sector, "sector_key": c.sector_key,
        "industry": group_name("industry", c.industry_key, c.industry) if c.industry_key else c.industry,
        "industry_key": c.industry_key,
        "asset_class": asset_class, "asset_class_source": asset_source,
        "sectors": [
            {"key": k, "name": group_name("sector", k, classification.SECTOR_NAMES.get(k, "")), "weight": v}
            for k, v in split.items()
        ],
        "sectors_source": sectors_source,
        "sector_options": sector_options(),
        "fetched_at": c.fetched_at,
        "pending": is_pending([c.key]),
    }
