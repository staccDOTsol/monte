"""Synthetic checks for the pump.fun pool-shape calibration.

The locked 201-row archive was not in the repro export. These tests build a
stand-in that satisfies the same sentinel locks, then score it.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from tempfile import TemporaryDirectory
from pathlib import Path
import unittest

from monte.research.the_book.calibrate import (
    LOCKED_SENTINELS,
    calibrate,
    quantile_linear,
    spearman_matrix,
    verify_sentinels,
)


def _filler(index: int, burst: int) -> dict:
    return {
        "symbol": f"F{index}",
        "mint": f"filler{index:04d}pump",
        "total_pools": 2,
        "burst10m": burst,
        "zero_liq_pools": 1,
        "ladder_spread": 1,
        "main_liq": 1000,
        "main_vol_share": 0.5,
        "side_vol_max": 10,
        "mcap": 1000,
    }


def _sentinel_row(label: str) -> dict:
    return dict(LOCKED_SENTINELS[label])


def stand_in_rows() -> list[dict]:
    """201 rows: WSOS first, the other three sentinels, then fillers.

    burst10m == 1 on 76 rows and burst10m >= 2 on 125 rows.
    zero_liq_pools == 0 only on WADDLESLIV and arc.
    """
    rows = [
        _sentinel_row("WSOS_first"),
        _sentinel_row("PUMP"),
        _sentinel_row("WADDLESLIV"),
        _sentinel_row("arc"),
    ]
    # Three sentinels already have burst10m == 1. Need 73 more, plus 124 with burst >= 2.
    rows.extend(_filler(i, 1) for i in range(73))
    rows.extend(_filler(i, 2) for i in range(73, 73 + 124))
    assert len(rows) == 201
    return rows


class CalibrationMathTests(unittest.TestCase):
    def test_linear_quantile_interpolates(self) -> None:
        self.assertEqual(quantile_linear([1, 2, 3, 4], 0.5), 2.5)
        self.assertIsNone(quantile_linear([], 0.5))

    def test_spearman_of_a_reversed_pair_is_negative(self) -> None:
        rows = [
            {"total_pools": 1, "burst10m": 3},
            {"total_pools": 2, "burst10m": 2},
            {"total_pools": 3, "burst10m": 1},
        ]
        rounded, _exact = spearman_matrix(rows, ["total_pools", "burst10m"])
        self.assertEqual(rounded["total_pools"]["total_pools"], 1.0)
        self.assertEqual(rounded["total_pools"]["burst10m"], -1.0)

    def test_sentinel_lock_rejects_a_short_file(self) -> None:
        with self.assertRaises(ValueError):
            verify_sentinels([_sentinel_row("WSOS_first")])

    def test_stand_in_archive_calibrates(self) -> None:
        rows = stand_in_rows()
        sentinels = verify_sentinels(rows)
        self.assertEqual(sentinels["n"], 201)
        self.assertEqual(sentinels["zero_liq_gte1"]["count"], 199)
        self.assertEqual(sentinels["burst10m_gte2"]["count"], 125)
        self.assertEqual(sentinels["burst10m_eq1"]["count"], 76)
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "pumpfun_shape_scores.json"
            path.write_text(json.dumps({"rows": rows}), encoding="utf-8")
            result = calibrate(path)
        self.assertEqual(result["sentinels"]["n"], 201)
        self.assertEqual(len(result["table_s1"]), 7)
        self.assertEqual(result["table_s1"][0]["cohort_key"], "all")
        self.assertEqual(result["table_s1"][0]["n"], 201)
        guards = " ".join(result["overclaim_guards"])
        self.assertIn("Robinhood Chain 4663", guards)
        self.assertIn("common control", guards)

    def test_script_calibrates_a_stand_in_file(self) -> None:
        with TemporaryDirectory() as tmp:
            src = Path(tmp) / "pumpfun_shape_scores.json"
            out = Path(tmp) / "out.json"
            src.write_text(json.dumps({"rows": stand_in_rows()}), encoding="utf-8")
            result = subprocess.run(
                [
                    sys.executable,
                    "scripts/research/the_book/calibrate_pool_shapes.py",
                    "-i",
                    str(src),
                    "-o",
                    str(out),
                    "-q",
                ],
                text=True,
                capture_output=True,
                env={**os.environ, "PYTHONPATH": "src"},
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            body = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(body["sentinels"]["n"], 201)
        self.assertEqual(len(body["table_s1"]), 7)


if __name__ == "__main__":
    unittest.main()
