//! Complete-set floor, the USDC needed to buy a target size, and the
//! freeze-cliff LTV ramp used for single-outcome collateral.

use num_bigint::BigUint;
use num_traits::Zero;

use crate::curve::{
    BPS, CurveError, USDC_TO_WAD, aggregate, buy_net_tokens, isqrt_ceil, liquidity_coefficient,
    replace_term, to_usdc, weight,
};

/// `floor(R * q / ceil(sqrt(A * n)))`, the unconditional complete-set floor.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KsetFloor {
    pub lambda_wad: BigUint,
    pub floor_wad: BigUint,
    pub floor_usdc: BigUint,
}

pub fn complete_set_floor_wad(
    reserve_wad: &BigUint,
    supplies: &[BigUint],
    q_wad: &BigUint,
) -> Result<KsetFloor, CurveError> {
    let total_a = aggregate(supplies)?;
    let lambda = liquidity_coefficient(reserve_wad, &total_a)?;
    if q_wad.is_zero() {
        return Ok(KsetFloor {
            lambda_wad: lambda,
            floor_wad: BigUint::zero(),
            floor_usdc: BigUint::zero(),
        });
    }
    let n = BigUint::from(supplies.len());
    let denom = isqrt_ceil(&(total_a * n))?;
    if denom.is_zero() {
        return Err(CurveError {
            message: "floor denominator must be positive",
        });
    }
    let floor_wad = (reserve_wad * q_wad) / denom;
    let floor_usdc = to_usdc(&floor_wad)?;
    Ok(KsetFloor {
        lambda_wad: lambda,
        floor_wad,
        floor_usdc,
    })
}

fn mul_div_ceil_local(
    left: &BigUint,
    right: &BigUint,
    divisor: &BigUint,
) -> Result<BigUint, CurveError> {
    crate::curve::mul_div_ceil(left, right, divisor)
}

/// Atomic USDC that buys at least `target_tokens_wad` of `outcome`, including
/// the protocol fee. Binary search over the exact buy quote.
pub fn usdc_needed_for_tokens(
    supplies: &[BigUint],
    reserve_wad: &BigUint,
    outcome: usize,
    target_tokens_wad: &BigUint,
    protocol_fee_bps: u64,
) -> Result<BigUint, CurveError> {
    if target_tokens_wad.is_zero() {
        return Ok(BigUint::zero());
    }
    if protocol_fee_bps >= 10_000 {
        return Err(CurveError {
            message: "protocol fee must be below 10000 bps",
        });
    }
    let total_a = aggregate(supplies)?;
    let coefficient = weight(supplies.len(), outcome)?;
    let sold = &supplies[outcome];
    let new_supply = sold + target_tokens_wad;
    let new_a = replace_term(&total_a, &coefficient, sold, &new_supply)?;
    let norm_old = crate::curve::isqrt(&total_a)?;
    let norm_new = crate::curve::isqrt(&new_a)?;
    let approx_net_wad =
        mul_div_ceil_local(reserve_wad, &(&norm_new - &norm_old + 1u32), &norm_old)?;
    let approx_net_usdc = &approx_net_wad / &*USDC_TO_WAD + 2u32;
    let mut hi = mul_div_ceil_local(
        &approx_net_usdc,
        &BPS,
        &(BigUint::from(10_000u32) - protocol_fee_bps),
    )? + 10u32;
    let mut lo = BigUint::from(1u32);

    let mut guard = 0u32;
    while buy_net_tokens(supplies, reserve_wad, outcome, &hi, protocol_fee_bps)?
        .quote
        .tokens_wad
        < *target_tokens_wad
    {
        lo = hi.clone();
        hi *= 2u32;
        guard += 1;
        if guard > 64 {
            return Err(CurveError {
                message: "usdc search did not converge",
            });
        }
    }
    while lo < hi {
        let mid = (&lo + &hi) >> 1;
        let quote = buy_net_tokens(supplies, reserve_wad, outcome, &mid, protocol_fee_bps)?;
        if quote.quote.tokens_wad >= *target_tokens_wad {
            hi = mid;
        } else {
            lo = mid + 1u32;
        }
    }
    Ok(lo)
}

