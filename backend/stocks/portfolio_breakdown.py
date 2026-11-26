"""Reparto de Mi cartera por renta, tipo, sector e industria (sin Django)."""

from .classification import OTHER, SECTOR_NAMES
from .group_names import group_name

ASSET_NAMES = {"EQUITY": "Renta variable", "FIXED": "Renta fija", None: "Sin clasificar"}
TYPE_NAMES = {"EQUITY": "Acciones", "ETF": "ETFs", "FUND": "Fondos"}
OTHER_NAME = "Otro"
EPS = 1e-9


def class_key(row: dict) -> str:
    """Clave de clasificación de una posición: su símbolo si es de Yahoo, si no `position:<id>`."""
    if row.get("source") == "YAHOO" and row.get("symbol"):
        return row["symbol"]
    return f"position:{row['id']}"


def _paths(row: dict, c: dict | None):
    """Reparto de una posición: lista de (fracción, [(id, nivel, nombre), …])."""
    c = c or {}
    asset = c.get("asset_class") or None
    kind = c.get("kind") if c.get("kind") in TYPE_NAMES else "FUND"
    head = [
        (f"asset:{asset or 'none'}", "asset", ASSET_NAMES[asset]),
        (f"type:{kind}", "type", TYPE_NAMES[kind]),
    ]
    head[1] = (f"{head[0][0]}/{head[1][0]}", "type", head[1][2])
    if asset not in ("EQUITY", None):
        return [(1.0, head)]
    if kind == "EQUITY":
        sector = c.get("sector_key") or OTHER
        industry = c.get("industry_key") or OTHER
        sector_id = f"{head[1][0]}/sector:{sector}"
        return [(1.0, head + [
            (sector_id, "sector", group_name("sector", sector, "") if sector in SECTOR_NAMES else OTHER_NAME),
            (f"{sector_id}/industry:{industry}", "industry",
             group_name("industry", industry, c.get("industry") or OTHER_NAME) if industry != OTHER else OTHER_NAME),
        ])]
    split = {k: v for k, v in (c.get("split") or {}).items() if v and k != OTHER}
    total = sum(split.values())
    if total > 1:  # Yahoo a veces da pesos que suman más de 1: se escalan para no repartir más del valor
        split = {k: v / total for k, v in split.items()}
    rest = max(0.0, 1.0 - sum(split.values()))
    out = [(share, head + [(f"{head[1][0]}/sector:{k}", "sector", group_name("sector", k, ""))]) for k, share in split.items()]
    if rest > EPS:
        out.append((rest, head + [(f"{head[1][0]}/sector:{OTHER}", "sector", OTHER_NAME)]))
    return out


def _is_last(node_id: str) -> bool:
    last = node_id.split("/")[-1]
    return last == "asset:none" or last.endswith(f":{OTHER}")


def _finish(node: dict, total: float) -> dict:
    node["weight"] = node["value"] / total if total else 0.0
    base = node.pop("gain_base")
    node["gain_pct"] = node["gain"] / base if base else None
    children = [_finish(ch, total) for ch in node.pop("_children").values()]
    node["children"] = sorted(children, key=lambda n: (_is_last(n["id"]), -n["value"]))
    node["positions"].sort(key=lambda p: -p["value"])
    return node


def build(rows: list[dict], classes: dict[str, dict]) -> dict:
    roots: dict[str, dict] = {}
    total = 0.0
    for row in rows:
        if not row.get("price_ok") or row.get("value") is None:
            continue
        value = row["value"]
        contributed = row.get("contributed") or 0.0
        gain = row.get("gain")
        total += value
        for share, path in _paths(row, classes.get(class_key(row))):
            level = roots
            node = None
            for node_id, kind, name in path:
                node = level.get(node_id)
                if node is None:
                    node = level[node_id] = {
                        "id": node_id, "level": kind, "name": name, "value": 0.0, "contributed": 0.0,
                        "gain": 0.0, "gain_base": 0.0, "_children": {}, "positions": [],
                    }
                node["value"] += value * share
                node["contributed"] += contributed * share
                if gain is not None:
                    node["gain"] += gain * share
                    node["gain_base"] += contributed * share
                level = node["_children"]
            node["positions"].append(
                {"id": row["id"], "name": row["name"], "share": share, "value": value * share}
            )
    nodes = [_finish(n, total) for n in roots.values()]
    nodes.sort(key=lambda n: (_is_last(n["id"]), -n["value"]))
    return {"total": total, "nodes": nodes}
