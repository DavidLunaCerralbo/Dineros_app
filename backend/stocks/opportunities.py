"""Valores de la lista que cumplen algún criterio de oportunidad."""


def find_opportunities(rows: list[dict], min_drop: float | None, max_pe: float | None) -> list[dict]:
    out = []
    defined = (min_drop is not None) + (max_pe is not None)
    for r in rows:
        if not r.get("ok"):
            continue
        reasons = []
        drop = r.get("from_52w_high")
        if min_drop is not None and drop is not None and drop <= -min_drop:
            reasons.append({"kind": "drop", "value": drop})
        pe = r.get("pe")
        if max_pe is not None and pe is not None and 0 < pe <= max_pe:
            reasons.append({"kind": "pe", "value": pe})
        if reasons:
            # Cumple los umbrales si cumple todos los definidos (al menos uno)
            in_zone = len(reasons) == defined
            out.append({**r, "reasons": reasons, "in_zone": in_zone})
    # Primero los que cumplen más criterios; luego los que más han caído y, entre los de PER, el más bajo
    def order(r):
        drop = next((x["value"] for x in r["reasons"] if x["kind"] == "drop"), 0)
        return (-len(r["reasons"]), drop, r.get("pe") or float("inf"))

    out.sort(key=order)
    return out
