//! Orca Whirlpool exit instruction data from `jit-exit-guard/src/orca.rs`
//! and `jit-metrics/scripts/orca-exit-client.mjs`.

use crate::address::{AddressError, decode_pubkey};

pub const WHIRLPOOL_PROGRAM_ID: &str = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
pub const ORCA_SOL_USDC_POOL_ID: &str = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

pub const DECREASE_LIQUIDITY_V2: [u8; 8] = [58, 127, 188, 62, 79, 82, 196, 96];
pub const COLLECT_FEES_V2: [u8; 8] = [207, 117, 95, 191, 229, 180, 226, 15];
pub const COLLECT_REWARD_V2: [u8; 8] = [177, 107, 37, 180, 160, 19, 49, 209];
pub const CLOSE_POSITION: [u8; 8] = [123, 134, 81, 0, 49, 68, 98, 98];
pub const CLOSE_POSITION_2022: [u8; 8] = [1, 182, 135, 59, 155, 25, 99, 223];

pub fn whirlpool_program() -> Result<[u8; 32], AddressError> {
    decode_pubkey(WHIRLPOOL_PROGRAM_ID)
}

/// DecreaseLiquidityV2: discriminator, liquidity, token_min_a, token_min_b,
/// then `0` for `Option<RemainingAccountsInfo>::None`.
pub fn decrease_liquidity_v2(liquidity: u128, token_min_a: u64, token_min_b: u64) -> Vec<u8> {
    let mut data = Vec::with_capacity(8 + 16 + 8 + 8 + 1);
    data.extend_from_slice(&DECREASE_LIQUIDITY_V2);
    data.extend_from_slice(&liquidity.to_le_bytes());
    data.extend_from_slice(&token_min_a.to_le_bytes());
    data.extend_from_slice(&token_min_b.to_le_bytes());
    data.push(0);
    data
}

pub fn collect_fees_v2() -> Vec<u8> {
    let mut data = COLLECT_FEES_V2.to_vec();
    data.push(0);
    data
}

pub fn collect_reward_v2(index: u8) -> Vec<u8> {
    let mut data = COLLECT_REWARD_V2.to_vec();
    data.push(index);
    data.push(0);
    data
}

pub fn close_position(token_2022: bool) -> [u8; 8] {
    if token_2022 {
        CLOSE_POSITION_2022
    } else {
        CLOSE_POSITION
    }
}

/// Account roles the exit guard passes to DecreaseLiquidityV2, in order.
pub const DECREASE_ACCOUNTS: &[&str] = &[
    "whirlpool",
    "token_program_a",
    "token_program_b",
    "memo",
    "authority",
    "position",
    "position_token_account",
    "mint_a",
    "mint_b",
    "owner_a",
    "owner_b",
    "vault_a",
    "vault_b",
    "tick_lower",
    "tick_upper",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decrease_collect_and_close_match_the_guard() {
        let data = decrease_liquidity_v2(0x11, 0, 0);
        assert_eq!(&data[..8], &DECREASE_LIQUIDITY_V2);
        assert_eq!(u128::from_le_bytes(data[8..24].try_into().unwrap()), 0x11);
        assert_eq!(data.last(), Some(&0));
        assert_eq!(collect_fees_v2().len(), 9);
        assert_eq!(collect_reward_v2(2)[8], 2);
        assert_eq!(close_position(false), CLOSE_POSITION);
        assert_eq!(close_position(true), CLOSE_POSITION_2022);
        assert_eq!(DECREASE_ACCOUNTS.len(), 15);
        let program = whirlpool_program().unwrap();
        assert_eq!(program[0], 14);
        assert!(decode_pubkey(ORCA_SOL_USDC_POOL_ID).is_ok());
    }
}
