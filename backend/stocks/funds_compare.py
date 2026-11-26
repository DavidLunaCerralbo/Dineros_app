import pandas as pd

RANGES = {"1a": 1, "3a": 3, "5a": 5, "max": None}


def align(closes: dict[int, pd.Series], years: int | None) -> dict | None:
    """Evolución en base 100 de varias series sobre fechas comunes; None sin fecha común."""
    clean = {i: s.dropna() for i, s in closes.items()}
    if not clean or any(s.empty for s in clean.values()):
        return None
    common = None
    for s in clean.values():
        common = s.index if common is None else common.intersection(s.index)
    if len(common) == 0:
        return None
    end = common.max()

    firsts = {i: s.index[0] for i, s in clean.items()}
    latest_first = max(firsts.values())
    frame = pd.DataFrame(clean).sort_index().ffill()
    period_start = frame.index[0] if years is None else end - pd.DateOffset(years=years)
    start = max(period_start, latest_first)
    frame = frame.loc[start:end].dropna()
    if frame.empty:
        return None

    clipped_by_id = None
    if latest_first > period_start:
        clipped_by_id = next(i for i in clean if firsts[i] == latest_first)

    base = frame.iloc[0]
    scaled = (frame / base * 100).round(4)
    values = {i: [float(v) for v in scaled[i]] for i in clean}
    return {
        "start": frame.index[0].date().isoformat(),
        "end": frame.index[-1].date().isoformat(),
        "clipped_by_id": clipped_by_id,
        "dates": [d.date().isoformat() for d in frame.index],
        "values": values,
        "totals": {i: values[i][-1] / 100 - 1 for i in clean},
    }
