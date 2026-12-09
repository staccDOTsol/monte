"""UAT for the recovered Orca flagship tick math."""

from __future__ import annotations

from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import textwrap
import unittest

ROOT = Path(__file__).resolve().parents[1] / "ops" / "torosol"
MATH = ROOT / "src" / "lib" / "venue_release" / "flagship_math.ts"


def _javascript() -> str:
    text = MATH.read_text(encoding="utf-8")
    text = re.sub(r": (?:bigint|number|boolean)", "", text)
    text = text.replace("export const ", "const ").replace("export function ", "function ")
    return text + "\nexport { tickSqrt, grossReceipt, positionAmounts };\n"


class VenueReleaseTests(unittest.TestCase):
    def test_tick_endpoints_and_fee_rounding(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            module = Path(tmp) / "math.mjs"
            module.write_text(_javascript(), encoding="utf-8")
            probe = Path(tmp) / "probe.mjs"
            probe.write_text(
                textwrap.dedent(
                    """\
                    import { tickSqrt, grossReceipt, positionAmounts } from "./math.mjs";
                    import assert from "node:assert/strict";
                    assert.equal(tickSqrt(-443636), 4295048016n);
                    assert.equal(tickSqrt(-1), 18445821805675392311n);
                    assert.equal(tickSqrt(0), 1n << 64n);
                    assert.equal(tickSqrt(443636), 79226673515401279992447579055n);
                    assert.equal(grossReceipt(1n, 500, 10000n), 2n);
                    assert.equal(grossReceipt(10000n, 500, 10n), 10010n);
                    const lo = tickSqrt(-32), hi = tickSqrt(32);
                    assert.equal(positionAmounts(lo, hi, lo - 1n, 123456n, false).b, 0n);
                    assert.equal(positionAmounts(lo, hi, hi + 1n, 123456n, false).a, 0n);
                    """
                ),
                encoding="utf-8",
            )
            result = subprocess.run(["node", str(probe)], check=False, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_no_embedded_secret_and_no_buffer_borrow(self) -> None:
        paths = [path for path in ROOT.rglob("*") if path.is_file()]
        self.assertGreaterEqual(len(paths), 10)
        for path in paths:
            text = path.read_text(encoding="utf-8")
            self.assertNotIn("/Users/", text, str(path))
            self.assertNotIn("secret_b64", text, str(path))
            self.assertIsNone(re.search(r"\[[0-9]{1,3}(?:,\s*[0-9]{1,3}){63}\]", text), str(path))
        names = {path.name for path in paths}
        self.assertNotIn("60_orca_v22_buffer_borrow.ts", names)

    def test_full_bun_suite_when_bun_is_installed(self) -> None:
        bun = shutil.which("bun")
        if bun is None:
            self.skipTest("bun is not installed")
        result = subprocess.run(
            [bun, "test", "flagship_math.test.ts"],
            cwd=MATH.parent,
            check=False,
            capture_output=True,
            text=True,
        )
        combined = result.stdout + result.stderr
        self.assertEqual(result.returncode, 0, combined)
        self.assertIn("3 pass", combined)


if __name__ == "__main__":
    unittest.main()
