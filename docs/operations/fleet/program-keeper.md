# Program keeper

`com.stacc.torosol.program-keeper` runs the permissionless
[`toro-keeper`](https://github.com/staccDOTsol/toro-protocol/tree/5118808333162ed25808d154288062bc46afa933/packages/toro-keeper)
CLI. The package discovers `toro-protocol` accounts, simulates cranks, and
submits only when `--execute` is passed and the bounty clears the fee. The
published default floor is 0.25 SOL
([`5118808`](https://github.com/staccDOTsol/toro-protocol/commit/5118808333162ed25808d154288062bc46afa933)).

## What the Mac wrapper added

The exported shell always passed `--execute`, `--operator-maintenance`, a
proceeds-split recipient, and a rebate address, and it pointed `--keypair` at
a home-directory wallet file. Those do not belong in git.

`ops/launchd/run-program-keeper.sh` requires `SOLANA_RPC_URL` and
`SOLANA_KEYPAIR` from the operator env file and otherwise uses the CLI's safe
defaults. `--execute`, `--operator-maintenance`, a proceeds recipient, and a
rebate address are added only when the env file sets them. There is no default
wallet path.

## Provenance

The plist on Williams-MacBook-Pro-2 started that wrapper from
`~/Library/Application Support/torosol/run_program_keeper.sh` with working
directory `toro-launchpad-v2/packages/toro-keeper`. The remote of that
checkout is
[staccDOTsol/toro-protocol](https://github.com/staccDOTsol/toro-protocol).
The keeper's role in the LST flywheel is the same one described with the
flagship keeper on
[2026-11-25](https://x.com/STACCoverflow/status/2125666552225972382).
