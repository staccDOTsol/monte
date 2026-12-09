//! Q64.64 sqrt price and token amounts for a Whirlpool position.
//!
//! `sqrt_price_from_tick_index` is the integer decomposition Orca publishes
//! in `tick_math.rs` (the same constants `seed_orca_pol_mesh.ts` copies).
//! Token amounts use the floor form of `get_amount_delta_a` / `get_amount_delta_b`
//! in `programs/whirlpool/src/math/token_math.rs`: round down, which is the
//! quantity of each token the position currently holds.

use num_bigint::BigUint;

pub const MIN_TICK_INDEX: i32 = -443_636;
pub const MAX_TICK_INDEX: i32 = 443_636;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WhirlpoolMathError {
    TickOutOfBounds,
    AmountOverflow,
    AccountTooShort,
    BadDiscriminator,
    TickRange,
}

/// Token quantities for a position at `sqrt_price_x64`.
///
/// Below the range the position is entirely token A. At or above the upper
/// tick it is entirely token B. Inside, both sides are non-zero when
/// liquidity is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LiquidityAmounts {
    pub amount_a: u64,
    pub amount_b: u64,
}

pub fn sqrt_price_from_tick_index(tick: i32) -> Result<u128, WhirlpoolMathError> {
    if !(MIN_TICK_INDEX..=MAX_TICK_INDEX).contains(&tick) {
        return Err(WhirlpoolMathError::TickOutOfBounds);
    }
    let price = if tick >= 0 {
        sqrt_price_positive(tick)
    } else {
        sqrt_price_negative(-tick)
    };
    u128::try_from(price).map_err(|_| WhirlpoolMathError::AmountOverflow)
}

fn sqrt_price_positive(tick: i32) -> BigUint {
    let mut ratio = if tick & 1 != 0 {
        BigUint::parse_bytes(b"79232123823359799118286999567", 10).unwrap()
    } else {
        BigUint::parse_bytes(b"79228162514264337593543950336", 10).unwrap()
    };
    let mul96 = |ratio: BigUint, factor: &str| -> BigUint {
        (ratio * BigUint::parse_bytes(factor.as_bytes(), 10).unwrap()) >> 96
    };
    if tick & 2 != 0 {
        ratio = mul96(ratio, "79236085330515764027303304731");
    }
    if tick & 4 != 0 {
        ratio = mul96(ratio, "79244008939048815603706035061");
    }
    if tick & 8 != 0 {
        ratio = mul96(ratio, "79259858533276714757314932305");
    }
    if tick & 16 != 0 {
        ratio = mul96(ratio, "79291567232598584799939703904");
    }
    if tick & 32 != 0 {
        ratio = mul96(ratio, "79355022692464371645785046466");
    }
    if tick & 64 != 0 {
        ratio = mul96(ratio, "79482085999252804386437311141");
    }
    if tick & 128 != 0 {
        ratio = mul96(ratio, "79736823300114093921829183326");
    }
    if tick & 256 != 0 {
        ratio = mul96(ratio, "80248749790819932309965073892");
    }
    if tick & 512 != 0 {
        ratio = mul96(ratio, "81282483887344747381513967011");
    }
    if tick & 1024 != 0 {
        ratio = mul96(ratio, "83390072131320151908154831281");
    }
    if tick & 2048 != 0 {
        ratio = mul96(ratio, "87770609709833776024991924138");
    }
    if tick & 4096 != 0 {
        ratio = mul96(ratio, "97234110755111693312479820773");
    }
    if tick & 8192 != 0 {
        ratio = mul96(ratio, "119332217159966728226237229890");
    }
    if tick & 16384 != 0 {
        ratio = mul96(ratio, "179736315981702064433883588727");
    }
    if tick & 32768 != 0 {
        ratio = mul96(ratio, "407748233172238350107850275304");
    }
    if tick & 65536 != 0 {
        ratio = mul96(ratio, "2098478828474011932436660412517");
    }
    if tick & 131072 != 0 {
        ratio = mul96(ratio, "55581415166113811149459800483533");
    }
    if tick & 262144 != 0 {
        ratio = mul96(ratio, "38992368544603139932233054999993551");
    }
    ratio >> 32
}

