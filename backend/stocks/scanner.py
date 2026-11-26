"""Escaneo en segundo plano de los componentes de un índice."""

import threading
from datetime import timedelta

from django.db import close_old_connections, transaction
from django.utils import timezone

from . import market_data
from .metrics import compute_price_metrics, spark
from .models import UniverseScan
from .universes import UNIVERSES, constituents

STALE_AFTER = timedelta(hours=12)
# Un escaneo que lleva tanto "en marcha" murió con el servidor
STUCK_AFTER = timedelta(minutes=15)
# Tras un escaneo fallido no se relanza solo hasta pasado este rato (sin esto, cada consulta lo relanzaba)
RETRY_AFTER_ERROR = timedelta(minutes=10)


FUNDAMENTAL_KEYS = ("pe", "forward_pe", "market_cap", "dividend_yield")


def scan_rows(universe: str, previous: list[dict] | None = None) -> list[dict]:
    members = constituents(universe)
    symbols = [m["symbol"] for m in members]
    closes = market_data.get_closes(symbols, adjusted=False)
    adjusted = market_data.get_closes(symbols)
    funds = market_data.get_fundamentals(symbols)
    # Si Yahoo no devuelve fundamentales de un valor, se conservan los del escaneo anterior
    prev = {r["symbol"]: r for r in previous or []}
    currency = UNIVERSES[universe]["currency"]
    rows = []
    for m in members:
        sym = m["symbol"]
        series = closes[sym].dropna().astype(float) if sym in closes else None
        adj = adjusted[sym].dropna().astype(float) if sym in adjusted else None
        prices = compute_price_metrics(series, adj) if series is not None else {}
        f = funds[sym]
        if all(f[k] is None for k in FUNDAMENTAL_KEYS) and sym in prev:
            f = {k: prev[sym].get(k) for k in FUNDAMENTAL_KEYS}
        spark_3m = spark(series) if series is not None else None
        rows.append({**m, "currency": currency, **prices, **f, "spark_3m": spark_3m, "ok": bool(prices)})
    return rows


def _run(universe: str):
    close_old_connections()
    try:
        previous = UniverseScan.objects.get(pk=universe).rows
        rows = scan_rows(universe, previous)
        UniverseScan.objects.filter(pk=universe).update(status="idle", rows=rows, updated_at=timezone.now(), error="")
    except Exception as e:
        UniverseScan.objects.filter(pk=universe).update(status="error", error=str(e)[:500])
    finally:
        close_old_connections()


def is_running(scan: UniverseScan) -> bool:
    return scan.status == "running" and scan.started_at is not None and timezone.now() - scan.started_at < STUCK_AFTER


def start_scan(universe: str, force: bool = False) -> UniverseScan:
    """Lanza un escaneo si no hay uno en marcha y (salvo force) los datos están viejos."""
    with transaction.atomic():
        scan, _ = UniverseScan.objects.select_for_update().get_or_create(pk=universe)
        fresh = scan.updated_at is not None and timezone.now() - scan.updated_at < STALE_AFTER
        failed_recently = scan.status == "error" and scan.started_at is not None and timezone.now() - scan.started_at < RETRY_AFTER_ERROR
        if is_running(scan) or (not force and (fresh or failed_recently)):
            return scan
        scan.status = "running"
        scan.started_at = timezone.now()
        scan.save(update_fields=["status", "started_at"])
    threading.Thread(target=_run, args=(universe,), daemon=True).start()
    return scan
