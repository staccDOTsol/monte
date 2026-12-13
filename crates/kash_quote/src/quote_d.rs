// =============================================================================
// Surface (e): `0x0A blender_binary` Gaussian `pm-AMM` + Kash Cross-Venue Basis
// =============================================================================

pub const PM_WAD: u64 = 1_000_000_000;
const PM_WAD_U128: u128 = PM_WAD as u128;
const PM_WAD_I128: i128 = PM_WAD as i128;
const PM_BPS: u64 = 10_000;
const LN2_WAD: u128 = 693_147_181;
const INV_SQRT_2PI_WAD: u128 = 398_942_280;

// Abramowitz & Stegun 7.1.26 constants scaled by 10^9 (matching `blender-math/src/pm_amm.rs`).
const AS_P: u128 = 231_641_900;
const AS_B1: i128 = 319_381_530;
const AS_B2: i128 = -356_563_782;
const AS_B3: i128 = 1_781_477_937;
const AS_B4: i128 = -1_821_255_978;
const AS_B5: i128 = 1_330_274_429;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PmAmmBuyQuote {
    pub pairs_minted: u64,
    pub swap_out: u64,
    pub total_outcome_out: u64,
    pub fee_tokens: u64,
    pub new_r_target: u64,
    pub new_r_other: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PmAmmSellQuote {
    pub pairs_merged: u64,
    pub collateral_out: u64,
    pub fee_tokens: u64,
    pub new_r_in: u64,
    pub new_r_other: u64,
}

pub fn check_pm_amm_solvency(
    escrow_balance: u64,
    pass_circ: u64,
    fail_circ: u64,
    unit_collateral: u64,
) -> Result<(), AdapterError> {
    let max_circ = pass_circ.max(fail_circ) as u128;
    let required = max_circ
        .checked_mul(unit_collateral as u128)
        .ok_or(AdapterError::Overflow)?;
    if (escrow_balance as u128) < required {
        return Err(AdapterError::SolvencyViolation);
    }
    Ok(())
}

/// Deterministic integer `exp(-u)` scaled by `PM_WAD = 10^9` (exact match to `blender-math`).
pub fn exp_neg_wad(u_wad: u128) -> u64 {
    if u_wad == 0 {
        return PM_WAD;
    }
    if u_wad >= 21u128.wrapping_mul(PM_WAD_U128) {
        return 0;
    }
    let k = u_wad.wrapping_div(LN2_WAD);
    if k >= 31 {
        return 0;
    }
    let r = u_wad.wrapping_rem(LN2_WAD);
    let r2 = r.wrapping_mul(r).wrapping_div(PM_WAD_U128);
    let r3 = r2.wrapping_mul(r).wrapping_div(PM_WAD_U128);
    let r4 = r3.wrapping_mul(r).wrapping_div(PM_WAD_U128);
    let r5 = r4.wrapping_mul(r).wrapping_div(PM_WAD_U128);
    let r6 = r5.wrapping_mul(r).wrapping_div(PM_WAD_U128);
    let r7 = r6.wrapping_mul(r).wrapping_div(PM_WAD_U128);

    let pos = PM_WAD_U128
        .wrapping_add(r2.wrapping_div(2))
        .wrapping_add(r4.wrapping_div(24))
        .wrapping_add(r6.wrapping_div(720));
    let neg = r
        .wrapping_add(r3.wrapping_div(6))
        .wrapping_add(r5.wrapping_div(120))
        .wrapping_add(r7.wrapping_div(5040));

    let exp_r = pos.saturating_sub(neg);
    (exp_r >> (k as u32)) as u64
}

/// Deterministic Standard Normal PDF `phi(z)` scaled by `10^9`.
pub fn normal_pdf_wad(z_wad: i128) -> u64 {
    let abs_z = z_wad.unsigned_abs();
    if abs_z >= 6_500_000_000 {
        return 0;
    }
    let z2_half = abs_z
        .wrapping_mul(abs_z)
        .wrapping_div(PM_WAD_U128.wrapping_mul(2));
    let e = exp_neg_wad(z2_half) as u128;
    e.wrapping_mul(INV_SQRT_2PI_WAD).wrapping_div(PM_WAD_U128) as u64
}

/// Deterministic Standard Normal CDF `Phi(z)` scaled by `10^9` via Abramowitz & Stegun 7.1.26.
pub fn normal_cdf_wad(z_wad: i128) -> u64 {
    if z_wad == 0 {
        return PM_WAD / 2;
    }
    let is_neg = z_wad < 0;
    let abs_z = z_wad.unsigned_abs();
    if abs_z >= 6_500_000_000 {
        return if is_neg { 0 } else { PM_WAD };
    }
    let pz = abs_z.wrapping_mul(AS_P).wrapping_div(PM_WAD_U128);
    let denom = PM_WAD_U128.wrapping_add(pz);
    let t = (PM_WAD_U128.wrapping_mul(PM_WAD_U128)).wrapping_div(denom) as i128;

    let mut acc = AS_B5;
    acc = AS_B4.wrapping_add(acc.wrapping_mul(t) / PM_WAD_I128);
    acc = AS_B3.wrapping_add(acc.wrapping_mul(t) / PM_WAD_I128);
    acc = AS_B2.wrapping_add(acc.wrapping_mul(t) / PM_WAD_I128);
    acc = AS_B1.wrapping_add(acc.wrapping_mul(t) / PM_WAD_I128);
    let poly = acc.wrapping_mul(t) / PM_WAD_I128;

    let pdf = normal_pdf_wad(abs_z as i128) as i128;
    let tail = (pdf.wrapping_mul(poly) / PM_WAD_I128).clamp(0, PM_WAD_I128 / 2) as u64;
    let phi_pos = PM_WAD.saturating_sub(tail);
    if is_neg {
        PM_WAD.saturating_sub(phi_pos)
    } else {
        phi_pos
    }
}

pub fn dynamic_pm_amm_liquidity(
    l0: u64,
    remaining_secs: u64,
    initial_span_secs: u64,
    l_min: u64,
) -> Result<u64, AdapterError> {
    if l0 == 0 {
        return Err(AdapterError::InvalidDomain);
    }
    let span = initial_span_secs.max(1) as u128;
    let rem = remaining_secs.clamp(1, span as u64) as u128;
    let ratio_12 = rem.wrapping_mul(1_000_000_000_000).wrapping_div(span);
    let sqrt_6 = isqrt_u128(ratio_12);
    let l_t = (l0 as u128).wrapping_mul(sqrt_6).wrapping_div(1_000_000) as u64;
    Ok(l_t.max(l_min.min(l0)).max(1))
}

pub fn gaussian_pm_amm_invariant_wad(
    x: u64,
    y: u64,
    liquidity_l: u64,
) -> Result<i128, AdapterError> {
    if liquidity_l == 0 {
        return Err(AdapterError::InvalidDomain);
    }
    let diff = (y as i128).wrapping_sub(x as i128);
    let l = liquidity_l as i128;
    let z_wad = diff
        .checked_mul(PM_WAD_I128)
        .ok_or(AdapterError::Overflow)?
        / l;
    let cdf = normal_cdf_wad(z_wad) as i128;
    let pdf = normal_pdf_wad(z_wad) as i128;
    let term1 = diff.checked_mul(cdf).ok_or(AdapterError::Overflow)?;
    let term2 = l.checked_mul(pdf).ok_or(AdapterError::Overflow)?;
    let term3 = (y as i128)
        .checked_mul(PM_WAD_I128)
        .ok_or(AdapterError::Overflow)?;
    term1
        .checked_add(term2)
        .and_then(|v| v.checked_sub(term3))
        .ok_or(AdapterError::Overflow)
}

pub fn gaussian_pm_amm_prob_pass_wad(
    r_pass: u64,
    r_fail: u64,
    liquidity_l: u64,
) -> Result<u64, AdapterError> {
    if liquidity_l == 0 {
        return Err(AdapterError::InvalidDomain);
    }
    let diff = (r_fail as i128).wrapping_sub(r_pass as i128);
    let z_wad = diff
        .checked_mul(PM_WAD_I128)
        .ok_or(AdapterError::Overflow)?
        / (liquidity_l as i128);
    Ok(normal_cdf_wad(z_wad))
}

fn mul_div_ceil_u64(a: u64, b: u64, den: u64) -> Result<u64, AdapterError> {
    if den == 0 {
        return Err(AdapterError::ZeroDivisor);
    }
    let prod = (a as u128) * (b as u128);
    let q = (prod + (den as u128) - 1) / (den as u128);
    u64::try_from(q).map_err(|_| AdapterError::Overflow)
}

pub fn gaussian_pm_amm_buy_outcome(
    collateral_in: u64,
    unit_collateral: u64,
    r_target: u64,
    r_other: u64,
    liquidity_l: u64,
    fee_bps: u16,
) -> Result<PmAmmBuyQuote, AdapterError> {
    if unit_collateral == 0 || liquidity_l == 0 || fee_bps as u64 >= PM_BPS {
        return Err(AdapterError::InvalidDomain);
    }
    if r_target == 0 || r_other == 0 {
        return Err(AdapterError::InsufficientLiquidity);
    }
    let pairs = collateral_in / unit_collateral;
    if pairs == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let fee_tokens = mul_div_ceil_u64(pairs, fee_bps as u64, PM_BPS)?;
    let d_eff = pairs
        .checked_sub(fee_tokens)
        .ok_or(AdapterError::Underflow)?;

    let f_init = gaussian_pm_amm_invariant_wad(r_target, r_other, liquidity_l)?;
    let y_new = r_other.checked_add(d_eff).ok_or(AdapterError::Overflow)?;

    let mut lo = 0u64;
    let mut hi = r_target;
    if gaussian_pm_amm_invariant_wad(0, y_new, liquidity_l)? <= f_init {
        lo = r_target;
    } else {
        let mut iter = 0u8;
        while lo.wrapping_add(1) < hi && iter < 8 {
            iter += 1;
            let mid = lo + (hi - lo) / 2;
            let x_mid = r_target - mid;
            let f_mid = gaussian_pm_amm_invariant_wad(x_mid, y_new, liquidity_l)?;
            if f_mid <= f_init {
                lo = mid;
                let diff = (y_new as i128).wrapping_sub(x_mid as i128);
                let z = diff.saturating_mul(PM_WAD_I128) / (liquidity_l as i128);
                let slope = (normal_cdf_wad(z) as i128).max(1);
                let gap = f_init.wrapping_sub(f_mid);
                let step = u64::try_from(gap / slope).unwrap_or(u64::MAX);
                let cand = mid.saturating_add(step).min(hi - 1);
                if cand > lo {
                    let f_cand = gaussian_pm_amm_invariant_wad(r_target - cand, y_new, liquidity_l)?;
                    if f_cand <= f_init {
                        lo = cand;
                    } else {
                        hi = cand;
                    }
                }
            } else {
                hi = mid;
            }
        }
        while lo.wrapping_add(1) < hi {
            let mid = lo + (hi - lo) / 2;
            let f_mid = gaussian_pm_amm_invariant_wad(r_target - mid, y_new, liquidity_l)?;
            if f_mid <= f_init {
                lo = mid;
            } else {
                hi = mid;
            }
        }
    }

    let swap_out = lo;
    let total_outcome_out = pairs
        .checked_add(swap_out)
        .ok_or(AdapterError::Overflow)?;
    let new_r_target = r_target
        .checked_sub(swap_out)
        .ok_or(AdapterError::Underflow)?;
    let new_r_other = r_other.checked_add(pairs).ok_or(AdapterError::Overflow)?;
    Ok(PmAmmBuyQuote {
        pairs_minted: pairs,
        swap_out,
        total_outcome_out,
        fee_tokens,
        new_r_target,
        new_r_other,
    })
}

pub fn gaussian_pm_amm_sell_outcome(
    outcome_in: u64,
    unit_collateral: u64,
    r_in: u64,
    r_other: u64,
    liquidity_l: u64,
    fee_bps: u16,
) -> Result<PmAmmSellQuote, AdapterError> {
    if outcome_in == 0 || unit_collateral == 0 || liquidity_l == 0 || fee_bps as u64 >= PM_BPS {
        return Err(AdapterError::InvalidDomain);
    }
    if r_in == 0 || r_other == 0 {
        return Err(AdapterError::InsufficientLiquidity);
    }
    let fee_tokens = mul_div_ceil_u64(outcome_in, fee_bps as u64, PM_BPS)?;
    let d_eff = outcome_in
        .checked_sub(fee_tokens)
        .ok_or(AdapterError::Underflow)?;
    let f_init = gaussian_pm_amm_invariant_wad(r_in, r_other, liquidity_l)?;
    let x_after_in = r_in.checked_add(d_eff).ok_or(AdapterError::Overflow)?;
    let f_after_in = gaussian_pm_amm_invariant_wad(x_after_in, r_other, liquidity_l)?;
    let delta_f = f_init.saturating_sub(f_after_in);
    let k = if delta_f <= 0 {
        0u64
    } else {
        u64::try_from(delta_f / PM_WAD_I128)
            .unwrap_or(u64::MAX)
            .min(r_other)
            .min(outcome_in)
    };
    let collateral_out = k
        .checked_mul(unit_collateral)
        .ok_or(AdapterError::Overflow)?;
    let new_r_in = r_in
        .checked_add(outcome_in)
        .and_then(|v| v.checked_sub(k))
        .ok_or(AdapterError::Overflow)?;
    let new_r_other = r_other.checked_sub(k).ok_or(AdapterError::Underflow)?;
    Ok(PmAmmSellQuote {
        pairs_merged: k,
        collateral_out,
        fee_tokens,
        new_r_in,
        new_r_other,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CrossVenueBasisDirection {
    BuyKashSellPmAmm,
    BuyPmAmmSellKash,
    NoArb,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CrossVenueBasisSpread {
    pub kash_prob_bps: u16,
    pub pm_amm_prob_bps: u16,
    pub gross_spread_bps: u16,
    pub total_fee_hurdle_bps: u16,
    pub net_edge_bps: i32,
    pub direction: CrossVenueBasisDirection,
}

/// Computes exact Kash L2 vs `0x0A blender_binary` Gaussian `pm-AMM` cross-venue basis spread.
pub fn compute_kash_vs_pm_amm_basis(
    kash_l2_prob_pass_wad_1e18: u128,
    pm_amm_prob_pass_wad_1e9: u64,
    kash_entry_fee_bps: u16,
    pm_amm_fee_bps: u16,
) -> CrossVenueBasisSpread {
    let kash_prob_bps =
        (kash_l2_prob_pass_wad_1e18.saturating_mul(10_000) / KASH_WAD).min(10_000) as u16;
    let pm_amm_prob_bps = (((pm_amm_prob_pass_wad_1e9 as u128) * 10_000) / PM_WAD_U128).min(10_000) as u16;
    let gross_spread_bps = kash_prob_bps.abs_diff(pm_amm_prob_bps);
    let total_fee_hurdle_bps = kash_entry_fee_bps.saturating_add(pm_amm_fee_bps);
    let net_edge_bps = (gross_spread_bps as i32) - (total_fee_hurdle_bps as i32);
    let direction = if net_edge_bps <= 0 {
        CrossVenueBasisDirection::NoArb
    } else if kash_prob_bps < pm_amm_prob_bps {
        CrossVenueBasisDirection::BuyKashSellPmAmm
    } else {
        CrossVenueBasisDirection::BuyPmAmmSellKash
    };
    CrossVenueBasisSpread {
        kash_prob_bps,
        pm_amm_prob_bps,
        gross_spread_bps,
        total_fee_hurdle_bps,
        net_edge_bps,
        direction,
    }
}

#[derive(Clone, Debug)]
pub struct BinarySplitMergeAccounts {
    pub user: Pubkey,
    pub binary_market: Pubkey,
    pub collateral_mint: Pubkey,
    pub collateral_escrow: Pubkey,
    pub pass_mint: Pubkey,
    pub fail_mint: Pubkey,
    pub user_collateral_account: Pubkey,
    pub user_pass_account: Pubkey,
    pub user_fail_account: Pubkey,
    pub token_program: Pubkey,
}

/// Builds `0x0A blender_binary::split_mint` (10 bytes: `[0x0A, 0x01, pairs:u64]`, 10 accounts).
pub fn build_binary_split_mint_ix(
    monolith_program: Pubkey,
    acc: &BinarySplitMergeAccounts,
    pairs: u64,
) -> Instruction {
    let data = pack_monolith_ix(
        module_id::BLENDER_BINARY,
        ix_tags::BINARY_SPLIT_MINT,
        &pairs.to_le_bytes(),
    );
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.user, true),
            AccountMeta::new(acc.binary_market, false),
            AccountMeta::new_readonly(acc.collateral_mint, false),
            AccountMeta::new(acc.collateral_escrow, false),
            AccountMeta::new(acc.pass_mint, false),
            AccountMeta::new(acc.fail_mint, false),
            AccountMeta::new(acc.user_collateral_account, false),
            AccountMeta::new(acc.user_pass_account, false),
            AccountMeta::new(acc.user_fail_account, false),
            AccountMeta::new_readonly(acc.token_program, false),
        ],
    )
}

/// Builds `0x0A blender_binary::merge_burn` (10 bytes: `[0x0A, 0x02, pairs:u64]`, 10 accounts).
pub fn build_binary_merge_burn_ix(
    monolith_program: Pubkey,
    acc: &BinarySplitMergeAccounts,
    pairs: u64,
) -> Instruction {
    let data = pack_monolith_ix(
        module_id::BLENDER_BINARY,
        ix_tags::BINARY_MERGE_BURN,
        &pairs.to_le_bytes(),
    );
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.user, true),
            AccountMeta::new(acc.binary_market, false),
            AccountMeta::new_readonly(acc.collateral_mint, false),
            AccountMeta::new(acc.collateral_escrow, false),
            AccountMeta::new(acc.pass_mint, false),
            AccountMeta::new(acc.fail_mint, false),
            AccountMeta::new(acc.user_collateral_account, false),
            AccountMeta::new(acc.user_pass_account, false),
            AccountMeta::new(acc.user_fail_account, false),
            AccountMeta::new_readonly(acc.token_program, false),
        ],
    )
}

