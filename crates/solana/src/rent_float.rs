//! Integer economics for an atomic SOL/WSOL rent float.
//!
//! Ported from `~/rent-float/crates/core/src/lib.rs`. A quote is not itself a
//! loan: the lamport loop and any on-chain adapter still have to move balances
//! and check the source on the way out. The premium split is 99% back to the
//! source and 1% to the developer. That is the rent-float schedule, not a
//! zero-fee protocol flash loan.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    InvalidPrincipal = 1,
    InvalidPremium,
    ArithmeticOverflow,
    AccountAlias,
    OwnerChanged,
    DataLengthChanged,
    InsufficientSourcePrincipal,
    SourceBelowFloor,
    DeveloperBelowFloor,
    SourceNotRentExempt,
    InvalidQuote,
}

/// Atomic units of the borrowed asset: lamports for SOL, or raw native-token
/// units for WSOL.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Quote {
    pub principal: u64,
    pub premium: u64,
    pub source_premium: u64,
    pub developer_premium: u64,
    pub repayment: u64,
    pub source_return: u64,
}

impl Quote {
    pub fn new(principal: u64, premium: u64) -> Result<Self, Error> {
        if principal == 0 {
            return Err(Error::InvalidPrincipal);
        }
        if premium == 0 || !premium.is_multiple_of(100) {
            return Err(Error::InvalidPremium);
        }
        let developer_premium = premium / 100;
        let source_premium = premium - developer_premium;
        Ok(Self {
            principal,
            premium,
            source_premium,
            developer_premium,
            repayment: principal
                .checked_add(premium)
                .ok_or(Error::ArithmeticOverflow)?,
            source_return: principal
                .checked_add(source_premium)
                .ok_or(Error::ArithmeticOverflow)?,
        })
    }

    pub fn validate(&self) -> Result<(), Error> {
        if *self != Self::new(self.principal, self.premium)? {
            return Err(Error::InvalidQuote);
        }
        Ok(())
    }
}

/// Source identity is bound by the caller to an account. A zero final balance
/// is never enough for a nonzero source.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SourceSnapshot {
    pub owner: [u8; 32],
    pub data_len: usize,
    pub lamports: u64,
    pub rent_floor: u64,
}

impl SourceSnapshot {
    pub fn check_start(&self, quote: &Quote) -> Result<(), Error> {
        quote.validate()?;
        if self.lamports < self.rent_floor {
            return Err(Error::SourceNotRentExempt);
        }
        if self.lamports < quote.principal {
            return Err(Error::InsufficientSourcePrincipal);
        }
        self.lamports
            .checked_add(quote.source_premium)
            .ok_or(Error::ArithmeticOverflow)?;
        Ok(())
    }

    pub fn check_final(
        &self,
        owner: [u8; 32],
        data_len: usize,
        balance: u64,
        quote: &Quote,
    ) -> Result<(), Error> {
        quote.validate()?;
        if owner != self.owner {
            return Err(Error::OwnerChanged);
        }
        if data_len != self.data_len {
            return Err(Error::DataLengthChanged);
        }
        let principal_and_premium = self
            .lamports
            .checked_add(quote.source_premium)
            .ok_or(Error::ArithmeticOverflow)?;
        if balance < principal_and_premium.max(self.rent_floor) || balance == 0 {
            return Err(Error::SourceBelowFloor);
        }
        Ok(())
    }
}

pub fn require_distinct(
    source: &[u8; 32],
    receiver: &[u8; 32],
    developer: &[u8; 32],
) -> Result<(), Error> {
    if source == receiver || source == developer || receiver == developer {
        return Err(Error::AccountAlias);
    }
    Ok(())
}

pub fn check_developer(initial: u64, final_balance: u64, quote: &Quote) -> Result<(), Error> {
    quote.validate()?;
    if final_balance
        < initial
            .checked_add(quote.developer_premium)
            .ok_or(Error::ArithmeticOverflow)?
    {
        return Err(Error::DeveloperBelowFloor);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot() -> SourceSnapshot {
        SourceSnapshot {
            owner: [1; 32],
            data_len: 99,
            lamports: 5_000,
            rent_floor: 4_000,
        }
    }

    #[test]
    fn exact_fee_split() {
        for premium in [100, 10_000, 1_000_000] {
            let quote = Quote::new(1_000, premium).unwrap();
            assert_eq!(quote.source_premium * 100, premium * 99);
            assert_eq!(quote.developer_premium * 100, premium);
            assert_eq!(
                quote.source_return + quote.developer_premium,
                quote.repayment
            );
        }
    }

    #[test]
    fn reject_rounding_zero_and_overflow() {
        for premium in [0, 1, 99, 101] {
            assert_eq!(Quote::new(1, premium), Err(Error::InvalidPremium));
        }
        assert_eq!(Quote::new(0, 100), Err(Error::InvalidPrincipal));
        assert_eq!(Quote::new(u64::MAX, 100), Err(Error::ArithmeticOverflow));
    }

    #[test]
    fn reject_forged_quote() {
        let mut quote = Quote::new(100, 100).unwrap();
        quote.source_premium = 0;
        assert_eq!(quote.validate(), Err(Error::InvalidQuote));
    }

    #[test]
    fn final_source_is_not_allowed_to_close_or_lose_principal() {
        let quote = Quote::new(5_000, 100).unwrap();
        let source = snapshot();
        assert!(source.check_start(&quote).is_ok());
        for balance in [0, 4_000, 5_000, 5_098] {
            assert_eq!(
                source.check_final(source.owner, source.data_len, balance, &quote),
                Err(Error::SourceBelowFloor)
            );
        }
        assert!(
            source
                .check_final(source.owner, source.data_len, 5_099, &quote)
                .is_ok()
        );
    }

    #[test]
    fn restore_same_owner_and_length() {
        let quote = Quote::new(100, 100).unwrap();
        let source = snapshot();
        assert_eq!(
            source.check_final([2; 32], 99, 6_000, &quote),
            Err(Error::OwnerChanged)
        );
        assert_eq!(
            source.check_final(source.owner, 0, 6_000, &quote),
            Err(Error::DataLengthChanged)
        );
    }

    #[test]
    fn alias_checks_all_pairs() {
        assert!(require_distinct(&[1; 32], &[2; 32], &[3; 32]).is_ok());
        for (source, receiver, developer) in [(1u8, 1, 2), (1, 2, 1), (1, 2, 2)] {
            assert_eq!(
                require_distinct(&[source; 32], &[receiver; 32], &[developer; 32]),
                Err(Error::AccountAlias)
            );
        }
    }

    #[test]
    fn developer_fee_is_required() {
        let quote = Quote::new(10, 100).unwrap();
        assert_eq!(
            check_developer(40, 40, &quote),
            Err(Error::DeveloperBelowFloor)
        );
        assert!(check_developer(40, 41, &quote).is_ok());
    }
}
