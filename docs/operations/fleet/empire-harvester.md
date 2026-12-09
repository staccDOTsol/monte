# Empire harvester

`com.stacc.torosol.empire-harvester` was the only fleet label whose last
launchd exit was 1 on 2026-12-09. It runs
`src/26_empire_fee_harvester_v1.ts --execute` every 300 seconds, without
KeepAlive. Source:
[torosol `95f6d2b`](https://github.com/staccDOTsol/torosol/blob/95f6d2b18adbbef99f48392163d242fae2d43df6/src/26_empire_fee_harvester_v1.ts),
from [`4247df7`](https://github.com/staccDOTsol/torosol/commit/4247df7317917383ab1be93d6b3d020cc99fc6f0).

## What was wrong

The CLI writes its report and then sets `process.exitCode = 1` when
`lanesFailed > 0`. launchd records that as a failed interval even though the
scan finished. A thrown error before the report, including a missing manager
key, is a different failure and should stay exit 1. The Mac log was not in
the export, so this does not claim which of the two happened on that boot.
Both are real, and the exit-code bug is visible in the public CLI.

## What this repo does

`python -m monte.fleet.empire --state <report.json> -- <harvester command>`
reaps the child.

- Child exit 0 stays 0.
- Child exit 1 after a new report with `lanesFailed > 0` and
  `lanesEvaluated >= lanesFailed` becomes 0.
- Child exit 1 with no new report, a report that does not say a lane failed,
  or any other status, stays as it is.

The harvester script is not copied. It loads signing material from a vault
directory and builds fee-claim transactions. That stays in the torosol
checkout the operator already has. `DRY_RUN=1` in the launchd template still
overrides `--execute` inside that script, so a fresh install does not broadcast.

`src/60_orca_v22_buffer_borrow.ts` is a turn-key pull of SOL from LP
positions. It is not a fleet job and it is not in this tree.
