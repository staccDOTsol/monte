# Held out of this fold

These paths were in the Mac export and were not committed.

## Not wired into a monte app

The Blender terminal (`app/src/components/**`) and its `bun:test` files import
`client.ts`, `config.ts`, and `wallet/mainnetTx.ts`, which were already tracked
in blender-vaults and were not in this export. Monte's apps are
`apps/live-viewer` and `apps/docs`. Rebuilding that terminal on the live viewer
would invent the missing transaction builders. It stays out.

`tools/solana-jit` classifies historical swap logs. Monte has no Solana trade
recording to attach them to, so they are not a feed parser.

## Missing dependencies

The Blender Vaults React tree (`app/src/components/**`, `app/src/mainnet/composition.ts`, `packages/sdk/src/instructions/*.ts`, and their `bun:test` files) imports `app/src/mainnet/client.ts`, `config.ts`, `wallet/mainnetTx.ts`, and SDK `constants.js`, `crypto.js`, and `pdas.js`. Those were already tracked in <https://github.com/staccDOTsol/blender-vaults> and were not in this export (no `tracked.diff` for that repo). The tests cannot be run. `to_atoms` / `from_atoms` in `crates/solana` is the one pure function from `amounts.ts` that stood alone.

`discover-jit-targets.test.mjs` reads `jit-swap.ts`, which was also absent, so the CLMM ranker was not copied.

## Not this work

- `~/rent-float/examples/qwen-*`, `solana-lm-7m`, and `onchain72b`: model weights and on-chain inference, not the flash loop.
- `elementals-live`, birth-image procreation, and the pump-launch playbook.
- Legal notes (`APPEAL`, `ICO-complaint`, `CPS-ROAR`).

## Not safe to publish as-is

- `research/marinade-surfpool/challenge-*`: probes aimed at third-party programs (oracle updates, donation extremes, liquidation setup, burn sync). They are not folded in.
- Scripts that read `~/.config/solana/id.json`, `.env`, or a keyed RPC URL (`rpc-config.mjs`, preflight and simulate scripts, `probe-harmonic-auth.mjs`).
- `analyze-ecosystem-block-bursts.mjs` hardcodes a live searcher address. Only the pure heuristic was kept, in `tools/solana-jit/block-burst.mjs`.
- Receipt JSON under `blender-vaults/docs/receipts` and `docs/receipts/blender-venue-funding-2026-12-03.json`: live balance and funding snapshots.
- `perps/tracked.diff` notes four redacted secret-looking lines and includes `pump-sandwich-metrics`. That diff was not applied.

Token amounts in the UI still go through the missing `mainnetTx.ts`. Nothing here signs or broadcasts.
