"""Serie histórica para el gráfico: precio, medias móviles y comparación con un índice."""

import pandas as pd

from .geometry import wilder


def _aligned(ohlc: pd.DataFrame | None, col: str, index: pd.Index) -> pd.Series | None:
    """Columna del OHLC alineada de una vez con las fechas de los cierres; None si no existe."""
    if ohlc is None or col not in ohlc:
        return None
    return ohlc[col].reindex(index)


def _rsi(s: pd.Series, n: int = 14) -> pd.Series:
    """RSI de Wilder. Sin pérdidas = 100; sin ganancias = 0; serie plana (ni una cosa ni otra) = 50."""
    delta = s.diff()
    gain = wilder(delta.clip(lower=0), n)
    loss = wilder((-delta).clip(lower=0), n)
    rsi = 100 - 100 / (1 + gain / loss)
    rsi = rsi.where(loss != 0, 100.0)
    rsi = rsi.where(~((gain == 0) & (loss == 0)), 50.0)
    return rsi.where(gain.notna())


def _utc(series: pd.Series | None) -> pd.Series | None:
    """Índice con hora pasado a UTC sin zona, para alinear valores de bolsas con husos distintos."""
    if series is None or getattr(series.index, "tz", None) is None:
        return series
    return series.tz_convert("UTC").tz_localize(None)


FEW_PEERS = 3


def with_group(data: dict, symbol: str, closes: pd.Series, peers: dict[str, pd.Series]) -> dict:
    """Sustituye la referencia por la media del grupo (sin la propia acción) desde el primer día de la
    ventana, con la franja p25-p75, y añade la posición de la acción entre sus pares."""
    from . import group_stats

    points = data["points"]
    summary = data["summary"]
    for p in points:
        p["bench_rel"] = p["bench_low"] = p["bench_high"] = None
    summary.update({"bench_return": None, "excess": None})
    aligned = None
    if peers and points:
        own = closes.dropna().astype(float)
        own = own[own.index >= pd.Timestamp(points[0]["date"])]
        aligned = group_stats.align({symbol: own}, {"group": peers}, None)
    group = aligned["groups"]["group"] if aligned else None
    if group is None or group["members_in"] == 0 or aligned["dates"] != [p["date"] for p in points]:
        summary.update({"rank": {"better_than": 0, "of": 0}, "peers_count": 0, "few_peers": True})
        return data
    for i, p in enumerate(points):
        p["bench_rel"], p["bench_low"], p["bench_high"] = group["mean"][i], group["p25"][i], group["p75"][i]
    bench_return = group["mean"][-1] / 100 - 1
    summary.update({
        "bench_return": bench_return,
        "excess": summary["return"] - bench_return,
        "rank": group_stats.rank(summary["return"], group["member_totals"], symbol),
        "peers_count": group["members_in"],
        "few_peers": group["members_in"] < FEW_PEERS,
    })
    return data


def build_history(
    closes: pd.Series,
    bench: pd.Series | None,
    months: int,
    volume: pd.Series | None = None,
    ohlc: pd.DataFrame | None = None,
    sessions: int | None = None,
    adjusted: pd.Series | None = None,
) -> dict:
    """Puntos e indicadores con `closes`/`ohlc` nominales; `rel` y `summary` con `adjusted` (con
    dividendos), o con `closes` si es `None`.

    Con `sessions` (barras intradía) la ventana son las últimas N sesiones en vez de `months` meses,
    y cada punto lleva fecha y hora en UTC («2026-11-05T14:30Z»)."""
    intraday = sessions is not None
    if intraday:
        # La sesión se cuenta con la fecha de la bolsa, antes de pasar a UTC
        local = closes.dropna().index
        days = local.normalize().unique()
        first = local[local.normalize() >= days[-min(sessions, len(days))]][0]
        closes, bench, volume, adjusted = _utc(closes), _utc(bench), _utc(volume), _utc(adjusted)
        if ohlc is not None and getattr(ohlc.index, "tz", None) is not None:
            ohlc = ohlc.tz_convert("UTC").tz_localize(None)
        if getattr(first, "tz", None) is not None:
            first = first.tz_convert("UTC").tz_localize(None)
    s = closes.dropna().astype(float)
    # Las medias se calculan sobre toda la serie para que existan desde el primer día de la ventana
    ma50 = s.rolling(50).mean()
    ma200 = s.rolling(200).mean()
    bb_mid = s.rolling(20).mean()
    bb_std = s.rolling(20).std(ddof=0)
    rsi = _rsi(s)
    macd = s.ewm(span=12, adjust=False).mean() - s.ewm(span=26, adjust=False, min_periods=26).mean()
    macd_signal = macd.ewm(span=9, adjust=False, min_periods=9).mean()
    vol = volume.astype(float).reindex(s.index) if volume is not None else None
    o_open, o_high, o_low = (_aligned(ohlc, col, s.index) for col in ("Open", "High", "Low"))

    # La ventana arranca en el último cierre en o antes de la fecha de inicio, como en la tabla;
    # en intradía, en la última barra de la sesión anterior (así 1D es el cambio sobre el cierre de ayer)
    if intraday:
        before = s.index[s.index < first]
    else:
        start = s.index[-1] - pd.DateOffset(months=months)
        before = s.index[s.index <= start]
    window = s[s.index >= before[-1]] if len(before) else s
    # Rentabilidad con dividendos sobre las mismas fechas que la ventana nominal
    total = window if adjusted is None else adjusted.astype(float).reindex(window.index).ffill().bfill()
    base = total.iloc[0]

    idx = window.index
    nan = pd.Series(float("nan"), index=idx)
    bench_rel = nan
    if bench is not None and not bench.dropna().empty:
        b = bench.dropna().astype(float).reindex(s.index.union(bench.index)).ffill().reindex(idx)
        b_base = b.dropna().iloc[0] if not b.dropna().empty else None
        if b_base:
            bench_rel = b / b_base * 100

    def col(series):
        return series.reindex(idx) if series is not None else nan

    # Todas las columnas de una vez (antes, fila a fila): NaN pasa a None al convertir a objeto
    frame = pd.DataFrame({
        "close": window,
        "ma50": ma50.reindex(idx),
        "ma200": ma200.reindex(idx),
        "rel": total / base * 100,
        "bench_rel": bench_rel,
        "volume": col(vol),
        "open": col(o_open),
        "high": col(o_high),
        "low": col(o_low),
        "bb_upper": (bb_mid + 2 * bb_std).reindex(idx),
        "bb_mid": bb_mid.reindex(idx),
        "bb_lower": (bb_mid - 2 * bb_std).reindex(idx),
        "rsi": rsi.reindex(idx),
        "macd": macd.reindex(idx),
        "macd_signal": macd_signal.reindex(idx),
        "macd_hist": (macd - macd_signal).reindex(idx),
    }, index=idx).astype(float)
    dates = [d.strftime("%Y-%m-%dT%H:%MZ") for d in idx] if intraday else [d.date().isoformat() for d in idx]
    values = frame.astype(object).where(frame.notna(), None).to_dict("records")
    points = [{"date": d, **v} for d, v in zip(dates, values)]

    ret = float(total.iloc[-1] / base - 1)
    last_bench = points[-1]["bench_rel"]
    bench_ret = last_bench / 100 - 1 if last_bench is not None else None
    return {
        "points": points,
        "summary": {
            "return": ret,
            "bench_return": bench_ret,
            "excess": ret - bench_ret if bench_ret is not None else None,
        },
    }
