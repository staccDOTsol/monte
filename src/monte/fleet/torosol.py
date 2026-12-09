"""Service records for the toroSOL fleet jobs other than the two keepers.

The inducer, deadzone arber, launch-muleta waver, and empire harvester stay
in staccDOTsol/torosol. This module names the public commits and the launchd
labels. It does not vendor those scripts. ``60_orca_v22_buffer_borrow.ts`` is
a turn-key LP pull and is intentionally absent.
"""

from __future__ import annotations

from dataclasses import dataclass
import re

_COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
_BANNED = ("/Users/", "id.json", "hooked.json", "secret_b64", "claims_run_")


@dataclass(frozen=True)
class FleetJob:
    job_id: str
    label: str
    source_repo: str
    source_commit: str
    source_path: str
    summary: str


FLEET = FleetJob(
    job_id="torosol-fleet",
    label="com.stacc.torosol.fleet",
    source_repo="https://github.com/staccDOTsol/torosol",
    source_commit="95f6d2b18adbbef99f48392163d242fae2d43df6",
    source_path="src/08_fleet_inducer.ts",
    summary=(
        "KeepAlive job for the fleet inducer. The public script simulates "
        "before it broadcasts and treats DRY_RUN=1 as a dry run."
    ),
)

DEADZONE = FleetJob(
    job_id="torosol-deadzone",
    label="com.stacc.torosol.deadzone",
    source_repo="https://github.com/staccDOTsol/torosol",
    source_commit="95f6d2b18adbbef99f48392163d242fae2d43df6",
    source_path="src/27_meteora_deadzone_arber.ts",
    summary=(
        "KeepAlive 10s loop. The public script rejects a min-mid below "
        "0.185, so this record does not lower that floor."
    ),
)

MULETA = FleetJob(
    job_id="torosol-launch-muleta",
    label="com.stacc.torosol.launch-muleta",
    source_repo="https://github.com/staccDOTsol/torosol",
    source_commit="95f6d2b18adbbef99f48392163d242fae2d43df6",
    source_path="src/59_launch_muleta_waver.ts",
    summary=(
        "KeepAlive waver for launched LST pools. This is the script in "
        "torosol, not a separate pump.fun launcher."
    ),
)

EMPIRE = FleetJob(
    job_id="torosol-empire-harvester",
    label="com.stacc.torosol.empire-harvester",
    source_repo="https://github.com/staccDOTsol/torosol",
    source_commit="95f6d2b18adbbef99f48392163d242fae2d43df6",
    source_path="src/26_empire_fee_harvester_v1.ts",
    summary=(
        "StartInterval 300s. The public CLI exits 1 when any lane fails "
        "after writing its report. monte.fleet.empire turns that completed "
        "scan into exit 0 and leaves a crash at exit 1. The harvester "
        "source is not copied."
    ),
)

JOBS = (FLEET, DEADZONE, MULETA, EMPIRE)


def validate_job(job: FleetJob) -> list[str]:
    errors: list[str] = []
    if not _COMMIT_RE.fullmatch(job.source_commit):
        errors.append(f"{job.job_id}: source_commit is not a 40-hex git id")
    if job.source_path.startswith("/") or ".." in job.source_path.split("/"):
        errors.append(f"{job.job_id}: source_path must stay inside the source repo")
    blob = " ".join(
        (job.job_id, job.label, job.source_repo, job.source_commit, job.source_path, job.summary)
    )
    for banned in _BANNED:
        if banned in blob:
            errors.append(f"{job.job_id}: contains {banned}")
    if "60_orca_v22_buffer_borrow" in blob:
        errors.append(f"{job.job_id}: buffer-borrow drain script is excluded")
    return errors


def validate_all() -> list[str]:
    errors: list[str] = []
    for job in JOBS:
        errors.extend(validate_job(job))
    return errors
