import math
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import pandas as pd
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import funds as funds_calc
from . import market_data
from .models import Fund
from .responses import error as _bad

TER_MAX = 10


def _parse_ter(value):
    """TER en % entre 0 y 10 como Decimal de 3 decimales; ValueError si no vale."""
    if isinstance(value, bool):
        raise ValueError
    number = float(value)
    if not math.isfinite(number) or number < 0 or number > TER_MAX:
        raise ValueError
    return Decimal(str(round(number, 3)))


def _yahoo_ter(symbol: str):
    try:
        value = float(market_data.get_info(symbol).get("netExpenseRatio"))
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def _serialize(funds: list[Fund], closes: pd.DataFrame) -> list[dict]:
    needs_yahoo = [f.symbol for f in funds if f.ter is None]
    with ThreadPoolExecutor(max_workers=4) as pool:
        yahoo = dict(zip(needs_yahoo, pool.map(_yahoo_ter, needs_yahoo)))
    rows = []
    for f in funds:
        if f.ter is not None:
            ter, source = float(f.ter), "manual"
        elif yahoo.get(f.symbol) is not None:
            ter, source = yahoo[f.symbol], "yahoo"
        else:
            ter, source = None, None
        series = closes[f.symbol] if f.symbol in closes else pd.Series(dtype=float)
        rows.append(
            {
                "id": f.id,
                "symbol": f.symbol,
                "isin": f.isin,
                "name": f.name,
                "group": f.group,
                "currency": f.currency,
                "ter": ter,
                "ter_source": source,
                **funds_calc.fund_metrics(series),
            }
        )
    return rows


def all_closes(items: list[Fund]) -> pd.DataFrame:
    """Una sola descarga con los símbolos de todos los fondos (misma clave de caché que la lista)."""
    return market_data.get_closes([f.symbol for f in items], period="max") if items else pd.DataFrame()


def _one(fund: Fund) -> dict:
    return _serialize([fund], all_closes(list(Fund.objects.all())))[0]


@api_view(["GET", "POST"])
def funds(request):
    if request.method == "GET":
        items = list(Fund.objects.all())
        return Response(_serialize(items, all_closes(items)))

    symbol = str(request.data.get("symbol") or "").strip().upper()
    group = str(request.data.get("group") or "").strip()
    if not symbol:
        return _bad("Falta el símbolo.")
    if not group:
        return _bad("Falta el grupo.")
    ter = None
    if request.data.get("ter") is not None:
        try:
            ter = _parse_ter(request.data["ter"])
        except (TypeError, ValueError):
            return _bad(f"El TER debe ser un número entre 0 y {TER_MAX}.")
    if Fund.objects.filter(symbol=symbol).exists():
        return _bad(f"{symbol} ya está en la lista.", status.HTTP_409_CONFLICT)
    data = market_data.lookup(symbol)
    if data is None:
        return _bad(f"Yahoo no encuentra «{symbol}».")
    isin = str(request.data.get("isin") or "").strip().upper().replace(" ", "")[:12]
    fund = Fund.objects.create(
        symbol=symbol, isin=isin, name=data["name"], group=group, ter=ter, currency=data.get("currency", "")
    )
    return Response(_one(fund), status=status.HTTP_201_CREATED)


@api_view(["GET"])
def funds_search(request):
    q = request.query_params.get("q", "").strip()
    if not q:
        return _bad("Falta el texto a buscar.")
    candidates = funds_calc.search_candidates(q)
    if not candidates:
        return _bad(f"Yahoo no encuentra ningún fondo con «{q}».", status.HTTP_404_NOT_FOUND)
    return Response({"candidates": candidates})


@api_view(["PATCH", "DELETE"])
def fund_detail(request, pk):
    fund = Fund.objects.filter(pk=pk).first()
    if fund is None:
        return Response(status=status.HTTP_404_NOT_FOUND)
    if request.method == "DELETE":
        fund.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    if "group" in request.data:
        group = str(request.data.get("group") or "").strip()
        if not group:
            return _bad("Falta el grupo.")
        fund.group = group
    if "ter" in request.data:
        if request.data["ter"] is None:
            fund.ter = None
        else:
            try:
                fund.ter = _parse_ter(request.data["ter"])
            except (TypeError, ValueError):
                return _bad(f"El TER debe ser un número entre 0 y {TER_MAX}.")
    fund.save()
    return Response(_one(fund))
