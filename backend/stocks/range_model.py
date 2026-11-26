"""Modelo de rango esperado: entrenamiento, factores de ensanchado, guardado y predicción.

Copiado del laboratorio (kronos-lab: lab/noche.py::LGB, QLEVELS y Gbm con cats=False, y
calibrar_resultados.py). Un LightGBM cuantílico por horizonte (1, 5, 20) y cuantil (7): 21 modelos.
Después se ensancha cada banda con `q' = q50 + k·(q − q50)`, con un `k` por horizonte y según haya
resultados dentro del horizonte o no.
"""
from __future__ import annotations

import fcntl
import json
import logging
import math
import os
import pickle
import shutil
from dataclasses import dataclass
from datetime import date, datetime
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

import joblib
import numpy as np
import pandas as pd
from django.conf import settings

from . import analysis, market_data, price_store
from .range_data import earnings_for, vol_indices
from .range_features import FEATURES, HORIZONS, Refs, effective_sessions, build_panel, market_group

log = logging.getLogger(__name__)

QLEVELS = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95]
LGB = dict(n_estimators=300, learning_rate=0.03, num_leaves=15, min_child_samples=500, subsample=0.7,
           subsample_freq=1, colsample_bytree=0.7, reg_lambda=10.0, verbose=-1, n_jobs=8)
K_GRID = np.round(np.arange(0.80, 3.0 + 1e-9, 0.02), 2)
SINCE = "2010-01-01"
GAP_SESSIONS = 40
VALIDATION_MONTHS = 12
VALIDATION_STEP = 5
MIN_SESSIONS = 300
PREDICT_SESSIONS = 600
PREDICT_PERIOD = "10y"  # la serie del símbolo, como la que pide la gráfica
CUT_SHARE = 0.9  # fracción de valores del grupo que ha de alcanzar la fecha de corte
MAX_BEHIND = 1  # sesiones por delante del corte con las que aún se predice
RETRAIN_DAYS = 7
STALE_MODEL_DAYS = 14
OK_80 = (0.75, 0.83)
OK_50 = (0.45, 0.55)
REFS = ("^IBEX", "^GSPC", "^VIX")
UNIVERSE_FILE = Path(__file__).parent / "data" / "range_universe.json"

_MODEL_CACHE: tuple[int, "Model"] | None = None
# símbolo -> (clave, predicción): la clave es (símbolo, corte D, último cierre, carpeta del modelo, fechas de resultados)
_PRED_CACHE: dict[str, tuple[tuple, dict]] = {}
PRED_CACHE_SIZE = 200


@dataclass
class Model:
    trained: date
    k: dict[int, dict[int, float]]
    coverage80: float
    coverage50: float
    ok: bool
    models: dict[tuple[int, float], object]
    folder: str = ""  # carpeta de la que se cargó: distingue dos entrenamientos del mismo día
    stale_inputs: int = 0  # series viejas (universo y referencias) con las que se entrenó


@lru_cache(maxsize=1)
def universe_meta() -> dict[str, dict]:
    rows = json.loads(UNIVERSE_FILE.read_text())["symbols"]
    return {r["symbol"]: {"group": r["group"], "sector": r["sector"], "industry": r["industry"]} for r in rows}


def _params(lgb_params: dict | None) -> dict:
    return {**LGB, **(lgb_params or getattr(settings, "RANGE_LGB_PARAMS", None) or {})}


class TrainingBusy(RuntimeError):
    """Otro proceso está entrenando el modelo."""


def _root() -> Path:
    return Path(settings.RANGE_MODEL_DIR)


def _model_file(folder: Path, h: int, a: float) -> Path:
    return folder / f"h{h}_q{round(a * 100):02d}.joblib"


def _open_lock():
    _root().mkdir(parents=True, exist_ok=True)
    return open(_root() / "training.lock", "a")


def training_now() -> bool:
    """True si otro proceso tiene el bloqueo de entrenamiento (lo intenta sin bloquear y lo suelta)."""
    with _open_lock() as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
        fcntl.flock(f, fcntl.LOCK_UN)
        return False


