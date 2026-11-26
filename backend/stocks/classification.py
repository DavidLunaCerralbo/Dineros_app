"""Clasificación por sector, industria y tipo de activo (sin Django)."""

SECTOR_NAMES = {
    "basic-materials": "Basic Materials",
    "communication-services": "Communication Services",
    "consumer-cyclical": "Consumer Cyclical",
    "consumer-defensive": "Consumer Defensive",
    "energy": "Energy",
    "financial-services": "Financial Services",
    "healthcare": "Healthcare",
    "industrials": "Industrials",
    "real-estate": "Real Estate",
    "technology": "Technology",
    "utilities": "Utilities",
}
OTHER = "other"

_KINDS = {"EQUITY": "EQUITY", "ETF": "ETF", "MUTUALFUND": "FUND", "INDEX": "INDEX"}


def parse_info(info):
    info = info or {}
    quote_type = info.get("quoteType")
    kind = _KINDS.get(quote_type, "OTHER") if quote_type else ""
    return {
        "kind": kind,
        "sector": info.get("sector") or "",
        "sector_key": info.get("sectorKey") or "",
        "industry": info.get("industry") or "",
        "industry_key": info.get("industryKey") or "",
        "expense_ratio": info.get("netExpenseRatio"),
    }


def _sector_key(raw):
    key = str(raw).replace("_", "-")
    return "real-estate" if key == "realestate" else key


def parse_funds_data(sector_weightings, asset_classes):
    sectors = {}
    for raw, value in (sector_weightings or {}).items():
        if value:
            sectors[_sector_key(raw)] = value
    classes = {}
    if asset_classes:
        for out, raw in (("stock", "stockPosition"), ("bond", "bondPosition"),
                         ("cash", "cashPosition"), ("other", "otherPosition")):
            classes[out] = asset_classes.get(raw) or 0.0
    return sectors, classes


def asset_class(kind, manual, asset_classes):
    if manual:
        return manual
    if kind == "EQUITY":
        return "EQUITY"
    if kind in ("ETF", "FUND"):
        stock = (asset_classes or {}).get("stock") or 0
        bond = (asset_classes or {}).get("bond") or 0
        if bond > stock:
            return "FIXED"
        if stock > bond:
            return "EQUITY"
    return None


def sector_split(kind, sector_key, manual, yahoo):
    if kind == "EQUITY":
        return {sector_key: 1.0} if sector_key else {}
    source = manual if manual is not None else yahoo
    return {k: v for k, v in (source or {}).items() if v}


def validate_manual_sectors(value):
    if not isinstance(value, dict):
        return "El reparto debe ser un objeto."
    for key in value:
        if key not in SECTOR_NAMES:
            return f"Sector desconocido: {key}"
    total = 0.0
    for v in value.values():
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= 1:
            return "Cada porcentaje debe estar entre 0 y 100 %."
        total += v
    if total > 1 + 1e-9:
        return "El reparto no puede pasar del 100 %."
    return None
