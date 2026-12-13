// =============================================================================
// Surface (a): `0x01 kash_wrap` ERC-4626 Virtual-Offset + Token-2022 Fee Math
// =============================================================================

pub const WRAP_VIRTUAL_SHARES: u64 = 1_000;
pub const WRAP_UNIT_SCALE_WAD: u64 = 1_000_000_000_000;
pub const WRAP_VIRTUAL_ASSETS_WAD: u128 =
    (WRAP_VIRTUAL_SHARES as u128) * (WRAP_UNIT_SCALE_WAD as u128);
pub const WRAP_MIN_INITIAL_SHARES: u64 = 1_000;
pub const WRAP_MAX_TRANSFER_FEE_BPS: u16 = 500;

/// Exact Token-2022 `TransferFeeConfig` ceiling fee (`ceil(amount * fee_bps / 10_000)` capped at `max_fee`).
pub fn calc_t22_transfer_fee(amount: u64, fee_bps: u16, max_fee: u64) -> u64 {
    if fee_bps == 0 || amount == 0 {
        return 0;
    }
    if fee_bps >= 10_000 {
        return amount.min(max_fee);
    }
    let raw = u128::from(amount)
        .saturating_mul(u128::from(fee_bps))
        .saturating_add(9_999)
        / 10_000;
    let fee = u64::try_from(raw).unwrap_or(u64::MAX);
    fee.min(max_fee).min(amount)
}

/// ERC-4626 virtual-offset floor share minting (`1_000` virtual shares / `10^15` virtual WAD).
pub fn wrap_mint_shares_virtual_floor(
    delta_pos_wad: u128,
    wrapped_supply: u64,
    tracked_pos_before_wad: u128,
) -> Result<u64, AdapterError> {
    if delta_pos_wad == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let eff_supply = (wrapped_supply as u128)
        .checked_add(WRAP_VIRTUAL_SHARES as u128)
        .ok_or(AdapterError::Overflow)?;
    let eff_assets = tracked_pos_before_wad
        .checked_add(WRAP_VIRTUAL_ASSETS_WAD)
        .ok_or(AdapterError::Overflow)?;
    let q = U256::from_u128(delta_pos_wad)
        .mul_div(U256::from_u128(eff_supply), U256::from_u128(eff_assets))?
        .to_u64_checked()
        .ok_or(AdapterError::Overflow)?;
    if q == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    Ok(q)
}

