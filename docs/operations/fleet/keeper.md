# Flagship keeper

`com.stacc.torosol.keeper` is the KeepAlive job that runs
`src/03_keeper_service.ts` from a toroSOL checkout. On the fleet Mac it was
kept awake with `caffeinate -i`, restarted 10 seconds after a crash, and
logged under the checkout's `state/` directory.

The public script is the self-tuning LST keeper: it rebalances the flagship
pool against stake-pool NAV, collects fees, and can wave the pool when it is
not in dry-run. That behavior stays in
[torosol `95f6d2b`](https://github.com/staccDOTsol/torosol/commit/95f6d2b18adbbef99f48392163d242fae2d43df6)
([`03_keeper_service.ts`](https://github.com/staccDOTsol/torosol/blob/95f6d2b18adbbef99f48392163d242fae2d43df6/src/03_keeper_service.ts)).
The last commit that touched the file is
[`89af7de`](https://github.com/staccDOTsol/torosol/commit/89af7defe79fa92983f09d965a6342b308828043).
This repo records the service. It does not copy the keeper.

## Why it is a service record

monte's own services are long-running processes with an explicit config and no
secrets in git. This keeper is the same shape on macOS: a launchd label, a
working directory, and an env file that stays outside the checkout. The
template defaults `DRY_RUN=1`. The Mac job did not. Treat a live run as an
operator choice, not as the default in this tree.

The Mac's uncommitted diff paused the loop when a core account was missing
instead of throwing. `ops/torosol/src/lib/keeper_core_health.ts` is that probe.
It compares four accounts with the public program ids in `ops/torosol/src/config.ts`.
Keypair loaders from torosol's `config.ts` are not copied. The flagship standby
helper that the same diff imported lives with the venue-release sources.

## Provenance

Jarett Dunn described the keeper's two-minute reposition on
[2026-11-25](https://x.com/STACCoverflow/status/2125666552225972382), and the
LST it serves on
[2026-11-24](https://x.com/STACCoverflow/status/2125316021611528610).
The launchd plist this label replaces was exported from
`~/Library/LaunchAgents` on Williams-MacBook-Pro-2 on 2026-12-09. Home-directory
paths and the env file were not copied.
