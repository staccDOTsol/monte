# Orca Whirlpool accounts

Orca Whirlpools (`whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc`) are a Solana
concentrated-liquidity AMM. `crates/venues/src/orca/` decodes a pool account
and a position account and turns a position's liquidity and tick range into
token amounts. It also builds the instruction payloads for initializing a
pool, a dynamic tick array, a Token-2022 position, and an increase of
liquidity.

This is not a recorded feed and not a `VenueConfig`. Nothing here subscribes
to a pool or writes segments. A strategy cannot simulate fills until the pool
is recorded and its queue model is measured. Instruction bytes are packed by
the [Solana execution backend](../../concepts/solana-execution.md), which is
the path a venue's `send_batch` uses for one Solana transaction.

## What a pool account holds

The decoder checks the 8-byte discriminator `sha256("account:Whirlpool")`
and then reads the fields Orca's `Whirlpool` account stores, including the
discriminator:

| Offset | Field |
| --- | --- |
| 41 | tick spacing (`u16`) |
| 45 | fee rate, in hundredths of a basis point (`u16`) |
| 49 | active liquidity (`u128`) |
| 65 | sqrt price, Q64.64 (`u128`) |
| 81 | current tick (`i32`) |
| 101 | token mint A |
| 181 | token mint B |

A position account (`sha256("account:Position")`) stores the whirlpool at
byte 8, liquidity as a `u128` at byte 72, and the lower and upper ticks at
bytes 88 and 92.

## Token amounts

Sqrt price for a tick is Orca's integer `sqrt_price_from_tick_index` (tick 0
is `2^64`). Amounts use the floor of Orca's `get_amount_delta_a` and
`get_amount_delta_b`:

- current tick below the range: the position is entirely token A
- current tick at or above the upper tick: entirely token B
- otherwise both tokens, between the current sqrt price and the nearer bound

Those amounts are the tokens the position holds. They are not a mark and not
a price.

## Provenance

The offsets and the instruction layouts are the ones in Jarett Dunn's
(`staccDOTsol`) `ops/orca_portfolio.ts` and `ops/seed_orca_pol_mesh.ts`,
exported from `~/.gemini/antigravity/scratch/kash-longtail-stack` on his
MacBook Pro. That directory was not a git repository. The layouts match the
[Whirlpool program](https://github.com/orca-so/whirlpools). The live seeder,
its key loader, and its registry snapshot are not in this tree.
