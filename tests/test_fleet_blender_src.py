"""UAT for the recovered Blender navigation worker and hype link parser."""

from __future__ import annotations

from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1] / "ops" / "torosol"
NAV = ROOT / "web" / "blender-program-navigation"
HYPE = ROOT / "web" / "src" / "lib" / "hypeLink.ts"


class BlenderSourceTests(unittest.TestCase):
    def test_navigation_worker(self) -> None:
        result = subprocess.run(
            ["node", "test.mjs"],
            cwd=NAV,
            check=False,
            capture_output=True,
            text=True,
        )
        combined = result.stdout + result.stderr
        self.assertEqual(result.returncode, 0, combined)
        self.assertIn("Passed:", result.stdout)

    def test_built_bundles_were_not_copied(self) -> None:
        bundled = list(ROOT.rglob("index-*.js")) + list(ROOT.rglob("TradingTerminal-*.js"))
        self.assertEqual(bundled, [])

    def test_hype_link_rejects_unsafe_urls(self) -> None:
        bun = shutil.which("bun")
        if bun is None:
            self.skipTest("bun is not installed")
        built = Path("/tmp/hype-uat.mjs")
        build = subprocess.run(
            [bun, "build", str(HYPE), "--outfile", str(built), "--format", "esm"],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(build.returncode, 0, build.stdout + build.stderr)
        probe = r"""
import { parseHypeBacklink, resolveHypeBacklink } from "/tmp/hype-uat.mjs";
import assert from "node:assert/strict";
assert.equal(parseHypeBacklink("http://example.com"), null);
assert.equal(parseHypeBacklink("https://user:pass@example.com/"), null);
assert.equal(parseHypeBacklink("off"), null);
const ok = parseHypeBacklink("https://noflowers.fyi/path", "Hello");
assert.equal(ok.url, "https://noflowers.fyi/path");
assert.equal(ok.label, "Hello");
assert.equal(resolveHypeBacklink({}).url, "https://noflowers.fyi");
"""
        result = subprocess.run(["node", "--input-type=module", "-e", probe], check=False, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
