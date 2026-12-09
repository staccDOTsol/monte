//! Exact Kash prediction-market curve math.
//!
//! The curve is the Pythagorean L2 cost used by the Kash market program
//! `Jr8Bd8efPfNYHW65vZrVzeLbYkzy1oo3QB3i8cYdDcy` (documented by
//! [KashDAO's protocol SDK](https://github.com/KashDAO/protocol-sdk-typescript)).
//! Buying grows reserve `R` and aggregate `A`; a complete set of one share of
//! every outcome has a floor of `R * q / ceil(sqrt(A * n))`.
//!
//! This is a port of Jarett Dunn's (`staccDOTsol`) `agents/core/kash-math.ts`
//! from `~/.gemini/antigravity/scratch/kash-longtail-stack` on his MacBook Pro.
//! That tree was not a git repository (no commits to preserve). The float
//! expected-value helpers in that file (`cancelVsResolutionAnalysis`,
//! `dilutionSafeHedgeRatio`) are not ported: they round through `number` and
//! are not bit-exact. Every function here is integer arithmetic.

mod curve;
mod kset;

pub use curve::{
    BPS, BuyNet, BuyQuote, CurveError, DEFAULT_PROTOCOL_FEE_BPS, DEFAULT_SELL_FEE_BPS,
    MAX_OUTCOMES, MAX_PROTOCOL_FEE_BPS, SellNet, SellQuote, USDC_TO_WAD, WAD, aggregate,
    buy_net_tokens, buy_quote, capital_shares, isqrt, isqrt_ceil, liquidity_coefficient,
    marginal_price, mul_div, mul_div_ceil, protocol_fee, replace_term, sell_net_usdc, sell_quote,
    term, to_usdc, weight,
};
pub use kset::{
    FreezeCliff, KsetFloor, KsetMint, complete_set_floor_wad, freeze_cliff_max_ltv_bps,
    simulate_kset_mint, usdc_needed_for_tokens,
};
