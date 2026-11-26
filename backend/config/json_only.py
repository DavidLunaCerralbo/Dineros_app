"""La API solo acepta JSON: un formulario de otra web no puede lanzar nada.

El parser de DRF solo da 415 cuando la vista lee `request.data`; los POST que no leen el cuerpo
(lanzar un escaneo, comprobar las vigiladas) se dispararían igual. Aquí se rechaza antes de llegar a la vista
lo que un formulario o un `fetch` sin preflight puede mandar desde otra web.
"""

from django.http import JsonResponse

UNSAFE = {"POST", "PUT", "PATCH"}


class JsonOnlyMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path.startswith("/api/") and request.method in UNSAFE:
            kind = request.META.get("CONTENT_TYPE", "").split(";")[0].strip().lower()
            if kind != "application/json":
                return JsonResponse({"error": "La API solo acepta JSON."}, status=415)
        return self.get_response(request)