def _refs(series: dict[str, pd.DataFrame]) -> Refs | None:
    if any(r not in series for r in REFS):
        return None
    vvix, vstoxx = vol_indices()
    return Refs(ibex=series["^IBEX"]["Close"], sp500=series["^GSPC"]["Close"], vix=series["^VIX"]["Close"],
                vvix=vvix, vstoxx=vstoxx)


def _inputs(symbols: list[str]):
    """(precios por símbolo, Refs) con lo que guarda price_store, descargando lo que falte (para entrenar);
    None en Refs si falta una referencia."""
    series, _missing = price_store.get_series(list(dict.fromkeys([*symbols, *REFS])))
    series = {s: price_store.adjusted(df) for s, df in series.items()}  # rentabilidad total
    return {s: series[s] for s in symbols if s in series}, _refs(series)


def _stored_inputs(symbols: list[str]):
    """Como `_inputs`, pero solo con lo ya guardado y sin ajustar (el recorte va antes): sin descargar nada
    (para contestar una petición)."""
    series = {s: df for s, (_, df) in price_store.stored(list(dict.fromkeys([*symbols, *REFS]))).items()}
    refs = _refs({s: price_store.adjusted(series[s]) for s in REFS if s in series})
    return {s: series[s] for s in symbols if s in series}, refs


def group_cut(last_dates: list[pd.Timestamp], index_last: pd.Timestamp) -> pd.Timestamp:
    """Fecha común de un grupo: la que alcanzan al menos el CUT_SHARE de sus valores, sin pasar del índice."""
    if not last_dates:
        return index_last
    ordered = sorted(last_dates, reverse=True)
    pos = math.ceil(round(CUT_SHARE * len(ordered), 9)) - 1
    return min(ordered[pos], index_last)


def _eligible(prices: dict[str, pd.DataFrame]) -> dict[str, pd.DataFrame]:
    """Series desde SINCE con al menos MIN_SESSIONS sesiones."""
    out = {s: p[p.index >= SINCE] for s, p in prices.items()}
    return {s: p for s, p in out.items() if len(p) >= MIN_SESSIONS}


def _index_last(refs: Refs, group: str) -> pd.Timestamp:
    return (refs.ibex if group == "ibex" else refs.sp500).index[-1]


def training_panel(prices: dict[str, pd.DataFrame], refs: Refs, meta: dict[str, dict],
                   earnings: dict[str, list[pd.Timestamp]]) -> pd.DataFrame:
    """Panel de entrenamiento: cada grupo cortado en su `group_cut`. `prices` ya viene con `_eligible` aplicado."""
    cuts = {}
    for g in {meta[s]["group"] for s in prices}:
        cuts[g] = group_cut([p.index[-1] for s, p in prices.items() if meta[s]["group"] == g], _index_last(refs, g))
    prices = {s: p[p.index <= cuts[meta[s]["group"]]] for s, p in prices.items()}
    return build_panel(prices, refs, {s: meta[s] for s in prices}, earnings)


def _prediction_inputs(symbol: str, now: datetime | None) -> dict | None:
    """Series cortadas en `D`, referencias y contexto de un valor; None con poca historia o sin referencias."""
    meta_u = universe_meta()
    extrapolated = symbol not in meta_u
    group = market_group(symbol) if extrapolated else meta_u[symbol]["group"]
    others = [s for s, m in meta_u.items() if m["group"] == group and s != symbol]
    raw, refs = _stored_inputs(others)
    raw = _eligible(raw)  # como al entrenar: la sección cruzada solo lleva series elegibles
    own = market_data.stored_ohlc([symbol], PREDICT_PERIOD).get(symbol)
    if own is None or refs is None:
        return None
    nominal_close = price_store.nominal(own)["Close"]
    region = market_data.resolve_symbol(symbol)[1]
    own = analysis.last_closed(own, now or datetime.now(ZoneInfo("UTC")), region)
    if own.empty:
        return None
    last_dates = [p.index[-1] for p in raw.values()]
    if not extrapolated:
        last_dates.append(own.index[-1])
    cut = min(group_cut(last_dates, _index_last(refs, group)), own.index[-1])
    own_cut = own[own.index <= cut]
    if len(own_cut) < MIN_SESSIONS:
        return None
    D = own_cut.index[-1]
    prices = {s: price_store.adjusted(p[p.index <= D].tail(PREDICT_SESSIONS)) for s, p in raw.items()}
    prices[symbol] = price_store.adjusted(own_cut.tail(PREDICT_SESSIONS))
    meta = {s: meta_u[s] for s in prices if s in meta_u}
    meta[symbol] = meta_u.get(symbol) or {"group": group, "sector": "", "industry": ""}
    ts = earnings_for([symbol]).get(symbol, [])
    ctx = {"as_of": D.date(), "behind": int((own.index > D).sum()),
           "last_close": float(nominal_close.loc[D]),  # el ancla es el cierre cotizado
           "group": group, "ts": ts, "idx": prices[symbol].index}
    return {"symbol": symbol, "ctx": ctx, "prices": prices, "refs": refs, "meta": meta, "extrapolated": extrapolated,
            "last_closed": own.index[-1].date()}


