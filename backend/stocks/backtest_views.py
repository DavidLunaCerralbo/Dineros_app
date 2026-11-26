"""Vistas de las pruebas de condiciones: ejecuciones y pruebas guardadas."""

from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import backtest, backtest_runner, backtest_verdict
from .backtest_verdict import _summary, annotate, holds, verdict
from .group_names import group_name
from .models import BacktestRun, SavedBacktest
from .responses import error as _bad

NOT_FOUND = "No existe esa prueba."
DUPLICATE = "Ya hay una prueba con ese nombre."
NOT_FINISHED = "Esa prueba no ha terminado."
WATCHED_TYPE = "«watched» debe ser verdadero o falso."
DEFINITION_LOCKED = "El montaje se guarda volviendo a probar."
NOTE_MAX = 2000


def _in_spanish(result: dict | None) -> dict | None:
    """Copia del resultado con los nombres de `by_sector` y `by_industry` en español, por su clave.
    Lo guardado se queda con el nombre inglés con que lo escribió la prueba."""
    if not result:
        return result
    out = dict(result)
    for kind, field in (("sector", "by_sector"), ("industry", "by_industry")):
        if out.get(field):
            out[field] = [
                {**g, "name": group_name(kind, g["key"], g.get("name") or "")} if g.get("key") else g
                for g in out[field]
            ]
    return out


def _run_json(run: BacktestRun) -> dict:
    return {
        "id": run.id,
        "status": run.status,
        "progress": run.progress,
        "error": run.error,
        "definition": run.definition,
        "result": annotate(_in_spanish(run.result)),
    }


def _iso(moment) -> str | None:
    return moment.isoformat().replace("+00:00", "Z") if moment else None


def _saved_json(saved: SavedBacktest, full: bool = True) -> dict:
    summary = _summary(saved.result)
    watched = backtest_verdict.is_watched(saved, summary)
    if summary is not None:
        summary = {**summary, "verdict": verdict(summary), "holds": holds(summary)}
    out = {
        "id": saved.id,
        "name": saved.name,
        "note": saved.note,
        "definition": saved.definition,
        "tested_at": _iso(saved.tested_at),
        "updated_at": _iso(saved.updated_at),
        "summary": summary,
        "watched": watched,
    }
    if full:
        out["result"] = annotate(_in_spanish(saved.result))
    return out


@api_view(["POST"])
def runs(request):
    defn = request.data
    reason = backtest.validate_definition(defn)
    if reason:
        return _bad(reason)
    try:
        run = backtest_runner.start_run(defn)
    except ValueError as e:
        return _bad(str(e))
    return Response(_run_json(run), status=status.HTTP_201_CREATED)


@api_view(["GET"])
def run_detail(request, pk):
    run = BacktestRun.objects.filter(pk=pk).first()
    if run is None:
        return _bad(NOT_FOUND, status.HTTP_404_NOT_FOUND)
    if run.status == "running" and timezone.now() - run.updated_at > backtest_runner.STUCK_AFTER:
        run.status = "error"
        run.error = "La prueba se quedó parada. Vuelve a lanzarla."
        BacktestRun.objects.filter(pk=pk, status="running").update(status=run.status, error=run.error)
    return Response(_run_json(run))


def _clean_name(value) -> tuple[str | None, str | None]:
    name = value.strip() if isinstance(value, str) else ""
    if not name:
        return None, "Pon un nombre a la prueba."
    if len(name) > 100:
        return None, "El nombre es demasiado largo (máximo 100 letras)."
    return name, None


def _clean_note(value) -> tuple[str | None, str | None]:
    if not isinstance(value, str):
        return None, "La nota tiene que ser texto."
    note = value.strip()
    if len(note) > NOTE_MAX:
        return None, "La nota es demasiado larga (máximo 2.000 letras)."
    return note, None


def _finished_run(run_id) -> BacktestRun | None:
    if isinstance(run_id, bool) or not isinstance(run_id, int):
        return None
    run = BacktestRun.objects.filter(pk=run_id, status="done").first()
    return run if run is not None and run.result is not None else None


def _copy_run(item: SavedBacktest, run: BacktestRun):
    item.definition = run.definition
    item.result = run.result
    item.tested_at = run.updated_at


@api_view(["GET", "POST"])
def saved(request):
    if request.method == "GET":
        return Response([_saved_json(s, full=False) for s in SavedBacktest.objects.order_by("-updated_at", "-id")])

    name, reason = _clean_name(request.data.get("name"))
    if reason:
        return _bad(reason)
    note = ""
    if "note" in request.data:
        note, reason = _clean_note(request.data["note"])
        if reason:
            return _bad(reason)
    run = _finished_run(request.data.get("run_id"))
    if run is None:
        return _bad(NOT_FINISHED)
    if SavedBacktest.objects.filter(name=name).exists():
        return _bad(DUPLICATE)
    item = SavedBacktest(name=name, note=note)
    _copy_run(item, run)
    item.save()
    return Response(_saved_json(item), status=status.HTTP_201_CREATED)


@api_view(["GET", "PATCH", "DELETE"])
def saved_detail(request, pk):
    item = SavedBacktest.objects.filter(pk=pk).first()
    if item is None:
        return _bad(NOT_FOUND, status.HTTP_404_NOT_FOUND)
    if request.method == "GET":
        return Response(_saved_json(item))
    if request.method == "DELETE":
        item.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    if "definition" in request.data:
        return _bad(DEFINITION_LOCKED)
    changed = set()
    if "name" in request.data:
        name, reason = _clean_name(request.data["name"])
        if reason:
            return _bad(reason)
        if SavedBacktest.objects.filter(name=name).exclude(pk=pk).exists():
            return _bad(DUPLICATE)
        item.name = name
        changed.add("name")
    if "note" in request.data:
        item.note, reason = _clean_note(request.data["note"])
        if reason:
            return _bad(reason)
        changed.add("note")
    if "watched" in request.data:
        if not isinstance(request.data["watched"], bool):
            return _bad(WATCHED_TYPE)
        item.watched = request.data["watched"]
        changed.add("watched")
    if "run_id" in request.data:
        run = _finished_run(request.data["run_id"])
        if run is None:
            return _bad(NOT_FINISHED)
        _copy_run(item, run)
        changed.add("run_id")
    if changed == {"watched"}:
        item.save(update_fields=["watched"])  # marcar la casilla no cuenta como editar la prueba
    else:
        item.save()
    return Response(_saved_json(item))
