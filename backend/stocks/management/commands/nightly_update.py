import sys

from django.core.management.base import BaseCommand

from stocks import nightly


class Command(BaseCommand):
    help = (
        "Tarea nocturna: refresca los precios y reentrena el modelo del rango si toca "
        "(sin modelo, 7 días o más, o con --train). Sale con 1 si tocaba entrenar y no se entrenó."
    )

    def add_arguments(self, parser):
        parser.add_argument("--train", action="store_true", help="Entrena aunque no toque.")
        parser.add_argument("--full", action="store_true", help="Descarga la serie entera de cada símbolo.")

    def handle(self, *args, **options):
        result = nightly.run(force_train=options["train"], full=options["full"])
        failed = ", ".join(result.refresh.failed) if result.refresh.failed else "ninguno"
        self.stdout.write(
            f"Precios: enteras {result.refresh.entire} · incrementales {result.refresh.incremental} · fallan: {failed}"
        )
        self.stdout.write(result.model_line)
        if result.warning:
            self.stderr.write(result.warning)
        if not result.ok:
            sys.exit(1)