/// ERC-4626 virtual-offset floor position redemption (`min(tracked_pos_wad, floor(...))`).
pub fn wrap_redeem_pos_virtual_floor(
    burn_shares: u64,
    wrapped_supply: u64,
    tracked_pos_wad: u128,
) -> Result<u128, AdapterError> {
    if burn_shares == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    if wrapped_supply == 0 {
        return Err(AdapterError::ZeroDivisor);
    }
    if burn_shares > wrapped_supply {
        return Err(AdapterError::ExceedsSupply);
    }
    let eff_supply = (wrapped_supply as u128)
        .checked_add(WRAP_VIRTUAL_SHARES as u128)
        .ok_or(AdapterError::Overflow)?;
    let eff_assets = tracked_pos_wad
        .checked_add(WRAP_VIRTUAL_ASSETS_WAD)
        .ok_or(AdapterError::Overflow)?;
    let raw = U256::from_u128(burn_shares as u128)
        .mul_div(U256::from_u128(eff_assets), U256::from_u128(eff_supply))?
        .to_u128_checked()
        .ok_or(AdapterError::Overflow)?;
    Ok(raw.min(tracked_pos_wad))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KashWrapMarketSnapshot {
    pub vault: Pubkey,
    pub ksh_mint: Pubkey,
    pub usdc_mint: Pubkey,
    pub kash_market: Pubkey,
    pub kash_config: Pubkey,
    pub kash_collateral: Pubkey,
    pub vault_position: Pubkey,
    pub kash_event_auth: Pubkey,
    pub fee_vault: Option<Pubkey>,
    pub market_id: u64,
    pub outcome: u8,
    pub num_outcomes: usize,
    pub reserve_wad: u128,
    pub aggregate_a: U256,
    pub outcome_supply_wad: u128,
    pub genesis_leg_wad: u128,
    pub protocol_fee_bps: u16,
    pub sell_fee_bps: u16,
    pub wrapped_supply: u64,
    pub tracked_position_wad: u128,
    pub transfer_fee_bps: u16,
    pub max_transfer_fee: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KashWrapQuote {
    pub in_amount: u64,
    pub out_amount: u64,
    pub position_wad_delta: u128,
    pub kash_protocol_fee_usdc: u64,
    pub wrap_mint_or_burn_fee_tokens: u64, // always 0 (exempt primary rail tau_m = 0)
    pub secondary_transfer_fee_if_swapped: u64,
}

/// Exempt primary `WRAP_FROM_BUY` quote (`tau_m = 0` on `mint_to`): USDC -> `kSH` / `toro-kSH`.
pub fn quote_kash_wrap_from_buy(
    snap: &KashWrapMarketSnapshot,
    amount_usdc: u64,
) -> Result<KashWrapQuote, AdapterError> {
    let buy = kash_buy_quote_usdc(
        snap.aggregate_a,
        snap.reserve_wad,
        snap.num_outcomes,
        snap.outcome as usize,
        snap.outcome_supply_wad,
        amount_usdc,
        snap.protocol_fee_bps,
    )?;
    let shares_out = wrap_mint_shares_virtual_floor(
        buy.tokens_wad,
        snap.wrapped_supply,
        snap.tracked_position_wad,
    )?;
    if snap.wrapped_supply == 0 && shares_out < WRAP_MIN_INITIAL_SHARES {
        return Err(AdapterError::ZeroAmount);
    }
    let secondary_t22_fee =
        calc_t22_transfer_fee(shares_out, snap.transfer_fee_bps, snap.max_transfer_fee);
    Ok(KashWrapQuote {
        in_amount: amount_usdc,
        out_amount: shares_out,
        position_wad_delta: buy.tokens_wad,
        kash_protocol_fee_usdc: buy.protocol_fee_usdc,
        wrap_mint_or_burn_fee_tokens: 0,
        secondary_transfer_fee_if_swapped: secondary_t22_fee,
    })
}

/// Exempt primary `UNWRAP_AND_SELL` quote (`tau_m = 0` on `token_burn`): `kSH` / `toro-kSH` -> USDC.
pub fn quote_kash_unwrap_and_sell(
    snap: &KashWrapMarketSnapshot,
    shares_in: u64,
) -> Result<KashWrapQuote, AdapterError> {
    let pos_out_wad = wrap_redeem_pos_virtual_floor(
        shares_in,
        snap.wrapped_supply,
        snap.tracked_position_wad,
    )?;
    let user_supply = snap
        .outcome_supply_wad
        .checked_sub(snap.genesis_leg_wad)
        .ok_or(AdapterError::Underflow)?;
    if pos_out_wad > user_supply {
        return Err(AdapterError::ExceedsSupply);
    }
    let sell = kash_sell_quote_usdc(
        snap.aggregate_a,
        snap.reserve_wad,
        snap.num_outcomes,
        snap.outcome as usize,
        snap.outcome_supply_wad,
        pos_out_wad,
        snap.sell_fee_bps,
        snap.protocol_fee_bps,
    )?;
    let secondary_t22_fee =
        calc_t22_transfer_fee(shares_in, snap.transfer_fee_bps, snap.max_transfer_fee);
    Ok(KashWrapQuote {
        in_amount: shares_in,
        out_amount: sell.net_usdc,
        position_wad_delta: pos_out_wad,
        kash_protocol_fee_usdc: sell.protocol_fee_usdc,
        wrap_mint_or_burn_fee_tokens: 0,
        secondary_transfer_fee_if_swapped: secondary_t22_fee,
    })
}

/// Quotes a secondary-market transfer of `toro-kSH` (taxed at `transfer_fee_bps`, feeding burn ratchet).
pub fn quote_secondary_ksh_transfer(
    amount_ksh: u64,
    transfer_fee_bps: u16,
    max_transfer_fee: u64,
) -> (u64, u64) {
    let fee = calc_t22_transfer_fee(amount_ksh, transfer_fee_bps, max_transfer_fee);
    (amount_ksh.saturating_sub(fee), fee)
}

/// Builds `0x01 kash_wrap::WRAP_FROM_BUY` (51 bytes: `[0x01, 0x01, ...49B payload]`, 13 accounts).
#[allow(clippy::too_many_arguments)]
pub fn build_kash_wrap_from_buy_ix(
    monolith_program: Pubkey,
    snap: &KashWrapMarketSnapshot,
    trader: Pubkey,
    trader_usdc_ata: Pubkey,
    trader_ksh_ata: Pubkey,
    amount_usdc: u64,
    min_tokens_out_wad: u128,
    deadline: i64,
    min_ksh_out: u64,
) -> Instruction {
    let mut payload = Vec::with_capacity(49);
    payload.extend_from_slice(&snap.market_id.to_le_bytes());
    payload.push(snap.outcome);
    payload.extend_from_slice(&amount_usdc.to_le_bytes());
    payload.extend_from_slice(&min_tokens_out_wad.to_le_bytes());
    payload.extend_from_slice(&deadline.to_le_bytes());
    payload.extend_from_slice(&min_ksh_out.to_le_bytes());
    let data = pack_monolith_ix(module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY, &payload);

    let kash_prog = Pubkey::from_base58(KASH_MARKET_PROGRAM_STR).expect("kash prog");
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new(trader, true),
            AccountMeta::new(snap.vault, false),
            AccountMeta::new(snap.ksh_mint, false),
            AccountMeta::new(trader_usdc_ata, false),
            AccountMeta::new(trader_ksh_ata, false),
            AccountMeta::new_readonly(snap.kash_config, false),
            AccountMeta::new(snap.kash_market, false),
            AccountMeta::new(snap.kash_collateral, false),
            AccountMeta::new(snap.vault_position, false),
            AccountMeta::new_readonly(snap.kash_event_auth, false),
            AccountMeta::new_readonly(kash_prog, false),
            AccountMeta::new_readonly(t22, false),
            AccountMeta::new_readonly(spl, false),
        ],
    )
}

