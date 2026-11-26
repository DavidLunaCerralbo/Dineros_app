from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import classification, universes
from . import classification_store as store
from .group_names import group_name
from .models import Classification


def _bad(reason):
    return Response({"error": reason}, status=status.HTTP_400_BAD_REQUEST)


@api_view(["GET", "PATCH"])
def classification_detail(request, symbol):
    key = symbol.lower() if symbol.lower().startswith(store.POSITION_PREFIX) else symbol.upper()
    if request.method == "PATCH":
        data = request.data
        if not hasattr(data, "get") or not ("asset_class" in data or "sectors" in data):
            return _bad("Falta asset_class o sectors.")
        if "asset_class" in data and data["asset_class"] not in ("EQUITY", "FIXED", None):
            return _bad("El tipo debe ser EQUITY, FIXED o null.")
        if "sectors" in data and data["sectors"] is not None:
            reason = classification.validate_manual_sectors(data["sectors"])
            if reason:
                return _bad(reason)
        c, _ = Classification.objects.get_or_create(
            key=key, defaults={"kind": "FUND" if key.startswith(store.POSITION_PREFIX) else ""}
        )
        if "asset_class" in data:
            c.manual_asset_class = data["asset_class"] or ""
        if "sectors" in data:
            c.manual_sectors = data["sectors"]
        c.save()
        store.ensure([key])
        return Response(store.to_json(c, key))
    store.ensure([key])
    return Response(store.to_json(store.get_map([key]).get(key), key))


@api_view(["GET"])
def groups(request):
    names = [u for u in request.query_params.get("universes", "").split(",") if u]
    if not names or any(u not in universes.UNIVERSES for u in names):
        return _bad("Universo no válido.")
    symbols = universes.symbols_of(names)
    store.ensure(symbols)
    found = store.get_map(symbols)
    sectors: dict[str, dict] = {}
    unclassified = []
    for s in symbols:
        c = found.get(s)
        if c is None or not c.sector_key:
            unclassified.append(s)
            continue
        sec = sectors.setdefault(c.sector_key, {
            "key": c.sector_key, "name": group_name("sector", c.sector_key, c.sector),
            "name_en": classification.SECTOR_NAMES.get(c.sector_key) or c.sector or c.sector_key,
            "count": 0, "symbols": [], "industries": {},
        })
        sec["count"] += 1
        sec["symbols"].append(s)
        if c.industry_key:
            ind = sec["industries"].setdefault(c.industry_key, {
                "key": c.industry_key, "name": group_name("industry", c.industry_key, c.industry),
                "name_en": c.industry or c.industry_key, "count": 0, "symbols": [],
            })
            ind["count"] += 1
            ind["symbols"].append(s)
    out = []
    for sec in sorted(sectors.values(), key=lambda x: x["name"]):
        sec["industries"] = sorted(sec["industries"].values(), key=lambda x: x["name"])
        out.append(sec)
    return Response({"sectors": out, "unclassified": unclassified, "pending": store.is_pending(symbols)})
