from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import market_data, trades
from .models import Position
from .portfolio_views import _adjusted_units, _download, _num, _prices, _splits, _symbols


def _side(side):
    return {
        "date": side["date"].isoformat(), "price": _num(side["price"], 6),
        "dist_ma200": _num(side["dist_ma200"], 4), "from_high": _num(side["from_high"], 4),
        "pe": _num(side["pe"]),
    }


def _trip_json(p, t):
    return {
        "position_id": p.id, "name": p.name, "symbol": p.symbol, "currency": p.currency,
        "status": t["status"], "sell_id": t["sell_id"], "units": _num(t["units"], 6),
        "entry": _side(t["entry"]), "exit": _side(t["exit"]),
        "days": t["days"], "cost_eur": _num(t["cost_eur"]), "proceeds_eur": _num(t["proceeds_eur"]),
        "gain_eur": _num(t["gain_eur"]), "gain_pct": _num(t["gain_pct"], 4),
        "annualized": _num(t["annualized"], 4),
    }


@api_view(["GET"])
def trades_view(request):
    plist = list(Position.objects.prefetch_related("movements", "valuations", "dividends"))
    excluded = [p.name for p in plist if p.source != "YAHOO" and (p.movements.all() or p.valuations.all())]
    yahoo = [p for p in plist if p.source == "YAHOO" and p.movements.all()]
    df = _download([s for p in yahoo for s in _symbols(p)], adjusted=False)
    raw, owners, price_errors = [], [], []
    matched = []
    for p in yahoo:
        splits = _splits(p)
        if splits is None:
            price_errors.append(p.name)
            continue
        prices = _prices(p, df)
        native = last = None
        if prices is None:
            price_errors.append(p.name)
        else:
            native, eur = prices
            last = (native.index[-1].date(), float(native.iloc[-1]), float(eur.iloc[-1]))
        moves = [
            trades.TradeMovement(
                m.id, m.date, m.type, float(_adjusted_units(m.units, splits, m.date)), float(m.price), float(m.amount_eur),
                None if m.pe is None else float(m.pe),
            )
            for m in p.movements.all()
        ]
        ts = trades.match_fifo(moves, last, None)
        for t in ts:
            trades.enrich(t, native)
        matched.append((p, ts))
    # PER de hoy solo de las posiciones con lotes abiertos (y, por tanto, con precios)
    pes = market_data.today_pe([p.symbol for p, ts in matched if any(t["status"] == "open" for t in ts)])
    for p, ts in matched:
        for t in ts:
            if t["status"] == "open":
                t["exit"]["pe"] = pes.get(p.symbol)
            raw.append(t)
            owners.append(p)
    # Orden: abiertos primero, después por fecha de salida descendente.
    pairs = sorted(zip(owners, raw), key=lambda pt: pt[1]["exit"]["date"], reverse=True)
    pairs.sort(key=lambda pt: pt[1]["status"] != "open")
    s = trades.summarize(raw)
    return Response({
        "trips": [_trip_json(p, t) for p, t in pairs],
        "summary": {
            "closed": s["closed"], "open": s["open"], "sells": s["sells"],
            "win_rate": _num(s["win_rate"], 4),
            "realized_eur": _num(s["realized_eur"]), "unrealized_eur": _num(s["unrealized_eur"]),
            "dividends_eur": _num(sum(float(d.amount_eur) for p, _ in matched for d in p.dividends.all())),
            "comparable": trades.comparable(raw),
        },
        "patterns": [
            {
                "dimension": x["dimension"], "better": x["better"],
                "better_avg": _num(x["better_avg"], 4), "better_n": x["better_n"],
                "worse_avg": _num(x["worse_avg"], 4), "worse_n": x["worse_n"], "weak": x["weak"],
            }
            for x in trades.find_patterns(raw)
        ],
        "excluded": excluded,
        "price_errors": price_errors,
    })