/// Sequential buy of `q_wad` of every outcome. Buys do not change `lambda`,
/// so the reserve path does not depend on outcome order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KsetMint {
    pub q_wad: BigUint,
    pub per_outcome_cost_usdc: Vec<BigUint>,
    pub total_cost_usdc: BigUint,
    pub total_protocol_fees_usdc: BigUint,
    pub post_reserve_wad: BigUint,
    pub post_supplies: Vec<BigUint>,
    pub floor_wad: BigUint,
    pub floor_usdc: BigUint,
}

pub fn simulate_kset_mint(
    supplies: &[BigUint],
    reserve_wad: &BigUint,
    q_wad: &BigUint,
    protocol_fee_bps: u64,
) -> Result<KsetMint, CurveError> {
    let mut cur_supplies = supplies.to_vec();
    let mut cur_reserve = reserve_wad.clone();
    let mut per_outcome = Vec::with_capacity(supplies.len());
    let mut total_cost = BigUint::zero();
    let mut total_fees = BigUint::zero();
    for index in 0..cur_supplies.len() {
        let cost =
            usdc_needed_for_tokens(&cur_supplies, &cur_reserve, index, q_wad, protocol_fee_bps)?;
        let bought = buy_net_tokens(&cur_supplies, &cur_reserve, index, &cost, protocol_fee_bps)?;
        per_outcome.push(cost.clone());
        total_cost += &cost;
        total_fees += &bought.protocol_fee_usdc;
        cur_supplies[index] += &bought.quote.tokens_wad;
        cur_reserve += &bought.net_usdc * &*USDC_TO_WAD;
    }
    let floor = complete_set_floor_wad(&cur_reserve, &cur_supplies, q_wad)?;
    Ok(KsetMint {
        q_wad: q_wad.clone(),
        per_outcome_cost_usdc: per_outcome,
        total_cost_usdc: total_cost,
        total_protocol_fees_usdc: total_fees,
        post_reserve_wad: cur_reserve,
        post_supplies: cur_supplies,
        floor_wad: floor.floor_wad,
        floor_usdc: floor.floor_usdc,
    })
}

/// Linear LTV ramp into a freeze. At and after `freeze_time - freeze_buffer`
/// the max LTV is zero, so a single-outcome position can be liquidated while
/// the market can still sell.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FreezeCliff {
    pub t_liq_sec: i128,
    pub ramp_start_sec: i128,
    pub seconds_to_liq: i128,
    pub seconds_to_freeze: i128,
    pub effective_max_ltv_bps: u32,
    pub in_ramp_window: bool,
    pub past_liq_cliff: bool,
}

pub fn freeze_cliff_max_ltv_bps(
    now_sec: i128,
    freeze_time_sec: i128,
    freeze_buffer_sec: i128,
    ramp_window_sec: i128,
    base_max_ltv_bps: u32,
) -> FreezeCliff {
    let t_liq = freeze_time_sec - freeze_buffer_sec;
    let ramp_start = t_liq - ramp_window_sec;
    let seconds_to_liq = t_liq - now_sec;
    let seconds_to_freeze = freeze_time_sec - now_sec;
    if now_sec >= t_liq {
        return FreezeCliff {
            t_liq_sec: t_liq,
            ramp_start_sec: ramp_start,
            seconds_to_liq,
            seconds_to_freeze,
            effective_max_ltv_bps: 0,
            in_ramp_window: false,
            past_liq_cliff: true,
        };
    }
    if now_sec <= ramp_start || ramp_window_sec <= 0 {
        return FreezeCliff {
            t_liq_sec: t_liq,
            ramp_start_sec: ramp_start,
            seconds_to_liq,
            seconds_to_freeze,
            effective_max_ltv_bps: base_max_ltv_bps,
            in_ramp_window: false,
            past_liq_cliff: false,
        };
    }
    let span = t_liq - now_sec;
    let effective = (i128::from(base_max_ltv_bps) * span) / ramp_window_sec;
    FreezeCliff {
        t_liq_sec: t_liq,
        ramp_start_sec: ramp_start,
        seconds_to_liq,
        seconds_to_freeze,
        effective_max_ltv_bps: u32::try_from(effective).unwrap_or(0),
        in_ramp_window: true,
        past_liq_cliff: false,
    }
}
