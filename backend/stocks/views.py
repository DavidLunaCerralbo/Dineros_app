from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import classification_store, compare_runner, compare_views, market_data, scanner, symbol_search
from .group_names import group_name
from .models import WatchlistItem
from .opportunities import find_opportunities
from .serializers import WatchlistItemSerializer
from .universes import UNIVERSES, constituents


@api_view(["GET", "POST"])
def watchlist(request):
    if request.method == "GET":
        return Response(WatchlistItemSerializer(WatchlistItem.objects.all(), many=True).data)

    symbol = str(request.data.get("symbol", "")).strip().upper()
    if not symbol:
        return Response({"error": "Falta el símbolo."}, status=status.HTTP_400_BAD_REQUEST)
    if WatchlistItem.objects.filter(symbol=symbol).exists():
        return Response({"error": f"{symbol} ya está en la lista."}, status=status.HTTP_409_CONFLICT)
    data = market_data.lookup(symbol)
    if data is None:
        return Response({"error": f"Yahoo Finance no encuentra {symbol}."}, status=status.HTTP_404_NOT_FOUND)
    item = WatchlistItem.objects.create(**data)
    return Response(WatchlistItemSerializer(item).data, status=status.HTTP_201_CREATED)


@api_view(["DELETE"])
def watchlist_item(request, symbol):
    deleted, _ = WatchlistItem.objects.filter(symbol=symbol.upper()).delete()
    if not deleted:
        return Response(status=status.HTTP_404_NOT_FOUND)
    return Response(status=status.HTTP_204_NO_CONTENT)


def _watchlist_rows():
    items = list(WatchlistItem.objects.all())
    rows = market_data.watchlist_metrics([i.symbol for i in items])
    meta = {i.symbol: WatchlistItemSerializer(i).data for i in items}
    return [{**meta[r["symbol"]], **r} for r in rows]


@api_view(["GET"])
def symbols_search(request):
    q = request.query_params.get("q", "")
    return Response({"query": q, "results": symbol_search.search(q)})


@api_view(["GET"])
def metrics(request):
    return Response(_watchlist_rows())


def _threshold(request, name, default):
    """Umbral numérico de la query; vacío desactiva el criterio."""
    raw = request.query_params.get(name)
    if raw is None:
        return default
    if raw == "":
        return None
    return float(raw)


@api_view(["GET"])
def opportunities(request):
    try:
        min_drop = _threshold(request, "min_drop", 0.15)
        max_pe = _threshold(request, "max_pe", 15.0)
    except ValueError:
        return Response({"error": "Los umbrales deben ser números."}, status=status.HTTP_400_BAD_REQUEST)
    universe = request.query_params.get("universe", "watchlist")
    if universe == "watchlist":
        return Response({
            "universe": universe,
            "min_drop": min_drop,
            "max_pe": max_pe,
            "results": find_opportunities(_watchlist_rows(), min_drop, max_pe),
        })
    if universe not in UNIVERSES:
        return Response({"error": "Universo no válido."}, status=status.HTTP_400_BAD_REQUEST)

    # Si no hay datos o son viejos, lanza el escaneo y devuelve lo último que haya
    scan = scanner.start_scan(universe)
    results = find_opportunities(scan.rows, min_drop, max_pe)
    # El sector sale de la clasificación de Yahoo, no de constituents.json
    symbols = [m["symbol"] for m in constituents(universe)]
    classification_store.ensure(symbols)
    found = classification_store.get_map([r["symbol"] for r in results])
    results = [{**r, "sector": _sector_name(found[r["symbol"]]) if r["symbol"] in found else None} for r in results]
    return Response({
        "universe": universe,
        "min_drop": min_drop,
        "max_pe": max_pe,
        "scan": _scan_status(scan),
        "results": results,
    })


def _scan_status(scan):
    return {
        "running": scanner.is_running(scan),
        "updated_at": scan.updated_at,
        "error": scan.error if scan.status == "error" else "",
        "count": len(scan.rows),
    }


@api_view(["POST"])
def refresh_universe(request, universe):
    if universe not in UNIVERSES:
        return Response({"error": "Universo no válido."}, status=status.HTTP_400_BAD_REQUEST)
    return Response(_scan_status(scanner.start_scan(universe, force=True)), status=status.HTTP_202_ACCEPTED)


def _member_name(symbol):
    """Nombre del valor si está en algún índice escaneado, para los que no están en la lista."""
    for universe in UNIVERSES:
        for m in constituents(universe):
            if m["symbol"] == symbol:
                return m["name"]
    return symbol


