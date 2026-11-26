import json
import logging
from dataclasses import dataclass
from datetime import date

from django.utils import timezone

from stocks import market_data, price_store, range_data, range_model, universes
from stocks.models import WatchlistItem

log = logging.getLogger(__name__)

MAX_MISSING_SHARE = 0.05


@dataclass
class RefreshResult:
    entire: int
    incremental: int
    failed: list[str]


@dataclass
class NightlyResult:
    refresh: RefreshResult
    model_line: str
    warning: str | None
    ok: bool


def symbols() -> list[str]:
    names = list(json.loads(universes.DATA_FILE.read_text()))
    out = [item.symbol for item in WatchlistItem.objects.all()]
    out += list(market_data.BENCHMARKS)
    out += universes.symbols_of(names)
    out += list(range_model.universe_meta()) + list(range_model.REFS)
    return list(dict.fromkeys(out))


def refresh(full: bool = False, now=None) -> RefreshResult:
    now = now or timezone.now()
    syms = symbols()
    # refresh: la descarga corta de todo lo guardado, aunque la web lo haya tocado hace menos de 24 h
    _, missing = price_store.get_series(syms, now=now, full=syms if full else (), refresh=True)
    range_data.vol_indices(refresh=True, now=now)
    late = price_store.stale(syms + [range_data.VVIX_SYMBOL, range_data.VSTOXX_SYMBOL], now)
    failed = list(dict.fromkeys([*missing, *late]))
    stats = price_store.LAST_RUN
    return RefreshResult(entire=stats["entire"], incremental=stats["incremental"], failed=failed)


def _pct(value: float) -> str:
    return f"{value * 100:.1f}".replace(".", ",")


def run(force_train: bool = False, full: bool = False, today: date | None = None) -> NightlyResult:
    today = today or date.today()
    result = refresh(full=full)
    model = range_model.load()
    age = (today - model.trained).days if model else None
    if not (force_train or model is None or age >= range_model.RETRAIN_DAYS):
        line = f"Modelo: del {model.trained.isoformat()} ({age} días); no toca entrenar"
        return NightlyResult(result, line, None, True)

    universe = list(range_model.universe_meta())
    kept = price_store.stored(universe)
    missing = [s for s in universe if s in result.failed or s not in kept]
    if len(missing) > MAX_MISSING_SHARE * len(universe):
        line = f"Modelo: sin entrenar, faltan {len(missing)} de {len(universe)} valores del universo"
        return NightlyResult(result, line, None, False)
    try:
        info = range_model.train()
    except range_model.TrainingBusy:
        return NightlyResult(result, "Modelo: ya se está entrenando en otro proceso", None, False)
    except Exception as exc:
        log.exception("Error al entrenar el modelo de rango")
        return NightlyResult(result, f"Modelo: error {exc}", None, False)
    verdict = "ok" if info["ok"] else "sin calidad suficiente"
    line = (
        f"Modelo: entrenado el {info['trained']} · cobertura 80 % {_pct(info['coverage80'])} % · "
        f"50 % {_pct(info['coverage50'])} % · {verdict}"
    )
    warning = None if info["ok"] else "Calidad insuficiente: la ficha no pintará el abanico."
    return NightlyResult(result, line, warning, True)
