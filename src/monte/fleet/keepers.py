"""Service records for the two keepers that were loaded on the fleet Mac.

The flagship keeper is ``src/03_keeper_service.ts`` in staccDOTsol/torosol.
The program keeper is ``@staccdot/toro-keeper`` in staccDOTsol/toro-protocol.
Neither record carries a keypair path, an RPC URL, or a proceeds recipient.
"""

from __future__ import annotations

from dataclasses import dataclass
import re

_COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
_BANNED = (
    "/Users/",
    "id.json",
    "hooked.json",
    "secret_b64",
    "claims_run_",
)


@dataclass(frozen=True)
class KeeperJob:
    """One keeper, addressed by its public source rather than a local secret."""

    job_id: str
    label: str
    source_repo: str
    source_commit: str
    source_path: str
    summary: str


KEEPER = KeeperJob(
    job_id="torosol-keeper",
    label="com.stacc.torosol.keeper",
    source_repo="https://github.com/staccDOTsol/torosol",
    source_commit="95f6d2b18adbbef99f48392163d242fae2d43df6",
    source_path="src/03_keeper_service.ts",
    summary=(
        "KeepAlive launchd job for the flagship LST keeper. "
        "The public script reads DRY_RUN from the environment. "
        "The launchd template defaults that to 1."
    ),
)

PROGRAM_KEEPER = KeeperJob(
    job_id="toro-program-keeper",
    label="com.stacc.torosol.program-keeper",
    source_repo="https://github.com/staccDOTsol/toro-protocol",
    source_commit="5118808333162ed25808d154288062bc46afa933",
    source_path="packages/toro-keeper/src/cli.ts",
    summary=(
        "KeepAlive launchd job for the permissionless toro-protocol crank. "
        "Broadcast, operator maintenance, and any proceeds split stay off "
        "unless the operator env file sets them."
    ),
)

JOBS = (KEEPER, PROGRAM_KEEPER)


def validate_job(job: KeeperJob) -> list[str]:
    """Return human-readable problems. An empty list means the record is safe to commit."""
    errors: list[str] = []
    if not _COMMIT_RE.fullmatch(job.source_commit):
        errors.append(f"{job.job_id}: source_commit is not a 40-hex git id")
    if job.source_path.startswith("/") or ".." in job.source_path.split("/"):
        errors.append(f"{job.job_id}: source_path must stay inside the source repo")
    if not job.source_repo.startswith("https://github.com/staccDOTsol/"):
        errors.append(f"{job.job_id}: source_repo must be a public staccDOTsol URL")
    blob = " ".join(
        (
            job.job_id,
            job.label,
            job.source_repo,
            job.source_commit,
            job.source_path,
            job.summary,
        )
    )
    for banned in _BANNED:
        if banned in blob:
            errors.append(f"{job.job_id}: contains {banned}")
    return errors


def validate_all() -> list[str]:
    errors: list[str] = []
    seen: set[str] = set()
    for job in JOBS:
        if job.job_id in seen or job.label in seen:
            errors.append(f"duplicate id or label {job.job_id}")
        seen.add(job.job_id)
        seen.add(job.label)
        errors.extend(validate_job(job))
    return errors
