//! Whirlpool and position account bytes.
//!
//! Offsets include the 8-byte account discriminator. They match
//! `Whirlpool` in orca-so/whirlpools: config at 8, sqrt price (Q64.64) at 65,
//! current tick at 81, mint A at 101, mint B at 181. A position stores its
//! whirlpool at 8, liquidity (`u128`) at 72, and the tick bounds at 88 and 92.

use super::math::WhirlpoolMathError;

/// `sha256("account:Whirlpool")[..8]`.
pub const WHIRLPOOL_DISCRIMINATOR: [u8; 8] = [63, 149, 209, 12, 225, 128, 99, 9];
/// `sha256("account:Position")[..8]`.
pub const POSITION_DISCRIMINATOR: [u8; 8] = [170, 188, 143, 228, 122, 64, 247, 208];

const WHIRLPOOL_MIN_LEN: usize = 213;
const POSITION_MIN_LEN: usize = 96;

/// The fields a portfolio reader needs from a Whirlpool account.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WhirlpoolAccount {
    pub sqrt_price_x64: u128,
    pub tick_current_index: i32,
    pub liquidity: u128,
    pub fee_rate: u16,
    pub tick_spacing: u16,
    pub token_mint_a: [u8; 32],
    pub token_mint_b: [u8; 32],
}

/// A position NFT's pool, liquidity, and tick range.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PositionAccount {
    pub whirlpool: [u8; 32],
    pub liquidity: u128,
    pub tick_lower_index: i32,
    pub tick_upper_index: i32,
}

fn read_u16(data: &[u8], offset: usize) -> Result<u16, WhirlpoolMathError> {
    let bytes: [u8; 2] = data
        .get(offset..offset + 2)
        .ok_or(WhirlpoolMathError::AccountTooShort)?
        .try_into()
        .map_err(|_| WhirlpoolMathError::AccountTooShort)?;
    Ok(u16::from_le_bytes(bytes))
}

fn read_i32(data: &[u8], offset: usize) -> Result<i32, WhirlpoolMathError> {
    let bytes: [u8; 4] = data
        .get(offset..offset + 4)
        .ok_or(WhirlpoolMathError::AccountTooShort)?
        .try_into()
        .map_err(|_| WhirlpoolMathError::AccountTooShort)?;
    Ok(i32::from_le_bytes(bytes))
}

fn read_u128(data: &[u8], offset: usize) -> Result<u128, WhirlpoolMathError> {
    let bytes: [u8; 16] = data
        .get(offset..offset + 16)
        .ok_or(WhirlpoolMathError::AccountTooShort)?
        .try_into()
        .map_err(|_| WhirlpoolMathError::AccountTooShort)?;
    Ok(u128::from_le_bytes(bytes))
}

fn read_pubkey(data: &[u8], offset: usize) -> Result<[u8; 32], WhirlpoolMathError> {
    let bytes = data
        .get(offset..offset + 32)
        .ok_or(WhirlpoolMathError::AccountTooShort)?;
    let mut out = [0u8; 32];
    out.copy_from_slice(bytes);
    Ok(out)
}

/// Decode a Whirlpool account. Rejects a short buffer or a wrong discriminator.
pub fn decode_whirlpool(data: &[u8]) -> Result<WhirlpoolAccount, WhirlpoolMathError> {
    if data.len() < WHIRLPOOL_MIN_LEN {
        return Err(WhirlpoolMathError::AccountTooShort);
    }
    if data[..8] != WHIRLPOOL_DISCRIMINATOR {
        return Err(WhirlpoolMathError::BadDiscriminator);
    }
    Ok(WhirlpoolAccount {
        tick_spacing: read_u16(data, 41)?,
        fee_rate: read_u16(data, 45)?,
        liquidity: read_u128(data, 49)?,
        sqrt_price_x64: read_u128(data, 65)?,
        tick_current_index: read_i32(data, 81)?,
        token_mint_a: read_pubkey(data, 101)?,
        token_mint_b: read_pubkey(data, 181)?,
    })
}

/// Decode a position account. Liquidity is the full `u128`, not the low 64 bits.
pub fn decode_position(data: &[u8]) -> Result<PositionAccount, WhirlpoolMathError> {
    if data.len() < POSITION_MIN_LEN {
        return Err(WhirlpoolMathError::AccountTooShort);
    }
    if data[..8] != POSITION_DISCRIMINATOR {
        return Err(WhirlpoolMathError::BadDiscriminator);
    }
    Ok(PositionAccount {
        whirlpool: read_pubkey(data, 8)?,
        liquidity: read_u128(data, 72)?,
        tick_lower_index: read_i32(data, 88)?,
        tick_upper_index: read_i32(data, 92)?,
    })
}