def _row(inp: dict) -> pd.DataFrame:
    symbol = inp["symbol"]
    panel = build_panel(inp["prices"], inp["refs"], inp["meta"], {symbol: inp["ctx"]["ts"]})
    return panel[panel["symbol"] == symbol].iloc[[-1]]


def prediction_row(symbol: str, now: datetime | None = None, inp: dict | None = None) -> tuple[pd.DataFrame, dict] | None:
    """La fila de entradas del valor en `D` (el corte común de su grupo) y su contexto; `inp` si ya se calcularon."""
    inp = inp or _prediction_inputs(symbol, now)
    if inp is None:
        return None
    return _row(inp), inp["ctx"]


def _fit(X: pd.DataFrame, y: np.ndarray, alpha: float, params: dict):
    import lightgbm as lgb
    return lgb.LGBMRegressor(objective="quantile", alpha=alpha, random_state=0, **params).fit(X, y)


def _fit_all(panel: pd.DataFrame, params: dict) -> dict[tuple[int, float], object]:
    out = {}
    for h in HORIZONS:
        d = panel[panel[f"y_{h}"].notna()]
        X, y = d[FEATURES], d[f"y_{h}"].to_numpy()
        for a in QLEVELS:
            out[(h, a)] = _fit(X, y, a, params)
    return out


def _raw_quantiles(models: dict, h: int, X: pd.DataFrame) -> np.ndarray:
    """(n, 7) cuantiles de log-rentabilidad, ordenados por fila."""
    return np.sort(np.column_stack([models[(h, a)].predict(X) for a in QLEVELS]), axis=1)


def _widen(Q: np.ndarray, k) -> np.ndarray:
    med = Q[:, [3]]
    return med + np.asarray(k).reshape(-1, 1) * (Q - med)


def _pinball(y: np.ndarray, Q: np.ndarray) -> float:
    a = np.array(QLEVELS)
    d = y[..., None] - Q
    return float(np.mean(np.maximum(a * d, (a - 1) * d)))


def _best_k(y: np.ndarray, Q: np.ndarray) -> float:
    """El factor de la rejilla que minimiza la pérdida cuantílica; 1,0 si hay muy pocos casos."""
    if len(y) < 10:
        return 1.0
    med = Q[:, [3]]
    a = np.array(QLEVELS)
    Qk = med[None] + K_GRID[:, None, None] * (Q - med)[None]
    d = y[None, :, None] - Qk
    loss = np.maximum(a * d, (a - 1) * d).mean(axis=(1, 2))
    return float(K_GRID[int(np.argmin(loss))])


def _coverages(ys: list[np.ndarray], qs: list[np.ndarray]) -> tuple[float, float]:
    """Cobertura real de la banda del 80 % (q10-q90) y la del 50 % (q25-q75), con todos los horizontes."""
    y, Q = np.concatenate(ys), np.concatenate(qs)
    c80 = float(np.mean((y >= Q[:, 1]) & (y <= Q[:, 5])))
    c50 = float(np.mean((y >= Q[:, 2]) & (y <= Q[:, 4])))
    return c80, c50


def train(now: date | None = None, lgb_params: dict | None = None) -> dict:
    """Entrena, calibra los factores k fuera de muestra, reentrena y guarda en una carpeta nueva.

    Toma un bloqueo entre procesos durante todo el entrenamiento; con `TrainingBusy` no escribe nada.
    """
    with _open_lock() as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise TrainingBusy("Ya se está entrenando en otro proceso") from None
        return _train_locked(now or date.today(), lgb_params)


