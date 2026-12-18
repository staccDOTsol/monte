//! Flash-loop sizing for a Kash lending open, checked before a Solana batch
//! is packed.
//!
//! The on-chain `kash_lending` program (Pinocchio, depending on account views
//! from a `kash-math` crate that was not in this export) is not built here.
//! What execution can apply without that program is the pure gate the program
//! uses: how much USDC a flash open borrows, the fee taken out of the
//! disbursement, and whether a single-outcome position is still inside its
//! freeze-cliff LTV. The curve and the cliff are `monte-kash-math`, ported
//! from Jarett Dunn's (`staccDOTsol`) `agents/core/kash-math.ts` on his
//! MacBook Pro. The fee split is `compute_flash_borrow_and_fee` from
//! `programs/kash_lending/src/instructions/flash_loop.rs` in the same tree.
//! Kash's market program is `Jr8Bd8efPfNYHW65vZrVzeLbYkzy1oo3QB3i8cYdDcy`
//! ([KashDAO protocol SDK](https://github.com/KashDAO/protocol-sdk-typescript)).

use monte_kash_math::{complete_set_floor_wad, freeze_cliff_max_ltv_bps};
use num_bigint::BigUint;

const BPS: u128 = 10_000;
const MAX_LEVERAGE_BPS: u32 = 200_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FlashOpenError {
    ZeroAmount,
    InvalidLeverage,
    InvalidFee,
    Overflow,
}

/// USDC borrowed and the fee retained in the vault.
///
/// `borrow` is `equity * (leverage_bps - 10_000) / 10_000`. The fee is the
/// ceiling of `borrow * flash_fee_bps / 10_000`. The program disburses
/// `borrow - fee` so the fee is cash-backed before the rest of the
/// transaction runs. Leverage must be above 1x and at most 20x.
pub fn flash_borrow_and_fee(
    equity_usdc: u64,
    target_leverage_bps: u32,
    flash_fee_bps: u16,
) -> Result<FlashBorrow, FlashOpenError> {
    if equity_usdc == 0 {
        return Err(FlashOpenError::ZeroAmount);
    }
    if target_leverage_bps <= 10_000 || target_leverage_bps > MAX_LEVERAGE_BPS {
        return Err(FlashOpenError::InvalidLeverage);
    }
    let extra = u128::from(target_leverage_bps - 10_000);
    let borrow = u128::from(equity_usdc) * extra / BPS;
    let borrow_usdc = u64::try_from(borrow).map_err(|_| FlashOpenError::Overflow)?;
    if borrow_usdc == 0 {
        return Err(FlashOpenError::ZeroAmount);
    }
    let fee_num = u128::from(borrow_usdc) * u128::from(flash_fee_bps);
    let fee = fee_num.div_ceil(BPS);
    let fee_usdc = u64::try_from(fee).map_err(|_| FlashOpenError::Overflow)?;
    if fee_usdc >= borrow_usdc {
        return Err(FlashOpenError::InvalidFee);
    }
    Ok(FlashBorrow {
        borrow_usdc,
        fee_usdc,
        disburse_usdc: borrow_usdc - fee_usdc,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FlashBorrow {
    pub borrow_usdc: u64,
    pub fee_usdc: u64,
    pub disburse_usdc: u64,
}

/// Whether a single-outcome (freeze-cliff) flash open is still allowed.
/// After the cliff the max LTV is zero and the open must not be packed.
pub fn single_leg_may_flash_open(
    now_sec: i128,
    freeze_time_sec: i128,
    freeze_buffer_sec: i128,
    ramp_window_sec: i128,
    base_max_ltv_bps: u32,
) -> bool {
    freeze_cliff_max_ltv_bps(
        now_sec,
        freeze_time_sec,
        freeze_buffer_sec,
        ramp_window_sec,
        base_max_ltv_bps,
    )
    .effective_max_ltv_bps
        > 0
}

/// Complete-set floor in atomic USDC for `q_wad` of every outcome.
/// A floor-backed open does not use the freeze cliff.
pub fn complete_set_floor_usdc(
    reserve_wad: &BigUint,
    supplies: &[BigUint],
    q_wad: &BigUint,
) -> Result<BigUint, monte_kash_math::CurveError> {
    Ok(complete_set_floor_wad(reserve_wad, supplies, q_wad)?.floor_usdc)
}

#[cfg(test)]
mod tests {
    use super::*;
    use num_bigint::BigUint;

    #[test]
    fn fee_is_kept_out_of_the_disbursement() {
        let open = flash_borrow_and_fee(1_000_000, 20_000, 9).unwrap();
        assert_eq!(open.borrow_usdc, 1_000_000);
        assert_eq!(open.fee_usdc, 900);
        assert_eq!(open.disburse_usdc, 999_100);
        assert!(flash_borrow_and_fee(0, 20_000, 9).is_err());
        assert!(flash_borrow_and_fee(1_000_000, 10_000, 9).is_err());
        assert!(flash_borrow_and_fee(1_000_000, 200_001, 9).is_err());
    }

    #[test]
    fn single_leg_open_stops_at_the_freeze_cliff() {
        assert!(single_leg_may_flash_open(1_000, 5_000, 600, 3_600, 8_000));
        assert!(!single_leg_may_flash_open(4_400, 5_000, 600, 3_600, 8_000));
    }

    #[test]
    fn floor_matches_the_curve_vector_through_execution() {
        let wad = BigUint::from(10u32).pow(18);
        let supplies = vec![BigUint::from(300u32) * &wad, BigUint::from(30u32) * &wad];
        let reserve = BigUint::from(240u32) * &wad;
        let floor = complete_set_floor_usdc(&reserve, &supplies, &wad).unwrap();
        assert_eq!(floor, BigUint::from(796_029u32));
    }
}
