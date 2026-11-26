from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .analysis import analyze


@api_view(["GET"])
def analysis(request, symbol):
    symbol = symbol.upper()
    data = analyze(symbol)
    if data is None:
        return Response({"error": f"No hay histórico de {symbol}."}, status=status.HTTP_404_NOT_FOUND)
    return Response(data)
