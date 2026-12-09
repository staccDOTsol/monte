"""Exit policy for the empire fee-harvester launchd job.

staccDOTsol/torosol at 95f6d2b sets ``process.exitCode = 1`` after a finished
scan when any lane failed. launchd's ``StartInterval`` then reports the job
as failing. On 2026-12-09 that label's last exit was 1.

A finished report with failed lanes is a per-venue result. A missing key, a
refused RPC, or an exception before the report is fatal and stays exit 1.

This module does not harvest, sign, or broadcast. It only reaps a child
process the operator points at a toroSOL checkout.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import sys
from typing import Any


def exit_code(*, returncode: int, report: dict[str, Any] | None, report_written: bool) -> int:
    """Map a child status to the launchd status.

    Exit 0 when the child already exited 0, or when it exited 1 after writing
    a report whose ``lanesFailed`` count is positive and no larger than
    ``lanesEvaluated``. Every other status is preserved, and a bare exit 1
    with no such report stays 1.
    """
    if returncode == 0:
        return 0
    if returncode != 1 or not report_written or not isinstance(report, dict):
        return returncode
    totals = report.get("totals")
    if not isinstance(totals, dict):
        return 1
    failed = totals.get("lanesFailed")
    evaluated = totals.get("lanesEvaluated")
    if type(failed) is int and failed > 0 and type(evaluated) is int and evaluated >= failed:
        return 0
    return 1


def _mtime_ns(path: Path) -> int | None:
    try:
        return path.stat().st_mtime_ns
    except OSError:
        return None


def supervise(argv: list[str], state_path: Path) -> int:
    """Run ``argv`` and apply :func:`exit_code` to ``state_path``."""
    if not argv:
        raise ValueError("empire supervisor requires a child command")
    before = _mtime_ns(state_path)
    completed = subprocess.run(argv, check=False)
    after = _mtime_ns(state_path)
    written = after is not None and (before is None or after > before)
    report: dict[str, Any] | None = None
    if written:
        try:
            loaded = json.loads(state_path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, json.JSONDecodeError):
            written = False
        else:
            if isinstance(loaded, dict):
                report = loaded
            else:
                written = False
    return exit_code(returncode=completed.returncode, report=report, report_written=written)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Reap the empire fee harvester")
    parser.add_argument("--state", required=True, type=Path)
    parser.add_argument("child", nargs=argparse.REMAINDER)
    args = parser.parse_args(argv)
    child = args.child
    if child and child[0] == "--":
        child = child[1:]
    if not child:
        print("pass the harvester command after --", file=sys.stderr)
        return 2
    try:
        return supervise(child, args.state)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
