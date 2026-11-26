from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from types import SimpleNamespace

from django.db import IntegrityError, transaction
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

import pandas as pd

from . import classification, classification_store, market_data, metrics, portfolio
from . import portfolio_breakdown as portfolio_breakdown_mod
from .models import Dividend, Movement, Position, Valuation
from .responses import error as _error

CENT = Decimal("0.01")
UNITS_QUANTUM = Decimal("1E-8")
HISTORY = "max"  # todo el histórico: una compra antigua necesita su cierre y su cambio reales


class ApiError(Exception):
    def __init__(self, message, code=status.HTTP_400_BAD_REQUEST):
        self.message = message
        self.code = code


def _today() -> date:
    return date.today()


def _fx_symbol(currency: str) -> str | None:
    """Símbolo `EUR<moneda principal>=X` de Yahoo, o None si la moneda es el euro."""
    major = market_data.major_currency(currency)[0]
    return None if major in ("", "EUR") else f"EUR{major}=X"


def _fx_series(df, currency: str) -> pd.Series | None:
    """Cierres de `EUR<moneda>=X` (unidades de moneda por 1 €) dentro de una descarga, o None."""
    symbol = _fx_symbol(currency)
    if symbol is None or df is None or df.empty or symbol not in df.columns:
        return None
    serie = df[symbol].dropna()
    return None if serie.empty else serie * market_data.major_currency(currency)[1]


def fx_rate_on(currency: str, day: date) -> Decimal:
    """Unidades de `currency` por 1 €, con el último cierre en o antes de `day`."""
    symbol = _fx_symbol(currency)
    if symbol is None:
        return Decimal(1)
    try:
        df = market_data.get_closes([symbol], period=HISTORY, adjusted=False)
    except Exception:
        df = None
    serie = _fx_series(df, currency)
    if serie is None:
        raise ApiError(f"No se pudo obtener el cambio EUR/{currency} de Yahoo Finance.")
    serie = serie[serie.index.date <= day]
    if serie.empty:
        raise ApiError(f"Yahoo Finance no tiene el cambio EUR/{currency} para el {day.isoformat()}.")
    return Decimal(str(round(float(serie.iloc[-1]), 6)))


def _adjusted_units(units, splits: pd.Series | None, day: date) -> Decimal | None:
    """Participaciones de un movimiento en unidades de hoy (8 decimales); None si no llevan."""
    if units is None:
        return None
    factor = Decimal(str(portfolio.split_factor(splits, day)))
    return (Decimal(units) * factor).quantize(UNITS_QUANTUM)


def _validation_splits(position) -> pd.Series | None:
    """Splits para validar un movimiento (antes de abrir la transacción); 503 si Yahoo no responde."""
    if position.source != "YAHOO":
        return None
    splits = market_data.get_splits(position.symbol)
    if splits is None:
        raise ApiError(
            "Yahoo Finance no responde; no se pudieron comprobar los splits. Prueba más tarde.",
            status.HTTP_503_SERVICE_UNAVAILABLE,
        )
    return splits


def units_ok(position, change, splits: pd.Series) -> bool:
    """Recalcula las participaciones vivas en orden de fecha con el cambio aplicado.

    `change` es `(id_existente | None, movimiento_nuevo | None)`: el movimiento con ese id se
    sustituye por el nuevo (edición), se quita (borrado, nuevo `None`) o se añade (id `None`).
    """
    movements = [m for m in position.movements.all() if m.id != change[0]]
    if change[1] is not None:
        movements.append(change[1])
    adjusted = [
        SimpleNamespace(id=m.id, date=m.date, type=m.type, units=_adjusted_units(m.units, splits, m.date))
        for m in movements
    ]
    return portfolio.units_never_negative(adjusted)


# ---------- serialización ----------

def _num(value, places=2):
    return None if value is None else round(float(value), places)


def _splits(p: Position) -> pd.Series | None:
    """Splits de una posición de Yahoo con movimientos (None si Yahoo falla); vacío en cualquier otro caso."""
    if p.source != "YAHOO" or not p.movements.all():
        return pd.Series(dtype=float)
    return market_data.get_splits(p.symbol)


def _position_data(p: Position, splits: pd.Series | None = None) -> portfolio.PositionData:
    """Datos de cálculo; con `splits`, las participaciones de cada movimiento van en unidades de hoy."""
    def units(m):
        if m.units is None:
            return None
        return float(_adjusted_units(m.units, splits, m.date))

    return portfolio.PositionData(
        id=p.id, source=p.source,
        movements=[
            portfolio.MovementData(m.date, m.type, units(m), float(m.amount_eur))
            for m in p.movements.all()
        ],
        valuations=[(v.date, float(v.value_eur)) for v in p.valuations.all()],
        dividends=[(d.date, float(d.amount_eur)) for d in p.dividends.all()],
    )


