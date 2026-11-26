"""Vistas de la comprobación de pruebas vigiladas."""

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import watch_runner


@api_view(["GET", "POST"])
def watch(request):
    if request.method == "POST":
        watch_runner.start_check()
        return Response(watch_runner.snapshot(), status=status.HTTP_202_ACCEPTED)
    return Response(watch_runner.snapshot())
