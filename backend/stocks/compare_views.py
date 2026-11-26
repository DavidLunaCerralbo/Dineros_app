import numpy as np
import pandas as pd
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import classification_store, compare_runner, group_stats, price_store, universes
from .group_names import group_name
from .market_data import BENCHMARKS
from .models import Classification, Fund
from .responses import error as _bad

MAX_ITEMS = 6  # tantos colores de serie hay (--series-1 … --series-6)
PREFIXES = ("s", "sector", "industry")
UNIVERSE_CHOICES = ("ibex35", "sp500", "both")
NO_DATA = "No hay datos para comparar."
RANK_PREFIX = "rank:"


def _loading(done, total, phase):
    return Response({"loading": {"done": done, "total": total, "phase": phase}}, status=status.HTTP_202_ACCEPTED)


def _parse_item(raw: str):
    """(id normalizado, prefijo, clave) o None si no vale."""
    prefix, sep, value = raw.strip().partition(":")
    value = value.strip()
    if not sep or prefix not in PREFIXES or not value:
        return None
    if prefix == "s":
        value = value.upper()
    return f"{prefix}:{value}", prefix, value


def _universe_symbols(universe: str) -> list[str]:
    names = ["ibex35", "sp500"] if universe == "both" else [universe]
    return universes.symbols_of(names)


def _universe_names() -> dict[str, str]:
    out = {}
    for u in universes.UNIVERSES:
        for m in universes.constituents(u):
            out.setdefault(m["symbol"], m["name"])
    return out


def _classification_wait(keys: list[str]):
    """Lanza la lectura de lo que falte o esté viejo; un 202 solo mientras alguna clave siga sin ninguna
    clasificación guardada (la vieja se usa tal cual y se refresca en segundo plano), si no None."""
    classification_store.ensure(keys)
    wanted = list(dict.fromkeys(keys))
    saved = set(Classification.objects.filter(key__in=wanted).values_list("key", flat=True))
    unsaved = [k for k in wanted if k not in saved]
    left = len(classification_store.pending_keys(unsaved)) if unsaved else 0
    if left:
        return _loading(len(wanted) - left, len(wanted), "classification")
    return None


def _members(prefix: str, key: str, universe_syms: list[str], cmap) -> list[str]:
    attr = "sector_key" if prefix == "sector" else "industry_key"
    return [s for s in universe_syms if s in cmap and getattr(cmap[s], attr) == key]


def _group_name(prefix: str, key: str, members: list[str], cmap) -> str:
    attr = "sector" if prefix == "sector" else "industry"
    english = next((getattr(cmap[s], attr) for s in members if getattr(cmap[s], attr)), "")
    return group_name(prefix, key, english)


def _group_context() -> dict:
    """Lo que `_group_state` necesita de los dos universos, calculado una vez: las claves de sector y de industria
    que hay en sus clasificaciones y si todos sus símbolos ya tienen fila."""
    syms = set(_universe_symbols("both"))
    rows = list(Classification.objects.filter(key__in=syms).values_list("key", "sector_key", "industry_key"))
    return {
        "sector": {s for _, s, _ in rows},
        "industry": {i for _, _, i in rows},
        "all_read": len({k for k, _, _ in rows}) >= len(syms),
    }


def _group_state(prefix: str, key: str, context: dict) -> str:
    """«exists»: alguna clasificación de los dos universos lo tiene; «unknown»: no, pero algún símbolo de los
    universos aún no tiene fila (puede estar ahí sin leer); «absent»: el resto."""
    if key in context[prefix]:
        return "exists"
    return "absent" if context["all_read"] else "unknown"


def _single_known(symbol: str, names: dict[str, str]) -> bool:
    """Si el símbolo existe para la app: está en un universo, tiene clasificación, ficha o serie guardada."""
    if symbol in names or symbol in compare_runner.errored([symbol]):
        return True
    from .models import PriceSeries
    return (
        Classification.objects.filter(key=symbol).exists()
        or Fund.objects.filter(symbol=symbol).exists()
        or PriceSeries.objects.filter(symbol=symbol).exists()
    )


