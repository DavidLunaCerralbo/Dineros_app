from rest_framework import status
from rest_framework.response import Response


def error(message, code=status.HTTP_400_BAD_REQUEST):
    return Response({"error": message}, status=code)
