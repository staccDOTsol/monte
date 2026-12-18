# Solana execution

Monte's order path sends a cycle of requests through
`ExecutionVenue::send_batch` (`crates/execution/src/venue.rs`).
`SolanaV1Venue` is that override for Solana: the order manager still emits
`OrderRequest`s, and `send_batch` compiles them into one unsigned
[SIMD-0385](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0385-transaction-v1.md)
transaction (version byte `0x81`, at most 4,096 bytes, signatures left zero).
The venue does not read a key and does not broadcast. A caller that already
has program instructions, such as an Orca Whirlpool instruction from
`monte_venues::orca`, packs those with `pack_unsigned_batch` on the same
backend.

`monte_execution::kash_flash` sizes a Kash lending flash open before that
pack: the USDC borrowed, the fee kept in the vault, and whether a
single-outcome position is still inside its freeze-cliff LTV. The floor of a
complete set comes from the same curve. The on-chain lending program is not
in this tree; the gate is the part execution can apply on its own.

Orca Whirlpool instructions are built in
[`monte_venues::orca`](../venues/market-data/orca.md) and packed by this
backend. Orca is not a `VenueConfig` and not a recorded feed: there is no
recording to measure a queue model from, and a guessed queue would make
simulation disagree with live.

The serializer and the curve were ported from Jarett Dunn's (`staccDOTsol`)
`sdk/src/tx/v1.ts` and `agents/core/kash-math.ts` in
`~/.gemini/antigravity/scratch/kash-longtail-stack` on his MacBook Pro. That
directory was not a git repository. Kash's market program is
`Jr8Bd8efPfNYHW65vZrVzeLbYkzy1oo3QB3i8cYdDcy`, as
[KashDAO's protocol SDK](https://github.com/KashDAO/protocol-sdk-typescript)
documents it. The Whirlpool program is
`whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc`
([orca-so/whirlpools](https://github.com/orca-so/whirlpools)).
