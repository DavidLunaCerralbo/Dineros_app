import builtins
import tempfile
from unittest import mock

from django.test import SimpleTestCase

from stocks.file_cache import TolerantFileBasedCache


class TolerantFileCacheTests(SimpleTestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.cache = TolerantFileBasedCache(self.dir.name, {})

    def test_works_like_the_normal_file_cache(self):
        self.cache.set("k", {"a": 1})
        self.assertEqual(self.cache.get("k"), {"a": 1})
        self.assertTrue(self.cache.has_key("k"))

    def test_unreadable_file_is_a_miss_and_is_discarded(self):
        # Fichero de iCloud sin descargar: abrirlo da «[Errno 60] Operation timed out»
        self.cache.set("k", "v")
        real_open = builtins.open

        def fake_open(name, mode="r", *a, **kw):
            if str(name).endswith(".djcache") and "r" in mode:
                raise TimeoutError(60, "Operation timed out")
            return real_open(name, mode, *a, **kw)

        with mock.patch("builtins.open", fake_open), self.assertLogs("stocks.file_cache", "WARNING"):
            self.assertEqual(self.cache.get("k", "por defecto"), "por defecto")
        self.assertIsNone(self.cache.get("k"))
        self.cache.set("k", "nuevo")
        self.assertEqual(self.cache.get("k"), "nuevo")
