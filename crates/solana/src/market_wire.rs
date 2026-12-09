//! Outer rent-float market instruction, version byte 1.
//!
//! Layout from `~/rent-float/docs/wire-v1.md`. This is the market's own
//! instruction, not a SIMD-0385 transaction. All integers are unsigned
//! little-endian. No trailing bytes are accepted.

use crate::rent_float::{Error as RentError, Quote};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MarketInstruction {
    pub principal: u64,
    pub premium: u64,
    pub max_principal: u64,
    pub last_slot: u64,
    pub nonce: [u8; 32],
    pub provider_payload: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WireError {
    Rent(RentError),
    PrincipalAboveMax,
    PayloadTooLarge,
    Truncated,
    TrailingBytes,
    BadVersion,
    DuplicateAccount,
}

impl From<RentError> for WireError {
    fn from(error: RentError) -> Self {
        Self::Rent(error)
    }
}

pub fn encode_market_instruction(instruction: &MarketInstruction) -> Result<Vec<u8>, WireError> {
    let _quote = Quote::new(instruction.principal, instruction.premium)?;
    if instruction.principal > instruction.max_principal {
        return Err(WireError::PrincipalAboveMax);
    }
    let payload_len = u32::try_from(instruction.provider_payload.len())
        .map_err(|_| WireError::PayloadTooLarge)?;
    let mut out = Vec::with_capacity(69 + instruction.provider_payload.len());
    out.push(1);
    out.extend_from_slice(&instruction.principal.to_le_bytes());
    out.extend_from_slice(&instruction.premium.to_le_bytes());
    out.extend_from_slice(&instruction.max_principal.to_le_bytes());
    out.extend_from_slice(&instruction.last_slot.to_le_bytes());
    out.extend_from_slice(&instruction.nonce);
    out.extend_from_slice(&payload_len.to_le_bytes());
    out.extend_from_slice(&instruction.provider_payload);
    Ok(out)
}

pub fn decode_market_instruction(bytes: &[u8]) -> Result<MarketInstruction, WireError> {
    if bytes.first() != Some(&1) {
        return Err(WireError::BadVersion);
    }
    if bytes.len() < 69 {
        return Err(WireError::Truncated);
    }
    let principal = u64::from_le_bytes(bytes[1..9].try_into().unwrap());
    let premium = u64::from_le_bytes(bytes[9..17].try_into().unwrap());
    let max_principal = u64::from_le_bytes(bytes[17..25].try_into().unwrap());
    let last_slot = u64::from_le_bytes(bytes[25..33].try_into().unwrap());
    let mut nonce = [0u8; 32];
    nonce.copy_from_slice(&bytes[33..65]);
    let payload_len = u32::from_le_bytes(bytes[65..69].try_into().unwrap()) as usize;
    let rest = &bytes[69..];
    if rest.len() < payload_len {
        return Err(WireError::Truncated);
    }
    if rest.len() != payload_len {
        return Err(WireError::TrailingBytes);
    }
    let instruction = MarketInstruction {
        principal,
        premium,
        max_principal,
        last_slot,
        nonce,
        provider_payload: rest.to_vec(),
    };
    encode_market_instruction(&instruction)?;
    Ok(instruction)
}

pub fn require_unique_accounts(keys: &[[u8; 32]]) -> Result<(), WireError> {
    for i in 0..keys.len() {
        for j in (i + 1)..keys.len() {
            if keys[i] == keys[j] {
                return Err(WireError::DuplicateAccount);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> MarketInstruction {
        MarketInstruction {
            principal: 50_000_000,
            premium: 5_000,
            max_principal: 50_000_000,
            last_slot: 42,
            nonce: [7u8; 32],
            provider_payload: vec![1, 2, 3, 4],
        }
    }

    #[test]
    fn round_trip_matches_the_documented_offsets() {
        let instruction = sample();
        let bytes = encode_market_instruction(&instruction).unwrap();
        assert_eq!(bytes[0], 1);
        assert_eq!(
            u64::from_le_bytes(bytes[1..9].try_into().unwrap()),
            50_000_000
        );
        assert_eq!(u64::from_le_bytes(bytes[9..17].try_into().unwrap()), 5_000);
        assert_eq!(bytes.len(), 69 + 4);
        assert_eq!(decode_market_instruction(&bytes).unwrap(), instruction);
    }

    #[test]
    fn rejects_bad_premium_overflow_and_trailing_bytes() {
        let mut instruction = sample();
        instruction.premium = 50;
        assert_eq!(
            encode_market_instruction(&instruction),
            Err(WireError::Rent(RentError::InvalidPremium))
        );
        instruction.premium = 5_000;
        instruction.principal = instruction.max_principal + 1;
        assert_eq!(
            encode_market_instruction(&instruction),
            Err(WireError::PrincipalAboveMax)
        );
        let mut bytes = encode_market_instruction(&sample()).unwrap();
        bytes.push(0);
        assert_eq!(
            decode_market_instruction(&bytes),
            Err(WireError::TrailingBytes)
        );
    }

    #[test]
    fn outer_accounts_must_be_unique() {
        let a = [1u8; 32];
        let b = [2u8; 32];
        assert!(require_unique_accounts(&[a, b]).is_ok());
        assert_eq!(
            require_unique_accounts(&[a, b, a]),
            Err(WireError::DuplicateAccount)
        );
    }
}