# Meses de cada rango diario; 1d y 1s son intradía (market_data.INTRADAY)
RANGES = {"1d": None, "1s": None, "1m": 1, "6m": 6, "1a": 12, "2a": 24, "5a": 60, "10a": 120}


def _sector_name(c) -> str | None:
    return group_name("sector", c.sector_key, c.sector) if c.sector_key else (c.sector or None)


# Tipo de grupo -> (rótulo, campo de la clave, campo del nombre, palabra del error)
GROUP_LABELS = {
    "sector": ("Sector", "sector_key", "sector", "sector"),
    "industry": ("Industria", "industry_key", "industry", "industria"),
}


def _group_peers(symbol, own_class, group_kind, universe):
    """Las demás empresas del universo elegido con el mismo sector o industria que la acción."""
    usyms = compare_views._universe_symbols(universe)
    cmap = classification_store.get_map(usyms)
    key = getattr(own_class, GROUP_LABELS[group_kind][1])
    return [s for s in compare_views._members(group_kind, key, usyms, cmap) if s != symbol]


@api_view(["GET"])
def history(request, symbol):
    symbol = symbol.upper()
    item, region, currency = market_data.resolve_symbol(symbol)
    rng = request.query_params.get("range", "1a")
    if rng not in RANGES:
        return Response({"error": f"Rango no válido. Usa uno de: {', '.join(RANGES)}."}, status=status.HTTP_400_BAD_REQUEST)
    benchmark = request.query_params.get("benchmark") or market_data.DEFAULT_BENCHMARK.get(region, "^GSPC")
    group_kind = benchmark.removeprefix("group:") if benchmark.startswith("group:") else None
    if group_kind is None and benchmark not in market_data.BENCHMARKS:
        return Response({"error": "Índice de referencia no válido."}, status=status.HTTP_400_BAD_REQUEST)
    if group_kind is not None and group_kind not in GROUP_LABELS:
        return Response({"error": "Grupo de referencia no válido."}, status=status.HTTP_400_BAD_REQUEST)
    if group_kind is not None and rng in market_data.INTRADAY:
        return Response({"error": "Los rangos de un día y una semana no se comparan con un grupo."},
                        status=status.HTTP_400_BAD_REQUEST)
    default_peers = "ibex35" if symbol.endswith(".MC") else "sp500"
    peers_param = request.query_params.get("peers") or default_peers
    if peers_param not in compare_views.UNIVERSE_CHOICES:
        return Response({"error": "Índice de pares no válido."}, status=status.HTTP_400_BAD_REQUEST)

    classification_store.ensure([symbol])
    own_class = classification_store.get_map([symbol]).get(symbol)
    groups = []
    if own_class:
        for kind, (label, field, name_field, _word) in GROUP_LABELS.items():
            if getattr(own_class, field):
                groups.append((kind, f"{label}: {group_name(kind, getattr(own_class, field), getattr(own_class, name_field))}"))
    group_names = {f"group:{k}": n for k, n in groups}

    if group_kind is not None:
        if f"group:{group_kind}" not in group_names:
            return Response({"error": f"Esta acción aún no tiene {GROUP_LABELS[group_kind][3]}."},
                            status=status.HTTP_400_BAD_REQUEST)
        peers = _group_peers(symbol, own_class, group_kind, peers_param)
        # Los pares se leen del almacén; los que falten o estén viejos se bajan en segundo plano
        stale = compare_runner.pending(peers)
        if stale:
            compare_runner.start(stale)
        data = market_data.history(symbol, RANGES[rng], None, peers)
        if data is not None:
            data["summary"]["peers_loading"] = bool(stale)
        bench_info = {"symbol": f"group:{group_kind}", "name": group_names[f"group:{group_kind}"]}
    else:
        if rng in market_data.INTRADAY:
            data = market_data.intraday_history(symbol, rng, benchmark)
        else:
            data = market_data.history(symbol, RANGES[rng], benchmark)
        bench_info = {"symbol": benchmark, "name": market_data.BENCHMARKS[benchmark]}
    if data is None:
        return Response({"error": f"No hay histórico de {symbol}."}, status=status.HTTP_404_NOT_FOUND)
    benchmarks = [{"symbol": k, "name": v} for k, v in market_data.BENCHMARKS.items()]
    if rng not in market_data.INTRADAY:
        benchmarks += [{"symbol": k, "name": n} for k, n in group_names.items()]
    return Response({
        "symbol": symbol,
        "name": item.name if item else _member_name(symbol),
        "currency": currency,
        "range": rng,
        "benchmark": bench_info,
        "benchmarks": benchmarks,
        **data,
    })
