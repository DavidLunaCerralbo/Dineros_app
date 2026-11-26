"""Caché en disco que no tumba la petición si un fichero no se puede leer."""

import logging
import os

from django.core.cache.backends.filebased import FileBasedCache

logger = logging.getLogger(__name__)


class TolerantFileBasedCache(FileBasedCache):
    """Como FileBasedCache, pero un fichero ilegible cuenta como «no está» y se borra.

    En un Mac con el Escritorio en iCloud, macOS puede quitar del disco el contenido de un fichero
    poco usado; leerlo da `[Errno 60] Operation timed out` y Django solo perdona que falte el fichero.
    """

    def get(self, key, default=None, version=None):
        try:
            return super().get(key, default, version)
        except OSError as e:
            self._discard(key, version, e)
            return default

    def has_key(self, key, version=None):
        try:
            return super().has_key(key, version)
        except OSError as e:
            self._discard(key, version, e)
            return False

    def _discard(self, key, version, error):
        fname = self._key_to_file(key, version)
        logger.warning("Caché ilegible (%s), se descarta: %s", error, os.path.basename(fname))
        try:
            os.remove(fname)
        except OSError:
            pass
