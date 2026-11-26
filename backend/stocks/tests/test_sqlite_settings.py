from django.db import connection
from django.test import SimpleTestCase


class SqliteConcurrencyTests(SimpleTestCase):
    databases = {"default"}

    def test_connection_waits_and_uses_wal(self):
        opts = connection.settings_dict["OPTIONS"]
        self.assertGreaterEqual(opts["timeout"], 20)
        self.assertEqual(opts["transaction_mode"], "IMMEDIATE")
        with connection.cursor() as cur:
            cur.execute("PRAGMA busy_timeout")
            self.assertGreaterEqual(cur.fetchone()[0], 20000)