def _symbols(p: Position) -> list[str]:
    """Símbolos de Yahoo que necesita una posición para valorarse (precio y cambio)."""
    if p.source != "YAHOO" or not p.movements.all():
        return []
    out = [p.symbol]
    fx = _fx_symbol(p.currency)
    if fx is not None:
        out.append(fx)
    return out


def _download(symbols: list[str], adjusted: bool = True):
    """Una sola descarga de cierres para todos los símbolos; None si Yahoo no responde."""
    if not symbols:
        return None
    try:
        return market_data.get_closes(sorted(set(symbols)), period=HISTORY, adjusted=adjusted)
    except Exception:
        return None


def _prices(p: Position, df):
    """(cierres en la moneda del valor, cierres en euros) o None si faltan datos.

    Los cierres de Yahoo ya vienen ajustados por splits (con o sin `auto_adjust`), así que casan
    con participaciones en unidades de hoy.
    """
    try:
        if df is None or df.empty or p.symbol not in df.columns:
            return None
        native = df[p.symbol].dropna()
        if native.empty:
            return None
        eur = native
        if _fx_symbol(p.currency) is not None:
            fx = _fx_series(df, p.currency)
            if fx is None:
                return None
            fx = fx.reindex(fx.index.union(native.index)).ffill().bfill()
            eur = native / fx.reindex(native.index)
        return native, eur
    except Exception:
        return None


def _first_date(data: portfolio.PositionData) -> date | None:
    return min([m.date for m in data.movements] + [v[0] for v in data.valuations], default=None)


def _first_date_of(p: Position) -> date | None:
    """Primera fecha de una posición, sin convertir sus movimientos (no necesita los splits)."""
    return min([m.date for m in p.movements.all()] + [v.date for v in p.valuations.all()], default=None)


def _calendar(first: date | None, today: date) -> pd.DatetimeIndex:
    """Días hábiles desde `first` hasta hoy; hoy siempre está, aunque sea fin de semana."""
    if first is None:
        return pd.DatetimeIndex([])
    days = pd.bdate_range(first, today)
    if len(days) == 0 or days[-1].date() < today:
        days = days.append(pd.DatetimeIndex([pd.Timestamp(today)]))
    return days


def _is_closed(p: Position, data: portfolio.PositionData, splits: pd.Series | None) -> bool:
    """Posición cerrada: de Yahoo, sin participaciones vivas (solo si Yahoo dio los splits); a mano,
    con el último valor apuntado en 0 y sin movimientos posteriores. Una posición nueva no está cerrada."""
    if p.source == "YAHOO":
        return bool(data.movements) and splits is not None and abs(portfolio.live_units(data.movements)) < 1e-9
    if not data.valuations:
        return False
    last_date, last_value = max(data.valuations, key=lambda v: v[0])
    return last_value == 0 and not any(m.date > last_date for m in data.movements)


def _build(p: Position, today: date, dates=None, closes=None):
    """Calcula una posición. Devuelve (fila, serie | None, cierres nativos | None).

    `closes` es una descarga ya hecha (la de toda la cartera); sin ella se descarga la de la posición.
    """
    splits = _splits(p)
    data = _position_data(p, splits)
    first = _first_date(data)
    if dates is None:
        dates = _calendar(first, today)
    prices = None
    price_ok = True
    if p.source == "YAHOO" and data.movements:
        if splits is not None:
            prices = _prices(p, closes if closes is not None else _download(_symbols(p), adjusted=False))
        price_ok = prices is not None
    row = {
        "id": p.id, "name": p.name, "kind": p.kind, "source": p.source,
        "symbol": p.symbol, "currency": p.currency, "closed": _is_closed(p, data, splits),
        "last_valuation_date": max((v[0] for v in data.valuations), default=None),
        "first_date": first.isoformat() if first else None,
    }
    if row["last_valuation_date"] is not None:
        row["last_valuation_date"] = row["last_valuation_date"].isoformat()
    if not price_ok:
        row.update({
            "value": None, "invested": _num(portfolio.net_invested(data.movements)),
            "contributed": _num(portfolio.contributed(data.movements)),
            "gain": None, "gain_pct": None, "annualized_return": None, "price_ok": False,
            "dividends_total": _num(portfolio.dividends_total(data.dividends)),
        })
        return row, None, None
    series = portfolio.position_series(data, dates, prices[1] if prices else None)
    row.update(portfolio.figures(data, series, today))
    row["price_ok"] = True
    return row, series, prices[0] if prices else None