/// Builds `0x01 kash_wrap::UNWRAP_AND_SELL` (35 bytes: `[0x01, 0x04, ...33B payload]`, 13 accounts).
#[allow(clippy::too_many_arguments)]
pub fn build_kash_unwrap_and_sell_ix(
    monolith_program: Pubkey,
    snap: &KashWrapMarketSnapshot,
    owner: Pubkey,
    owner_ksh_ata: Pubkey,
    owner_usdc_ata: Pubkey,
    shares_in: u64,
    min_usdc_out: u64,
    deadline: i64,
) -> Instruction {
    let mut payload = Vec::with_capacity(33);
    payload.extend_from_slice(&snap.market_id.to_le_bytes());
    payload.push(snap.outcome);
    payload.extend_from_slice(&shares_in.to_le_bytes());
    payload.extend_from_slice(&min_usdc_out.to_le_bytes());
    payload.extend_from_slice(&deadline.to_le_bytes());
    let data = pack_monolith_ix(module_id::KASH_WRAP, ix_tags::UNWRAP_AND_SELL, &payload);

    let kash_prog = Pubkey::from_base58(KASH_MARKET_PROGRAM_STR).expect("kash prog");
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new(owner, true),
            AccountMeta::new(snap.vault, false),
            AccountMeta::new(snap.ksh_mint, false),
            AccountMeta::new(owner_ksh_ata, false),
            AccountMeta::new(owner_usdc_ata, false),
            AccountMeta::new_readonly(snap.kash_config, false),
            AccountMeta::new(snap.kash_market, false),
            AccountMeta::new(snap.kash_collateral, false),
            AccountMeta::new(snap.vault_position, false),
            AccountMeta::new_readonly(snap.kash_event_auth, false),
            AccountMeta::new_readonly(kash_prog, false),
            AccountMeta::new_readonly(t22, false),
            AccountMeta::new_readonly(spl, false),
        ],
    )
}

/// Builds `0x01 kash_wrap::HARVEST_AND_BURN_FEES` (11 bytes: `[0x01, 0x07, market_id:u64, outcome:u8]`).
pub fn build_kash_harvest_and_burn_fees_ix(
    monolith_program: Pubkey,
    vault: Pubkey,
    ksh_mint: Pubkey,
    fee_vault: Pubkey,
    market_id: u64,
    outcome: u8,
    source_accounts: &[Pubkey],
) -> Instruction {
    let mut payload = [0u8; 9];
    payload[0..8].copy_from_slice(&market_id.to_le_bytes());
    payload[8] = outcome;
    let data = pack_monolith_ix(
        module_id::KASH_WRAP,
        ix_tags::HARVEST_AND_BURN_FEES,
        &payload,
    );

    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    let mut accounts = Vec::with_capacity(4 + source_accounts.len());
    accounts.push(AccountMeta::new(vault, false));
    accounts.push(AccountMeta::new(ksh_mint, false));
    accounts.push(AccountMeta::new(fee_vault, false));
    accounts.push(AccountMeta::new_readonly(t22, false));
    for &src in source_accounts {
        accounts.push(AccountMeta::new(src, false));
    }
    Instruction::new_with_bytes(monolith_program, &data, accounts)
}

