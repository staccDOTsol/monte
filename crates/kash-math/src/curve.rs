//! Pythagorean L2 quote, weights, and square root.

use std::fmt;
use std::sync::LazyLock;

use num_bigint::BigUint;
use num_traits::{One, Zero};

/// 10^18. Supplies and reserves are WAD fixed-point.
pub static WAD: LazyLock<BigUint> = LazyLock::new(|| BigUint::from(10u32).pow(18));
/// Atomic USDC (6 decimals) to WAD.
pub static USDC_TO_WAD: LazyLock<BigUint> = LazyLock::new(|| BigUint::from(10u32).pow(12));
pub static BPS: LazyLock<BigUint> = LazyLock::new(|| BigUint::from(10_000u32));

pub const MAX_OUTCOMES: usize = 100;
pub const DEFAULT_PROTOCOL_FEE_BPS: u64 = 100;
pub const MAX_PROTOCOL_FEE_BPS: u64 = 500;
pub const DEFAULT_SELL_FEE_BPS: u64 = 50;

static U256_MAX: LazyLock<BigUint> = LazyLock::new(|| (BigUint::one() << 256) - 1u32);
static U512_MAX: LazyLock<BigUint> = LazyLock::new(|| (BigUint::one() << 512) - 1u32);
static SUPPLY_CAP: LazyLock<BigUint> = LazyLock::new(|| (BigUint::one() << 127) - 1u32);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CurveError {
    pub message: &'static str,
}

impl fmt::Display for CurveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.message)
    }
}

impl std::error::Error for CurveError {}

fn err(message: &'static str) -> CurveError {
    CurveError { message }
}

fn within(value: &BigUint, max: &BigUint, message: &'static str) -> Result<(), CurveError> {
    if value > max {
        Err(err(message))
    } else {
        Ok(())
    }
}

/// `floor(left * right / divisor)`, with both factors at most 2^256 - 1.
pub fn mul_div(left: &BigUint, right: &BigUint, divisor: &BigUint) -> Result<BigUint, CurveError> {
    within(left, &U256_MAX, "left overflow")?;
    within(right, &U256_MAX, "right overflow")?;
    if divisor.is_zero() {
        return Err(err("divisor must be positive"));
    }
    let quotient = (left * right) / divisor;
    within(&quotient, &U256_MAX, "quotient overflow")?;
    Ok(quotient)
}

/// Ceiling of [`mul_div`]. A zero product stays zero.
pub fn mul_div_ceil(
    left: &BigUint,
    right: &BigUint,
    divisor: &BigUint,
) -> Result<BigUint, CurveError> {
    within(left, &U256_MAX, "left overflow")?;
    within(right, &U256_MAX, "right overflow")?;
    if divisor.is_zero() {
        return Err(err("divisor must be positive"));
    }
    let product = left * right;
    if product.is_zero() {
        return Ok(BigUint::zero());
    }
    Ok((product + divisor - 1u32) / divisor)
}

/// `floor(sqrt(value))` for values up to 2^512 - 1. Newton's method, matching
/// the TypeScript `isqrt`.
pub fn isqrt(value: &BigUint) -> Result<BigUint, CurveError> {
    within(value, &U512_MAX, "radicand overflow")?;
    if value < &BigUint::from(2u32) {
        return Ok(value.clone());
    }
    let bits = value.bits();
    let mut x = BigUint::one() << bits.div_ceil(2);
    loop {
        let y = (&x + value / &x) >> 1;
        if y >= x {
            return Ok(x);
        }
        x = y;
    }
}

/// `ceil(sqrt(value))`.
pub fn isqrt_ceil(value: &BigUint) -> Result<BigUint, CurveError> {
    let root = isqrt(value)?;
    if &root * &root == *value {
        Ok(root)
    } else {
        Ok(root + 1u32)
    }
}

/// Outcome weight. The first `n - 1` outcomes share `floor(WAD / n)`; the last
/// takes the remainder so the weights sum to `WAD`.
pub fn weight(n: usize, outcome: usize) -> Result<BigUint, CurveError> {
    if !(2..=MAX_OUTCOMES).contains(&n) {
        return Err(err("n must be an integer in 2..=100"));
    }
    if outcome >= n {
        return Err(err("outcome out of range"));
    }
    let base = &*WAD / n;
    if outcome + 1 < n {
        Ok(base)
    } else {
        Ok(&*WAD - &base * (n - 1))
    }
}

fn require_positive(value: &BigUint, message: &'static str) -> Result<(), CurveError> {
    if value.is_zero() {
        Err(err(message))
    } else {
        Ok(())
    }
}

