from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from stocks import backtest, backtest_runner
from stocks.backtest_verdict import HOLDS_LABELS, VERDICT_LABELS, _summary, holds, verdict
from stocks.models import SavedBacktest


def _label(result) -> str:
    return VERDICT_LABELS[verdict(_summary(result))]


class Command(BaseCommand):
    help = "Vuelve a probar las pruebas guardadas con su definición y guarda el resultado nuevo."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Calcula y enseña, sin guardar.")

    def handle(self, *args, **options):
        dry = options["dry_run"]
        done = errors = 0
        for saved in SavedBacktest.objects.order_by("id"):
            try:
                reason = backtest.validate_definition(saved.definition)
                if reason:
                    raise ValueError(reason)
                symbols, used = backtest_runner.resolve_symbols(saved.definition)
                result = backtest_runner.compute(symbols, used, saved.definition)
            except Exception as e:
                errors += 1
                self.stderr.write(f"{saved.name}: ERROR {str(e) or e.__class__.__name__}")
                continue
            stale = " (precios sin actualizar)" if result.get("symbols_stale") else ""
            self.stdout.write(f"{saved.name}: {_label(saved.result)} → {_label(result)} (reservado: {HOLDS_LABELS[holds(_summary(result))]}){stale}")
            done += 1
            if not dry:
                SavedBacktest.objects.filter(pk=saved.pk).update(result=result, tested_at=timezone.now())
        if dry:
            self.stdout.write(f"{done} pruebas comprobadas, sin guardar, {errors} con error")
        else:
            self.stdout.write(f"{done} pruebas vueltas a probar, {errors} con error")
        if errors:
            raise CommandError(f"{errors} pruebas con error")
