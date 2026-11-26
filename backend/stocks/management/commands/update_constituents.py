import json

from django.core.management.base import BaseCommand

from stocks.universes import DATA_FILE, fetch_constituents


class Command(BaseCommand):
    help = "Actualiza desde Wikipedia los componentes del IBEX 35 y del S&P 500"

    def handle(self, *args, **opts):
        data = fetch_constituents()
        DATA_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=1))
        for k, v in data.items():
            self.stdout.write(f"{k}: {len(v)} valores")
