from django.core.management.base import BaseCommand
from stocks import classification_store as store
from stocks.models import Classification
from stocks.universes import UNIVERSES, symbols_of


class Command(BaseCommand):
    help = "Lee de Yahoo el sector y la industria de los componentes de los índices."

    def add_arguments(self, parser):
        parser.add_argument("--force", action="store_true", help="Relee todos, no solo los viejos")

    def handle(self, *args, **options):
        symbols = symbols_of(UNIVERSES)
        todo = symbols if options["force"] else store.stale_keys(symbols)
        self.stdout.write(f"Leyendo {len(todo)} de {len(symbols)} valores...")
        store.refresh_now(todo)
        with_sector = Classification.objects.filter(key__in=symbols).exclude(sector_key="").count()
        self.stdout.write(self.style.SUCCESS(f"{with_sector} de {len(symbols)} tienen sector."))
