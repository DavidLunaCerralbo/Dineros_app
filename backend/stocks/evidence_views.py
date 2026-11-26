"""El fichero de evidencia de patrones y zonas, tal cual lo dejó `validate_patterns`."""
import json

from django.conf import settings
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import backtest


def empty() -> dict:
    return {"version": 1, "generated_at": None, "seed": None, "universes": {}}


@api_view(["GET"])
def evidence(request):
    try:
        with open(settings.PATTERN_EVIDENCE_FILE, encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return Response(empty())
    if not isinstance(data, dict) or not isinstance(data.get("universes"), dict):
        return Response(empty())
    # El fichero de hoy no trae los años del tramo reservado: los del cálculo (en 5b `validate_patterns` los escribe)
    for universe in data["universes"].values():
        if isinstance(universe, dict):
            universe.setdefault("holdout_years", backtest.HOLDOUT_YEARS)
    return Response(data)