// =============================================================================
// Surface (b): `0x02 kash_tranche` (`sKSH + jKSH = kSH` Parity & `kSET` Floor)
// =============================================================================

pub const TRANCHE_EXIT_TO_UNDERLYING: u8 = 0;
pub const TRANCHE_EXIT_SELL_TO_USDC: u8 = 1;
pub const KSET_DEFAULT_MAX_EXCESS_BPS: u16 = 100;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrancheParityQuote {
    pub ksh_in: u64,
    pub transfer_fee_withheld: u64,
    pub paired_units_out: u64, // minted equally as sKSH and jKSH (1:1 parity on net kSH)
    pub merge_ksh_out_gross: u64,
    pub merge_ksh_out_net: u64,
}

/// Quotes `0x02 kash_tranche` `sKSH + jKSH = kSH` split/merge parity accounting for `toro-kSH` transfer fee.
pub fn quote_tranche_split_merge_parity(
    ksh_amount: u64,
    ksh_transfer_fee_bps: u16,
    ksh_max_fee: u64,
) -> Result<TrancheParityQuote, AdapterError> {
    if ksh_amount == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let deposit_fee = calc_t22_transfer_fee(ksh_amount, ksh_transfer_fee_bps, ksh_max_fee);
    let paired_units_out = ksh_amount
        .checked_sub(deposit_fee)
        .ok_or(AdapterError::Underflow)?;
    if paired_units_out == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let merge_fee = calc_t22_transfer_fee(paired_units_out, ksh_transfer_fee_bps, ksh_max_fee);
    let merge_ksh_out_net = paired_units_out
        .checked_sub(merge_fee)
        .ok_or(AdapterError::Underflow)?;
    Ok(TrancheParityQuote {
        ksh_in: ksh_amount,
        transfer_fee_withheld: deposit_fee,
        paired_units_out,
        merge_ksh_out_gross: paired_units_out,
        merge_ksh_out_net,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KsetMintQuote {
    pub target_kset_units: u64,
    pub usdc_per_outcome: Vec<u64>,
    pub total_usdc_in: u64,
    pub floor_wad: u128,
    pub floor_usdc: u64,
    pub conservative_floor_usdc: u64,
    pub lambda_wad: u128,
}

/// Quotes sequential per-outcome gross USDC legs to mint `target_kset_units` via `MINT_KSET_FROM_USDC`
/// alongside the exact unconditional `kSET` floor `floor(R * q / ceil(sqrt(A * n)))`.
pub fn quote_kset_mint_from_usdc(
    supplies_wad: &[u128],
    reserve_wad: u128,
    protocol_fee_bps: u16,
    target_kset_units: u64,
) -> Result<KsetMintQuote, AdapterError> {
    if target_kset_units == 0 || reserve_wad == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    if protocol_fee_bps > KASH_MAX_PROTOCOL_FEE_BPS {
        return Err(AdapterError::Overflow);
    }
    let n = supplies_wad.len();
    let mut cur_r = reserve_wad;
    let mut cur_a = kash_aggregate(supplies_wad)?;
    let target_wad = (target_kset_units as u128)
        .checked_mul(KASH_USDC_TO_WAD)
        .ok_or(AdapterError::Overflow)?;
    let mut usdc_per_outcome = Vec::with_capacity(n);
    let mut total_usdc_in = 0u64;

    for (i, &s) in supplies_wad.iter().enumerate() {
        let coeff = kash_weight(n, i)?;
        let mut lo = 1u64;
        let mut hi = target_kset_units.saturating_mul(4).max(1_000_000);
        loop {
            if let Ok(q) = kash_buy_quote_usdc(cur_a, cur_r, n, i, s, hi, protocol_fee_bps) {
                if q.tokens_wad >= target_wad {
                    break;
                }
            }
            hi = hi.checked_mul(2).ok_or(AdapterError::Overflow)?;
        }
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let ok = kash_buy_quote_usdc(cur_a, cur_r, n, i, s, mid, protocol_fee_bps)
                .map(|q| q.tokens_wad >= target_wad)
                .unwrap_or(false);
            if ok {
                hi = mid;
            } else {
                lo = mid + 1;
            }
        }
        let chosen = lo;
        let q = kash_buy_quote_usdc(cur_a, cur_r, n, i, s, chosen, protocol_fee_bps)?;
        cur_a = kash_replace_term(cur_a, coeff, s, s + q.tokens_wad)?;
        cur_r = cur_r
            .checked_add(q.incoming_wad)
            .ok_or(AdapterError::Overflow)?;
        usdc_per_outcome.push(chosen);
        total_usdc_in = total_usdc_in
            .checked_add(chosen)
            .ok_or(AdapterError::Overflow)?;
    }

    let lambda_wad = kash_liquidity_coeff(cur_r, cur_a)?;
    let (floor_wad, floor_usdc, conservative_floor_usdc) =
        kash_complete_set_floor(cur_r, cur_a, n, target_kset_units)?;

    Ok(KsetMintQuote {
        target_kset_units,
        usdc_per_outcome,
        total_usdc_in,
        floor_wad,
        floor_usdc,
        conservative_floor_usdc,
        lambda_wad,
    })
}

#[derive(Clone, Debug)]
pub struct DepositKshTrancheAccounts {
    pub user: Pubkey,
    pub tranche_vault: Pubkey,
    pub senior_mint: Pubkey,
    pub junior_mint: Pubkey,
    pub user_senior: Pubkey,
    pub user_junior: Pubkey,
    pub kash_market: Pubkey,
    pub ksh_mint: Pubkey,
    pub user_ksh: Pubkey,
    pub vault_ksh: Pubkey,
    pub ksh_token_program: Pubkey,
}

/// Builds `0x02 kash_tranche::DEPOSIT_KSH_TRANCHE` (18 bytes: `[0x02, 0x03, ksh_amount:u64, min_units_out:u64]`).
pub fn build_deposit_ksh_tranche_ix(
    monolith_program: Pubkey,
    acc: &DepositKshTrancheAccounts,
    ksh_amount: u64,
    min_units_out: u64,
) -> Instruction {
    let mut payload = [0u8; 16];
    payload[0..8].copy_from_slice(&ksh_amount.to_le_bytes());
    payload[8..16].copy_from_slice(&min_units_out.to_le_bytes());
    let data = pack_monolith_ix(
        module_id::KASH_TRANCHE,
        ix_tags::DEPOSIT_KSH_TRANCHE,
        &payload,
    );
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new(acc.user, true),
            AccountMeta::new(acc.tranche_vault, false),
            AccountMeta::new(acc.senior_mint, false),
            AccountMeta::new(acc.junior_mint, false),
            AccountMeta::new(acc.user_senior, false),
            AccountMeta::new(acc.user_junior, false),
            AccountMeta::new_readonly(acc.kash_market, false),
            AccountMeta::new_readonly(acc.ksh_mint, false),
            AccountMeta::new(acc.user_ksh, false),
            AccountMeta::new(acc.vault_ksh, false),
            AccountMeta::new_readonly(acc.ksh_token_program, false),
            AccountMeta::new_readonly(t22, false),
        ],
    )
}