def _position_json(p: Position) -> dict:
    return _build(p, _today())[0]


def _movement_json(m: Movement) -> dict:
    return {
        "id": m.id, "date": m.date.isoformat(), "type": m.type,
        "units": _num(m.units, 6), "price": _num(m.price, 6), "fx_rate": _num(m.fx_rate, 6),
        "amount_eur": _num(m.amount_eur), "amount_real": m.amount_real or m.position.source == "MANUAL",
        "pe": _num(m.pe),
    }


def _valuation_json(v: Valuation) -> dict:
    return {"id": v.id, "date": v.date.isoformat(), "value_eur": _num(v.value_eur)}


def dividend_json(d: Dividend) -> dict:
    return {"id": d.id, "date": d.date.isoformat(), "amount_eur": _num(d.amount_eur)}


# ---------- parseo ----------

def _decimal(data, field, label, required=True, positive=True):
    raw = data.get(field)
    if raw in (None, ""):
        if required:
            raise ApiError(f"Falta {label}.")
        return None
    try:
        value = Decimal(str(raw))
    except InvalidOperation:
        raise ApiError(f"{label[0].upper()}{label[1:]} no es un número válido.")
    if not value.is_finite() or (positive and value <= 0):
        raise ApiError(f"{label[0].upper()}{label[1:]} debe ser mayor que cero.")
    return value


def _date(data, field="date"):
    raw = data.get(field)
    if not raw:
        raise ApiError("Falta la fecha.")
    try:
        day = date.fromisoformat(str(raw))
    except ValueError:
        raise ApiError("La fecha no es válida (usa AAAA-MM-DD).")
    if day > _today():
        raise ApiError("La fecha no puede ser futura.")
    return day


def _api(view):
    """Convierte ApiError en respuesta {"error": ...}."""

    def wrapper(request, *args, **kwargs):
        try:
            return view(request, *args, **kwargs)
        except ApiError as e:
            return _error(e.message, e.code)

    wrapper.__name__ = view.__name__
    return wrapper


def _get_or_404(model, pk, label):
    try:
        return model.objects.get(pk=pk)
    except model.DoesNotExist:
        raise ApiError(f"{label} no existe.", status.HTTP_404_NOT_FOUND)


# ---------- posiciones ----------

@api_view(["POST"])
@_api
def positions(request):
    data = request.data
    kind = data.get("kind", "EQUITY")
    source = data.get("source", "YAHOO")
    if kind not in ("EQUITY", "FUND"):
        raise ApiError("El tipo debe ser EQUITY o FUND.")
    if source not in ("YAHOO", "MANUAL"):
        raise ApiError("La fuente debe ser YAHOO o MANUAL.")
    name = str(data.get("name") or "").strip()
    if source == "MANUAL":
        if not name:
            raise ApiError("Falta el nombre.")
        p = Position.objects.create(name=name, kind=kind, source=source, symbol="", currency="EUR")
    else:
        symbol = str(data.get("symbol") or "").strip().upper()
        if not symbol:
            raise ApiError("Falta el símbolo.")
        info = market_data.lookup(symbol)
        if info is None:
            raise ApiError(
                f"Yahoo Finance no encuentra {symbol}. Si no cotiza en Yahoo, dala de alta con la fuente «A mano».",
                status.HTTP_404_NOT_FOUND)
        currency = info.get("currency")
        if not currency:
            raise ApiError(f"No se pudo saber la moneda de {symbol}; inténtalo más tarde.")
        p = Position.objects.create(name=name or info["name"], kind=kind, source=source, symbol=symbol, currency=currency)
    return Response(_position_json(p), status=status.HTTP_201_CREATED)


@api_view(["GET", "PATCH", "DELETE"])
@_api
def position_detail(request, pk):
    p = _get_or_404(Position, pk, "La posición")
    if request.method == "GET":
        return Response(_detail_json(p))
    if request.method == "DELETE":
        p.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    name = request.data.get("name")
    if name is not None:
        name = str(name).strip()
        if not name:
            raise ApiError("El nombre no puede estar vacío.")
        p.name = name
        p.save(update_fields=["name"])
    return Response(_position_json(p))


# ---------- lecturas ----------

def _dates_json(dates):
    return [d.date().isoformat() for d in dates]


