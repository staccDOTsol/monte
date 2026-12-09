# Fleet launchd jobs

Parameterized macOS launch agents for the toroSOL fleet, the program keeper,
the Blender oracles, and the Holosol gemlog and local proxy. The Mac export
hardcoded `/Users/stacc/...` paths and sourced a gitignored env file. These
templates keep the same supervision shape and substitute paths at install time.

This is a fork record of jobs that were loaded on Williams-MacBook-Pro-2
(LocalHostName `Williams-MacBook-Pro-2`, user `stacc`) on 2026-12-09. It does
not record market data and it does not ship keypairs, seeds, or keyed RPC URLs.

## Install

Copy [`env.example`](env.example) outside the repo. Fill the copy. Leave
`FLEET_DRY_RUN=1` until you intend a job to broadcast. `FLEET_ENV_FILE` points
at a second file, also outside the repo, that holds `SOLANA_RPC_URL`,
`SOLANA_KEYPAIR`, and any oracle key paths. Commit neither file.

From a monte checkout:

```sh
set -a
. /path/outside/repo/fleet.install.env
set +a
PYTHONPATH=src python3 -m monte.fleet.launchd install \
  --dest "${HOME}/Library/LaunchAgents"
```

`FLEET_DRY_RUN=0` is refused unless you also pass `--allow-live`. The installer
writes plists and stops. It does not run `launchctl`. Load a job yourself:

```sh
launchctl bootstrap "gui/$(id -u)" "${HOME}/Library/LaunchAgents/com.stacc.torosol.keeper.plist"
```

`PATH_PREFIX` is derived from the directory that contains `BUN`. Do not put a
home-directory prefix in any value. Empty values are refused.

## What the templates change on purpose

- Paths are `@TOKENS@`. Nothing under `/Users/` is baked in.
- `DRY_RUN` follows `FLEET_DRY_RUN`. Several toroSOL scripts treat `DRY_RUN=1`
  as stronger than `--execute`, so a fresh install does not broadcast.
- Keypair paths and RPC URLs are read from `FLEET_ENV_FILE` at start. They are
  not plist keys.
