from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import scanner
from .universes import UNIVERSES
from .views import _scan_status


@api_view(["GET"])
def movers(request):
    universe = request.query_params.get("universe", "sp500")
    if universe not in UNIVERSES:
        return Response({"error": "Universo no válido."}, status=status.HTTP_400_BAD_REQUEST)

    scan = scanner.start_scan(universe)
    # Filas guardadas antes de existir los campos nuevos: relanza el escaneo, salvo que el último acabara en error
    # (entonces manda la regla normal de start_scan, para no repetir un escaneo completo en cada GET)
    if scan.status != "error" and any(r.get("ok") and "times_normal" not in r for r in scan.rows):
        scan = scanner.start_scan(universe, force=True)

    rows = [r for r in scan.rows if r.get("ok")]
    # Más inusual primero; sin dato (None) al final
    rows.sort(key=lambda r: (r.get("times_normal") is None, -(r.get("times_normal") or 0)))
    return Response({"universe": universe, "scan": _scan_status(scan), "results": rows})
