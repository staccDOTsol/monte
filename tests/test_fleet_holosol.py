"""UAT for the Holosol gemlog mask, path defaults, and local proxy."""

from __future__ import annotations

from pathlib import Path
import subprocess
import unittest

from monte.fleet.holosol import gemlog_paths, redact_secrets

DOC = Path(__file__).resolve().parents[1] / "docs" / "operations" / "fleet" / "holosol.md"


class HolosolGemlogTests(unittest.TestCase):
    def test_redaction_matches_the_published_patterns(self) -> None:
        seed = "ab" * 32
        raw = (
            "Bearer super-secret "
            "api_key=abcdef "
            "hk_live_token "
            "HOLO_ADMIN_SECRET=zzzz "
            f"seed={seed} "
            "plain"
        )
        masked = redact_secrets(raw)
        self.assertEqual(redact_secrets(masked), masked)
        self.assertIn("Bearer [REDACTED]", masked)
        self.assertIn("api_key=[REDACTED]", masked)
        self.assertIn("hk_[REDACTED]", masked)
        self.assertIn("HOLO_ADMIN_SECRET=[REDACTED]", masked)
        self.assertIn("[REDACTED_HEX64]", masked)
        self.assertNotIn(seed, masked)
        self.assertIn("plain", masked)
        self.assertEqual(redact_secrets("short"), "short")

    def test_paths_stay_under_the_state_directory(self) -> None:
        state = Path("/var/lib/fleet")
        paths = gemlog_paths({}, state)
        self.assertEqual(paths["file"], state / "gemlog.txt")
        self.assertEqual(paths["sock"], state / "gemlog.sock")
        self.assertEqual(paths["cursor"], state / "gemlog-cursors.json")
        override = gemlog_paths({"GEMLOG_FILE": "/var/log/fleet/gemlog.txt"}, state)
        self.assertEqual(override["file"], Path("/var/log/fleet/gemlog.txt"))
        with self.assertRaises(ValueError):
            gemlog_paths({"GEMLOG_SOCK": "/Users/stacc/gemlog.sock"}, state)

    def test_doc_cites_the_gemlog_commit(self) -> None:
        text = DOC.read_text(encoding="utf-8")
        self.assertIn("9833e249dc44ba734245ae0d3b66e2826565bae7", text)
        self.assertIn("d40f8b5536f497cfd907f3c8d0a84715838fb0f5", text)
        self.assertIn("https://x.com/STACCoverflow/status/2130146016577917291", text)
        self.assertNotIn("/Users/", text)
        self.assertIn("ops/holosol/local_proxy.mjs", text)

    def test_local_proxy_health_hides_session_tokens(self) -> None:
        script = Path(__file__).resolve().parents[1] / "tests" / "fleet_holosol_proxy.test.mjs"
        result = subprocess.run(
            ["node", "--test", str(script)],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
