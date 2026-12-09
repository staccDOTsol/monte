"""UAT for parameterized fleet launchd templates and their wrappers."""

from __future__ import annotations

import os
from pathlib import Path
import plistlib
import stat
import subprocess
import tempfile
import unittest

from monte.fleet.launchd import install, render_all, render_text, required_tokens

REPO = Path(__file__).resolve().parents[1]
OPS = REPO / "ops" / "launchd"

SAMPLE = {
    "MONTE_ROOT": "/srv/monte",
    "TOROSOL_ROOT": "/srv/torosol",
    "TORO_PROTOCOL_ROOT": "/srv/toro-protocol",
    "BLENDER_ROOT": "/srv/blender-vaults",
    "HOLOSOL_ROOT": "/srv/holosol-iaas",
    "HOLOSOL_PROXY_SCRIPT": "/srv/holosol/local-proxy.mjs",
    "BUN": "/usr/local/bin/bun",
    "NODE": "/usr/local/bin/node",
    "PYTHON": "/usr/bin/python3",
    "STATE_DIR": "/var/lib/fleet",
    "LOG_DIR": "/var/log/fleet",
    "FLEET_ENV_FILE": "/etc/fleet/operator.env",
    "FLEET_DRY_RUN": "1",
    "BSHORT_CREDIT_MARKET": "set-by-operator",
}

BANNED = (
    "/Users/",
    "<REDACTED>",
    "hooked.json",
    "id.json",
    "secret_b64",
    "claims_run_",
    "0.0593",
    "Fy61NWqRs2NgMH1vPu6tY518PbBKh6JbN9ydav1QPFay",
    "331nEBz4i3XjyaUHVyHnpw9xBoW7D6P1qMPnUPd76Mth",
    "89VB5UmvopuCFmp5Mf8YPX28fGvvqn79afCgouQuPyhY",
    "4Mb5iTeuXtaspAoLRZLwbTU6o9hb5EfEYqeHRo533DHA",
)


def _plist(text: str) -> dict:
    return plistlib.loads(text.encode("utf-8"))


