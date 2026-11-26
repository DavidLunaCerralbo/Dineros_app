"""Veredicto de una prueba: lo calcula el servidor y el cliente solo lo pinta."""


MIN_CASES = 30
MIN_BLOCKS = 20
SUMMARY_DAYS = 20

VERDICT_LABELS = {
    "wins": "Gana al azar",
    "loses": "Pierde frente al azar",
    "same": "No se distingue",
    "few": "Pocos casos",
    "few_periods": "Pocos periodos",
    "untested": "Sin probar",
}
HOLDS_LABELS = {"yes": "se mantiene", "no": "no se mantiene", "unknown": "sin comprobar"}


def verdict(summary: dict | None) -> str:
    """"wins" | "loses" | "same" | "few" | "few_periods" | "untested"."""
    if not summary:
        return "untested"
    if summary["n"] < MIN_CASES:
        return "few"
    blocks = summary.get("blocks")
    if blocks is not None and blocks < MIN_BLOCKS:
        return "few_periods"
    edge = summary.get("edge")
    if summary.get("distinct") and edge is not None:
        if edge > 0:
            return "wins"
        if edge < 0:
            return "loses"
    return "same"


def _summary(result: dict | None) -> dict | None:
    """Cifras de un plazo de la prueba: el más cercano a 20 días (en empate, el primero)."""
    horizons = (result or {}).get("horizons") or []
    if not horizons:
        return None
    h = min(horizons, key=lambda x: abs(x["days"] - SUMMARY_DAYS))
    return {
        "days": h["days"],
        "n": h["n"],
        "blocks": h.get("blocks"),
        "edge": h["edge"],
        "edge_low": h["edge_low"],
        "edge_high": h["edge_high"],
        "distinct": h["distinct"],
        "holdout": next(
            (r for r in ((result.get("holdout") or {}).get("horizons") or []) if r["days"] == h["days"]), None
        ),
        "cases_total": result["cases_total"],
        "start": result["start"],
        "end": result["end"],
        "used_universes": result.get("used_universes", []),
    }


def holds(summary: dict | None) -> str:
    """"yes" | "no" | "unknown": la ventaja del tramo reservado tiene el signo de la del montaje."""
    held = (summary or {}).get("holdout")
    edge = (summary or {}).get("edge")
    if not held or held.get("n", 0) < MIN_CASES or held.get("edge") is None or not edge:
        return "unknown"
    return "yes" if (held["edge"] > 0) == (edge > 0) and held["edge"] != 0 else "no"


def is_watched(saved, summary: dict | None = None) -> bool:
    """Lo fijado a mano manda; si no, vigila la que gana al azar y no cambia de signo en el tramo reservado.
    `summary`: el ya calculado, si lo hay."""
    if saved.watched is not None:
        return saved.watched
    summary = summary if summary is not None else _summary(saved.result)
    return verdict(summary) == "wins" and holds(summary) != "no"



def annotate(result: dict | None) -> dict | None:
    """Copia del resultado con `verdict` en cada fila de plazos, `holds` en las del montaje y los umbrales en la raíz."""
    if not result or not result.get("horizons"):
        return result
    # Copias superficiales solo de lo que se anota: el resultado guardado no se toca y `cases` y `by_symbol` se comparten
    out = dict(result)
    holdout_rows = {r["days"]: {**r, "verdict": verdict(r)} for r in ((out.get("holdout") or {}).get("horizons") or [])}
    if holdout_rows:
        out["holdout"] = {**out["holdout"], "horizons": list(holdout_rows.values())}
    out["horizons"] = [
        {**row, "verdict": verdict(row),
         "holds": holds({"edge": row.get("edge"), "holdout": holdout_rows.get(row["days"])})}
        for row in out["horizons"]
    ]
    for key in ("by_sector", "by_industry"):
        if out.get(key):
            out[key] = [
                {**group, "horizons": [{**row, "verdict": verdict(row)} for row in group["horizons"]]}
                if group.get("horizons") else group
                for group in out[key]
            ]
    out["min_cases"] = MIN_CASES
    out["min_blocks"] = MIN_BLOCKS
    return out
