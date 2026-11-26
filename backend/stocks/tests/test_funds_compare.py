import pandas as pd
from django.test import SimpleTestCase

from stocks.funds_compare import align


def ser(start, periods, first=100.0, last=None, freq="B"):
    idx = pd.date_range(start, periods=periods, freq=freq)
    last = first if last is None else last
    return pd.Series(pd.Series(range(periods)).mul((last - first) / max(periods - 1, 1)).add(first).values, index=idx)


class AlignTests(SimpleTestCase):
    def test_base_100_and_totals(self):
        a = ser("2022-01-03", 700, 50, 60)
        b = ser("2022-01-03", 700, 10, 10)
        out = align({1: a, 2: b}, 3)
        self.assertEqual(out["values"][1][0], 100.0)
        self.assertEqual(out["values"][1][-1], 120.0)
        self.assertAlmostEqual(out["totals"][1], 0.2)
        self.assertAlmostEqual(out["totals"][2], 0.0)
        self.assertEqual(len(out["dates"]), len(out["values"][1]))

    def test_compare_clipped_by_young_fund(self):
        old = ser("2020-01-01", 1500)
        young_start = pd.Timestamp("2022-06-01")
        young = ser(young_start, 600)
        out = align({1: old, 2: young}, 3)
        self.assertEqual(out["start"], young_start.date().isoformat())
        self.assertEqual(out["clipped_by_id"], 2)

    def test_compare_ends_on_last_common_date(self):
        a = ser("2024-01-01", 11)
        b = ser("2024-01-01", 10)
        out = align({1: a, 2: b}, 1)
        self.assertEqual(out["end"], b.index[-1].date().isoformat())
        self.assertNotIn(a.index[-1].date().isoformat(), out["dates"])

    def test_holiday_gap_forward_filled(self):
        a = ser("2024-01-01", 10, 100, 190)
        b = a.drop(a.index[4])
        out = align({1: a, 2: b}, 1)
        day = a.index[4].date().isoformat()
        i = out["dates"].index(day)
        self.assertEqual(out["values"][2][i], out["values"][2][i - 1])

    def test_max_range_not_clipped_when_same_start(self):
        a = ser("2015-01-01", 300)
        b = ser("2015-01-01", 200)
        out = align({1: a, 2: b}, None)
        self.assertIsNone(out["clipped_by_id"])

    def test_align_max_clips_to_youngest(self):
        a = ser("2018-01-02", 900)
        b = ser("2020-03-02", 700)
        out = align({1: a, 2: b}, None)
        self.assertEqual(out["clipped_by_id"], 2)
        self.assertEqual(out["start"], "2020-03-02")

    def test_no_common_dates_none(self):
        a = ser("2020-01-01", 10)
        b = ser("2021-01-01", 10)
        self.assertIsNone(align({1: a, 2: b}, 3))

    def test_period_inside_long_series_rebased_on_start(self):
        a = ser("2018-01-01", 1500, 100, 400)
        b = ser("2018-01-01", 1500, 50, 80)
        out = align({1: a, 2: b}, 3)
        end = a.index[-1]
        expected_start = a.index[a.index >= end - pd.DateOffset(years=3)][0]
        self.assertEqual(out["start"], expected_start.date().isoformat())
        self.assertGreater(expected_start, a.index[0])
        self.assertEqual(out["values"][1][0], 100.0)
        self.assertAlmostEqual(out["values"][1][-1], float(a.iloc[-1] / a[expected_start] * 100), places=3)
        self.assertIsNone(out["clipped_by_id"])