/// `coefficient * supply^2 / WAD`.
pub fn term(coefficient: &BigUint, supply: &BigUint) -> Result<BigUint, CurveError> {
    require_positive(coefficient, "weight must be positive")?;
    within(supply, &SUPPLY_CAP, "supply overflow")?;
    mul_div(coefficient, &(supply * supply), &WAD)
}

/// Sum of per-outcome terms. `supplies.len()` is `n`.
pub fn aggregate(supplies: &[BigUint]) -> Result<BigUint, CurveError> {
    let _ = weight(supplies.len(), 0)?;
    let mut sum = BigUint::zero();
    for (index, supply) in supplies.iter().enumerate() {
        sum += term(&weight(supplies.len(), index)?, supply)?;
    }
    within(&sum, &U256_MAX, "aggregate overflow")?;
    Ok(sum)
}

/// Replace one outcome's term inside an existing aggregate.
pub fn replace_term(
    total: &BigUint,
    coefficient: &BigUint,
    before: &BigUint,
    after: &BigUint,
) -> Result<BigUint, CurveError> {
    let old = term(coefficient, before)?;
    if &old > total {
        return Err(err("aggregate below old term"));
    }
    let next = total - old + term(coefficient, after)?;
    within(&next, &U256_MAX, "aggregate overflow")?;
    Ok(next)
}

/// `lambda = R * WAD / floor(sqrt(A))`.
pub fn liquidity_coefficient(
    reserve_wad: &BigUint,
    total_a: &BigUint,
) -> Result<BigUint, CurveError> {
    within(reserve_wad, &SUPPLY_CAP, "reserve overflow")?;
    let norm = isqrt(total_a)?;
    require_positive(&norm, "norm must be positive")?;
    mul_div(reserve_wad, &WAD, &norm)
}

/// Marginal price of one outcome, in WAD per WAD of tokens.
pub fn marginal_price(
    reserve_wad: &BigUint,
    total_a: &BigUint,
    coefficient: &BigUint,
    supply: &BigUint,
) -> Result<BigUint, CurveError> {
    require_positive(total_a, "aggregate must be positive")?;
    mul_div(reserve_wad, &(coefficient * supply), total_a)
}

/// Capital shares in WAD that sum to `WAD`, with dust assigned to the largest.
pub fn capital_shares(supplies: &[BigUint]) -> Result<Vec<BigUint>, CurveError> {
    let total = aggregate(supplies)?;
    require_positive(&total, "aggregate must be positive")?;
    let mut parts = Vec::with_capacity(supplies.len());
    for (index, supply) in supplies.iter().enumerate() {
        let coefficient = weight(supplies.len(), index)?;
        parts.push(mul_div(&coefficient, &(supply * supply), &total)?);
    }
    let mut largest = 0usize;
    for (index, part) in parts.iter().enumerate().skip(1) {
        if part > &parts[largest] {
            largest = index;
        }
    }
    let sum: BigUint = parts.iter().cloned().sum();
    if sum > *WAD {
        return Err(err("capital share dust underflow"));
    }
    parts[largest] += &*WAD - sum;
    Ok(parts)
}

/// Protocol fee in atomic USDC. `fee_bps` is capped at 500.
pub fn protocol_fee(amount_usdc: &BigUint, fee_bps: u64) -> Result<BigUint, CurveError> {
    let max_u64 = BigUint::from(u64::MAX);
    within(amount_usdc, &max_u64, "amountUsdc overflow")?;
    if fee_bps > MAX_PROTOCOL_FEE_BPS {
        return Err(err("feeBps overflow"));
    }
    mul_div(amount_usdc, &BigUint::from(fee_bps), &BPS)
}

/// `floor(wad / 10^12)` as atomic USDC, which must fit in a `u64`.
pub fn to_usdc(wad: &BigUint) -> Result<BigUint, CurveError> {
    let usdc = wad / &*USDC_TO_WAD;
    within(&usdc, &BigUint::from(u64::MAX), "usdc overflow")?;
    Ok(usdc)
}

/// Tokens out for a reserve deposit of `input_wad`, before the protocol fee.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BuyQuote {
    pub quote_aggregate: BigUint,
    pub discriminant: BigUint,
    pub tokens_wad: BigUint,
}

