# Dropped from this fold

These were in the Mac export and are not in the branch. They do not plug into
a monte venue, strategy, execution venue, feed, or app, so they were not kept
as a side stack.

- Rent-float quote, lamport settlement, and the outer market instruction
  (`~/rent-float`). Host-side account math, not an `ExecutionVenue`.
- Version-0 address lookup tails. Transaction v1, which `SolanaFlashVenue`
  emits, has no lookup tables.
- `tools/solana-jit` classifiers. They read historical logs. Monte has no
  Solana trade recording to attach them to.
- The Blender terminal (`app/src/components/**`). It imports `client.ts`,
  `config.ts`, and `wallet/mainnetTx.ts`, which were not in the export, so it
  cannot be rebuilt on `apps/live-viewer`.
- Jupiter and Marginfi instruction bytes (`flash.mjs` was not exported).
  Submits for those prefixes are refused. Their `venue_capabilities` entries
  only stop a strategy from assuming a book adapter.
- `research/marinade-surfpool/challenge-*`, pump-launch material, keyed RPC
  URLs, key files, and live balance receipts.
- Qwen and on-chain inference examples under `~/rent-float/examples`.
- `elementals-live`, birth-image procreation, and the legal notes under `~/perps`.