def _detail_json(p: Position) -> dict:
    today = _today()
    row, series, native = _build(p, today)
    body = dict(row)
    body["movements"] = [_movement_json(m) for m in p.movements.all()]
    body["valuations"] = [_valuation_json(v) for v in p.valuations.all()]
    body["dividends"] = [dividend_json(d) for d in p.dividends.all()]
    if series is None:
        body["series"] = {"dates": [], "value": [], "invested": []}
    else:
        body["series"] = {
            "dates": _dates_json(series.index),
            "value": [_num(v) for v in series["value"]],
            "invested": [_num(v) for v in series["invested"]],
        }
    pe = drawdown = None
    if p.source == "YAHOO":
        pe = _num(market_data.today_pe([p.symbol]).get(p.symbol))
        if native is not None:
            drawdown = _num(metrics.compute_price_metrics(native).get("from_52w_high"), 4)
    body["pe"] = pe
    body["from_52w_high"] = drawdown
    return body


def _portfolio_rows():
    """Filas de todas las posiciones. Devuelve (calendario, filas, series por id de posición)."""
    today = _today()
    plist = list(Position.objects.prefetch_related("movements", "valuations", "dividends"))
    firsts = [d for p in plist for d in (_first_date_of(p),) if d is not None]
    dates = _calendar(min(firsts, default=None), today)
    closes = _download([sym for p in plist for sym in _symbols(p)], adjusted=False)
    rows, series_by_id = [], {}
    for p in plist:
        row, series, _ = _build(p, today, dates, closes)
        rows.append(row)
        if series is not None:
            series_by_id[p.id] = series
    return dates, rows, series_by_id


@api_view(["GET"])
@_api
def portfolio_breakdown(request):
    _, rows, _ = _portfolio_rows()
    rows = [r for r in rows if not r["closed"]]  # las cerradas no reparten nada
    keys = list(dict.fromkeys(portfolio_breakdown_mod.class_key(r) for r in rows))
    classification_store.ensure(keys)
    stored = classification_store.get_map(keys)
    classes = {}
    for key, c in stored.items():
        classes[key] = {
            "kind": c.kind,
            "asset_class": classification.asset_class(c.kind, c.manual_asset_class, c.yahoo_asset_classes),
            "sector_key": c.sector_key, "industry_key": c.industry_key, "industry": c.industry,
            "split": classification.sector_split(c.kind, c.sector_key, c.manual_sectors, c.yahoo_sectors),
        }
    body = portfolio_breakdown_mod.build(rows, classes)
    body["pending"] = classification_store.is_pending(keys)
    return Response(body)


@api_view(["GET"])
@_api
def portfolio_summary(request):
    dates, rows, series_by_id = _portfolio_rows()
    ok = [r for r in rows if r["price_ok"]]
    value = sum(r["value"] for r in ok)
    invested = sum(r["invested"] for r in ok)
    contributed = sum(r["contributed"] for r in ok)
    # La ganancia no cuenta las filas sin ganancia (a mano con valor y sin aportado)
    with_gain = [r for r in ok if r["gain"] is not None]
    gain = sum(r["gain"] for r in with_gain)
    gain_base = sum(r["contributed"] for r in with_gain)
    dividends = sum(r["dividends_total"] for r in with_gain)
    zeros = pd.Series(0.0, index=dates)
    total_value = sum((s["value"] for s in series_by_id.values()), zeros)
    total_invested = sum((s["invested"] for s in series_by_id.values()), zeros)
    return Response({
        "totals": {
            "value": _num(value), "invested": _num(invested), "contributed": _num(contributed),
            "gain": _num(gain), "gain_pct": _num(gain / gain_base, 4) if gain_base else None,
            "dividends": _num(dividends), "complete": len(ok) == len(rows),
        },
        "positions": rows,
        "series": {
            "dates": _dates_json(dates),
            "value": [_num(v) for v in total_value],
            "invested": [_num(v) for v in total_invested],
            "positions": {str(i): [_num(v) for v in s["value"]] for i, s in series_by_id.items()},
        },
    })


# ---------- movimientos ----------

