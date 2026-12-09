"""Boundary tests for the five-indicator side-pool detector.

The checked-in cases are synthetic. The author's 201-row Solana archive and
the Robinhood Chain CSV screens were not in the repro export, so those
file-backed cases are not repeated here.
"""

from __future__ import annotations

from contextlib import redirect_stdout
import io
import json
import os
import subprocess
import sys
import unittest

from monte.research.the_book import score_launchpad_new, score_snapshot_row
from monte.research.the_book.detector import load_rules, main


class SnapshotProfileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.rules = load_rules()

    def test_rules_pin_the_spec_thresholds(self) -> None:
        self.assertEqual(self.rules["spec_version"], "1.0.0")
        self.assertEqual(self.rules["score_thresholds"]["warn_gte"], 2)
        self.assertEqual(self.rules["score_thresholds"]["alert_gte"], 3)
        self.assertEqual(self.rules["score_thresholds"]["critical_gte"], 4)
        self.assertEqual(self.rules["profiles"]["snapshot"]["max_possible_score"], 2)
        self.assertEqual(len(self.rules["infrastructure_allowlist"]), 8)

    def test_twin_template_stays_clear(self) -> None:
        row = score_snapshot_row(
            {
                "symbol": "WSOS",
                "mint": "8TC93eg35bVJShh7CAcoXNhDCKWnmsdLN39z9Ywkpump",
                "total_pools": 2,
                "burst10m": 2,
                "zero_liq_pools": 1,
                "ladder_spread": 1,
            },
            self.rules,
        )
        self.assertEqual(row["profile"], "snapshot")
        self.assertEqual(row["chain_scope"], "solana_pumpfun_calibration")
        self.assertEqual(row["label"], "CLEAR")
        self.assertEqual(row["score"], 0)
        self.assertFalse(row["hits"]["I1"])
        self.assertFalse(row["hits"]["I3"])

    def test_aged_major_with_a_single_burst_stays_clear(self) -> None:
        row = score_snapshot_row(
            {
                "symbol": "PUMP",
                "mint": "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
                "total_pools": 16128,
                "burst10m": 1,
                "zero_liq_pools": 3,
                "ladder_spread": 0.3,
                "mcap": 1838971876,
            },
            self.rules,
        )
        self.assertEqual(row["label"], "CLEAR")
        self.assertFalse(row["hits"]["I1"])

    def test_snapshot_cannot_emit_alert_or_critical(self) -> None:
        row = score_snapshot_row(
            {
                "symbol": "EXTREME",
                "mint": "extreme",
                "burst10m": 100,
                "zero_liq_pools": 100,
                "ladder_spread": 100.0,
            },
            self.rules,
        )
        self.assertEqual(row["score"], 2)
        self.assertEqual(row["label"], "WARN")
        self.assertTrue(row["hits"]["I1"])
        self.assertTrue(row["hits"]["I3"])
        self.assertIsNone(row["hits"]["I2"])
        self.assertIsNone(row["hits"]["I4"])
        self.assertIsNone(row["hits"]["I5"])
        self.assertEqual(row["statuses"]["I2"], "UNAVAILABLE")
        self.assertEqual(row["max_possible_score"], 2)


class LaunchpadNewBoundaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.rules = load_rules()

    def test_full_five_indicator_profile_reaches_critical(self) -> None:
        t0 = 1790398756
        pools = [
            {
                "pool_id": f"0x{i:064x}",
                "init_ts": t0 + 60 * i,
                "fee": 850000,
                "hook": "00000000",
                "liquidity": 0.0,
            }
            for i in range(12)
        ]
        jit_wallet = "0x3e6bc0ec610a0241e2c63362798885a7d387c99a"
        liq_events = [
            {"pool_id": pools[0]["pool_id"], "block": 72830000, "wallet": jit_wallet, "delta": 1e18},
            {"pool_id": pools[0]["pool_id"], "block": 72830001, "wallet": jit_wallet, "delta": -1e18},
            {"pool_id": pools[1]["pool_id"], "block": 72830010, "wallet": jit_wallet, "delta": 1e18},
            {"pool_id": pools[1]["pool_id"], "block": 72830010, "wallet": jit_wallet, "delta": -1e18},
            {"pool_id": pools[2]["pool_id"], "block": 72830020, "wallet": jit_wallet, "delta": 1e18},
            {"pool_id": pools[2]["pool_id"], "block": 72830022, "wallet": jit_wallet, "delta": -1e18},
        ]
        fills = [{"quote_amount": 19.92, "wallet": jit_wallet} for _ in range(4)]
        res = score_launchpad_new(
            {
                "chain_id": 4663,
                "token": "REDACTED",
                "token_birth_ts": t0,
                "token_age_days": 0.0,
                "pools": pools,
                "ladder_spread": 17.0,
                "liquidity_events": liq_events,
                "fills": fills,
            },
            self.rules,
        )
        self.assertEqual(res["score"], 5)
        self.assertEqual(res["label"], "CRITICAL")
        self.assertTrue(all(res["hits"][k] is True for k in ("I1", "I2", "I3", "I4", "I5")))

    def test_organic_aged_token_and_normal_launch_stay_clear(self) -> None:
        t0 = 1790000000
        aged_pools = [
            {
                "pool_id": f"0x{i:064x}",
                "init_ts": t0 + 10 * i,
                "fee": 3000,
                "hook": "00000000",
                "liquidity": 50000.0,
            }
            for i in range(20)
        ]
        aged_res = score_launchpad_new(
            {
                "chain_id": 4663,
                "token": "REDACTED",
                "token_birth_ts": t0,
                "token_age_days": 14.0,
                "pools": aged_pools,
                "ladder_spread": 1.02,
                "liquidity_events": [],
                "fills": [
                    {"quote_amount": 12.5},
                    {"quote_amount": 88.1},
                    {"quote_amount": 340.0},
                ],
            },
            self.rules,
        )
        self.assertEqual(aged_res["score"], 0)
        self.assertEqual(aged_res["label"], "CLEAR")
        self.assertEqual(aged_res["statuses"]["I1"], "EVALUATED_AGED_SUPPRESSED")

        fresh_res = score_launchpad_new(
            {
                "chain_id": 4663,
                "token": "REDACTED",
                "token_birth_ts": t0,
                "token_age_days": 0.0,
                "pools": [
                    {
                        "pool_id": "0x" + "a" * 64,
                        "init_ts": t0,
                        "fee": 3000,
                        "hook": "00000000",
                        "liquidity": 12000.0,
                    },
                    {
                        "pool_id": "0x" + "b" * 64,
                        "init_ts": t0 + 60,
                        "fee": 10000,
                        "hook": "00000000",
                        "liquidity": 8000.0,
                    },
                ],
                "ladder_spread": 1.0,
                "liquidity_events": [],
                "fills": [],
            },
            self.rules,
        )
        self.assertEqual(fresh_res["score"], 0)
        self.assertEqual(fresh_res["label"], "CLEAR")

    def test_infrastructure_allowlist_excluded_from_jit_and_sidepay(self) -> None:
        pos_mgr = "0x58daec3116aae6D93017bAAea7749052E8a04fA7"
        okx_router = "0x6e2a35a7ad683cf634d91492d73bb7ff774c6919"
        liq_events = []
        for block in (100, 105, 110):
            liq_events.append(
                {"pool_id": "0x" + "1" * 64, "block": block, "wallet": pos_mgr, "delta": 1e18}
            )
            liq_events.append(
                {"pool_id": "0x" + "1" * 64, "block": block + 1, "wallet": pos_mgr, "delta": -1e18}
            )
        fills = [{"quote_amount": 19.92, "wallet": okx_router} for _ in range(4)]
        res = score_launchpad_new(
            {
                "chain_id": 4663,
                "token": "REDACTED",
                "token_birth_ts": 1790000000,
                "token_age_days": 0.0,
                "pools": [],
                "liquidity_events": liq_events,
                "fills": fills,
            },
            self.rules,
        )
        self.assertFalse(res["hits"]["I4"])
        self.assertEqual(res["details"]["I4"]["filtered_infra_events"], 6)
        self.assertFalse(res["hits"]["I5"])
        self.assertEqual(res["details"]["I5"]["filtered_infra_fills"], 4)
        self.assertEqual(res["label"], "CLEAR")

    def test_missing_price_ladder_stays_partial(self) -> None:
        t0 = 1790398756
        pools = [
            {
                "pool_id": f"0x{i:064x}",
                "init_ts": t0 + 60 * i,
                "fee": 3000,
                "hook": "00000000",
                "liquidity": 0.0,
            }
            for i in range(8)
        ]
        res = score_launchpad_new(
            {
                "chain_id": 4663,
                "token": "REDACTED",
                "token_birth_ts": t0,
                "token_age_days": 0.0,
                "pools": pools,
                "liquidity_events": None,
                "fills": None,
            },
            self.rules,
        )
        self.assertTrue(res["hits"]["I1"])
        self.assertIsNone(res["hits"]["I3"])
        self.assertEqual(res["statuses"]["I3"], "PARTIAL_NO_PRICE_LADDER")
        self.assertEqual(res["details"]["I3"]["zero_liq_pools"], 8)
        self.assertIsNone(res["hits"]["I4"])
        self.assertIsNone(res["hits"]["I5"])