/// Builds `0x02 kash_tranche::MERGE_TRANCHE` (`WrappedKsh + EXIT_TO_UNDERLYING`, 27 bytes).
pub fn build_merge_tranche_ksh_ix(
    monolith_program: Pubkey,
    acc: &DepositKshTrancheAccounts,
    units: u64,
    min_usdc_out: u64,
    deadline: i64,
) -> Instruction {
    let mut payload = [0u8; 25];
    payload[0..8].copy_from_slice(&units.to_le_bytes());
    payload[8] = TRANCHE_EXIT_TO_UNDERLYING;
    payload[9..17].copy_from_slice(&min_usdc_out.to_le_bytes());
    payload[17..25].copy_from_slice(&deadline.to_le_bytes());
    let data = pack_monolith_ix(module_id::KASH_TRANCHE, ix_tags::MERGE_TRANCHE, &payload);
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new(acc.user, true),
            AccountMeta::new(acc.tranche_vault, false),
            AccountMeta::new(acc.senior_mint, false),
            AccountMeta::new(acc.junior_mint, false),
            AccountMeta::new(acc.user_senior, false),
            AccountMeta::new(acc.user_junior, false),
            AccountMeta::new_readonly(acc.kash_market, false),
            AccountMeta::new_readonly(t22, false),
            AccountMeta::new_readonly(acc.ksh_mint, false),
            AccountMeta::new(acc.vault_ksh, false),
            AccountMeta::new(acc.user_ksh, false),
            AccountMeta::new_readonly(acc.ksh_token_program, false),
        ],
    )
}