def _ref(c, attr: str):
    """{key, name, name_en} del sector o la industria de una clasificación, o None si no los trae."""
    if c is None:
        return None
    key = getattr(c, f"{attr}_key")
    english = getattr(c, attr)
    return {"key": key, "name": group_name(attr, key, english), "name_en": english or key} if key else None


def _percentile(values, q):
    return float(np.percentile(values, q)) if values else None


def _single_info(symbol: str, funds: dict[str, Fund], cmap, names: dict[str, str]):
    c = cmap.get(symbol)
    fund = funds.get(symbol)
    kind = c.kind if c and c.kind else ""
    if not kind:
        kind = "FUND" if fund else ("INDEX" if symbol.startswith("^") else ("EQUITY" if symbol in names else "OTHER"))
    name = fund.name if fund else names.get(symbol) or BENCHMARKS.get(symbol) or symbol
    currency = (fund.currency or None) if fund else None
    ter = None
    if kind in ("ETF", "FUND"):
        if fund is not None and fund.ter is not None:
            ter = float(fund.ter)
        elif c is not None and c.expense_ratio is not None:
            ter = float(c.expense_ratio)
    return kind, name, currency, ter


@api_view(["GET"])
def compare(request):
    range_key = request.query_params.get("range", "3a")
    if range_key not in group_stats.YEARS:
        return _bad("Periodo no válido.")
    universe = request.query_params.get("universe", "both")
    if universe not in UNIVERSE_CHOICES:
        return _bad("Universo no válido.")
    raws = [p for p in request.query_params.get("items", "").split(",") if p.strip()]
    if not raws:
        return _bad("Elige al menos un elemento.")
    if len(raws) > MAX_ITEMS:
        return _bad(f"Puedes comparar hasta {MAX_ITEMS} elementos.")
    parsed = [_parse_item(r) for r in raws]
    if any(p is None for p in parsed):
        return _bad("Elemento no válido: usa s:<símbolo>, sector:<clave> o industry:<clave>.")
    ids = [p[0] for p in parsed]
    if len(ids) != len(set(ids)):
        return _bad("No repitas elementos.")

    cache_key = ("v3", tuple(sorted(ids)), universe, range_key, timezone.localdate().isoformat())
    body = compare_runner.cached(cache_key)
    # lo guardado solo vale mientras ninguna de sus series usadas esté vieja
    if body is not None and not price_store.stale(body.get("used_symbols", [])):
        return Response(_ordered(_with_stale(body), ids))

    singles = [(i, k) for i, p, k in parsed if p == "s"]
    group_items = [(i, p, k) for i, p, k in parsed if p != "s"]
    single_syms = [k for _, k in singles]

    if single_syms:
        waiting = _classification_wait(single_syms)
        if waiting:
            return waiting
    cmap = classification_store.get_map(single_syms)

    ranked = {
        s: cmap[s] for s in single_syms
        if s in cmap and cmap[s].kind == "EQUITY" and cmap[s].industry_key
    }
    members_of: dict[str, list[str]] = {}
    group_names: dict[str, str] = {}
    rank_groups: dict[str, str] = {}  # id del grupo de posición -> industry_key
    ucmap = {}
    if group_items or ranked:
        usyms = _universe_symbols(universe)
        waiting = _classification_wait(usyms)
        if waiting:
            return waiting
        ucmap = classification_store.get_map(usyms)
        for gid, prefix, key in group_items:
            members_of[gid] = _members(prefix, key, usyms, ucmap)
            group_names[gid] = _group_name(prefix, key, members_of[gid], ucmap)
        for c in ranked.values():
            gid = f"industry:{c.industry_key}"
            if gid not in members_of:
                gid = RANK_PREFIX + c.industry_key
                members_of[gid] = _members("industry", c.industry_key, usyms, ucmap)
            rank_groups[c.industry_key] = gid

    needed = list(dict.fromkeys(single_syms + [m for ms in members_of.values() for m in ms]))
    stale = compare_runner.pending(needed)
    if stale:
        progress = compare_runner.start(stale)
        return _loading(progress["done"], progress["total"], "prices")
    all_closes = compare_runner.load_closes(needed)

    names = _universe_names()
    # «Sin datos» solo si el elemento no existe; un símbolo sin datos ahora o un grupo vacío en este universo
    # se devuelve aparte (`unavailable`) para que siga en la selección
    no_data = [(i, k) for i, k in singles if k not in all_closes]
    unavailable = [i for i, k in no_data if _single_known(k, names)]
    missing = [i for i, k in no_data if i not in unavailable]
    empty_groups = [i for i, _, _ in group_items if not members_of[i]]
    context = _group_context() if empty_groups else None
    for gid, prefix, key in group_items:
        if gid in empty_groups:
            (missing if _group_state(prefix, key, context) == "absent" else unavailable).append(gid)
    present_singles = {i: all_closes[k] for i, k in singles if k in all_closes}
    empty = pd.Series(dtype=float)
    groups = {
        gid: {m: all_closes.get(m, empty) for m in ms}
        for gid, ms in members_of.items()
        if ms and gid not in empty_groups
    }
    result = group_stats.align(present_singles, groups, group_stats.YEARS[range_key])
    if result is None and any(g.startswith(RANK_PREFIX) for g in groups):
        groups = {g: ms for g, ms in groups.items() if not g.startswith(RANK_PREFIX)}
        result = group_stats.align(present_singles, groups, group_stats.YEARS[range_key])
    if result is None:
        if unavailable and not present_singles and not groups:
            return Response(_ordered({
                "range": range_key, "universe": universe, "start": None, "end": None, "clipped_by": None,
                "dates": [], "items": [], "missing": missing, "unavailable": unavailable,
                "symbols_stale": [],
            }, ids))
        return _bad(NO_DATA, status.HTTP_422_UNPROCESSABLE_ENTITY)

    funds = {f.symbol: f for f in Fund.objects.filter(symbol__in=single_syms)}
    dates = result["dates"]
    currency = universes.UNIVERSES[universe]["currency"] if universe != "both" else None
    out_items = []
    item_names = {}
    for gid, prefix, key in group_items:
        if gid in missing or gid in unavailable:
            continue
        g = result["groups"][gid]
        totals = list(g["member_totals"].values())
        kind = "SECTOR" if prefix == "sector" else "INDUSTRY"
        item_names[gid] = group_names[gid]
        out_items.append({
            "id": gid, "kind": kind, "name": group_names[gid], "currency": currency,
            "values": g["mean"], "band": {"p25": g["p25"], "p75": g["p75"]},
            "members_in": g["members_in"], "members_total": g["members_total"],
            "figures": group_stats.series_figures(g["mean"], dates),
            "p25_total": _percentile(totals, 25), "p75_total": _percentile(totals, 75),
            "rank": None, "ter": None, "sector": None, "industry": None,
        })
    for gid, symbol in singles:
        if gid in missing or gid in unavailable:
            continue
        values = result["singles"][gid]
        kind, name, cur, ter = _single_info(symbol, funds, cmap, names)
        c0 = cmap.get(symbol)
        figures = group_stats.series_figures(values, dates)
        item_names[gid] = name
        rank = None
        c = ranked.get(symbol)
        group = result["groups"].get(rank_groups[c.industry_key]) if c else None
        if group is not None and figures["total_return"] is not None:
            r = group_stats.rank(figures["total_return"], group["member_totals"], symbol)
            if r["of"]:
                rank = {**r, "industry": group_name("industry", c.industry_key, c.industry)}
        out_items.append({
            "id": gid, "kind": kind, "name": name, "currency": cur, "values": values, "band": None,
            "members_in": None, "members_total": None, "figures": figures,
            "p25_total": None, "p75_total": None, "rank": rank, "ter": ter,
            "sector": _ref(c0, "sector") if kind == "EQUITY" else None,
            "industry": _ref(c0, "industry") if kind == "EQUITY" else None,
        })

    body = {
        "range": range_key, "universe": universe, "start": result["start"], "end": result["end"],
        "clipped_by": item_names.get(result["clipped_by"]) if result["clipped_by"] else None,
        "dates": dates, "items": out_items, "missing": missing, "unavailable": unavailable,
        # los símbolos de los que salen las líneas; no viaja: la nota de series viejas se calcula en cada respuesta
        "used_symbols": list(dict.fromkeys(
            [k for _, k in singles if k in all_closes]
            + [m for gid, _, _ in group_items for m in members_of[gid] if m in all_closes]
        )),
    }
    # Con algo sin datos por un fallo pasajero, el resultado no se guarda: mañana (o en una hora) puede estar completo
    gone = {k for i, k in singles if i in missing}
    # ni con una serie usada vieja: al refrescarla las líneas cambian
    if not compare_runner.skipped(needed) - set(all_closes) - gone and not price_store.stale(body["used_symbols"]):
        compare_runner.store(cache_key, body)
    return Response(_ordered(_with_stale(body), ids))


