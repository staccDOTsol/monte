"""Sample `WhirlpoolSqrt` through the signal sampling binary.

The tick is a parameter, so the Q64.64 square root is the same on every row.
Best bid, best ask, and trade impulse columns are the market context the
sampling test is required to carry. The value is `2^64` for tick 0.
"""

from __future__ import annotations

import csv
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from monte.signal_sampling import (
    BookSampler,
    ClockSampler,
    SignalSampling,
    SignalSamplingSpec,
    TradeSampler,
)
from monte.signals import BookField, TradeAttrImpulse, WhirlpoolSqrt
from tests.signal_sampling_fixture import assert_matches_fixture

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests/fixtures"
STEM = "kuru2_monusdc_whirlpool_sqrt_2026-10-19_144700_144900"
INSTRUMENT = "KURU2.MONUSDC"
ZERO_TICK_SQRT_Q64 = str(1 << 64)


def sampling_spec(output_path):
    fields = [
        BookField(INSTRUMENT, "bid", "price", 0),
        BookField(INSTRUMENT, "ask", "price", 0),
        TradeAttrImpulse(INSTRUMENT, "signed_quantity"),
        WhirlpoolSqrt(0),
    ]
    return SignalSamplingSpec(
        signals=fields,
        output_signals=fields,
        samplers=[
            ClockSampler(interval_ms=500),
            BookSampler(instrument=INSTRUMENT, bbo_price_only=True),
            TradeSampler(instrument=INSTRUMENT),
        ],
        start_ts="2026-10-19T14:47:00 GMT",
        end_ts="2026-10-19T14:49:00 GMT",
        output_path=str(output_path),
        output_format="csv",
    )


class WhirlpoolSqrtSamplingTests(unittest.TestCase):
    def test_sampling_matches_fixture(self):
        with TemporaryDirectory() as tmp:
            output = Path(tmp) / "samples.csv"
            SignalSampling.run(
                sampling_spec(output),
                binary_path=os.environ.get("MONTE_SIGNAL_SAMPLING_BINARY"),
                env={"MARKET_DATA_ROOT": FIXTURES / "market_data"},
            )
            assert_matches_fixture(
                self,
                output.read_text(),
                FIXTURES / f"{STEM}.csv",
                min_rows=200,
            )

    def test_every_row_is_the_zero_tick_sqrt(self):
        with (FIXTURES / f"{STEM}.csv").open() as handle:
            rows = list(csv.DictReader(handle))
        self.assertGreaterEqual(len(rows), 200)
        column = next(name for name in rows[0] if name.startswith("WhirlpoolSqrt"))
        self.assertIn("best_bid_price_0", rows[0])
        self.assertIn("best_ask_price_0", rows[0])
        self.assertIn("trade_signed_quantity", rows[0])
        for row in rows:
            self.assertEqual(row[column], ZERO_TICK_SQRT_Q64)


if __name__ == "__main__":
    unittest.main()