#[derive(Clone, Debug)]
pub struct KsetUsdcAccounts {
    pub user: Pubkey,
    pub user_usdc: Pubkey,
    pub kset_vault: Pubkey,
    pub kset_mint: Pubkey,
    pub user_kset: Pubkey,
    pub kash_config: Pubkey,
    pub kash_market: Pubkey,
    pub kash_collateral: Pubkey,
    pub kash_event_authority: Pubkey,
    pub vault_positions: Vec<Pubkey>,
}

/// Builds `0x02 kash_tranche::MINT_KSET_FROM_USDC` (`21 + 8*n` bytes, `12 + n` accounts).
pub fn build_mint_kset_from_usdc_ix(
    monolith_program: Pubkey,
    acc: &KsetUsdcAccounts,
    min_kset_out: u64,
    deadline: i64,
    max_excess_bps: u16,
    usdc_per_outcome: &[u64],
) -> Result<Instruction, AdapterError> {
    if usdc_per_outcome.is_empty()
        || usdc_per_outcome.len() > KASH_MAX_OUTCOMES
        || usdc_per_outcome.len() != acc.vault_positions.len()
    {
        return Err(AdapterError::InvalidInstruction);
    }
    let mut payload = Vec::with_capacity(19 + 8 * usdc_per_outcome.len());
    payload.extend_from_slice(&min_kset_out.to_le_bytes());
    payload.extend_from_slice(&deadline.to_le_bytes());
    payload.extend_from_slice(&max_excess_bps.to_le_bytes());
    payload.push(usdc_per_outcome.len() as u8);
    for &u in usdc_per_outcome {
        payload.extend_from_slice(&u.to_le_bytes());
    }
    let data = pack_monolith_ix(
        module_id::KASH_TRANCHE,
        ix_tags::MINT_KSET_FROM_USDC,
        &payload,
    );

    let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    let kash_prog = Pubkey::from_base58(KASH_MARKET_PROGRAM_STR).expect("kash");
    let mut metas = Vec::with_capacity(12 + acc.vault_positions.len());
    metas.extend_from_slice(&[
        AccountMeta::new(acc.user, true),
        AccountMeta::new(acc.user_usdc, false),
        AccountMeta::new(acc.kset_vault, false),
        AccountMeta::new(acc.kset_mint, false),
        AccountMeta::new(acc.user_kset, false),
        AccountMeta::new_readonly(acc.kash_config, false),
        AccountMeta::new(acc.kash_market, false),
        AccountMeta::new(acc.kash_collateral, false),
        AccountMeta::new_readonly(spl, false),
        AccountMeta::new_readonly(t22, false),
        AccountMeta::new_readonly(acc.kash_event_authority, false),
        AccountMeta::new_readonly(kash_prog, false),
    ]);
    for &vp in &acc.vault_positions {
        metas.push(AccountMeta::new(vp, false));
    }
    Ok(Instruction::new_with_bytes(monolith_program, &data, metas))
}

/// Builds `0x02 kash_tranche::REDEEM_KSET_PRE_FREEZE` (`EXIT_SELL_TO_USDC`, 27 bytes, `12 + n` accounts).
pub fn build_redeem_kset_pre_freeze_sell_ix(
    monolith_program: Pubkey,
    acc: &KsetUsdcAccounts,
    units: u64,
    min_total_usdc_out: u64,
    deadline: i64,
) -> Instruction {
    let mut payload = [0u8; 25];
    payload[0..8].copy_from_slice(&units.to_le_bytes());
    payload[8] = TRANCHE_EXIT_SELL_TO_USDC;
    payload[9..17].copy_from_slice(&min_total_usdc_out.to_le_bytes());
    payload[17..25].copy_from_slice(&deadline.to_le_bytes());
    let data = pack_monolith_ix(
        module_id::KASH_TRANCHE,
        ix_tags::REDEEM_KSET_PRE_FREEZE,
        &payload,
    );

    let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    let kash_prog = Pubkey::from_base58(KASH_MARKET_PROGRAM_STR).expect("kash");
    let mut metas = Vec::with_capacity(12 + acc.vault_positions.len());
    metas.extend_from_slice(&[
        AccountMeta::new(acc.user, true),
        AccountMeta::new(acc.kset_vault, false),
        AccountMeta::new(acc.kset_mint, false),
        AccountMeta::new(acc.user_kset, false),
        AccountMeta::new(acc.kash_market, false),
        AccountMeta::new_readonly(t22, false),
        AccountMeta::new_readonly(acc.kash_config, false),
        AccountMeta::new(acc.kash_collateral, false),
        AccountMeta::new(acc.user_usdc, false),
        AccountMeta::new_readonly(spl, false),
        AccountMeta::new_readonly(acc.kash_event_authority, false),
        AccountMeta::new_readonly(kash_prog, false),
    ]);
    for &vp in &acc.vault_positions {
        metas.push(AccountMeta::new(vp, false));
    }
    Instruction::new_with_bytes(monolith_program, &data, metas)
}

