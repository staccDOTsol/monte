//! Orca Whirlpool accounts, concentrated-liquidity amounts, and instruction
//! payloads.
//!
//! Orca's program `whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc` is a Solana
//! concentrated-liquidity AMM. Pool and position accounts use the layouts in
//! [orca-so/whirlpools](https://github.com/orca-so/whirlpools)
//! (`programs/whirlpool/src/state/whirlpool.rs` and the position account).
//! Tick-to-sqrt-price and token amounts follow that program's Q64.64 math.
//! The same offsets are what Jarett Dunn's (`staccDOTsol`)
//! `ops/orca_portfolio.ts` reads, and the instruction payloads match the
//! Whirlpool discriminators in `ops/seed_orca_pol_mesh.ts`, both exported from
//! `~/.gemini/antigravity/scratch/kash-longtail-stack` on his MacBook Pro.
//! That tree was not a git repository.
//!
//! This module decodes accounts and builds instruction bytes. It does not
//! record a feed, place orders, load a key, or write a pool registry. It is
//! not a [`crate`] order-entry venue: there is no queue model and no
//! recording, so simulation cannot trade it.

mod ix;
mod layout;
mod math;

pub use ix::{
    ASSOCIATED_TOKEN_PROGRAM, AccountMeta, IncreaseLiquidityV2, InitializeDynamicTickArray,
    InitializePoolV2, MEMO_PROGRAM, ORCA_POSITION_UPDATE_AUTHORITY,
    OpenPositionWithTokenExtensions, RENT_SYSVAR, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM,
    TOKEN_PROGRAM, WhirlpoolInstruction, increase_liquidity_v2, initialize_dynamic_tick_array,
    initialize_pool_v2, open_position_with_token_extensions,
};
pub use layout::{
    POSITION_DISCRIMINATOR, PositionAccount, WHIRLPOOL_DISCRIMINATOR, WhirlpoolAccount,
    decode_position, decode_whirlpool,
};
pub use math::{
    LiquidityAmounts, MAX_TICK_INDEX, MIN_TICK_INDEX, WhirlpoolMathError, amounts_from_liquidity,
    sqrt_price_from_tick_index,
};

#[cfg(test)]
mod tests;

/// Orca Whirlpool program, `whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc`.
pub const WHIRLPOOL_PROGRAM: [u8; 32] = [
    14, 3, 104, 95, 142, 144, 144, 83, 228, 88, 18, 28, 102, 245, 167, 106, 237, 199, 112, 106,
    161, 28, 130, 248, 170, 149, 42, 143, 43, 120, 121, 169,
];
