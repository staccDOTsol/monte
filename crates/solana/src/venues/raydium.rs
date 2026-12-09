//! Raydium CLMM exit instruction data from `jit-exit-guard/src/raydium.rs`.

use crate::address::{AddressError, decode_pubkey};

pub const CLMM_PROGRAM_ID: &str = "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK";

pub const DECREASE_LIQUIDITY_V2: [u8; 8] = [0x3a, 0x7f, 0xbc, 0x3e, 0x4f, 0x52, 0xc4, 0x60];
pub const CLOSE_POSITION: [u8; 8] = [0x7b, 0x86, 0x51, 0x00, 0x31, 0x44, 0x62, 0x62];
pub const POSITION_DISCRIMINATOR: [u8; 8] = [0x46, 0x6f, 0x96, 0x7e, 0xe6, 0x0f, 0x19, 0x75];
pub const POOL_DISCRIMINATOR: [u8; 8] = [0xf7, 0xed, 0xe3, 0xf5, 0xd7, 0xc3, 0xde, 0x46];

pub fn clmm_program() -> Result<[u8; 32], AddressError> {
    decode_pubkey(CLMM_PROGRAM_ID)
}

/// DecreaseLiquidityV2 data: discriminator, liquidity, amount_0_min, amount_1_min.
/// The source does not append a remaining-accounts option byte.
pub fn decrease_liquidity_v2(liquidity: u128) -> Vec<u8> {
    let mut data = Vec::with_capacity(40);
    data.extend_from_slice(&DECREASE_LIQUIDITY_V2);
    data.extend_from_slice(&liquidity.to_le_bytes());
    data.extend_from_slice(&0u64.to_le_bytes());
    data.extend_from_slice(&0u64.to_le_bytes());
    data
}

pub fn close_position() -> [u8; 8] {
    CLOSE_POSITION
}

/// Tick-array start used by the guard: `tick.div_euclid(60 * spacing) * 60 * spacing`.
pub fn tick_array_start(tick: i32, spacing: i32) -> Option<i32> {
    if spacing <= 0 {
        return None;
    }
    let width = 60i32.checked_mul(spacing)?;
    tick.div_euclid(width).checked_mul(width)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decrease_is_forty_bytes_and_close_is_the_discriminator() {
        let data = decrease_liquidity_v2(9);
        assert_eq!(data.len(), 40);
        assert_eq!(&data[..8], &DECREASE_LIQUIDITY_V2);
        assert_eq!(u128::from_le_bytes(data[8..24].try_into().unwrap()), 9);
        assert_eq!(close_position(), CLOSE_POSITION);
        assert_ne!(POSITION_DISCRIMINATOR, POOL_DISCRIMINATOR);
        assert_eq!(tick_array_start(61, 1), Some(60));
        assert_eq!(tick_array_start(-1, 1), Some(-60));
        assert_eq!(tick_array_start(1, 0), None);
        let program = clmm_program().unwrap();
        assert_eq!(program[0], 165);
    }
}
