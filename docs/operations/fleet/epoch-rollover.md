# Epoch rollover

`src/62_epoch_rollover_harvester.ts` and `src/lib/epoch_rollover.ts` were
untracked on the fleet Mac and missing from the first text export. They are
not a launchd label. The harvester's default mode reads stake-pool state and
simulates. Live sends still require `DRY_RUN=0` and `--execute`, and the
script loads its signer through torosol's `config.ts`, which is not in this
tree.

`rolloverPhase` treats the first six slots of an epoch as `rollover` and the
last fifteen as `prepare`. `assertRolloverBudget` refuses a transaction over
64 account locks or 4096 bytes. Those two functions are what the unit test
executes, taken from the recovered file.

The rest of the module builds stake-pool update and fee-burn instructions and
needs the torosol checkout (`sanctum`, `lib_v1_atomic_claim`). That half was
not executed here. The recovered bun test under `ops/torosol/tests/` has the
same dependency.

Provenance: untracked files under `~/qwencoin-antigravity/torosol` on
Williams-MacBook-Pro-2, exported 2026-12-09. Public torosol tree:
[95f6d2b](https://github.com/staccDOTsol/torosol/commit/95f6d2b18adbbef99f48392163d242fae2d43df6).
