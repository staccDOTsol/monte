//! Meteora DLMM exit instruction data from `jit-exit-guard/src/meteora.rs`.
//!
//! `remove_liquidity_by_range2` appends a `u16` bps cap of 10_000 before the
//! empty remaining-accounts vector. Claim fee and claim reward do not.

use crate::address::{AddressError, decode_pubkey};

pub const DLMM_PROGRAM_ID: &str = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
/// Pool the original guard required. The builder itself takes a bin range.
pub const VERIFIED_WSOL_USDC_POOL: &str = "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6";

pub const REMOVE_LIQUIDITY_BY_RANGE2: [u8; 8] = [204, 2, 195, 145, 53, 145, 145, 205];
pub const CLAIM_FEE2: [u8; 8] = [112, 191, 101, 171, 28, 144, 127, 187];
pub const CLAIM_REWARD2: [u8; 8] = [190, 3, 127, 119, 178, 87, 157, 183];
pub const CLOSE_POSITION_IF_EMPTY: [u8; 8] = [59, 124, 212, 118, 91, 152, 110, 157];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MeteoraError {
    Address(AddressError),
    BinSpan,
}

pub fn dlmm_program() -> Result<[u8; 32], AddressError> {
    decode_pubkey(DLMM_PROGRAM_ID)
}

fn range_data(discriminator: [u8; 8], lower: i32, upper: i32) -> Vec<u8> {
    let mut data = Vec::with_capacity(22);
    data.extend_from_slice(&discriminator);
    data.extend_from_slice(&lower.to_le_bytes());
    data.extend_from_slice(&upper.to_le_bytes());
    if discriminator == REMOVE_LIQUIDITY_BY_RANGE2 {
        data.extend_from_slice(&10_000u16.to_le_bytes());
    }
    data.extend_from_slice(&0u32.to_le_bytes());
    data
}

pub fn remove_liquidity_by_range2(lower: i32, upper: i32) -> Vec<u8> {
    range_data(REMOVE_LIQUIDITY_BY_RANGE2, lower, upper)
}

pub fn claim_fee2(lower: i32, upper: i32) -> Vec<u8> {
    range_data(CLAIM_FEE2, lower, upper)
}

pub fn claim_reward2(index: u64, lower: i32, upper: i32) -> Vec<u8> {
    let mut data = Vec::with_capacity(28);
    data.extend_from_slice(&CLAIM_REWARD2);
    data.extend_from_slice(&index.to_le_bytes());
    data.extend_from_slice(&lower.to_le_bytes());
    data.extend_from_slice(&upper.to_le_bytes());
    data.extend_from_slice(&0u32.to_le_bytes());
    data
}

pub fn close_position_if_empty() -> [u8; 8] {
    CLOSE_POSITION_IF_EMPTY
}

/// Bin-array span used by the guard: `bin.div_euclid(70)`, at most two arrays,
/// and inside the default bitmap.
pub fn bin_array_span(lower: i32, upper: i32) -> Result<(i64, i64), MeteoraError> {
    let first = i64::from(lower.div_euclid(70));
    let last = i64::from(upper.div_euclid(70));
    let count = last - first + 1;
    if count <= 0 || count > 2 || first < -512 || last > 511 {
        return Err(MeteoraError::BinSpan);
    }
    Ok((first, last))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remove_includes_the_bps_cap_and_claim_fee_does_not() {
        let remove = remove_liquidity_by_range2(-70, 69);
        assert_eq!(&remove[..8], &REMOVE_LIQUIDITY_BY_RANGE2);
        assert_eq!(i32::from_le_bytes(remove[8..12].try_into().unwrap()), -70);
        assert_eq!(
            u16::from_le_bytes(remove[16..18].try_into().unwrap()),
            10_000
        );
        assert_eq!(remove.len(), 22);
        let fee = claim_fee2(-70, 69);
        assert_eq!(fee.len(), 20);
        assert_eq!(&fee[..8], &CLAIM_FEE2);
        let reward = claim_reward2(1, -70, 69);
        assert_eq!(u64::from_le_bytes(reward[8..16].try_into().unwrap()), 1);
        assert_eq!(close_position_if_empty(), CLOSE_POSITION_IF_EMPTY);
        assert_eq!(bin_array_span(-70, 69).unwrap(), (-1, 0));
        assert!(bin_array_span(-210, 210).is_err());
        assert!(dlmm_program().is_ok());
        assert!(decode_pubkey(VERIFIED_WSOL_USDC_POOL).is_ok());
    }
}
