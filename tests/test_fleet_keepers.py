"""UAT for the keeper service records."""

from __future__ import annotations

from pathlib import Path
import unittest

from monte.fleet.keepers import JOBS, validate_all

DOCS = Path(__file__).resolve().parents[1] / "docs" / "operations" / "fleet"
BANNED = (
    "/Users/",
    "id.json",
    "hooked.json",
    "secret_b64",
    "Fy61NWqRs2NgMH1vPu6tY518PbBKh6JbN9ydav1QPFay",
    "331nEBz4i3XjyaUHVyHnpw9xBoW7D6P1qMPnUPd76Mth",
)


class FleetKeeperTests(unittest.TestCase):
    def test_records_are_public_and_scrubbed(self) -> None:
        self.assertEqual(validate_all(), [])
        ids = [job.job_id for job in JOBS]
        self.assertEqual(ids, ["torosol-keeper", "toro-program-keeper"])
        self.assertTrue(JOBS[0].source_path.endswith("03_keeper_service.ts"))
        self.assertTrue(JOBS[1].source_path.endswith("cli.ts"))

    def test_docs_name_the_source_commits_and_no_secrets(self) -> None:
        keeper = (DOCS / "keeper.md").read_text(encoding="utf-8")
        program = (DOCS / "program-keeper.md").read_text(encoding="utf-8")
        self.assertIn("95f6d2b18adbbef99f48392163d242fae2d43df6", keeper)
        self.assertIn("https://x.com/STACCoverflow/status/2125666552225972382", keeper)
        self.assertIn("5118808333162ed25808d154288062bc46afa933", program)
        self.assertIn("SOLANA_KEYPAIR", program)
        for text in (keeper, program):
            for banned in BANNED:
                self.assertNotIn(banned, text)


if __name__ == "__main__":
    unittest.main()
