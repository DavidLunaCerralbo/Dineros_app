"""Estadísticas de las pruebas: percentiles ponderados, dispersión e intervalo de la ventaja."""
import numpy as np

SPREAD_KEYS = ("p10", "p25", "median", "p75", "p90", "min", "max")
BOOTSTRAP_RESAMPLES = 1000
BOOTSTRAP_SEED = 12345


def _weighted_quantiles(values: np.ndarray, weights: np.ndarray, qs: tuple[float, ...]) -> list[float]:
    """Un percentil ponderado por cada q, con una sola ordenación y una sola suma acumulada."""
    order = np.argsort(values, kind="stable")
    v, w = values[order], weights[order]
    cum = np.cumsum(w)
    idx = np.minimum(np.searchsorted(cum, np.asarray(qs) * cum[-1], side="left"), len(v) - 1)
    return [float(x) for x in v[idx]]


def spread(values: np.ndarray, weights: np.ndarray | None = None) -> dict:
    """Percentiles 10/25/50/75/90, mínimo y máximo (con pesos si se dan); todo None si no hay valores."""
    if len(values) == 0:
        return {k: None for k in SPREAD_KEYS}
    w = np.ones(len(values)) if weights is None else weights
    positive = w > 0
    p10, p25, median, p75, p90 = _weighted_quantiles(values, w, (0.10, 0.25, 0.50, 0.75, 0.90))
    return {
        "p10": p10,
        "p25": p25,
        "median": median,
        "p75": p75,
        "p90": p90,
        "min": float(values[positive].min()),
        "max": float(values[positive].max()),
    }


def edge_interval(returns: np.ndarray, block_ids: np.ndarray, random_mean: float) -> tuple[float | None, float | None]:
    """Intervalo al 95 % de (media de los casos - media del azar), remuestreando bloques de calendario.

    Los casos de un mismo bloque (fechas cercanas) se mueven juntos. Con menos de 2 bloques: (None, None).
    """
    blocks, inverse = np.unique(block_ids, return_inverse=True)
    nb = len(blocks)
    if nb < 2 or random_mean is None:
        return None, None
    sums = np.bincount(inverse, weights=returns, minlength=nb)
    counts = np.bincount(inverse, minlength=nb).astype(float)
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    picks = rng.integers(0, nb, size=(BOOTSTRAP_RESAMPLES, nb))
    means = sums[picks].sum(axis=1) / counts[picks].sum(axis=1) - random_mean
    low, high = np.percentile(means, [2.5, 97.5])
    return float(low), float(high)
