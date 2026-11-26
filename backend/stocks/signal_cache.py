"""Caché en disco de las señales de zonas y patrones (sin Django).

Un fichero `.npy` por (huella de la serie, condición, `first`, `last`, SIGNAL_VERSION) en `<carpeta>/<sha256>.npy`.
"""
import hashlib
import json
import os
import tempfile
import time
from pathlib import Path

import numpy as np

# Se sube cuando cambia la lógica de zonas o patrones.
SIGNAL_VERSION = 4


def digest(df, columns) -> bytes:
    """Huella de las fechas y de las `columns` de la serie."""
    h = hashlib.blake2b(digest_size=16)
    h.update(df.index.values.tobytes())
    for col in columns:
        h.update(df[col].to_numpy(dtype=float).tobytes())
    return h.digest()


def fingerprint(df) -> str:
    return digest(df, ("Open", "High", "Low", "Close", "Volume")).hex()


def make_key(fingerprint: str, cond: dict, first: int, last: int | None) -> str:
    raw = json.dumps(
        {"fp": fingerprint, "cond": cond, "first": first, "last": last, "version": SIGNAL_VERSION},
        sort_keys=True,
        default=str,
    )
    return hashlib.sha256(raw.encode()).hexdigest()


def get(folder: Path, key: str) -> np.ndarray | None:
    """La señal guardada, o None si no está o no se puede leer (fichero corrupto o a medias)."""
    try:
        arr = np.load(Path(folder) / f"{key}.npy", allow_pickle=False)
    except Exception:
        return None
    return arr if isinstance(arr, np.ndarray) and arr.dtype == bool else None


def put(folder: Path, key: str, arr: np.ndarray) -> None:
    """Escribe a un fichero temporal y lo renombra; un fallo de disco no rompe la prueba."""
    folder = Path(folder)
    try:
        folder.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=folder, suffix=".tmp")
        try:
            with os.fdopen(fd, "wb") as f:
                np.save(f, np.asarray(arr, dtype=bool), allow_pickle=False)
            os.replace(tmp, folder / f"{key}.npy")
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise
    except OSError:
        pass


def prune(folder: Path, max_age_days: int = 7) -> None:
    """Borra los ficheros con más de `max_age_days` días."""
    folder = Path(folder)
    limit = time.time() - max_age_days * 86400
    try:
        files = list(folder.iterdir())
    except OSError:
        return
    for f in files:
        try:
            if f.is_file() and f.stat().st_mtime < limit:
                f.unlink()
        except OSError:
            pass
