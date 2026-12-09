//! Program-owned SOL borrow and repay in one call.
//!
//! This follows `begin_lamports_with_rent` / `settle_owned_receiver` /
//! `finish` in `~/rent-float/crates/solana/src/lib.rs`. The premium schedule
//! is the rent-float 99/1 split. A failed finish leaves the debit in place
//! on the returned accounts, because a host test has no Solana rollback; on
//! chain the caller must propagate the error so the runtime aborts the
//! transaction.

use crate::rent_float::{
    Error as RentError, Quote, SourceSnapshot, check_developer, require_distinct,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LamportAccount {
    pub address: [u8; 32],
    pub owner: [u8; 32],
    pub data_len: usize,
    pub lamports: u64,
    pub rent_floor: u64,
    pub writable: bool,
    pub executable: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LoopError {
    Rent(RentError),
    NotWritable,
    Executable,
    IllegalOwner,
    NotRentExempt,
    InsufficientFunds,
    AlreadySettled,
    ArithmeticOverflow,
}

impl From<RentError> for LoopError {
    fn from(error: RentError) -> Self {
        Self::Rent(error)
    }
}

pub struct LamportLoop {
    source: LamportAccount,
    receiver: LamportAccount,
    developer: LamportAccount,
    before: SourceSnapshot,
    receiver_owner: [u8; 32],
    receiver_len: usize,
    receiver_floor: u64,
    developer_before: u64,
    developer_owner: [u8; 32],
    developer_len: usize,
    developer_floor: u64,
    program_id: [u8; 32],
    quote: Quote,
    settled: bool,
}

pub fn begin_lamports(
    program_id: &[u8; 32],
    mut source: LamportAccount,
    mut receiver: LamportAccount,
    developer: LamportAccount,
    expected_developer: &[u8; 32],
    quote: Quote,
) -> Result<LamportLoop, LoopError> {
    require_distinct(&source.address, &receiver.address, &developer.address)?;
    if developer.address != *expected_developer {
        return Err(LoopError::Rent(RentError::InvalidQuote));
    }
    for account in [&source, &receiver, &developer] {
        if !account.writable {
            return Err(LoopError::NotWritable);
        }
        if account.executable {
            return Err(LoopError::Executable);
        }
    }
    if source.owner != *program_id {
        return Err(LoopError::IllegalOwner);
    }
    let before = SourceSnapshot {
        owner: source.owner,
        data_len: source.data_len,
        lamports: source.lamports,
        rent_floor: source.rent_floor,
    };
    before.check_start(&quote)?;
    developer
        .lamports
        .checked_add(quote.developer_premium)
        .ok_or(LoopError::ArithmeticOverflow)?;
    let receiver_after = receiver
        .lamports
        .checked_add(quote.principal)
        .ok_or(LoopError::ArithmeticOverflow)?;
    let receiver_owner = receiver.owner;
    let receiver_len = receiver.data_len;
    let receiver_floor = receiver.rent_floor;
    let developer_before = developer.lamports;
    let developer_owner = developer.owner;
    let developer_len = developer.data_len;
    let developer_floor = developer.rent_floor;
    source.lamports = before.lamports - quote.principal;
    receiver.lamports = receiver_after;
    Ok(LamportLoop {
        source,
        receiver,
        developer,
        before,
        receiver_owner,
        receiver_len,
        receiver_floor,
        developer_before,
        developer_owner,
        developer_len,
        developer_floor,
        program_id: *program_id,
        quote,
        settled: false,
    })
}

impl LamportLoop {
    pub fn quote(&self) -> Quote {
        self.quote
    }
    pub fn source_lamports(&self) -> u64 {
        self.source.lamports
    }
    pub fn receiver_lamports(&self) -> u64 {
        self.receiver.lamports
    }
    pub fn developer_lamports(&self) -> u64 {
        self.developer.lamports
    }
    pub fn set_source_owner(&mut self, owner: [u8; 32]) {
        self.source.owner = owner;
    }
    pub fn settle_owned_receiver(&mut self) -> Result<(), LoopError> {
        if self.settled {
            return Err(LoopError::AlreadySettled);
        }
        if self.receiver.owner != self.program_id {
            return Err(LoopError::IllegalOwner);
        }
        let receiver_after = self
            .receiver
            .lamports
            .checked_sub(self.quote.repayment)
            .ok_or(LoopError::InsufficientFunds)?;
        if receiver_after < self.receiver_floor || receiver_after == 0 {
            return Err(LoopError::NotRentExempt);
        }
        let source_after = self
            .source
            .lamports
            .checked_add(self.quote.source_return)
            .ok_or(LoopError::ArithmeticOverflow)?;
        let developer_after = self
            .developer
            .lamports
            .checked_add(self.quote.developer_premium)
            .ok_or(LoopError::ArithmeticOverflow)?;
        self.receiver.lamports = receiver_after;
        self.source.lamports = source_after;
        self.developer.lamports = developer_after;
        self.settled = true;
        Ok(())
    }
    pub fn finish(self) -> Result<(), LoopError> {
        self.before.check_final(
            self.source.owner,
            self.source.data_len,
            self.source.lamports,
            &self.quote,
        )?;
        check_developer(self.developer_before, self.developer.lamports, &self.quote)?;
        if self.receiver.owner != self.receiver_owner || self.receiver.data_len != self.receiver_len
        {
            return Err(LoopError::Rent(RentError::DataLengthChanged));
        }
        if self.developer.owner != self.developer_owner
            || self.developer.data_len != self.developer_len
        {
            return Err(LoopError::Rent(RentError::OwnerChanged));
        }
        for (lamports, floor) in [
            (self.source.lamports, self.before.rent_floor),
            (self.receiver.lamports, self.receiver_floor),
            (self.developer.lamports, self.developer_floor),
        ] {
            if lamports == 0 || lamports < floor {
                return Err(LoopError::NotRentExempt);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(key: u8, owner: [u8; 32], lamports: u64, len: usize, floor: u64) -> LamportAccount {
        LamportAccount {
            address: [key; 32],
            owner,
            data_len: len,
            lamports,
            rent_floor: floor,
            writable: true,
            executable: false,
        }
    }

    #[test]
    fn loan_returns_exact_premiums() {
        let pid = [9u8; 32];
        let floor = 1_000u64;
        let quote = Quote::new(floor, 100).unwrap();
        let developer = account(3, pid, floor, 16, floor);
        let expected = developer.address;
        let mut guard = begin_lamports(
            &pid,
            account(1, pid, floor, 16, floor),
            account(2, pid, floor + 100, 16, floor),
            developer,
            &expected,
            quote,
        )
        .unwrap();
        assert_eq!(guard.source_lamports(), 0);
        guard.settle_owned_receiver().unwrap();
        assert_eq!(guard.source_lamports(), floor + 99);
        assert_eq!(guard.receiver_lamports(), floor);
        assert_eq!(guard.developer_lamports(), floor + 1);
        guard.finish().unwrap();
    }

    #[test]
    fn absent_repayment_fails_and_leaves_the_debit() {
        let pid = [9u8; 32];
        let floor = 50u64;
        let developer = account(3, pid, floor, 8, floor);
        let expected = developer.address;
        let guard = begin_lamports(
            &pid,
            account(1, pid, floor, 8, floor),
            account(2, pid, floor + 100, 8, floor),
            developer,
            &expected,
            Quote::new(floor, 100).unwrap(),
        )
        .unwrap();
        assert_eq!(guard.source_lamports(), 0);
        assert!(guard.finish().is_err());
    }

    #[test]
    fn aliases_foreign_sources_and_double_settlement_are_rejected() {
        let pid = [4u8; 32];
        let floor = 10u64;
        let quote = Quote::new(100, 100).unwrap();
        let developer = account(3, pid, floor, 0, floor);
        let expected = developer.address;
        assert!(
            begin_lamports(
                &pid,
                account(1, pid, floor, 0, floor),
                account(1, pid, floor, 0, floor),
                developer.clone(),
                &expected,
                quote,
            )
            .is_err()
        );
        let other = [8u8; 32];
        assert!(
            begin_lamports(
                &other,
                account(1, pid, floor, 0, floor),
                account(2, pid, floor, 0, floor),
                developer.clone(),
                &expected,
                quote,
            )
            .is_err()
        );
        let mut guard = begin_lamports(
            &pid,
            account(1, pid, 100, 0, floor),
            account(2, pid, floor + 10_000, 0, floor),
            developer,
            &expected,
            quote,
        )
        .unwrap();
        guard.settle_owned_receiver().unwrap();
        let balances = (
            guard.source_lamports(),
            guard.receiver_lamports(),
            guard.developer_lamports(),
        );
        assert_eq!(
            guard.settle_owned_receiver(),
            Err(LoopError::AlreadySettled)
        );
        assert_eq!(
            balances,
            (
                guard.source_lamports(),
                guard.receiver_lamports(),
                guard.developer_lamports()
            )
        );
        guard.finish().unwrap();
    }

    #[test]
    fn owner_change_fails_finish() {
        let pid = [4u8; 32];
        let floor = 20u64;
        let developer = account(3, pid, floor, 0, floor);
        let expected = developer.address;
        let mut guard = begin_lamports(
            &pid,
            account(1, pid, floor + 100, 0, floor),
            account(2, pid, floor + 200, 0, floor),
            developer,
            &expected,
            Quote::new(100, 100).unwrap(),
        )
        .unwrap();
        guard.settle_owned_receiver().unwrap();
        guard.set_source_owner([7u8; 32]);
        assert!(guard.finish().is_err());
    }
}
