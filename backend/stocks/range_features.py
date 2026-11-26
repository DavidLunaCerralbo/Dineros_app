"""Entradas del modelo de rango esperado.

Copiadas del laboratorio (kronos-lab: lab/features.py, lab/noche.py::panel_v2 y lab/features_v4.py).
Regla: la fila de la fecha t solo usa velas con fecha <= t (salvo la fecha anunciada de resultados,
que es futura por diseño y solo se conoce a 28 días naturales o menos). Cambios respecto al
laboratorio: el grupo sale de `market_group`, las referencias llegan por `Refs` y los rasgos de
sección cruzada se calculan por `group`.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

HORIZONS = (1, 5, 20)
AVISO_DIAS = 28

RAW = ["ret_1", "ret_5", "ret_20", "ret_60", "ret_252", "dist_sma50", "dist_sma200", "sma50_200",
       "boll_b", "boll_ancho", "rsi14", "macd", "macd_senal", "macd_hist", "vol_rel", "caida_max252",
       "vol20", "vol60", "vol_ratio"]
CROSS = ["rel_ind_20", "rel_ind_60", "rel_ind_252", "rel_sec_20", "rel_sec_60"]
REGIME = ["ind_ret_20", "ind_ret_60", "ind_vol20", "ind_amplitud"]
RANKED = ["ret_5", "ret_20", "ret_60", "ret_252", "dist_sma200", "rsi14", "caida_max252", "vol20", "vol_rel"]
NEW = ["i_ret_5", "i_ret_20", "i_ret_60", "i_dist200", "i_vol20", "vix", "vix_chg20", "beta",
       "resid_60", "resid_252", "mom_12_1", "z_ret_5", "z_ret_20", "z_ret_60", "rel_indus_20",
       "rel_indus_60"]
NEW_RANKED = ["mom_12_1", "resid_252", "resid_60", "z_ret_20", "beta"]
V4 = ["res_ses_hasta", "res_en_1", "res_en_5", "res_en_20", "res_ses_desde", "res_salto_z", "res_salto_abs",
      "vvix", "vvix_chg20", "vi_local", "vi_local_chg20"]
FEATURES_V2 = (RAW + CROSS + REGIME + [f"rk_{c}" for c in RANKED]
               + NEW + [f"rk_{c}" for c in NEW_RANKED])
FEATURES: list[str] = FEATURES_V2 + V4
TARGETS = [f"y_{h}" for h in HORIZONS]


@dataclass
class Refs:
    """Cierres diarios de las referencias. VIX, VVIX y VSTOXX se desplazan una sesión en build_panel."""
    ibex: pd.Series
    sp500: pd.Series
    vix: pd.Series
    vvix: pd.Series
    vstoxx: pd.Series


def market_group(symbol: str) -> str:
    """«sp500» para los valores estadounidenses; «ibex» para `.MC` y cualquier otro sufijo de bolsa."""
    return "ibex" if "." in symbol else "sp500"


def _rsi(close: pd.Series, n: int = 14) -> pd.Series:
    d = close.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    return 100 - 100 / (1 + up / dn.replace(0, np.nan))


def stock_features(df: pd.DataFrame) -> pd.DataFrame:
    """Rasgos de un valor con solo su propio pasado. `df` lleva `close` y `volume` en minúsculas.

    Su RSI y su Bollinger (ancho y posición, no las bandas) son entradas del modelo, no los que pinta la gráfica
    (que se calculan sobre las barras que se ven): no se tocan para que coincidan.
    """
    c, v = df["close"], df["volume"]
    lc = np.log(c)
    r1 = lc.diff()
    f = pd.DataFrame(index=df.index)
    for n in (1, 5, 20, 60, 252):
        f[f"ret_{n}"] = lc - lc.shift(n)
    sma50, sma200 = c.rolling(50).mean(), c.rolling(200).mean()
    f["dist_sma50"] = c / sma50 - 1
    f["dist_sma200"] = c / sma200 - 1
    f["sma50_200"] = sma50 / sma200 - 1
    m20, s20 = c.rolling(20).mean(), c.rolling(20).std()
    f["boll_b"] = (c - (m20 - 2 * s20)) / (4 * s20)
    f["boll_ancho"] = 4 * s20 / m20
    f["rsi14"] = _rsi(c)
    macd = c.ewm(span=12, adjust=False).mean() - c.ewm(span=26, adjust=False).mean()
    sig = macd.ewm(span=9, adjust=False).mean()
    f["macd"], f["macd_senal"], f["macd_hist"] = macd / c, sig / c, (macd - sig) / c
    f["vol_rel"] = np.log((v + 1) / (v.rolling(20).mean() + 1))
    f["caida_max252"] = c / c.rolling(252, min_periods=60).max() - 1
    f["vol20"], f["vol60"] = r1.rolling(20).std(), r1.rolling(60).std()
    f["vol_ratio"] = f["vol20"] / f["vol60"]
    return f


def targets(df: pd.DataFrame) -> pd.DataFrame:
    """Rentabilidad logarítmica futura a h sesiones (solo para entrenar y evaluar)."""
    lc = np.log(df["close"])
    return pd.DataFrame({f"y_{h}": lc.shift(-h) - lc for h in HORIZONS}, index=df.index)


def _effective(group: str, ts_utc: pd.Series, idx: pd.DatetimeIndex) -> tuple[np.ndarray, pd.DatetimeIndex]:
    if group == "ibex":
        loc = ts_utc.dt.tz_convert("Europe/Madrid")
        before_close = (loc.dt.hour < 17) | ((loc.dt.hour == 17) & (loc.dt.minute < 30))
    else:
        loc = ts_utc.dt.tz_convert("America/New_York")
        before_close = loc.dt.hour < 16
    day = pd.DatetimeIndex(loc.dt.tz_localize(None).dt.normalize())
    if len(day) and day.max() > idx[-1]:
        # los anuncios posteriores al último dato cuentan sesiones futuras con días laborables
        idx = idx.append(pd.bdate_range(idx[-1] + pd.Timedelta(days=1), day.max() + pd.Timedelta(days=5)))
    pos = idx.searchsorted(day)  # primera sesión >= día del anuncio
    same = (pos < len(idx)) & (idx[np.minimum(pos, len(idx) - 1)] == day)
    eff = np.where(same & ~before_close.to_numpy(), pos + 1, pos)
    return eff, day


def effective_sessions(group: str, ts_utc: pd.Series, idx: pd.DatetimeIndex) -> np.ndarray:
    """Posición en `idx` de la sesión cuya rentabilidad de cierre a cierre recoge cada anuncio: la misma
    si se publica antes del cierre (Madrid 17:30, Nueva York 16:00), la siguiente si es después."""
    return _effective(group, ts_utc, idx)[0]


def earnings_features(group: str, df: pd.DataFrame, ts: list[pd.Timestamp]) -> pd.DataFrame:
    idx = df.index
    n = len(idx)
    cols = V4[:7]
    f = pd.DataFrame(index=idx, columns=cols, dtype=float)
    if not ts:
        return f
    ts_utc = pd.Series(sorted(pd.DatetimeIndex(ts)))
    eff, day = _effective(group, ts_utc, idx)
    ok = eff < n + 60
    eff, day = eff[ok], day[ok]
    if not len(eff):
        return f
    lr = np.log(df["close"]).diff().to_numpy()
    vol = pd.Series(lr).rolling(20).std().to_numpy()
    jumps = []  # salto de cada anuncio, en unidades de la volatilidad previa
    for p in eff:
        if 21 <= p < n and np.isfinite(vol[p - 1]) and vol[p - 1] > 0:
            jumps.append((p, abs(lr[p]) / vol[p - 1], abs(lr[p])))
    t = np.arange(n)
    j = np.searchsorted(eff, t, side="right")  # primer anuncio con sesión > t; j anuncios ya han pasado
    has = j < len(eff)
    nxt = np.minimum(j, len(eff) - 1)
    days_to = (day.to_numpy()[nxt] - idx.to_numpy()) // np.timedelta64(1, "D")
    near = has & (days_to <= AVISO_DIAS)
    k = eff[nxt] - t
    f["res_ses_hasta"] = np.where(near, k, np.nan)
    for h in HORIZONS:
        # sin anuncio a la vista queda sin dato; con anuncios fuera del aviso, 0
        f[f"res_en_{h}"] = np.where(has, np.where(near, (k <= h).astype(float), 0.0), np.nan)
    f["res_ses_desde"] = np.where(j > 0, np.minimum(t - eff[np.maximum(j - 1, 0)], 130), np.nan)
    if jumps:
        jp = np.array(jumps)
        cnt = np.searchsorted(jp[:, 0], t, side="right")  # saltos ya conocidos en t
        lo = np.maximum(cnt - 8, 0)
        total = np.vstack([np.zeros((1, 3)), np.cumsum(jp, axis=0)])
        den = np.maximum(cnt - lo, 1)
        for col, c in (("res_salto_z", 1), ("res_salto_abs", 2)):
            f[col] = np.where(cnt > 0, (total[cnt, c] - total[lo, c]) / den, np.nan)
    return f


def build_panel(prices: dict[str, pd.DataFrame], refs: Refs, meta: dict[str, dict],
                earnings: dict[str, list[pd.Timestamp]]) -> pd.DataFrame:
    """Panel largo (date, symbol, group) con FEATURES y los objetivos y_h."""
    index_close = {"ibex": refs.ibex, "sp500": refs.sp500}
    vix = refs.vix.shift(1)  # el VIX de t cierra después que Madrid: se usa el de t-1
    vvix = refs.vvix.shift(1)
    vstoxx = refs.vstoxx.shift(1)
    parts = []
    for s, raw in prices.items():
        df = pd.DataFrame({"close": raw["Close"], "volume": raw["Volume"]})
        df.index.name = "date"
        group = meta[s]["group"]
        f = stock_features(df).join(targets(df))
        f["symbol"], f["group"] = s, group
        f["sector"] = meta[s].get("sector") or "?"
        f["industria"] = meta[s].get("industry") or "?"
        ic = index_close[group].reindex(df.index, method="ffill")  # último cierre del índice <= t
        ilc, slc = np.log(ic), np.log(df["close"])
        ri, rs = ilc.diff(), slc.diff()
        for n in (5, 20, 60, 252):
            f[f"i_ret_{n}"] = ilc - ilc.shift(n)
        f["i_dist200"] = ic / ic.rolling(200).mean() - 1
        f["i_vol20"] = ri.rolling(20).std()
        v = vix.reindex(df.index, method="ffill")
        f["vix"], f["vix_chg20"] = v, np.log(v / v.shift(20))
        f["beta"] = rs.rolling(252, min_periods=120).cov(ri) / ri.rolling(252, min_periods=120).var()
        f = f.join(earnings_features(group, df, earnings.get(s, [])))
        vv = vvix.reindex(df.index, method="ffill")
        f["vvix"] = vv
        f["vvix_chg20"] = np.log(vv / vv.shift(20))
        loc = vstoxx.reindex(df.index, method="ffill") if group == "ibex" else v
        f["vi_local"] = loc
        f["vi_local_chg20"] = np.log(loc / loc.shift(20))
        parts.append(f.reset_index())
    p = pd.concat(parts, ignore_index=True)

    g = p.groupby(["group", "date"])
    for n in (20, 60, 252):
        p[f"rel_ind_{n}"] = p[f"ret_{n}"] - g[f"ret_{n}"].transform("mean")
    gs = p.groupby(["group", "sector", "date"])
    for n in (20, 60):
        p[f"rel_sec_{n}"] = p[f"ret_{n}"] - gs[f"ret_{n}"].transform("mean")
    p["ind_ret_20"] = g["ret_20"].transform("mean")
    p["ind_ret_60"] = g["ret_60"].transform("mean")
    p["ind_vol20"] = g["vol20"].transform("mean")
    p["ind_amplitud"] = g["dist_sma200"].transform(lambda x: (x > 0).mean())
    p["resid_60"] = p["ret_60"] - p["beta"] * p["i_ret_60"]
    p["resid_252"] = p["ret_252"] - p["beta"] * p["i_ret_252"]
    p["mom_12_1"] = p["ret_252"] - p["ret_20"]
    for n in (5, 20, 60):
        p[f"z_ret_{n}"] = p[f"ret_{n}"] / (p["vol20"] * np.sqrt(n))
    g_ind = p.groupby(["group", "industria", "date"])
    big = g_ind["ret_20"].transform("size") >= 3
    for n in (20, 60):
        m_ind = g_ind[f"ret_{n}"].transform("mean")
        p[f"rel_indus_{n}"] = np.where(big, p[f"ret_{n}"] - m_ind, p[f"rel_sec_{n}"])
    g = p.groupby(["group", "date"])
    for c in RANKED + NEW_RANKED:
        p[f"rk_{c}"] = g[c].rank(pct=True) - 0.5
    num = p.select_dtypes("number").columns
    p[num] = p[num].replace([np.inf, -np.inf], np.nan)
    cols = ["date", "symbol", "group"] + FEATURES + TARGETS
    return p.sort_values(["date", "symbol"]).reset_index(drop=True)[cols]
