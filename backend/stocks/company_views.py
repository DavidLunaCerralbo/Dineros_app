from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import market_data
from .company import build_company, closed_high_52w
from .models import Position, WatchlistItem
from .portfolio import live_units


@api_view(["GET"])
def company(request, symbol):
    symbol = symbol.upper()
    # La región toca la base: se resuelve aquí, no en un hilo, y sin pedir nada a Yahoo (resolve_symbol pediría
    # la moneda en serie antes del pool)
    item = WatchlistItem.objects.filter(symbol=symbol).first()
    region = item.region if item else market_data.region_for(symbol)
    now = datetime.now(timezone.utc)
    # Info, dividendos y máximo de 52 semanas a la vez: son viajes independientes
    with ThreadPoolExecutor(max_workers=3) as pool:
        info_f = pool.submit(market_data.get_info, symbol)
        divs_f = pool.submit(market_data.get_dividends, symbol)
        high_f = pool.submit(closed_high_52w, symbol, region, now)
        info, dividends = info_f.result(), divs_f.result()
        high = high_f.result()
    # Si Yahoo da la ficha, el símbolo existe; si no (fallo o símbolo raro), se comprueba con el histórico
    if not info.get("quoteType") and market_data.lookup(symbol) is None:
        return Response({"error": f"No se encuentra el símbolo {symbol} en Yahoo Finance."}, status=status.HTTP_404_NOT_FOUND)
    data = build_company(symbol, info, dividends, date.today(), high)
    data["in_watchlist"] = WatchlistItem.objects.filter(symbol=symbol).exists()
    positions = Position.objects.filter(symbol=symbol).prefetch_related("movements")
    data["in_portfolio"] = any(live_units(p.movements.all()) > 0 for p in positions)
    return Response(data)
