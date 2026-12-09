"""UAT for toroSOL fleet records and the empire exit policy."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import tempfile
import textwrap
import unittest

from monte.fleet.empire import exit_code, main, supervise
from monte.fleet.torosol import JOBS, validate_all

DOCS = Path(__file__).resolve().parents[1] / "docs" / "operations" / "fleet"
BANNED = (
    "/Users/",
    "id.json",
    "hooked.json",
    "secret_b64",
    "Fy61NWqRs2NgMH1vPu6tY518PbBKh6JbN9ydav1QPFay",
    "331nEBz4i3XjyaUHVyHnpw9xBoW7D6P1qMPnUPd76Mth",
)


class TorosolFleetTests(unittest.TestCase):
    def test_records_exclude_the_buffer_borrow_script(self) -> None:
        self.assertEqual(validate_all(), [])
        paths = {job.source_path for job in JOBS}
        self.assertEqual(
            paths,
            {
                "src/08_fleet_inducer.ts",
                "src/27_meteora_deadzone_arber.ts",
                "src/59_launch_muleta_waver.ts",
                "src/26_empire_fee_harvester_v1.ts",
            },
        )
        self.assertNotIn("src/60_orca_v22_buffer_borrow.ts", paths)
        deadzone = next(job for job in JOBS if job.job_id == "torosol-deadzone")
        self.assertIn("0.185", deadzone.summary)
        self.assertNotIn("0.0593", deadzone.summary)

    def test_docs_cite_commits_and_stay_scrubbed(self) -> None:
        expected = {
            "fleet-inducer.md": "89af7defe79fa92983f09d965a6342b308828043",
            "deadzone.md": "0.0593",
            "launch-muleta.md": "e755928660afa87b731f0abc32af71cc0afcf4fc",
            "empire-harvester.md": "monte.fleet.empire",
        }
        for name, needle in expected.items():
            text = (DOCS / name).read_text(encoding="utf-8")
            self.assertIn(needle, text, name)
            for banned in BANNED:
                self.assertNotIn(banned, text, name)
        muleta = (DOCS / "launch-muleta.md").read_text(encoding="utf-8")
        self.assertIn("https://x.com/STACCoverflow/status/2130175497669648506", muleta)
        self.assertIn("not imported", muleta)

    def test_exit_policy_keeps_fatal_failures(self) -> None:
        report = {"totals": {"lanesFailed": 2, "lanesEvaluated": 4}}
        self.assertEqual(exit_code(returncode=0, report=report, report_written=True), 0)
        self.assertEqual(exit_code(returncode=1, report=report, report_written=True), 0)
        self.assertEqual(exit_code(returncode=1, report=report, report_written=False), 1)
        self.assertEqual(
            exit_code(
                returncode=1,
                report={"totals": {"lanesFailed": 0, "lanesEvaluated": 3}},
                report_written=True,
            ),
            1,
        )
        self.assertEqual(exit_code(returncode=2, report=report, report_written=True), 2)
        self.assertEqual(
            exit_code(
                returncode=1,
                report={"totals": {"lanesFailed": True, "lanesEvaluated": 1}},
                report_written=True,
            ),
            1,
        )

    def test_supervisor_reads_a_report_the_child_just_wrote(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp) / "empire_fee_harvester_v1_state.json"
            writer = Path(tmp) / "child.py"
            writer.write_text(
                textwrap.dedent(
                    """\
                    import json, sys
                    json.dump(
                        {"totals": {"lanesFailed": 1, "lanesEvaluated": 2}},
                        open(sys.argv[1], "w"),
                    )
                    raise SystemExit(1)
                    """
                ),
                encoding="utf-8",
            )
            code = supervise([sys_executable(), str(writer), str(state)], state)
            self.assertEqual(code, 0)

            fatal = Path(tmp) / "fatal.py"
            fatal.write_text("raise SystemExit(1)\n", encoding="utf-8")
            self.assertEqual(supervise([sys_executable(), str(fatal)], state), 1)

            cli = main(["--state", str(state), "--", sys_executable(), str(writer), str(state)])
            self.assertEqual(cli, 0)
            self.assertEqual(main(["--state", str(state)]), 2)


def sys_executable() -> str:
    import sys

    return sys.executable


if __name__ == "__main__":
    unittest.main()
