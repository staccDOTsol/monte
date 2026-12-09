# Launch muleta

`com.stacc.torosol.launch-muleta` runs `src/59_launch_muleta_waver.ts` with
`--all --loop --interval-ms 180000 --cooldown-ms 600000 --max-waves-per-day 24`.
The script repositions launched LST pools around stake-pool NAV. It defaults
to dry-run. Live sends need `DRY_RUN=0` and `--execute`. Source:
[torosol `95f6d2b`](https://github.com/staccDOTsol/torosol/blob/95f6d2b18adbbef99f48392163d242fae2d43df6/src/59_launch_muleta_waver.ts),
introduced in
[`e755928`](https://github.com/staccDOTsol/torosol/commit/e755928660afa87b731f0abc32af71cc0afcf4fc).

This is not the pump.fun mint described in the
[2026-12-08 sitrep](https://x.com/STACCoverflow/status/2130175497669648506).
That post is a different launcher. It is not imported. The waver here is the
LST script in torosol.

The Mac job was KeepAlive with a 30 second throttle and `DRY_RUN=0`. The
template keeps the loop flags and takes `DRY_RUN` from `FLEET_DRY_RUN`.