def _train_locked(now: date, lgb_params: dict | None) -> dict:
    params = _params(lgb_params)
    meta_u = universe_meta()
    prices, refs = _inputs(list(meta_u))
    if refs is None or not prices:
        raise RuntimeError("Faltan los precios de las referencias o del universo")
    late = price_store.stale(list(dict.fromkeys([*meta_u, *REFS])))
    prices = _eligible(prices)
    earnings = earnings_for(list(prices))
    panel = training_panel(prices, refs, meta_u, earnings)

    cutoff = pd.Timestamp(now) - pd.DateOffset(months=VALIDATION_MONTHS)
    dates = np.sort(panel["date"].unique())
    before = dates[dates < np.datetime64(cutoff)]
    train_end = before[-GAP_SESSIONS - 1] if len(before) > GAP_SESSIONS else before[0]
    fit_part = panel[panel["date"] <= train_end]
    val_dates = dates[dates >= np.datetime64(cutoff)][::VALIDATION_STEP]
    half = len(val_dates) // 2
    calib = panel[panel["date"].isin(val_dates[:half])]  # elige los k
    test = panel[panel["date"].isin(val_dates[half:])]  # mide la cobertura

    models = _fit_all(fit_part, params)
    k: dict[int, dict[int, float]] = {}
    ys, qs = [], []
    for h in HORIZONS:
        c = calib[calib[f"y_{h}"].notna()]
        yc = c[f"y_{h}"].to_numpy()
        Qc = _raw_quantiles(models, h, c[FEATURES]) if len(c) else np.zeros((0, 7))
        resc = (c[f"res_en_{h}"].to_numpy() == 1) if len(c) else np.zeros(0, bool)
        k[h] = {r: _best_k(yc[resc == bool(r)], Qc[resc == bool(r)]) for r in (0, 1)}
        t = test[test[f"y_{h}"].notna()]
        y = t[f"y_{h}"].to_numpy()
        Q = _raw_quantiles(models, h, t[FEATURES]) if len(t) else np.zeros((0, 7))
        res = (t[f"res_en_{h}"].to_numpy() == 1) if len(t) else np.zeros(0, bool)
        ys.append(y)
        qs.append(_widen(Q, np.where(res, k[h][1], k[h][0])))
    c80, c50 = _coverages(ys, qs)
    ok = bool(OK_80[0] <= c80 <= OK_80[1] and OK_50[0] <= c50 <= OK_50[1])

    final = _fit_all(panel, params)
    meta = {"trained": now.isoformat(),
            "k": {str(h): {str(r): v for r, v in d.items()} for h, d in k.items()},
            "coverage80": round(c80, 4), "coverage50": round(c50, 4), "ok": ok,
            "stale_inputs": len(late), "stale_refs": [s for s in REFS if s in late]}
    name = f"{datetime.now():%Y%m%d-%H%M%S}-{os.getpid()}"
    models_dir = _root() / "models"
    while (models_dir / name).exists():
        name += "x"
    folder = models_dir / name
    folder.mkdir(parents=True)
    for (h, a), m in final.items():
        joblib.dump(m, _model_file(folder, h, a))
    (folder / "meta.json").write_text(json.dumps(meta))  # el último de la carpeta
    previous = _current_name()
    pointer = _root() / "current.json"
    tmp = _root() / "current.json.tmp"
    tmp.write_text(json.dumps({"dir": name}))
    os.replace(tmp, pointer)  # de golpe: la web ve el modelo nuevo entero o el anterior
    for d in models_dir.iterdir():
        if d.name not in (name, previous):
            shutil.rmtree(d, ignore_errors=True)
    return {**meta, "dir": name}


def _current_name() -> str | None:
    try:
        return json.loads((_root() / "current.json").read_text())["dir"]
    except (OSError, ValueError, KeyError, TypeError):
        return None


