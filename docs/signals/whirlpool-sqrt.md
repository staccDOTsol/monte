# WhirlpoolSqrt

Q64.64 square root of the price at one Orca Whirlpool tick.

```python
WhirlpoolSqrt(tick)
```

| Parameter | Type | Description |
| --- | --- | --- |
| `tick` | int | Whirlpool tick, from `-443636` to `443636`. |

`WhirlpoolSqrt(0)` is `2^64`. The value is an integer, not a float, so the
Q64 scale is exact. It does not subscribe to a book: the tick is a parameter.
A Solana Whirlpool is not an EVM log stream, so this is not an `OnchainVenue`
and `ORCA` is not a recorded venue.

The implementation is [`monte_core::orca::tick_sqrt_q64`](../../crates/core/src/orca.rs),
re-exported by the venue crate as `monte_venues::orca::tick_sqrt_q64`. The
signal registry builds it, which is the same path sampling and strategies use
for every other signal.

The multipliers are the ones in the fleet Mac's untracked
`src/lib/venue_release/flagship_math.ts` (Williams-MacBook-Pro-2, exported
2026-12-09), which match the Whirlpool program's tick math. Public torosol
tree: [95f6d2b](https://github.com/staccDOTsol/torosol/commit/95f6d2b18adbbef99f48392163d242fae2d43df6).
