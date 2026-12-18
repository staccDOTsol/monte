//! Orca Whirlpool concentrated-liquidity square-root prices.
//!
//! Solana Whirlpools store price as a Q64.64 square root. The bit multipliers
//! match the on-chain tick math the fleet keeper used. This is not an EVM log
//! venue: there is no `eth_getLogs` filter and no 15-minute segment writer.

/// Largest absolute tick the Whirlpool program accepts.
pub const MAX_TICK: i32 = 443_636;

/// `tick` was outside [`MAX_TICK`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TickOutOfRange(pub i32);

const POSITIVE: [u128; 19] = [
    79_232_123_823_359_799_118_286_999_567,
    79_236_085_330_515_764_027_303_304_731,
    79_244_008_939_048_815_603_706_035_061,
    79_259_858_533_276_714_757_314_932_305,
    79_291_567_232_598_584_799_939_703_904,
    79_355_022_692_464_371_645_785_046_466,
    79_482_085_999_252_804_386_437_311_141,
    79_736_823_300_114_093_921_829_183_326,
    80_248_749_790_819_932_309_965_073_892,
    81_282_483_887_344_747_381_513_967_011,
    83_390_072_131_320_151_908_154_831_281,
    87_770_609_709_833_776_024_991_924_138,
    97_234_110_755_111_693_312_479_820_773,
    119_332_217_159_966_728_226_237_229_890,
    179_736_315_981_702_064_433_883_588_727,
    407_748_233_172_238_350_107_850_275_304,
    2_098_478_828_474_011_932_436_660_412_517,
    55_581_415_166_113_811_149_459_800_483_533,
    38_992_368_544_603_139_932_233_054_999_993_551,
];

const NEGATIVE: [u128; 19] = [
    18_445_821_805_675_392_311,
    18_444_899_583_751_176_498,
    18_443_055_278_223_354_162,
    18_439_367_220_385_604_838,
    18_431_993_317_065_449_817,
    18_417_254_355_718_160_513,
    18_387_811_781_193_591_352,
    18_329_067_761_203_520_168,
    18_212_142_134_806_087_854,
    17_980_523_815_641_551_639,
    17_526_086_738_831_147_013,
    16_651_378_430_235_024_244,
    15_030_750_278_693_429_944,
    12_247_334_978_882_834_399,
    8_131_365_268_884_726_200,
    3_584_323_654_723_342_297,
    696_457_651_847_595_233,
    26_294_789_957_452_057,
    37_481_735_321_082,
];

/// Q64.64 square root of the price at `tick`.
pub fn tick_sqrt_q64(tick: i32) -> Result<u128, TickOutOfRange> {
    if tick.unsigned_abs() > MAX_TICK as u32 {
        return Err(TickOutOfRange(tick));
    }
    let up = tick >= 0;
    let bits: u32 = if up { 96 } else { 64 };
    let mut value = 1u128 << bits;
    let table = if up { &POSITIVE } else { &NEGATIVE };
    let magnitude = tick.unsigned_abs();
    for (i, multiplier) in table.iter().enumerate() {
        if magnitude & (1 << i) != 0 {
            value = mul_shr(value, *multiplier, bits);
        }
    }
    Ok(if up { value >> 32 } else { value })
}

/// `(a * b) >> shift` for a 256-bit product. `shift` is 64 or 96.
fn mul_shr(a: u128, b: u128, shift: u32) -> u128 {
    let a = [a as u64, (a >> 64) as u64];
    let b = [b as u64, (b >> 64) as u64];
    let mut limb = [0u64; 4];
    for (i, &a_i) in a.iter().enumerate() {
        for (j, &b_j) in b.iter().enumerate() {
            let prod = u128::from(a_i) * u128::from(b_j);
            let idx = i + j;
            let (sum, carry0) = limb[idx].overflowing_add(prod as u64);
            limb[idx] = sum;
            let mut carry = (prod >> 64) as u64 + u64::from(carry0);
            let mut k = idx + 1;
            while carry != 0 {
                let (sum, carry1) = limb[k].overflowing_add(carry);
                limb[k] = sum;
                carry = u64::from(carry1);
                k += 1;
            }
        }
    }
    let whole = (shift / 64) as usize;
    let rem = shift % 64;
    let low = if whole < 4 { limb[whole] } else { 0 };
    let high = if whole + 1 < 4 { limb[whole + 1] } else { 0 };
    let mut out = u128::from(low) | (u128::from(high) << 64);
    if rem != 0 {
        let top = if whole + 2 < 4 { limb[whole + 2] } else { 0 };
        out = (out >> rem) | (u128::from(top) << (128 - rem));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoints_match_the_whirlpool_vectors() {
        assert_eq!(tick_sqrt_q64(-443_636).unwrap(), 4_295_048_016);
        assert_eq!(tick_sqrt_q64(-1).unwrap(), 18_445_821_805_675_392_311);
        assert_eq!(tick_sqrt_q64(0).unwrap(), 1u128 << 64);
        assert_eq!(
            tick_sqrt_q64(443_636).unwrap(),
            79_226_673_515_401_279_992_447_579_055
        );
    }

    #[test]
    fn a_tick_past_the_program_limit_is_rejected() {
        assert_eq!(tick_sqrt_q64(443_637), Err(TickOutOfRange(443_637)));
        assert_eq!(tick_sqrt_q64(-443_637), Err(TickOutOfRange(-443_637)));
    }
}
