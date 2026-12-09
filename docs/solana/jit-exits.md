# JIT exit instruction data

`crates/solana/src/venues` builds the instruction bytes the exit guard in
`~/perps/jit-metrics/programs/jit-exit-guard` sends to Orca Whirlpools,
Meteora DLMM, and Raydium CLMM. `dispatch_data` is the 9-byte same-slot
prefix (`mode` plus the expected slot). A mismatched slot is `WrongSlot`;
the on-chain custom code for that failure is `0x4a4954`.

Orca decrease is `DecreaseLiquidityV2` plus liquidity, two minimums, and a
trailing zero for "no remaining accounts". Meteora remove appends a 10,000
bps cap before an empty remaining-accounts vector. Raydium decrease is the
discriminator, liquidity, and two zero minimums, with no option byte. The
original guard reads live position liquidity; these functions take the
amount the caller already read.

`tools/solana-jit` holds three classifiers copied or extracted from the
missed JavaScript pack:

- `jit-flow-classifier.mjs` classifies one Raydium CLMM swap from vault balances.
- `orca-swap.mjs` is the same idea for a Whirlpool, without the survey script's RPC client.
- `block-burst.mjs` is the next-block heuristic, without the live searcher address.
- `aggregator-safety.mjs` checks a bearer header with `timingSafeEqual` and caps a house swap at half a token.

Run `node --test tools/solana-jit/*.test.mjs`.

Program ids, as written in the export:

- Orca Whirlpool `whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc`
- Meteora DLMM `LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo`
- Raydium CLMM `CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK`

The Meteora guard was pinned to pool `5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6`. The Orca client named pool `Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE`. The builders do not require those pools.

## Provenance

- `~/perps/jit-metrics/programs/jit-exit-guard/src/{lib,orca,meteora,raydium}.rs`
- `~/perps/jit-metrics/scripts/orca-exit-client.mjs` (read-only builder; no RPC send)
- `~/perps` remote: <https://github.com/the-wintermute-playbook/the-wintermute-playbook.git>
- Orca program: <https://github.com/orca-so/whirlpools>
- Raydium CP swap is cited by the rent-float README: <https://github.com/raydium-io/raydium-cp-swap>
