import json
import os
import tempfile
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from stocks import pattern_validation, price_store, universes
from stocks.backtest_verdict import HOLDS_LABELS, VERDICT_LABELS

EVIDENCE = {"yes": "sí", "unconfirmed": "sin comprobar", "few": "pocos casos", "no": "no"}


def points(x) -> str:
    """Una fracción en puntos porcentuales con signo: 0.001 → «+0,1 p.»."""
    if x is None:
        return "—"
    return f"{x * 100:+.1f}".replace(".", ",").replace("-", "−") + " p."


def load_existing(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    universes_ = data.get("universes") if isinstance(data, dict) else None
    return universes_ if isinstance(universes_, dict) else {}


def write_atomic(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


class Command(BaseCommand):
    help = "Mide si las zonas y los patrones se distinguen del azar (con series guardadas, sin descargar) y guarda el fichero de evidencia."

    def add_arguments(self, parser):
        parser.add_argument("--universe", choices=sorted(universes.UNIVERSES), help="Uno solo; por defecto, los dos.")
        parser.add_argument("--limit", type=int, help="Solo los primeros N valores (por símbolo).")
        parser.add_argument("--seed", type=int, default=pattern_validation.DEFAULT_SEED)
        parser.add_argument("--workers", type=int, default=settings.BACKTEST_WORKERS)
        parser.add_argument("--out", default=str(settings.PATTERN_EVIDENCE_FILE), help="Fichero de salida.")

    def handle(self, *args, **options):
        out = Path(options["out"])
        names = [options["universe"]] if options["universe"] else sorted(universes.UNIVERSES)
        block_by_universe = load_existing(out)
        today = timezone.localdate()
        for name in names:
            symbols = sorted(m["symbol"] for m in universes.constituents(name))
            if options["limit"] is not None:
                symbols = symbols[: options["limit"]]
            stored = price_store.stored(symbols)
            series = {s: stored[s][1] for s in symbols if s in stored and not stored[s][1].empty}
            if not series:
                raise CommandError(f"No hay series guardadas de {name}.")
            series_last = {s: df.index[-1].date().isoformat() for s, df in series.items()}
            self.stdout.write(f"{name}: {len(series)} de {len(symbols)} valores guardados")
            series, dropped, universe_date = pattern_validation.split_stale(series)
            for symbol, lag in dropped:
                self.stderr.write(
                    f"Descartada {symbol}: su última sesión ({series_last[symbol]}) va {lag} sesiones por detrás "
                    f"de la fecha del universo ({universe_date.date().isoformat()})."
                )
            block = pattern_validation.measure(
                series, today, seed=options["seed"], workers=max(1, options["workers"]),
                cache_dir=settings.BACKTEST_SIGNAL_CACHE, universe_date=universe_date,
            )
            block_by_universe[name] = block
            self.print_table(name, block)
        data = {
            "version": 1,
            "generated_at": timezone.now().strftime("%Y-%m-%dT%H:%M:%SZ"),
            "seed": options["seed"],
            "universes": block_by_universe,
        }
        write_atomic(out, data)
        self.stdout.write(f"Guardado en {out}")

    def print_table(self, name: str, block: dict) -> None:
        self.stdout.write(f"{name}: datos hasta {block['data_until']}, desde {block['start']}")
        self.stdout.write("condición | casos/1.000 real | barajada | ventaja a 20 | margen | veredicto | tramo reservado | evidencia")
        for cond in block["conditions"].values():
            fit, held = cond["fit"], cond["reserved"]
            margin = f"{points(fit['edge_low'])} a {points(fit['edge_high'])}"
            reserved = f"{points(held['edge'])} ({HOLDS_LABELS[held['holds']]})"
            self.stdout.write(
                f"{cond['label']} | {cond['real_per_1000']:.1f} | {cond['shuffled_per_1000']:.1f} | "
                f"{points(fit['edge'])} | {margin} | {VERDICT_LABELS[fit['verdict']]} | {reserved} | {EVIDENCE[cond['evidence']]}"
            )
        detection = block["detection"]["any"]
        self.stdout.write(
            f"Ficha: alguna figura en el {detection['real'] * 100:.0f} % de los cortes "
            f"(barajadas, {detection['shuffled'] * 100:.0f} %)"
        )