#[derive(Clone, Debug)]
pub struct BinaryAmmTradeAccounts {
    pub trader: Pubkey,
    pub binary_market: Pubkey,
    pub collateral_mint: Pubkey,
    pub collateral_escrow: Pubkey,
    pub pass_mint: Pubkey,
    pub fail_mint: Pubkey,
    pub amm_pass_vault: Pubkey,
    pub amm_fail_vault: Pubkey,
    pub trader_collateral_account: Pubkey,
    pub trader_outcome_account: Pubkey,
    pub token_program: Pubkey,
}

/// Builds `0x0A blender_binary::buy_outcome_amm` (19 bytes: `[0x0A, 0x05, collateral_in:u64, buy_pass:u8, min_outcome_out:u64]`).
pub fn build_binary_buy_outcome_amm_ix(
    monolith_program: Pubkey,
    acc: &BinaryAmmTradeAccounts,
    collateral_in: u64,
    buy_pass: bool,
    min_outcome_out: u64,
) -> Instruction {
    let mut payload = [0u8; 17];
    payload[0..8].copy_from_slice(&collateral_in.to_le_bytes());
    payload[8] = u8::from(buy_pass);
    payload[9..17].copy_from_slice(&min_outcome_out.to_le_bytes());
    let data = pack_monolith_ix(
        module_id::BLENDER_BINARY,
        ix_tags::BINARY_BUY_OUTCOME_AMM,
        &payload,
    );
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.trader, true),
            AccountMeta::new(acc.binary_market, false),
            AccountMeta::new_readonly(acc.collateral_mint, false),
            AccountMeta::new(acc.collateral_escrow, false),
            AccountMeta::new(acc.pass_mint, false),
            AccountMeta::new(acc.fail_mint, false),
            AccountMeta::new(acc.amm_pass_vault, false),
            AccountMeta::new(acc.amm_fail_vault, false),
            AccountMeta::new(acc.trader_collateral_account, false),
            AccountMeta::new(acc.trader_outcome_account, false),
            AccountMeta::new_readonly(acc.token_program, false),
        ],
    )
}

