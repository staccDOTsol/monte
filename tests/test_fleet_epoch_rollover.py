"""UAT for the pure epoch-rollover decisions in the recovered harvester library."""

from __future__ import annotations

from pathlib import Path
import re
import subprocess
import tempfile
import textwrap
import unittest

SOURCE = Path(__file__).resolve().parents[1] / "ops" / "torosol" / "src" / "lib" / "epoch_rollover.ts"


def _pure_javascript() -> str:
    text = SOURCE.read_text(encoding="utf-8")
    start = text.index("export function rolloverPhase")
    end = text.index("/** Build the permissionless stake updates")
    chunk = text[start:end]
    chunk = chunk.replace(
        "}: { slotIndex: number; slotsInEpoch: number }",
        "}",
    )
    chunk = chunk.replace("(accountLocks: number, bytes: number)", "(accountLocks, bytes)")
    chunk = chunk.replace("export function ", "function ")
    return chunk + "\nexport { rolloverPhase, assertRolloverBudget };\n"


class EpochRolloverTests(unittest.TestCase):
    def test_phase_and_budget_match_the_recovered_source(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            module = Path(tmp) / "rollover.mjs"
            module.write_text(_pure_javascript(), encoding="utf-8")
            probe = Path(tmp) / "probe.mjs"
            probe.write_text(
                textwrap.dedent(
                    """\
                    import { rolloverPhase, assertRolloverBudget } from "./rollover.mjs";
                    import assert from "node:assert/strict";
                    assert.equal(rolloverPhase({ slotIndex: 0, slotsInEpoch: 432000 }), "rollover");
                    assert.equal(rolloverPhase({ slotIndex: 5, slotsInEpoch: 432000 }), "rollover");
                    assert.equal(rolloverPhase({ slotIndex: 6, slotsInEpoch: 432000 }), "idle");
                    assert.equal(rolloverPhase({ slotIndex: 431985, slotsInEpoch: 432000 }), "prepare");
                    assert.throws(() => rolloverPhase({ slotIndex: -1, slotsInEpoch: 10 }));
                    assertRolloverBudget(64, 4096);
                    assert.throws(() => assertRolloverBudget(65, 100));
                    assert.throws(() => assertRolloverBudget(1, 4097));
                    """
                ),
                encoding="utf-8",
            )
            result = subprocess.run(["node", str(probe)], check=False, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_harvester_source_has_no_home_directory_or_secret_material(self) -> None:
        root = SOURCE.parents[2]
        for path in root.rglob("*"):
            if not path.is_file():
                continue
            text = path.read_text(encoding="utf-8")
            self.assertNotIn("/Users/", text, str(path))
            self.assertNotIn("fromSecretKey", text, str(path))
            self.assertNotIn("secret_b64", text, str(path))
            self.assertIsNone(re.search(r"\[[0-9]{1,3}(?:,\s*[0-9]{1,3}){31,}\]", text), str(path))


if __name__ == "__main__":
    unittest.main()
