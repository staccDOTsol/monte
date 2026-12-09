//! Same-slot dispatcher prefix from `jit-exit-guard/src/lib.rs`.
//! Mode byte plus the expected slot. The on-chain program returns custom
//! error `0x4a4954` when the clock slot differs.

pub const MODE_RAYDIUM: u8 = 0;
pub const MODE_METEORA: u8 = 1;
pub const MODE_ORCA: u8 = 2;
pub const MODE_ASSERT_SLOT: u8 = 3;
pub const WRONG_SLOT: u32 = 0x004a_4954;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum JitError {
    Mode,
    WrongSlot,
}

pub fn dispatch_data(mode: u8, slot: u64) -> Result<[u8; 9], JitError> {
    if mode > MODE_ASSERT_SLOT {
        return Err(JitError::Mode);
    }
    let mut out = [0u8; 9];
    out[0] = mode;
    out[1..].copy_from_slice(&slot.to_le_bytes());
    Ok(out)
}

pub fn require_slot(expected: u64, clock_slot: u64) -> Result<(), JitError> {
    if expected == clock_slot {
        Ok(())
    } else {
        Err(JitError::WrongSlot)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dispatch_is_nine_bytes_and_the_slot_must_match() {
        let data = dispatch_data(MODE_ORCA, 0x0102_0304_0506_0708).unwrap();
        assert_eq!(data[0], MODE_ORCA);
        assert_eq!(
            u64::from_le_bytes(data[1..].try_into().unwrap()),
            0x0102_0304_0506_0708
        );
        assert_eq!(data.len(), 9);
        assert!(require_slot(9, 9).is_ok());
        assert_eq!(require_slot(9, 8), Err(JitError::WrongSlot));
        assert_eq!(WRONG_SLOT, 0x4a4954);
        assert!(dispatch_data(4, 1).is_err());
    }
}
