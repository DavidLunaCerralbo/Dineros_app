from io import StringIO
from unittest import mock

import pandas as pd
from django.core.management import call_command
from django.test import TestCase

from stocks import market_data, range_model, universes
from stocks.models import WatchlistItem


class RefreshPricesTests(TestCase):
    def _run(self, *args, stale=()):
        out = StringIO()
        with mock.patch("stocks.price_store.get_series") as gs, mock.patch("stocks.range_data.vol_indices") as vi, \
                mock.patch("stocks.price_store.stale", return_value=list(stale)):
            gs.side_effect = lambda symbols, **kw: ({s: pd.DataFrame() for s in symbols}, [])
            vi.return_value = (pd.Series(dtype=float), pd.Series(dtype=float))
            call_command("refresh_prices", *args, stdout=out)
        return gs, vi, out.getvalue()

    def _expected(self):
        syms = [i.symbol for i in WatchlistItem.objects.all()]
        syms += list(market_data.BENCHMARKS)
        for u in ("sp500", "ibex35"):
            syms += [m["symbol"] for m in universes.constituents(u)]
        syms += list(range_model.universe_meta()) + list(range_model.REFS)
        return set(syms)

    def test_junta_simbolos_y_resume(self):
        WatchlistItem.objects.create(symbol="ZZZ")
        gs, vi, text = self._run()
        asked = gs.call_args.args[0]
        self.assertEqual(len(asked), len(set(asked)))
        self.assertEqual(set(asked), self._expected())
        self.assertIn("ZZZ", asked)
        self.assertFalse(gs.call_args.kwargs.get("full"))
        vi.assert_called_once()
        self.assertIs(vi.call_args.kwargs["refresh"], True)
        self.assertTrue(gs.call_args.kwargs["refresh"])
        self.assertIn("Enteras:", text)
        self.assertIn("Fallan: ninguno", text)

    def test_full(self):
        gs, vi, text = self._run("--full")
        asked = gs.call_args.args[0]
        self.assertEqual(set(gs.call_args.kwargs["full"]), set(asked))
        vi.assert_called_once()

    def test_fallan_cuenta_los_no_refrescados(self):
        _, _, text = self._run(stale=["SAN.MC", "@VVIX"])
        self.assertIn("Fallan: SAN.MC, @VVIX", text)