- The deadzone job does **not** pass `--min-mid-sol 0.0593`. That value was on
  the Mac plist. Public `27_meteora_deadzone_arber.ts` at
  [`95f6d2b`](https://github.com/staccDOTsol/torosol/commit/95f6d2b18adbbef99f48392163d242fae2d43df6)
  rejects anything below `0.185`, so the exported flag would exit immediately
  against the public source. The uncommitted Mac diff lowered the floor to
  `0.02`. That diff is not applied here. The template omits the flag and the
  script default stands.
- `run-program-keeper.sh` does not pass a proceeds-split recipient, a rebate
  address, or `--operator-maintenance` unless the env file sets them. The
  public CLI already defaults those off
  ([`toro-keeper` `5118808`](https://github.com/staccDOTsol/toro-protocol/commit/5118808333162ed25808d154288062bc46afa933)).
  The Mac wrapper passed all three. Restore them only in the env file.
- `com.stacc.keepawake` is `caffeinate -dimsu`. It is a host sleep assertion,
  not a trading service. It is here because that agent was loaded beside the
  fleet.

## Jobs

| Label | Public entrypoint | Mac supervision |
| --- | --- | --- |
| `com.stacc.torosol.keeper` | [`src/03_keeper_service.ts`](https://github.com/staccDOTsol/torosol/blob/95f6d2b18adbbef99f48392163d242fae2d43df6/src/03_keeper_service.ts) | KeepAlive, throttle 10s |
| `com.stacc.torosol.fleet` | [`src/08_fleet_inducer.ts`](https://github.com/staccDOTsol/torosol/blob/95f6d2b18adbbef99f48392163d242fae2d43df6/src/08_fleet_inducer.ts) | KeepAlive, throttle 15s |
| `com.stacc.torosol.deadzone` | [`src/27_meteora_deadzone_arber.ts`](https://github.com/staccDOTsol/torosol/blob/95f6d2b18adbbef99f48392163d242fae2d43df6/src/27_meteora_deadzone_arber.ts) | KeepAlive, 10s loop |
| `com.stacc.torosol.empire-harvester` | [`src/26_empire_fee_harvester_v1.ts`](https://github.com/staccDOTsol/torosol/blob/95f6d2b18adbbef99f48392163d242fae2d43df6/src/26_empire_fee_harvester_v1.ts) via `python -m monte.fleet.empire` | StartInterval 300s. The supervisor module is the toroSOL fleet change. |
| `com.stacc.torosol.launch-muleta` | [`src/59_launch_muleta_waver.ts`](https://github.com/staccDOTsol/torosol/blob/95f6d2b18adbbef99f48392163d242fae2d43df6/src/59_launch_muleta_waver.ts) | KeepAlive, 180s loop |
| `com.stacc.torosol.program-keeper` | [`packages/toro-keeper`](https://github.com/staccDOTsol/toro-protocol/tree/5118808333162ed25808d154288062bc46afa933/packages/toro-keeper) | KeepAlive, throttle 15s |
| `com.stacc.blender.bshort-oracle` | `scripts/bshort-credit-oracle.ts` under `BLENDER_ROOT` | KeepAlive. This file is **not** on [`blender-vaults` `00edf967`](https://github.com/staccDOTsol/blender-vaults/commit/00edf9676e6f70b7c79c8234d03171b98a8357eb). The Mac job called it. Point `BLENDER_ROOT` at a tree that contains it. |
| `com.stacc.blender.oracle-heartbeat` | [`scripts/mainnet-oracle-refresh.ts`](https://github.com/staccDOTsol/blender-vaults/blob/00edf9676e6f70b7c79c8234d03171b98a8357eb/scripts/mainnet-oracle-refresh.ts) | KeepAlive, 30s loop |
| `com.stacc.holosol.gemlog` | [`scripts/gemlog_stream.ts`](https://github.com/staccDOTsol/holosol-iaas/blob/d40f8b5536f497cfd907f3c8d0a84715838fb0f5/scripts/gemlog_stream.ts) | KeepAlive. Log and socket paths are `@STATE_DIR@`, not a home directory. |
| `com.stacc.holosol.local-proxy` | `@HOLOSOL_PROXY_SCRIPT@` | The Mac script lived under Application Support and was not in the export. |
| `com.stacc.keepawake` | `/usr/bin/caffeinate -dimsu` | KeepAlive |

## Left out

- Raw keys, seeds, `.env` contents, and wallet paths from the Mac export.
- `60_orca_v22_buffer_borrow.ts`, a turn-key pull of SOL out of Orca LP
  positions. Not templated and not copied.
- Pump.fun fee-floor material and the mega/mayhem disclosure. Not in this tree.
- Stonkfun, the-book, surebet, and inkling agents. They were on the same Mac
  and are not this fleet.
- `pinlog.sh`. It reads a bearer token.
- `zeroknows-local-router`
  ([`5c4ee53`](https://github.com/staccDOTsol/zeroknows-local-router/commit/5c4ee5317db60152902ae36ca24a53b7c2c6f904))
  is a Windows llama.cpp gateway. It is not the Holosol RPC proxy.
- The uncommitted keeper and fleet edits on the Mac import
  `lib/venue_release/flagship_standby.ts` and `lib/keeper_core_health.ts`.
  Those files were not in the text export, so the edits are not applied.

## Provenance

- toroSOL source at [`95f6d2b`](https://github.com/staccDOTsol/torosol/commit/95f6d2b18adbbef99f48392163d242fae2d43df6).
  Keeper, fleet, deadzone, and launch-muleta last moved in
  [`89af7de`](https://github.com/staccDOTsol/torosol/commit/89af7defe79fa92983f09d965a6342b308828043).
  The empire harvester landed in
  [`4247df7`](https://github.com/staccDOTsol/torosol/commit/4247df7317917383ab1be93d6b3d020cc99fc6f0).
  Launch muleta was introduced in
  [`e755928`](https://github.com/staccDOTsol/torosol/commit/e755928660afa87b731f0abc32af71cc0afcf4fc).
- Program keeper: [`5118808`](https://github.com/staccDOTsol/toro-protocol/commit/5118808333162ed25808d154288062bc46afa933).
- Holosol gemlog multiplexer:
  [`9833e24`](https://github.com/staccDOTsol/holosol-iaas/commit/9833e249dc44ba734245ae0d3b66e2826565bae7),
  on main at
  [`d40f8b5`](https://github.com/staccDOTsol/holosol-iaas/commit/d40f8b5536f497cfd907f3c8d0a84715838fb0f5).
- [@STACCoverflow on the keeper](https://x.com/STACCoverflow/status/2125666552225972382),
  [toroSOL as an LST](https://x.com/STACCoverflow/status/2125316021611528610),
  [Holosol after the hosted RPC lapsed](https://x.com/STACCoverflow/status/2130146016577917291),
  [Holosol on bare metal](https://x.com/STACCoverflow/status/2130174696326881590).
