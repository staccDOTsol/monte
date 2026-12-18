# Kash arbitrage-incentive research

Offline checks for the dual-EV and N×N notes in `docs/research/kash/`.

## Provenance

- Author: Jarett Dunn (https://github.com/staccDOTsol, https://x.com/staccoverflow).
- Machine: MacBook Pro, user `stacc`, LocalHostName `Jaretts-MacBook-Pro` (inventory mac1, 2026-12-09).
- Original path: `~/.gemini/antigravity/scratch/kash-longtail-stack/research/arb-incentives/`.
- Git: that tree was not a repository (0 commits, no remote).

`kash_exact.py` is the integer curve from `formal/kash/KashCore/Defs.lean`. The original `research/longtail/sim/kash_exact.py` was not in the export. `structural_calibration.py` stands in for `CREATOR_40_AUDIT.json`, which is a live telemetry snapshot and was not committed.

The searcher beacon (`searcher-kit/arb_beacon_and_bot.ts`) was not imported: the export redacted program-id fields, and the tool reads that same live audit snapshot.

## Run

```sh
python3 research/kash/arb-incentives/sim/sim_dual_ev.py
python3 research/kash/arb-incentives/sim/sim_nxn_induction.py
```

UAT on 2026-12-09: both simulations exited 0.

The quote adapter is not a second copy here. It is `KashBundleVenue` in `crates/kash_quote`, an `ExecutionVenue` that packs one unsigned batch. See `docs/research/kash/bundle-execution.md`.
