from django.core.management.base import BaseCommand

from stocks import nightly


class Command(BaseCommand):
    help = (
        "Refresca el almacén de precios de todos los símbolos que usa la app (seguimiento, índices, universos y rango) "
        "y los índices de volatilidad. Con --full, baja todo entero."
    )

    def add_arguments(self, parser):
        parser.add_argument("--full", action="store_true", help="Descarga la serie entera de cada símbolo.")

    def handle(self, *args, **options):
        result = nightly.refresh(full=options["full"])
        self.stdout.write(
            f"Enteras: {result.entire} · Incrementales: {result.incremental} · "
            f"Fallan: {', '.join(result.failed) if result.failed else 'ninguno'}"
        )