def _with_stale(body: dict) -> dict:
    """Copia del cuerpo guardado sin `used_symbols` y con `symbols_stale`: los usados cuya serie guardada tiene 24 h o más."""
    out = {k: v for k, v in body.items() if k != "used_symbols"}
    out["symbols_stale"] = price_store.stale(body.get("used_symbols", []))
    return out


def _ordered(body: dict, ids: list[str]) -> dict:
    """El cuerpo con los elementos y los ausentes en el orden pedido."""
    by_id = {i["id"]: i for i in body["items"]}
    return {
        **body,
        "items": [by_id[i] for i in ids if i in by_id],
        "missing": [i for i in ids if i in body["missing"]],
        "unavailable": [i for i in ids if i in body["unavailable"]],
    }


@api_view(["GET"])
def compare_group(request):
    range_key = request.query_params.get("range", "3a")
    if range_key not in group_stats.YEARS:
        return _bad("Periodo no válido.")
    universe = request.query_params.get("universe", "both")
    if universe not in UNIVERSE_CHOICES:
        return _bad("Universo no válido.")
    parsed = _parse_item(request.query_params.get("item", ""))
    if parsed is None or parsed[1] == "s":
        return _bad("Elige un sector o una industria.")
    gid, prefix, key = parsed

    usyms = _universe_symbols(universe)
    waiting = _classification_wait(usyms)
    if waiting:
        return waiting
    ucmap = classification_store.get_map(usyms)
    members = _members(prefix, key, usyms, ucmap)
    if not members:
        return _bad(NO_DATA, status.HTTP_422_UNPROCESSABLE_ENTITY)

    stale = compare_runner.pending(members)
    if stale:
        progress = compare_runner.start(stale)
        return _loading(progress["done"], progress["total"], "prices")
    all_closes = compare_runner.load_closes(members)
    empty = pd.Series(dtype=float)
    result = group_stats.align({}, {gid: {m: all_closes.get(m, empty) for m in members}}, group_stats.YEARS[range_key])
    if result is None:
        return _bad(NO_DATA, status.HTTP_422_UNPROCESSABLE_ENTITY)

    totals = result["groups"][gid]["member_totals"]
    names = _universe_names()
    rows = [
        {"symbol": m, "name": names.get(m, m), "total_return": totals.get(m), "in_group": m in totals}
        for m in members
    ]
    rows.sort(key=lambda r: (r["total_return"] is None, -(r["total_return"] or 0)))
    return Response({
        "name": _group_name(prefix, key, members, ucmap), "start": result["start"], "members": rows,
        "symbols_stale": price_store.stale([m for m in members if m in all_closes]),
    })