def _build_movement(position, data, base=None):
    """Movimiento (sin guardar) a partir del cuerpo; `base` es el existente al editar."""
    merged = {}
    if base is not None:
        merged = {
            "date": base.date.isoformat(), "type": base.type, "units": base.units,
            "price": base.price, "amount_eur": base.amount_eur,
        }
    merged.update(data)
    mtype = merged.get("type")
    if mtype not in ("BUY", "SELL"):
        raise ApiError("El tipo debe ser BUY o SELL.")
    day = _date(merged)
    m = base if base is not None else Movement(position=position)
    date_changed = base is None or base.date != day
    m.date, m.type = day, mtype
    if position.source == "MANUAL":
        if data.get("units") not in (None, "") or data.get("price") not in (None, ""):
            raise ApiError("Una posición a mano no lleva participaciones ni precio.")
        m.units = m.price = m.fx_rate = m.pe = None
        m.amount_eur = _decimal(merged, "amount_eur", "el importe").quantize(CENT)
        m.amount_real = True
    else:
        m.units = _decimal(merged, "units", "las participaciones")
        m.price = _decimal(merged, "price", "el precio")
        if date_changed or base.fx_rate is None:
            m.fx_rate = fx_rate_on(position.currency, day)
        if data.get("amount_eur") not in (None, ""):
            m.amount_eur = _decimal(data, "amount_eur", "el importe").quantize(CENT)
            m.amount_real = True
        elif base is not None and base.amount_real and "amount_eur" not in data:
            m.amount_eur = base.amount_eur
        else:
            m.amount_eur = (m.units * m.price / m.fx_rate).quantize(CENT)
            m.amount_real = False
        if date_changed:
            m.pe = None
            m.pe_pending = True  # el PER se busca al guardar, ya validadas las participaciones
    return m


def _entry_pe(symbol, day):
    """PER actual si el movimiento es de los últimos 7 días; nunca bloquea el guardado."""
    today = _today()
    if not (today - timedelta(days=7) <= day <= today):
        return None
    pe = market_data.today_pe([symbol]).get(symbol)
    return None if pe is None else Decimal(str(pe)).quantize(CENT)


def _save_movement(position, m, existing_id, splits):
    if position.source == "YAHOO" and not units_ok(position, (existing_id, m), splits):
        raise ApiError("La venta supera las participaciones que tienes en esa fecha.")
    if getattr(m, "pe_pending", False):
        m.pe = _entry_pe(position.symbol, m.date)
    m.save()


@api_view(["POST"])
@_api
def position_movements(request, pk):
    p = _get_or_404(Position, pk, "La posición")
    m = _build_movement(p, request.data)
    splits = _validation_splits(p)
    with transaction.atomic():
        _save_movement(p, m, None, splits)
    return Response(_movement_json(m), status=status.HTTP_201_CREATED)


@api_view(["PATCH", "DELETE"])
@_api
def movement_detail(request, pk):
    m = _get_or_404(Movement, pk, "El movimiento")
    p = m.position
    if request.method == "DELETE":
        if p.source == "YAHOO" and not units_ok(p, (m.id, None), _validation_splits(p)):
            raise ApiError("No se puede borrar: una venta posterior se quedaría sin participaciones.")
        m.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    # Si la validación falla no se guarda nada: `m` solo cambia en memoria hasta `_save_movement`.
    m = _build_movement(p, request.data, base=m)
    splits = _validation_splits(p)
    with transaction.atomic():
        _save_movement(p, m, m.id, splits)
    return Response(_movement_json(m))


# ---------- valoraciones ----------

@api_view(["POST"])
@_api
def position_valuations(request, pk):
    p = _get_or_404(Position, pk, "La posición")
    if p.source != "MANUAL":
        raise ApiError("Solo las posiciones a mano llevan valoraciones.")
    day = _date(request.data)
    value = _decimal(request.data, "value_eur", "el valor", positive=False)
    if value < 0:
        raise ApiError("El valor no puede ser negativo.")
    try:
        with transaction.atomic():
            v = Valuation.objects.create(position=p, date=day, value_eur=value.quantize(CENT))
    except IntegrityError:
        raise ApiError("Ya hay una valoración en esa fecha.")
    return Response(_valuation_json(v), status=status.HTTP_201_CREATED)


@api_view(["PATCH", "DELETE"])
@_api
def valuation_detail(request, pk):
    v = _get_or_404(Valuation, pk, "La valoración")
    if request.method == "DELETE":
        v.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    if "date" in request.data:
        v.date = _date(request.data)
    if "value_eur" in request.data:
        value = _decimal(request.data, "value_eur", "el valor", positive=False)
        if value < 0:
            raise ApiError("El valor no puede ser negativo.")
        v.value_eur = value.quantize(CENT)
    try:
        with transaction.atomic():
            v.save()
    except IntegrityError:
        raise ApiError("Ya hay una valoración en esa fecha.")
    return Response(_valuation_json(v))
