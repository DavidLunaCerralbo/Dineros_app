# Dineros

App personal para seguir acciones y fondos con datos de Yahoo Finance: lista de seguimiento, oportunidades, cartera real, operaciones cerradas, fondos y pruebas de si una idea se distingue del azar. Enseña datos; no recomienda comprar ni vender.
Backend Django + DRF en `backend/`, frontend React + Vite + TypeScript en `frontend/`. Solo para ordenador.

## Arrancar

Backend (puerto 8000):

```bash
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt   # solo la primera vez
.venv/bin/python manage.py migrate
.venv/bin/python manage.py runserver 8000
```

Frontend (puerto 5173, redirige `/api` al 8000):

```bash
cd frontend
npm ci   # solo la primera vez
npm run dev
```

Abre http://localhost:5173.

## Solo para uso local

Dineros está pensada para ejecutarse en tu propio ordenador. La API no tiene usuarios ni contraseña: quien llegue al puerto 8000 puede leer y cambiar la cartera. No la expongas a internet ni arranques el servidor en `0.0.0.0`.

La configuración por defecto (`backend/config/settings.py`) es de desarrollo. Si aun así la pones en un servidor, da tus propios valores con variables de entorno:

- `DJANGO_SECRET_KEY`: una clave larga al azar.
- `DJANGO_DEBUG=0`: apaga las páginas de error detalladas.
- `DJANGO_ALLOWED_HOSTS`: tus dominios, separados por comas.

`backend/db.sqlite3` y `backend/.cache` guardan tus datos y no van a git. No uses una carpeta `.cache` que venga de otra persona: contiene ficheros que Python ejecuta al abrirlos.

## Probar

```bash
cd backend && .venv/bin/python manage.py test stocks
cd frontend && npx vitest run
cd frontend && npm run lint
```

## API

Todas las rutas cuelgan de `stocks/urls.py` y empiezan por `/api/`.

Seguimiento:
- `/api/watchlist/`
- `/api/watchlist/<símbolo>/`
- `/api/symbols/search/`
- `/api/metrics/`
- `/api/classification/groups/`

Novedades:
- `/api/movers/`

Oportunidades:
- `/api/opportunities/`
- `/api/universes/<universo>/refresh/`
- `/api/backtests/watch/`

Mi cartera:
- `/api/portfolio/`
- `/api/portfolio/breakdown/`
- `/api/portfolio/positions/`
- `/api/portfolio/positions/<id>/`
- `/api/portfolio/positions/<id>/movements/`
- `/api/portfolio/movements/<id>/`
- `/api/portfolio/positions/<id>/valuations/`
- `/api/portfolio/valuations/<id>/`

Histórico:
- `/api/trades/`

Fondos:
- `/api/funds/`
- `/api/funds/search/`
- `/api/funds/compare/`
- `/api/funds/<id>/`

Pruebas:
- `/api/backtests/runs/`
- `/api/backtests/runs/<id>/`
- `/api/backtests/saved/`
- `/api/backtests/saved/<id>/`
- `/api/evidence/`

Comparar:
- `/api/compare/`
- `/api/compare/group/`

Ficha de empresa:
- `/api/history/<símbolo>/`
- `/api/analysis/<símbolo>/`
- `/api/classification/<símbolo>/`
- `/api/range/<símbolo>/`
- `/api/company/<símbolo>/`

## Dónde vive cada dato

- Base (`backend/db.sqlite3`): lista de seguimiento, cartera, pruebas guardadas e índice de series.
- Almacén de precios propio (`backend/.cache/prices/*.npz`): una serie por símbolo (`PRICE_STORE_DIR`).
- Caché de señales de Pruebas (`backend/.cache/backtest-signals`, `BACKTEST_SIGNAL_CACHE`).
- Modelo del rango esperado (`backend/.cache/range_model`, `RANGE_MODEL_DIR`).
- Evidencia de patrones (`backend/.cache/pattern_evidence.json`, `PATTERN_EVIDENCE_FILE`).

`backend/.cache` y la base no van a git. Las constantes están en `backend/config/settings.py`.

## Comandos

Se lanzan con `cd backend && .venv/bin/python manage.py <comando>`. Están en `backend/stocks/management/commands/`.

- `nightly_update` (`nightly_update.py`): cada noche. Refresca los precios y, si toca (sin modelo, 7 días o más, o con `--train`), reentrena el modelo del rango. Con `--full` baja entera la serie de cada símbolo en vez de solo los últimos días. Sale con 1 si tocaba entrenar y no se entrenó.
- `refresh_prices` (`refresh_prices.py`): refresca el almacén de precios sin esperar a la noche; con `--full` baja cada serie entera.
- `train_range_model` (`train_range_model.py`): a mano, para reentrenar el modelo del rango sin esperar.
- `validate_patterns` (`validate_patterns.py`): después de cambiar zonas o patrones. Guarda el fichero de evidencia. El S&P 500 tarda 30-40 minutos; `--universe` limita a un índice y `--limit` a los primeros valores.
- `retest_saved_backtests` (`retest_saved_backtests.py`): después de cambiar cálculos de Pruebas. Vuelve a probar las pruebas guardadas. `--dry-run` calcula y enseña sin guardar, con «<n> pruebas comprobadas, sin guardar, <m> con error». Una línea con «(precios sin actualizar)» se recalculó con series viejas. Sale con error si alguna falla, y los errores van a stderr.
- `update_classification` (`update_classification.py`): lee de Yahoo el sector y la industria de los componentes de los índices; `--force` relee todos, no solo los viejos.
- `update_constituents` (`update_constituents.py`): actualiza desde Wikipedia los componentes del IBEX 35 y del S&P 500 (`backend/stocks/data/constituents.json`).

## Licencia

MIT. El texto completo está en `LICENSE`.
