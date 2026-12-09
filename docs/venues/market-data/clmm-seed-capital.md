# CLMM seed capital

The quote value of the liquidity active in a Uniswap v3 or v4 tick, marked at
the pool's current square-root price:

`L * (2 * s - sa - s^2 / sb)`

`s` is the pool's square-root price, and `sa` and `sb` are the square-root
prices of the active tick and the next one. Local depth is `L * s / 2`. The
depth-to-capital multiplier is local depth divided by that seed value,
`s / (2 * (2 * s - sa - s^2 / sb))`.

`PoolBook::active_seed_capital` computes it from the pool the
[Uniswap v3](univ3.md) and [Uniswap v4](univ4.md) recorders already draw.
It does not change the levels those recorders publish.

## Provenance

The identity is `clmmSeedCapital` in `Cascades/DiscreteCLMM.lean` from
cascades-lean v2.0. The two commits were unpushed on
`~/.gemini/antigravity/scratch/cascades-lean` (Jarett's MacBook Pro), branch
`v2-upgrade`, remote
[staccDOTsol/cascades-lean](https://github.com/staccDOTsol/cascades-lean):

- `0d955473` (2026-12-02 21:38 -0400), five modules, parent `c43370d`
- `ebba30b6` (2026-12-02 21:47 -0400), the v2.0 notes

`lake build` of that tree against Mathlib `v4.36.0` completed (6618 jobs).
The Lean sources are not vendored here; the identity the book uses is the one
those proofs check.
