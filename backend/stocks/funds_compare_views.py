import pandas as pd
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .funds_compare import RANGES, align
from .funds_views import all_closes
from .models import Fund
from .responses import error as _bad

MAX_COMPARED = 6  # tantos colores de serie hay (--series-1 … --series-6)


@api_view(["GET"])
def funds_compare(request):
    range_key = request.query_params.get("range", "3a")
    if range_key not in RANGES:
        return _bad("Periodo no válido.")
    try:
        ids = [int(p) for p in request.query_params.get("ids", "").split(",") if p.strip()]
    except ValueError:
        return _bad("Los ids deben ser números enteros.")
    if len(ids) != len(set(ids)) or len(ids) < 2:
        return _bad("Elige al menos dos fondos distintos.")
    if len(ids) > MAX_COMPARED:
        return _bad(f"Puedes comparar hasta {MAX_COMPARED} fondos.")
    by_id = Fund.objects.in_bulk(ids)
    if len(by_id) != len(ids):
        return _bad("Algún fondo no existe.", status.HTTP_404_NOT_FOUND)
    funds = [by_id[i] for i in ids]

    frame = all_closes(list(Fund.objects.all()))
    closes = {f.id: frame[f.symbol].dropna() if f.symbol in frame else pd.Series(dtype=float) for f in funds}
    for f in funds:
        if closes[f.id].empty:
            return _bad(f"Yahoo no ha dado precios de {f.name}.", status.HTTP_502_BAD_GATEWAY)
    result = align(closes, RANGES[range_key])
    if result is None:
        return _bad("Estos fondos no tienen fechas en común.", status.HTTP_422_UNPROCESSABLE_ENTITY)

    clipped = by_id.get(result["clipped_by_id"])
    return Response(
        {
            "range": range_key,
            "start": result["start"],
            "end": result["end"],
            "clipped_by": clipped.name if clipped else None,
            "mixed_currencies": len({f.currency for f in funds}) > 1,
            "dates": result["dates"],
            "series": [
                {"id": f.id, "name": f.name, "currency": f.currency, "values": result["values"][f.id]}
                for f in funds
            ],
            "totals": [{"id": f.id, "total_return": result["totals"][f.id]} for f in funds],
        }
    )