class ResearchEntrypointTests(unittest.TestCase):
    """The script under scripts/research calls detector.main, like the other research commands."""

    def test_package_export_matches_main_on_a_snapshot_row(self) -> None:
        row = {
            "symbol": "TWIN",
            "mint": "twin",
            "burst10m": 2,
            "zero_liq_pools": 1,
            "ladder_spread": 1,
        }
        direct = score_snapshot_row(row, load_rules())
        self.assertEqual(direct["label"], "CLEAR")
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = main(["score-snapshot", "--json", json.dumps(row)])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(buf.getvalue())["label"], "CLEAR")

    def test_script_scores_a_launchpad_payload(self) -> None:
        payload = {
            "chain_id": 4663,
            "token": "REDACTED",
            "token_birth_ts": 1790000000,
            "token_age_days": 0.0,
            "pools": [
                {
                    "pool_id": "0x" + "a" * 64,
                    "init_ts": 1790000000,
                    "fee": 3000,
                    "hook": "00000000",
                    "liquidity": 12000.0,
                }
            ],
            "ladder_spread": 1.0,
            "liquidity_events": [],
            "fills": [],
        }
        result = self._run(
            [
                "scripts/research/the_book/score_side_pools.py",
                "score-launchpad",
                "--json",
                json.dumps(payload),
            ]
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        body = json.loads(result.stdout)
        self.assertEqual(body["profile"], "launchpad_new")
        self.assertEqual(body["label"], "CLEAR")
        self.assertEqual(body["chain_scope"], "robinhood_4663")

    def test_script_reports_a_missing_archive(self) -> None:
        result = self._run(
            [
                "scripts/research/the_book/score_side_pools.py",
                "score-archive",
                "--repo-root",
                "/tmp/monte-the-book-missing",
            ]
        )
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn("pumpfun_shape_scores.json", result.stderr)

    @staticmethod
    def _run(argv: list[str]) -> subprocess.CompletedProcess[str]:
        env = os.environ.copy()
        env["PYTHONPATH"] = "src"
        return subprocess.run(
            [sys.executable, *argv],
            text=True,
            capture_output=True,
            env=env,
            check=False,
        )


if __name__ == "__main__":
    unittest.main()