def load() -> Model | None:
    """El modelo que nombra current.json, con caché en memoria mientras no cambie el puntero."""
    global _MODEL_CACHE
    pointer = _root() / "current.json"
    try:
        stamp = pointer.stat().st_mtime_ns
    except FileNotFoundError:
        return None
    except OSError:
        log.exception("Puntero del modelo de rango ilegible")
        return None
    if _MODEL_CACHE is not None and _MODEL_CACHE[0] == stamp:
        return _MODEL_CACHE[1]
    try:
        folder = _root() / "models" / json.loads(pointer.read_text())["dir"]
        meta = json.loads((folder / "meta.json").read_text())
        models = {(h, a): joblib.load(_model_file(folder, h, a)) for h in HORIZONS for a in QLEVELS}
        model = Model(
            trained=date.fromisoformat(meta["trained"]),
            k={int(h): {int(r): float(v) for r, v in d.items()} for h, d in meta["k"].items()},
            coverage80=float(meta["coverage80"]), coverage50=float(meta["coverage50"]),
            ok=bool(meta["ok"]), models=models, folder=folder.name,
            stale_inputs=int(meta.get("stale_inputs", 0)))
    except (OSError, ValueError, KeyError, EOFError, pickle.UnpicklingError):
        log.exception("Modelo de rango ilegible")
        return None
    _MODEL_CACHE = (stamp, model)
    return model


def _next_earnings_date(group: str, idx: pd.DatetimeIndex, ts: list[pd.Timestamp]) -> date | None:
    """Fecha local del próximo anuncio (el primero cuya sesión cae después del último cierre), o None."""
    if not ts:
        return None
    ts_utc = pd.Series(sorted(pd.DatetimeIndex(ts)))
    eff = effective_sessions(group, ts_utc, idx)
    future = np.flatnonzero(eff > len(idx) - 1)
    if not len(future):
        return None
    tz = "Europe/Madrid" if group == "ibex" else "America/New_York"
    return ts_utc.iloc[future[0]].tz_convert(tz).date()


def predict(symbol: str, model: Model, now: datetime | None = None) -> dict | None:
    """Cuantiles de precio a 1, 5 y 20 sesiones con el ensanchado aplicado; None si hay poca historia.

    La serie del símbolo es la misma que pinta la gráfica (almacén más las últimas sesiones en vivo) sin
    la sesión en curso, para que el abanico nazca en el último cierre y la caché no dependa del precio en
    vivo; el resto del universo sale de lo guardado, sin descargar.
    """
    inp = _prediction_inputs(symbol, now)
    if inp is None:
        return None
    ctx = inp["ctx"]
    if ctx["behind"] > MAX_BEHIND:
        return {"as_of": ctx["as_of"], "behind": ctx["behind"], "quantiles": None}
    key = (symbol, ctx["as_of"], inp["last_closed"], model.folder, tuple(ctx["ts"]))
    hit = _PRED_CACHE.get(symbol)
    if hit is not None and hit[0] == key:
        return hit[1]
    row, _ = prediction_row(symbol, now, inp)
    idx, group, ts, last_close = ctx["idx"], ctx["group"], ctx["ts"], ctx["last_close"]
    # El ancla es el cierre cotizado; los cuantiles salen de la serie ajustada (rentabilidad total)
    quantiles: dict[int, dict[float, float]] = {}
    for h in HORIZONS:
        res = int(row[f"res_en_{h}"].iloc[0] == 1)
        Q = _widen(_raw_quantiles(model.models, h, row[FEATURES]), model.k[h][res])[0]
        quantiles[h] = {a: float(last_close * np.exp(q)) for a, q in zip(QLEVELS, Q)}
    hasta = row["res_ses_hasta"].iloc[0]
    in_fan = not np.isnan(hasta) and hasta <= max(HORIZONS)
    pred = {"as_of": ctx["as_of"], "behind": ctx["behind"], "last_close": last_close, "quantiles": quantiles,
            "earnings_session": int(hasta) if in_fan else None,
            "earnings_date": _next_earnings_date(group, idx, ts) if in_fan else None,
            "extrapolated": inp["extrapolated"]}
    _PRED_CACHE[symbol] = (key, pred)
    while len(_PRED_CACHE) > PRED_CACHE_SIZE:
        del _PRED_CACHE[next(iter(_PRED_CACHE))]
    return pred


def _reset() -> None:
    """Solo para tests: olvida las cachés."""
    global _MODEL_CACHE
    _MODEL_CACHE = None
    _PRED_CACHE.clear()
