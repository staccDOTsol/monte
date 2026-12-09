//! Vectors taken from `agents/core/kash-math.ts` by running that file on the
//! same inputs (300 WAD and 30 WAD supplies, 240 WAD reserve).

use num_bigint::BigUint;

use monte_kash_math::{
    DEFAULT_PROTOCOL_FEE_BPS, DEFAULT_SELL_FEE_BPS, WAD, aggregate, buy_net_tokens,
    complete_set_floor_wad, freeze_cliff_max_ltv_bps, isqrt, isqrt_ceil, liquidity_coefficient,
    mul_div, protocol_fee, sell_net_usdc, simulate_kset_mint, weight,
};

fn n(text: &str) -> BigUint {
    BigUint::parse_bytes(text.as_bytes(), 10).unwrap()
}

fn supplies() -> Vec<BigUint> {
    vec![n("300") * &*WAD, n("30") * &*WAD]
}

#[test]
fn matches_the_typescript_curve() {
    let supplies = supplies();
    let reserve = n("240") * &*WAD;
    let agg = aggregate(&supplies).unwrap();
    assert_eq!(agg, n("45450000000000000000000000000000000000000"));
    assert_eq!(isqrt(&agg).unwrap(), n("213190056053278432454"));
    assert_eq!(isqrt_ceil(&n("2")).unwrap(), n("2"));
    assert_eq!(weight(2, 0).unwrap(), n("500000000000000000"));
    assert_eq!(weight(2, 1).unwrap(), n("500000000000000000"));
    assert_eq!(
        liquidity_coefficient(&reserve, &agg).unwrap(),
        n("1125756071568466970")
    );
    assert_eq!(mul_div(&n("7"), &n("8"), &n("3")).unwrap(), n("18"));
    assert_eq!(protocol_fee(&n("10000"), 100).unwrap(), n("100"));

    let floor = complete_set_floor_wad(&reserve, &supplies, &WAD).unwrap();
    assert_eq!(floor.floor_wad, n("796029752167991308"));
    assert_eq!(floor.floor_usdc, n("796029"));

    let buy = buy_net_tokens(
        &supplies,
        &reserve,
        1,
        &n("1000000"),
        DEFAULT_PROTOCOL_FEE_BPS,
    )
    .unwrap();
    assert_eq!(buy.protocol_fee_usdc, n("10000"));
    assert_eq!(buy.quote.tokens_wad, n("10638303610171771046"));

    let sell = sell_net_usdc(
        &supplies,
        &reserve,
        0,
        &WAD,
        DEFAULT_PROTOCOL_FEE_BPS,
        DEFAULT_SELL_FEE_BPS,
    )
    .unwrap();
    assert_eq!(sell.gross_usdc, n("788105"));
    assert_eq!(sell.net_usdc, n("780224"));

    let minted = simulate_kset_mint(&supplies, &reserve, &WAD, DEFAULT_PROTOCOL_FEE_BPS).unwrap();
    assert_eq!(minted.total_cost_usdc, n("881153"));
    assert_eq!(minted.total_protocol_fees_usdc, n("8810"));
    assert_eq!(minted.floor_usdc, n("796029"));
}

#[test]
fn freeze_cliff_ramps_to_zero_before_freeze() {
    let inside = freeze_cliff_max_ltv_bps(1_000, 5_000, 600, 3_600, 8_000);
    assert!(inside.in_ramp_window);
    assert!(!inside.past_liq_cliff);
    assert_eq!(inside.effective_max_ltv_bps, 7_555);
    assert_eq!(inside.t_liq_sec, 4_400);

    let before = freeze_cliff_max_ltv_bps(800, 5_000, 600, 3_600, 8_000);
    assert_eq!(before.effective_max_ltv_bps, 8_000);
    assert!(!before.in_ramp_window);

    let past = freeze_cliff_max_ltv_bps(4_400, 5_000, 600, 3_600, 8_000);
    assert!(past.past_liq_cliff);
    assert_eq!(past.effective_max_ltv_bps, 0);
}