/// Builds `0x0A blender_binary::sell_outcome_amm` (19 bytes: `[0x0A, 0x06, outcome_in:u64, sell_pass:u8, min_collateral_out:u64]`).
pub fn build_binary_sell_outcome_amm_ix(
    monolith_program: Pubkey,
    acc: &BinaryAmmTradeAccounts,
    outcome_in: u64,
    sell_pass: bool,
    min_collateral_out: u64,
) -> Instruction {
    let mut payload = [0u8; 17];
    payload[0..8].copy_from_slice(&outcome_in.to_le_bytes());
    payload[8] = u8::from(sell_pass);
    payload[9..17].copy_from_slice(&min_collateral_out.to_le_bytes());
    let data = pack_monolith_ix(
        module_id::BLENDER_BINARY,
        ix_tags::BINARY_SELL_OUTCOME_AMM,
        &payload,
    );
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.trader, true),
            AccountMeta::new(acc.binary_market, false),
            AccountMeta::new_readonly(acc.collateral_mint, false),
            AccountMeta::new(acc.collateral_escrow, false),
            AccountMeta::new(acc.pass_mint, false),
            AccountMeta::new(acc.fail_mint, false),
            AccountMeta::new(acc.amm_pass_vault, false),
            AccountMeta::new(acc.amm_fail_vault, false),
            AccountMeta::new(acc.trader_collateral_account, false),
            AccountMeta::new(acc.trader_outcome_account, false),
            AccountMeta::new_readonly(acc.token_program, false),
        ],
    )
}