class FleetLaunchdTests(unittest.TestCase):
    def test_required_tokens_are_the_install_contract(self) -> None:
        self.assertEqual(
            required_tokens(),
            [
                "BLENDER_ROOT",
                "BSHORT_CREDIT_MARKET",
                "BUN",
                "FLEET_DRY_RUN",
                "FLEET_ENV_FILE",
                "HOLOSOL_PROXY_SCRIPT",
                "HOLOSOL_ROOT",
                "LOG_DIR",
                "MONTE_ROOT",
                "NODE",
                "PYTHON",
                "STATE_DIR",
                "TOROSOL_ROOT",
                "TORO_PROTOCOL_ROOT",
            ],
        )

    def test_render_refuses_home_directory_values_and_empty_tokens(self) -> None:
        bad = dict(SAMPLE)
        bad["TOROSOL_ROOT"] = "/Users/stacc/qwencoin-antigravity/torosol"
        with self.assertRaises(ValueError):
            render_all(bad)
        empty = dict(SAMPLE)
        empty["BUN"] = "  "
        with self.assertRaises(ValueError):
            render_all(empty)
        missing = dict(SAMPLE)
        del missing["NODE"]
        with self.assertRaises(KeyError):
            render_all(missing)

    def test_live_dry_run_requires_an_explicit_flag(self) -> None:
        live = dict(SAMPLE)
        live["FLEET_DRY_RUN"] = "0"
        with self.assertRaises(ValueError):
            install(Path(tempfile.mkdtemp()), live)
        with tempfile.TemporaryDirectory() as tmp:
            written = install(Path(tmp), live, allow_live=True)
            self.assertEqual(len(written), 11)

    def test_rendered_plists_parse_and_stay_scrubbed(self) -> None:
        rendered = render_all(SAMPLE)
        self.assertEqual(len(rendered), 11)
        for name, text in rendered.items():
            for banned in BANNED:
                self.assertNotIn(banned, text, name)
            job = _plist(text)
            self.assertEqual(job["Label"], name[: -len(".plist")])
            self.assertNotIn("@", "".join(job["ProgramArguments"]))
            if name != "com.stacc.keepawake.plist":
                self.assertEqual(job["EnvironmentVariables"]["DRY_RUN"], "1")
                self.assertEqual(job["EnvironmentVariables"]["PATH"].split(":")[0], "/usr/local/bin")

        keeper = _plist(rendered["com.stacc.torosol.keeper.plist"])
        self.assertEqual(keeper["ProgramArguments"][-1], "/srv/torosol/src/03_keeper_service.ts")
        self.assertTrue(keeper["KeepAlive"])
        self.assertEqual(keeper["ThrottleInterval"], 10)

        deadzone = _plist(rendered["com.stacc.torosol.deadzone.plist"])
        self.assertIn("--loop", deadzone["ProgramArguments"])
        self.assertIn("10000", deadzone["ProgramArguments"])
        self.assertNotIn("--min-mid-sol", deadzone["ProgramArguments"])

        empire = _plist(rendered["com.stacc.torosol.empire-harvester.plist"])
        self.assertEqual(empire["StartInterval"], 300)
        self.assertNotIn("KeepAlive", empire)
        self.assertEqual(empire["RunAtLoad"], False)
        self.assertEqual(
            empire["ProgramArguments"][2:5],
            ["/usr/bin/python3", "-m", "monte.fleet.empire"],
        )

        muleta = _plist(rendered["com.stacc.torosol.launch-muleta.plist"])
        self.assertIn("180000", muleta["ProgramArguments"])
        self.assertIn("--max-waves-per-day", muleta["ProgramArguments"])

        gemlog = _plist(rendered["com.stacc.holosol.gemlog.plist"])
        self.assertEqual(gemlog["EnvironmentVariables"]["GEMLOG_FILE"], "/var/lib/fleet/gemlog.txt")
        self.assertEqual(gemlog["EnvironmentVariables"]["GEMLOG_SOCK"], "/var/lib/fleet/gemlog.sock")

        awake = _plist(rendered["com.stacc.keepawake.plist"])
        self.assertEqual(awake["ProgramArguments"], ["/usr/bin/caffeinate", "-dimsu"])

    def test_templates_and_wrappers_have_no_banned_material(self) -> None:
        # The install README names the Mac path prefix and the deadzone flag
        # that were removed. The files launchd would load must not.
        paths = list((OPS / "templates").glob("*.plist"))
        paths.extend([OPS / "run-with-env.sh", OPS / "run-program-keeper.sh", OPS / "env.example"])
        for path in paths:
            text = path.read_text(encoding="utf-8")
            for banned in BANNED:
                self.assertNotIn(banned, text, str(path))

    def test_unresolved_placeholder_is_an_error(self) -> None:
        with self.assertRaises(KeyError):
            render_text("run @BUN@\n", {})

    def test_wrappers_fail_closed_without_secrets(self) -> None:
        env_sh = OPS / "run-with-env.sh"
        keeper_sh = OPS / "run-program-keeper.sh"
        for script in (env_sh, keeper_sh):
            self.assertTrue(script.stat().st_mode & stat.S_IXUSR)
            syntax = subprocess.run(["sh", "-n", str(script)], check=False)
            self.assertEqual(syntax.returncode, 0, script.name)

        missing_args = subprocess.run([str(env_sh)], check=False, capture_output=True, text=True)
        self.assertEqual(missing_args.returncode, 1)
        self.assertIn("missing command", missing_args.stderr)

        missing_file = subprocess.run(
            [str(env_sh), "/bin/true"],
            check=False,
            capture_output=True,
            text=True,
            env={**os.environ, "FLEET_ENV_FILE": "/tmp/fleet-uat-missing.env"},
        )
        self.assertEqual(missing_file.returncode, 1)
        self.assertIn("does not exist", missing_file.stderr)

        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / "operator.env"
            env_file.write_text("FLEET_UAT_MARKER=present\n", encoding="utf-8")
            shown = subprocess.run(
                [str(env_sh), "/usr/bin/printenv", "FLEET_UAT_MARKER"],
                check=False,
                capture_output=True,
                text=True,
                env={**os.environ, "FLEET_ENV_FILE": str(env_file)},
            )
            self.assertEqual(shown.returncode, 0, shown.stderr)
            self.assertEqual(shown.stdout.strip(), "present")

        refused = subprocess.run(
            [str(keeper_sh)],
            check=False,
            capture_output=True,
            text=True,
            env={
                "TORO_PROTOCOL_ROOT": "/srv/toro-protocol",
                "NODE": "/usr/bin/node",
                "SOLANA_RPC_URL": "http://127.0.0.1:8899",
                "PATH": "/usr/bin:/bin",
            },
        )
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("SOLANA_KEYPAIR", refused.stderr)


if __name__ == "__main__":
    unittest.main()
