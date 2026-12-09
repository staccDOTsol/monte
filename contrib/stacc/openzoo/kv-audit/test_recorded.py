"""The recorded KV-audit measurements, checked without re-downloading weights."""
import json
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent


class RecordedKvAuditTests(unittest.TestCase):
    def test_swap_removes_kv_bytes(self) -> None:
        data = json.loads((HERE / "independent_swap_results.json").read_text())
        self.assertEqual(data["baseline"]["bytes"], 49152)
        self.assertEqual(data["replaced_layers"], 3)
        self.assertTrue(data["after_swap"])
        for row in data["after_swap"]:
            self.assertEqual(row["cache"]["bytes"], 0)
            self.assertTrue(row["logits_finite"])

    def test_sources_pin_revisions(self) -> None:
        data = json.loads((HERE / "sources.json").read_text())
        repos = {item["repo"]: item["revision"] for item in data["verification_sources"]}
        self.assertEqual(repos["staccs/holo-llm-hrr-attention"], "74f9e6d2ccc5d87a4208f50c87f15701ce161089")
        self.assertEqual(repos["staccs/lecore-hrr-gpt2"], "b6d32598a859f14b023a39f18b60673fcb6ce737")


if __name__ == "__main__":
    unittest.main()
