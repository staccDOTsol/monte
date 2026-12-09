//! Token amount parsing from `~/qwencoin-antigravity/blender-vaults/app/src/mainnet/amounts.ts`.
//! UI text is converted with integer arithmetic. There is no floating point.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AmountError {
    Format,
    Range,
}

/// Parse a plain decimal into raw token atoms. Zero and values above `u64::MAX`
/// are rejected, matching `toAtoms`.
pub fn to_atoms(value: &str, decimals: u32) -> Result<u64, AmountError> {
    if value.len() > 280 || decimals > 18 {
        return Err(AmountError::Format);
    }
    let (whole, fraction) = match value.split_once('.') {
        Some((whole, fraction)) => (whole, fraction),
        None => (value, ""),
    };
    if whole.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || !fraction.bytes().all(|b| b.is_ascii_digit())
        || fraction.len() > decimals as usize
    {
        return Err(AmountError::Format);
    }
    let scale = 10u128.pow(decimals);
    let whole_n: u128 = whole.parse().map_err(|_| AmountError::Format)?;
    let frac_n: u128 = if fraction.is_empty() {
        0
    } else {
        let padded = format!("{fraction:0<width$}", width = decimals as usize);
        padded.parse().map_err(|_| AmountError::Format)?
    };
    let atoms = whole_n
        .checked_mul(scale)
        .and_then(|v| v.checked_add(frac_n))
        .ok_or(AmountError::Range)?;
    if atoms == 0 || atoms > u128::from(u64::MAX) {
        return Err(AmountError::Range);
    }
    Ok(atoms as u64)
}

pub fn from_atoms(atoms: u64, decimals: u32) -> String {
    if decimals == 0 {
        return atoms.to_string();
    }
    let digits = format!(
        "{:0>width$}",
        atoms.to_string(),
        width = decimals as usize + 1
    );
    let split = digits.len() - decimals as usize;
    let fraction = digits[split..].trim_end_matches('0');
    if fraction.is_empty() {
        digits[..split].to_string()
    } else {
        format!("{}.{}", &digits[..split], fraction)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_without_float_rounding() {
        assert_eq!(
            to_atoms("9007199254740993.12", 2).unwrap(),
            900719925474099312
        );
        assert_eq!(from_atoms(1_500_000, 6), "1.5");
        assert_eq!(from_atoms(10, 0), "10");
        for value in ["0", "-1", "1.001", "1e9", "18446744073709551616"] {
            assert!(to_atoms(value, 2).is_err());
        }
    }
}
