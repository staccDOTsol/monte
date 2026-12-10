# Solana sparse replay fixture

`mainnet.jsonl` contains 11 decoded observations from seven previously
captured, finalized Solana mainnet transactions at slots 479618396 through
479620661 on 2026-12-10 UTC. Each row carries its source signature, slot,
program and pool, instruction/event positions, finality, and raw token amounts.
The original deterministic capture and source verification were supplied with
the Monte wiring handoff. The fixture hash (SHA-256) is
`23bd2ee2052cd91155b70a9fbdd1af9e4c94f88d89592d363a3a7455490df6f4`.

To independently corroborate a row, request its transaction signature from a
trusted read-only mainnet RPC using `getTransaction`, finalized commitment,
`encoding: "json"`, and `maxSupportedTransactionVersion: 1`. Compare the slot,
status, resolved program, and instruction/event positions. Use an environment
variable for the RPC URL; an RPC response is not an independent finality proof.

From Monte's root:

```sh
scripts/verify_solana_sparse_capture.sh
```

The test imports ten unique observations and excludes one unsupported
PumpSwap event. Seven swaps replay through the normal `feed_replay` entry
point across six instruments, including two distinctly identified Jupiter
legs. Three liquidity changes are retained as archive observations, not trade
prints. Exact duplicates (even with shuffled inputs) do not change output.
The harness rejects conflicting duplicates, unfinalized transactions,
inconsistent identities, mismatched venues, unsafe instrument names, and
negative swap amounts before creating an output directory.

This is deliberately a sparse, offline archive: there is no claim of
contiguous coverage, standalone RPC decoding, on-chain order entry, wallet
access, generated book depth, or live publication. Calls that require
continuous archive coverage fail closed for these partitions.

The same harness also uses the standard `signal_sampling` entry point to
sample both captured Jupiter legs through `VenueEventLoop`. The expected
two-row CSV has SHA-256
`05245e502906c1eaff75fe870ded18a879d2199965de213be49538ecc8fa74af`.

The offline Signal Viewer trace independently replays the same two samples.
It contains both trades and the end-of-packet frame, with empty bid and ask
lists throughout. Its SHA-256 is
`e08aee6fa6a8009835157c069091433bf37bcc8d88863b63b2d03c9cff6a2d44`.
This is offline trace parity, not live-viewer/NATS verification.