pub fn buy_quote(
    total_a: &BigUint,
    reserve_wad: &BigUint,
    coefficient: &BigUint,
    supply: &BigUint,
    input_wad: &BigUint,
) -> Result<BuyQuote, CurveError> {
    require_positive(input_wad, "inputWad must be positive")?;
    require_positive(total_a, "totalA must be positive")?;
    require_positive(reserve_wad, "reserveWad must be positive")?;
    let enlarged = reserve_wad + input_wad;
    within(&enlarged, &SUPPLY_CAP, "reserve overflow")?;
    let first = mul_div(total_a, &enlarged, reserve_wad)?;
    let quoted = mul_div(&first, &enlarged, reserve_wad)?;
    let grown = if quoted >= *total_a {
        &quoted - total_a
    } else {
        return Err(err("quoted aggregate below total"));
    };
    let disc = supply * supply + mul_div(&grown, &WAD, coefficient)?;
    within(&disc, &U256_MAX, "discriminant overflow")?;
    let tokens = isqrt(&disc)? - supply;
    let after = supply + &tokens;
    within(&after, &SUPPLY_CAP, "supplyAfter overflow")?;
    Ok(BuyQuote {
        quote_aggregate: quoted,
        discriminant: disc,
        tokens_wad: tokens,
    })
}

/// USDC released by selling `tokens_wad`, after the sell fee and before the
/// protocol fee.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SellQuote {
    pub quote_aggregate: BigUint,
    pub release_wad: BigUint,
    pub net_wad: BigUint,
}

pub fn sell_quote(
    total_a: &BigUint,
    reserve_wad: &BigUint,
    coefficient: &BigUint,
    supply: &BigUint,
    tokens_wad: &BigUint,
    sell_fee_bps: u64,
) -> Result<SellQuote, CurveError> {
    require_positive(tokens_wad, "tokensWad must be positive")?;
    require_positive(total_a, "totalA must be positive")?;
    require_positive(reserve_wad, "reserveWad must be positive")?;
    if tokens_wad > supply {
        return Err(err("ExceedsSupply"));
    }
    let span = (BigUint::from(2u32) * supply) - tokens_wad;
    let removed = mul_div(coefficient, &(tokens_wad * span), &WAD)?;
    if &removed > total_a {
        return Err(err("aggregate underflow"));
    }
    let quoted = total_a - &removed;
    if quoted.is_zero() {
        return Err(err("PostBurnAZero"));
    }
    let norm = isqrt(total_a)?;
    require_positive(&norm, "norm must be positive")?;
    let released = mul_div(reserve_wad, &(&norm - isqrt(&quoted)?), &norm)?;
    let fee = mul_div(&released, &BigUint::from(sell_fee_bps), &BPS)?;
    if fee > released {
        return Err(err("sell fee exceeds release"));
    }
    Ok(SellQuote {
        quote_aggregate: quoted,
        release_wad: released.clone(),
        net_wad: released - fee,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SellNet {
    pub quote: SellQuote,
    pub gross_usdc: BigUint,
    pub protocol_fee_usdc: BigUint,
    pub net_usdc: BigUint,
}

pub fn sell_net_usdc(
    supplies: &[BigUint],
    reserve_wad: &BigUint,
    outcome: usize,
    tokens_wad: &BigUint,
    protocol_fee_bps: u64,
    sell_fee_bps: u64,
) -> Result<SellNet, CurveError> {
    let total_a = aggregate(supplies)?;
    let coefficient = weight(supplies.len(), outcome)?;
    let quote = sell_quote(
        &total_a,
        reserve_wad,
        &coefficient,
        &supplies[outcome],
        tokens_wad,
        sell_fee_bps,
    )?;
    let gross = to_usdc(&quote.net_wad)?;
    let fee = protocol_fee(&gross, protocol_fee_bps)?;
    let net = &gross - &fee;
    Ok(SellNet {
        quote,
        gross_usdc: gross,
        protocol_fee_usdc: fee,
        net_usdc: net,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BuyNet {
    pub protocol_fee_usdc: BigUint,
    pub net_usdc: BigUint,
    pub quote: BuyQuote,
}

pub fn buy_net_tokens(
    supplies: &[BigUint],
    reserve_wad: &BigUint,
    outcome: usize,
    gross_usdc: &BigUint,
    protocol_fee_bps: u64,
) -> Result<BuyNet, CurveError> {
    let fee = protocol_fee(gross_usdc, protocol_fee_bps)?;
    if &fee > gross_usdc {
        return Err(err("protocol fee exceeds payment"));
    }
    let net = gross_usdc - &fee;
    let total_a = aggregate(supplies)?;
    let coefficient = weight(supplies.len(), outcome)?;
    let quote = buy_quote(
        &total_a,
        reserve_wad,
        &coefficient,
        &supplies[outcome],
        &(&net * &*USDC_TO_WAD),
    )?;
    Ok(BuyNet {
        protocol_fee_usdc: fee,
        net_usdc: net,
        quote,
    })
}