// =============================================================================
// Surface (c): `0x03 kash_lending` `0 bps` Fee-Surface-Gated Atomic Flash-Arb Hook
// =============================================================================

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FlashArbGatePolicy {
    /// Minimum distinct monolith fee surfaces touched inside the atomic bracket for `0 bps` rebate.
    pub min_fee_surfaces_touched: u8,
    /// Fallback flash fee bps if an un-gated route does not cross enough fee surfaces.
    pub ungated_flash_fee_bps: u16,
}

impl Default for FlashArbGatePolicy {
    fn default() -> Self {
        Self {
            min_fee_surfaces_touched: 2,
            ungated_flash_fee_bps: 9,
        }
    }
}

#[derive(Clone, Debug)]
pub struct FlashArbAccounts {
    pub owner: Pubkey,
    pub pool: Pubkey,
    pub obligation: Pubkey,
    /// Derived from collision-free seed `b"lend_usdc"` in the unified monolith.
    pub lend_usdc_vault: Pubkey,
    pub owner_usdc_ata: Pubkey,
    pub usdc_mint: Pubkey,
    pub coll_vault: Pubkey,
    pub owner_coll_ata: Pubkey,
    pub coll_mint: Pubkey,
    pub coll_token_program: Pubkey,
    pub kash_config: Pubkey,
    pub kash_market: Pubkey,
    pub coll_vault_source: Pubkey,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FlashArbQuote {
    pub borrow_usdc: u64,
    pub effective_flash_fee_bps: u16,
    pub flash_fee_usdc: u64,
    pub disburse_usdc: u64,
    pub distinct_fee_surfaces: u8,
    pub zero_bps_unlocked: bool,
}

/// Counts distinct monolith fee-generating module IDs touched by `inner_instructions`.
pub fn count_monolith_fee_surfaces(
    monolith_program: Pubkey,
    inner_instructions: &[Instruction],
) -> u8 {
    let mut mask = 0u16;
    for ix in inner_instructions {
        if ix.program_id == monolith_program {
            if let Some(&mod_id) = ix.data.first() {
                if (module_id::KASH_WRAP..=module_id::BLENDER_BINARY).contains(&mod_id)
                    && mod_id != module_id::KASH_LENDING
                {
                    mask |= 1u16 << mod_id;
                }
            }
        }
    }
    mask.count_ones() as u8
}

/// Computes `0 bps` fee-surface-gated atomic flash borrow and fee matching `kash_lending::flash_loop`.
pub fn quote_flash_arb_borrow(
    monolith_program: Pubkey,
    inner_instructions: &[Instruction],
    equity_usdc: u64,
    target_leverage_bps: u32,
    policy: FlashArbGatePolicy,
) -> Result<FlashArbQuote, AdapterError> {
    if equity_usdc == 0 || target_leverage_bps <= 10_000 || target_leverage_bps > 200_000 {
        return Err(AdapterError::InvalidDomain);
    }
    let surfaces = count_monolith_fee_surfaces(monolith_program, inner_instructions);
    let zero_bps_unlocked = surfaces >= policy.min_fee_surfaces_touched;
    let effective_flash_fee_bps = if zero_bps_unlocked {
        0
    } else {
        policy.ungated_flash_fee_bps
    };
    let extra_bps = (target_leverage_bps - 10_000) as u128;
    let borrow_usdc = u64::try_from((equity_usdc as u128) * extra_bps / KASH_BPS)
        .map_err(|_| AdapterError::Overflow)?;
    if borrow_usdc == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let flash_fee_usdc = if effective_flash_fee_bps == 0 {
        0
    } else {
        u64::try_from(
            ((borrow_usdc as u128) * (effective_flash_fee_bps as u128) + (KASH_BPS - 1)) / KASH_BPS,
        )
        .map_err(|_| AdapterError::Overflow)?
    };
    let disburse_usdc = borrow_usdc
        .checked_sub(flash_fee_usdc)
        .ok_or(AdapterError::Underflow)?;
    Ok(FlashArbQuote {
        borrow_usdc,
        effective_flash_fee_bps,
        flash_fee_usdc,
        disburse_usdc,
        distinct_fee_surfaces: surfaces,
        zero_bps_unlocked,
    })
}

/// Wraps an inner multi-surface arb route in `[FLASH_LOOP_OPEN_BEGIN, ...inner, FLASH_LOOP_OPEN_END]`.
/// Enforces strict fee-surface gating when `require_zero_bps_gate` is true.
#[allow(clippy::too_many_arguments)]
pub fn build_flash_arb_wrapped_route(
    monolith_program: Pubkey,
    acc: &FlashArbAccounts,
    market_id: u64,
    outcome: u8,
    equity_usdc: u64,
    target_leverage_bps: u32,
    min_collateral_out: u64,
    deposit_collateral_amount: u64,
    inner_instructions: Vec<Instruction>,
    policy: FlashArbGatePolicy,
    require_zero_bps_gate: bool,
) -> Result<(Vec<Instruction>, FlashArbQuote), AdapterError> {
    let quote = quote_flash_arb_borrow(
        monolith_program,
        &inner_instructions,
        equity_usdc,
        target_leverage_bps,
        policy,
    )?;
    if require_zero_bps_gate && !quote.zero_bps_unlocked {
        return Err(AdapterError::FlashSurfaceGateNotMet);
    }

    let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
    let ix_sysvar = Pubkey::from_base58(INSTRUCTIONS_SYSVAR_STR).expect("ix sysvar");

    // FLASH_LOOP_OPEN_BEGIN payload: 29 bytes + 2 prefix bytes = 31 bytes.
    let mut begin_payload = [0u8; 29];
    begin_payload[0..8].copy_from_slice(&market_id.to_le_bytes());
    begin_payload[8] = outcome;
    begin_payload[9..17].copy_from_slice(&equity_usdc.to_le_bytes());
    begin_payload[17..21].copy_from_slice(&target_leverage_bps.to_le_bytes());
    begin_payload[21..29].copy_from_slice(&min_collateral_out.to_le_bytes());
    let begin_data = pack_monolith_ix(
        module_id::KASH_LENDING,
        ix_tags::FLASH_LOOP_OPEN_BEGIN,
        &begin_payload,
    );
    let begin_ix = Instruction::new_with_bytes(
        monolith_program,
        &begin_data,
        vec![
            AccountMeta::new_readonly(acc.owner, true),
            AccountMeta::new(acc.pool, false),
            AccountMeta::new(acc.obligation, false),
            AccountMeta::new(acc.lend_usdc_vault, false),
            AccountMeta::new(acc.owner_usdc_ata, false),
            AccountMeta::new_readonly(acc.usdc_mint, false),
            AccountMeta::new_readonly(spl, false),
            AccountMeta::new_readonly(acc.kash_config, false),
            AccountMeta::new_readonly(acc.kash_market, false),
            AccountMeta::new_readonly(ix_sysvar, false),
            AccountMeta::new_readonly(acc.coll_vault_source, false),
        ],
    );

    // FLASH_LOOP_OPEN_END payload: 8 bytes + 2 prefix bytes = 10 bytes.
    let end_data = pack_monolith_ix(
        module_id::KASH_LENDING,
        ix_tags::FLASH_LOOP_OPEN_END,
        &deposit_collateral_amount.to_le_bytes(),
    );
    let end_ix = Instruction::new_with_bytes(
        monolith_program,
        &end_data,
        vec![
            AccountMeta::new_readonly(acc.owner, true),
            AccountMeta::new(acc.pool, false),
            AccountMeta::new(acc.obligation, false),
            AccountMeta::new(acc.coll_vault, false),
            AccountMeta::new(acc.owner_coll_ata, false),
            AccountMeta::new_readonly(acc.coll_mint, false),
            AccountMeta::new_readonly(acc.coll_token_program, false),
            AccountMeta::new_readonly(acc.kash_config, false),
            AccountMeta::new_readonly(acc.kash_market, false),
            AccountMeta::new_readonly(acc.coll_vault_source, false),
        ],
    );

    let mut out = Vec::with_capacity(inner_instructions.len() + 2);
    out.push(begin_ix);
    out.extend(inner_instructions);
    out.push(end_ix);
    Ok((out, quote))
}