fn sqrt_price_negative(abs_tick: i32) -> BigUint {
    let mut ratio = if abs_tick & 1 != 0 {
        BigUint::from(18_445_821_805_675_392_311u128)
    } else {
        BigUint::from(18_446_744_073_709_551_616u128)
    };
    let mul64 = |ratio: BigUint, factor: u128| -> BigUint { (ratio * factor) >> 64 };
    if abs_tick & 2 != 0 {
        ratio = mul64(ratio, 18_444_899_583_751_176_498);
    }
    if abs_tick & 4 != 0 {
        ratio = mul64(ratio, 18_443_055_278_223_354_162);
    }
    if abs_tick & 8 != 0 {
        ratio = mul64(ratio, 18_439_367_220_385_604_838);
    }
    if abs_tick & 16 != 0 {
        ratio = mul64(ratio, 18_431_993_317_065_449_817);
    }
    if abs_tick & 32 != 0 {
        ratio = mul64(ratio, 18_417_254_355_718_160_513);
    }
    if abs_tick & 64 != 0 {
        ratio = mul64(ratio, 18_387_811_781_193_591_352);
    }
    if abs_tick & 128 != 0 {
        ratio = mul64(ratio, 18_329_067_761_203_520_168);
    }
    if abs_tick & 256 != 0 {
        ratio = mul64(ratio, 18_212_142_134_806_087_854);
    }
    if abs_tick & 512 != 0 {
        ratio = mul64(ratio, 17_980_523_815_641_551_639);
    }
    if abs_tick & 1024 != 0 {
        ratio = mul64(ratio, 17_526_086_738_831_147_013);
    }
    if abs_tick & 2048 != 0 {
        ratio = mul64(ratio, 16_651_378_430_235_024_244);
    }
    if abs_tick & 4096 != 0 {
        ratio = mul64(ratio, 15_030_750_278_693_429_944);
    }
    if abs_tick & 8192 != 0 {
        ratio = mul64(ratio, 12_247_334_978_882_834_399);
    }
    if abs_tick & 16384 != 0 {
        ratio = mul64(ratio, 8_131_365_268_884_726_200);
    }
    if abs_tick & 32768 != 0 {
        ratio = mul64(ratio, 3_584_323_654_723_342_297);
    }
    if abs_tick & 65536 != 0 {
        ratio = mul64(ratio, 696_457_651_847_595_233);
    }
    if abs_tick & 131072 != 0 {
        ratio = mul64(ratio, 26_294_789_957_452_057);
    }
    if abs_tick & 262144 != 0 {
        ratio = mul64(ratio, 37_481_735_321_082);
    }
    ratio
}

fn ordered(sqrt_price_0: u128, sqrt_price_1: u128) -> (u128, u128) {
    if sqrt_price_0 > sqrt_price_1 {
        (sqrt_price_1, sqrt_price_0)
    } else {
        (sqrt_price_0, sqrt_price_1)
    }
}

fn amount_delta_a(
    sqrt_price_0: u128,
    sqrt_price_1: u128,
    liquidity: u128,
) -> Result<u64, WhirlpoolMathError> {
    let (lower, upper) = ordered(sqrt_price_0, sqrt_price_1);
    if lower == upper || liquidity == 0 || lower == 0 {
        return Ok(0);
    }
    let diff = BigUint::from(upper - lower);
    let numerator = (BigUint::from(liquidity) * diff) << 64;
    let denominator = BigUint::from(upper) * BigUint::from(lower);
    let quotient = numerator / denominator;
    u64::try_from(quotient).map_err(|_| WhirlpoolMathError::AmountOverflow)
}

fn amount_delta_b(
    sqrt_price_0: u128,
    sqrt_price_1: u128,
    liquidity: u128,
) -> Result<u64, WhirlpoolMathError> {
    let (lower, upper) = ordered(sqrt_price_0, sqrt_price_1);
    if lower == upper || liquidity == 0 {
        return Ok(0);
    }
    let product = BigUint::from(liquidity) * BigUint::from(upper - lower);
    let quotient = product >> 64;
    u64::try_from(quotient).map_err(|_| WhirlpoolMathError::AmountOverflow)
}

/// Token amounts for `liquidity` between `tick_lower_index` and `tick_upper_index`
/// while the pool's current sqrt price is `sqrt_price_x64` and its tick is
/// `tick_current_index`.
pub fn amounts_from_liquidity(
    sqrt_price_x64: u128,
    tick_current_index: i32,
    tick_lower_index: i32,
    tick_upper_index: i32,
    liquidity: u128,
) -> Result<LiquidityAmounts, WhirlpoolMathError> {
    if tick_lower_index >= tick_upper_index {
        return Err(WhirlpoolMathError::TickRange);
    }
    let sqrt_lower = sqrt_price_from_tick_index(tick_lower_index)?;
    let sqrt_upper = sqrt_price_from_tick_index(tick_upper_index)?;
    if liquidity.is_zero() {
        return Ok(LiquidityAmounts {
            amount_a: 0,
            amount_b: 0,
        });
    }
    if tick_current_index < tick_lower_index {
        return Ok(LiquidityAmounts {
            amount_a: amount_delta_a(sqrt_lower, sqrt_upper, liquidity)?,
            amount_b: 0,
        });
    }
    if tick_current_index >= tick_upper_index {
        return Ok(LiquidityAmounts {
            amount_a: 0,
            amount_b: amount_delta_b(sqrt_lower, sqrt_upper, liquidity)?,
        });
    }
    Ok(LiquidityAmounts {
        amount_a: amount_delta_a(sqrt_price_x64, sqrt_upper, liquidity)?,
        amount_b: amount_delta_b(sqrt_lower, sqrt_price_x64, liquidity)?,
    })
}

trait ZeroExt {
    fn is_zero(&self) -> bool;
}

impl ZeroExt for u128 {
    fn is_zero(&self) -> bool {
        *self == 0
    }
}