// =============================================================================
// Custom `WhirlpoolsConfig` Discovery & Direct Routing Hook (100% Fee Retention)
// =============================================================================

/// Decoded live header of an Orca `Whirlpool` account for custom `WhirlpoolsConfig` discovery.
/// Matches `programs/kash_blender_bridge/src/adapters/whirlpool.rs` offsets byte-for-byte.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DecodedWhirlpoolHeader {
    pub whirlpools_config: Pubkey,
    pub tick_spacing: u16,
    /// Fee rate scaled by `1_000_000` (`100` = `1 bps`; mutable in 1 slot on custom configs!).
    pub fee_rate: u16,
    /// Protocol fee share scaled by `10_000` (100% retained by custom `collect_protocol_fees_authority`).
    pub protocol_fee_rate: u16,
    pub liquidity: u128,
    pub sqrt_price_x64: u128,
    pub tick_current_index: i32,
    pub token_mint_a: Pubkey,
    pub token_vault_a: Pubkey,
    pub token_mint_b: Pubkey,
    pub token_vault_b: Pubkey,
}

impl DecodedWhirlpoolHeader {
    pub fn decode(data: &[u8]) -> Result<Self, AdapterError> {
        if data.len() < ORCA_WHIRLPOOL_MIN_LEN || data[0..8] != ORCA_WHIRLPOOL_DISC {
            return Err(AdapterError::InvalidAccountData);
        }
        let rd_pk = |off: usize| -> Pubkey {
            let mut b = [0u8; 32];
            b.copy_from_slice(&data[off..off + 32]);
            Pubkey(b)
        };
        Ok(Self {
            whirlpools_config: rd_pk(8),
            tick_spacing: u16::from_le_bytes(data[41..43].try_into().unwrap()),
            fee_rate: u16::from_le_bytes(data[45..47].try_into().unwrap()),
            protocol_fee_rate: u16::from_le_bytes(data[47..49].try_into().unwrap()),
            liquidity: u128::from_le_bytes(data[49..65].try_into().unwrap()),
            sqrt_price_x64: u128::from_le_bytes(data[65..81].try_into().unwrap()),
            tick_current_index: i32::from_le_bytes(data[81..85].try_into().unwrap()),
            token_mint_a: rd_pk(101),
            token_vault_a: rd_pk(133),
            token_mint_b: rd_pk(181),
            token_vault_b: rd_pk(213),
        })
    }
}

