from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .models import Dividend, Position
from .portfolio_views import CENT, _api, _date, _decimal, _get_or_404, dividend_json


@api_view(["POST"])
@_api
def position_dividends(request, pk):
    p = _get_or_404(Position, pk, "La posición")
    day = _date(request.data)
    amount = _decimal(request.data, "amount_eur", "el importe")
    d = Dividend.objects.create(position=p, date=day, amount_eur=amount.quantize(CENT))
    return Response(dividend_json(d), status=status.HTTP_201_CREATED)


@api_view(["PATCH", "DELETE"])
@_api
def dividend_detail(request, pk):
    d = _get_or_404(Dividend, pk, "El dividendo")
    if request.method == "DELETE":
        d.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    if "date" in request.data:
        d.date = _date(request.data)
    if "amount_eur" in request.data:
        d.amount_eur = _decimal(request.data, "amount_eur", "el importe").quantize(CENT)
    d.save()
    return Response(dividend_json(d))
