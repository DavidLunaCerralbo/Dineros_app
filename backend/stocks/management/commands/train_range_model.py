from django.core.management.base import BaseCommand

from stocks import range_model


class Command(BaseCommand):
    help = "Entrena el modelo de rango esperado (21 LightGBM cuantílicos) y calcula los factores de ensanchado."

    def handle(self, *args, **options):
        try:
            meta = range_model.train()
        except range_model.TrainingBusy:
            self.stderr.write("Ya se está entrenando en otro proceso.")
            raise SystemExit(1)
        self.stdout.write(f"Entrenado: {meta['trained']}")
        self.stdout.write(f"Cobertura del 80 %: {meta['coverage80']:.1%}")
        self.stdout.write(f"Cobertura del 50 %: {meta['coverage50']:.1%}")
        self.stdout.write(f"ok: {meta['ok']}")
        if not meta["ok"]:
            self.stderr.write("Calidad insuficiente: la ficha no pintará el abanico.")