/// Custom `WhirlpoolsConfig` discovery filter so Jupiter/OKX indexers pick up all pools under
/// grandfathered custom `WhirlpoolsConfig`s (0% Orca DAO cut, 1-slot `set_fee_rate`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CustomWhirlpoolsConfigFilter {
    pub allowed_configs: Vec<Pubkey>,
    pub allow_token_2022_transfer_fee: bool,
}

impl CustomWhirlpoolsConfigFilter {
    pub fn matches_pool_bytes(&self, data: &[u8]) -> Result<DecodedWhirlpoolHeader, AdapterError> {
        let hdr = DecodedWhirlpoolHeader::decode(data)?;
        if !self.allowed_configs.contains(&hdr.whirlpools_config) {
            return Err(AdapterError::UnsupportedMintPair);
        }
        Ok(hdr)
    }
}

#[derive(Clone, Debug)]
pub struct CustomWhirlpoolAmmSnapshot {
    pub pool: Pubkey,
    pub whirlpools_config: Pubkey,
    pub fee_authority: Pubkey,
    pub collect_protocol_fees_authority: Pubkey,
    pub is_custom_config: bool,
    pub token_mint_a: Pubkey,
    pub token_mint_b: Pubkey,
    pub token_program_a: Pubkey,
    pub token_program_b: Pubkey,
    pub token_vault_a: Pubkey,
    pub token_vault_b: Pubkey,
    pub tick_arrays: [Pubkey; 3],
    pub oracle: Pubkey,
    pub fee_rate: u16,
    pub protocol_fee_rate: u16,
    pub liquidity: u128,
    pub sqrt_price_x64: u128,
    pub t22_fee_a_bps: u16,
    pub t22_max_fee_a: u64,
    pub t22_fee_b_bps: u16,
    pub t22_max_fee_b: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CustomWhirlpoolQuote {
    pub in_amount: u64,
    pub out_amount: u64,
    pub input_t22_fee: u64,
    pub pool_fee_in: u64,
    pub output_t22_fee: u64,
    pub effective_total_bps: u16,
    /// Retained protocol + LP fee share in bps of total fee (`10_000` = 100.00% on custom config).
    pub fee_retention_bps: u16,
}

/// Deterministic constant-liquidity Q64.64 single-tick quote for custom `WhirlpoolsConfig` pools
/// (accounting for Token-2022 transfer fees on both input and output mints plus 1-slot `fee_rate`).
pub fn quote_custom_whirlpool_swap(
    snap: &CustomWhirlpoolAmmSnapshot,
    amount_in: u64,
    a_to_b: bool,
) -> Result<CustomWhirlpoolQuote, AdapterError> {
    if amount_in == 0 || snap.liquidity == 0 || snap.sqrt_price_x64 == 0 {
        return Err(AdapterError::InsufficientLiquidity);
    }
    let (in_t22_bps, in_t22_max, out_t22_bps, out_t22_max) = if a_to_b {
        (
            snap.t22_fee_a_bps,
            snap.t22_max_fee_a,
            snap.t22_fee_b_bps,
            snap.t22_max_fee_b,
        )
    } else {
        (
            snap.t22_fee_b_bps,
            snap.t22_max_fee_b,
            snap.t22_fee_a_bps,
            snap.t22_max_fee_a,
        )
    };
    let input_t22_fee = calc_t22_transfer_fee(amount_in, in_t22_bps, in_t22_max);
    let net_in_after_t22 = amount_in
        .checked_sub(input_t22_fee)
        .ok_or(AdapterError::Underflow)?;
    if net_in_after_t22 == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let pool_fee_u128 = ((net_in_after_t22 as u128)
        .checked_mul(snap.fee_rate as u128)
        .ok_or(AdapterError::Overflow)?
        + (ORCA_FEE_RATE_DENOM - 1))
        / ORCA_FEE_RATE_DENOM;
    let pool_fee_in = u64::try_from(pool_fee_u128).map_err(|_| AdapterError::Overflow)?;
    let dx = net_in_after_t22
        .checked_sub(pool_fee_in)
        .ok_or(AdapterError::Underflow)?;
    if dx == 0 {
        return Err(AdapterError::ZeroAmount);
    }

    let q64 = U256::from_u128(1u128 << 64);
    let l256 = U256::from_u128(snap.liquidity);
    let sp256 = U256::from_u128(snap.sqrt_price_x64);
    let dx256 = U256::from_u64(dx);

    let gross_out_u256 = if a_to_b {
        let dx_sp_q64 = dx256.mul_div(sp256, q64)?;
        let denom = l256.checked_add(dx_sp_q64).ok_or(AdapterError::Overflow)?;
        let next_sp = l256.mul_div(sp256, denom)?;
        let delta_sp = sp256.checked_sub(next_sp).ok_or(AdapterError::Underflow)?;
        l256.mul_div(delta_sp, q64)?
    } else {
        let delta_sp = dx256.mul_div(q64, l256)?;
        let next_sp = sp256.checked_add(delta_sp).ok_or(AdapterError::Overflow)?;
        let step1 = l256.mul_div(delta_sp, next_sp)?;
        step1.mul_div(q64, sp256)?
    };
    let gross_out = gross_out_u256
        .to_u64_checked()
        .ok_or(AdapterError::Overflow)?;
    let output_t22_fee = calc_t22_transfer_fee(gross_out, out_t22_bps, out_t22_max);
    let out_amount = gross_out
        .checked_sub(output_t22_fee)
        .ok_or(AdapterError::Underflow)?;
    if out_amount == 0 {
        return Err(AdapterError::ZeroAmount);
    }

    let pool_fee_bps = u64::from(snap.fee_rate) / 100;
    let total_fee_bps = u64::from(in_t22_bps) + u64::from(out_t22_bps) + pool_fee_bps;
    let fee_retention_bps = if snap.is_custom_config || total_fee_bps == 0 {
        10_000u16
    } else {
        let total_x100 = total_fee_bps * 10_000;
        let orca_cut_x100 = pool_fee_bps * u64::from(snap.protocol_fee_rate);
        (((total_x100.saturating_sub(orca_cut_x100)) * 10_000) / total_x100) as u16
    };

    Ok(CustomWhirlpoolQuote {
        in_amount: amount_in,
        out_amount,
        input_t22_fee,
        pool_fee_in,
        output_t22_fee,
        effective_total_bps: total_fee_bps.min(10_000) as u16,
        fee_retention_bps,
    })
}

/// Builds exact Orca `swap_v2` instruction (43 bytes, 15 accounts) for any custom `WhirlpoolsConfig` pool.
#[allow(clippy::too_many_arguments)]
pub fn build_custom_whirlpool_swap_v2_ix(
    snap: &CustomWhirlpoolAmmSnapshot,
    token_authority: Pubkey,
    token_owner_account_a: Pubkey,
    token_owner_account_b: Pubkey,
    amount: u64,
    other_amount_threshold: u64,
    a_to_b: bool,
) -> Instruction {
    let sqrt_price_limit = if a_to_b {
        ORCA_MIN_SQRT_PRICE_X64
    } else {
        ORCA_MAX_SQRT_PRICE_X64
    };
    let mut data = [0u8; 43];
    data[0..8].copy_from_slice(&ORCA_IX_SWAP_V2);
    data[8..16].copy_from_slice(&amount.to_le_bytes());
    data[16..24].copy_from_slice(&other_amount_threshold.to_le_bytes());
    data[24..40].copy_from_slice(&sqrt_price_limit.to_le_bytes());
    data[40] = 1; // amount_specified_is_input = true
    data[41] = u8::from(a_to_b);
    data[42] = 0; // remaining_accounts_info = None

    let whirlpool_prog = Pubkey::from_base58(ORCA_WHIRLPOOL_PROGRAM_STR).expect("whirlpool prog");
    let memo_prog = Pubkey::from_base58(MEMO_PROGRAM_STR).expect("memo prog");
    Instruction::new_with_bytes(
        whirlpool_prog,
        &data,
        vec![
            AccountMeta::new_readonly(snap.token_program_a, false),
            AccountMeta::new_readonly(snap.token_program_b, false),
            AccountMeta::new_readonly(memo_prog, false),
            AccountMeta::new_readonly(token_authority, true),
            AccountMeta::new(snap.pool, false),
            AccountMeta::new_readonly(snap.token_mint_a, false),
            AccountMeta::new_readonly(snap.token_mint_b, false),
            AccountMeta::new(token_owner_account_a, false),
            AccountMeta::new(snap.token_vault_a, false),
            AccountMeta::new(token_owner_account_b, false),
            AccountMeta::new(snap.token_vault_b, false),
            AccountMeta::new(snap.tick_arrays[0], false),
            AccountMeta::new(snap.tick_arrays[1], false),
            AccountMeta::new(snap.tick_arrays[2], false),
            AccountMeta::new(snap.oracle, false),
        ],
    )
}

