// =============================================================================
// Surface (d): `0x07 toro_protocol` PR #4 Router + PR #694 Wrap + PR #1508 Cap
// =============================================================================

pub const TORO_MAX_ROUTER_FEE_BPS: u16 = 500;
pub const TORO_MAX_COMBINED_ROUTER_FEE_BPS: u16 = 5_000;
pub const TORO_PR4_AGGREGATOR_MIN_OUT: u64 = 1;

/// Exact additive `FeeLever` + PR #1508 `SlotReferenceFee` composition:
/// `min(min(base_bps, 500) + slot_ref_bps, 5_000)`.
#[inline]
pub const fn compose_router_effective_bps(base_bps: u16, slot_ref_bps: u16) -> u16 {
    let base = if base_bps > TORO_MAX_ROUTER_FEE_BPS {
        TORO_MAX_ROUTER_FEE_BPS
    } else {
        base_bps
    };
    let sum = base.saturating_add(slot_ref_bps);
    if sum > TORO_MAX_COMBINED_ROUTER_FEE_BPS {
        TORO_MAX_COMBINED_ROUTER_FEE_BPS
    } else {
        sum
    }
}

/// Exact PR #1508 quadratic repetition fee schedule (`floor * n^2` after `free` refs, capped).
#[inline]
pub fn slot_ref_schedule_bps(floor: u16, cap: u16, free: u16, n: u64) -> u16 {
    if n <= u64::from(free) {
        return 0;
    }
    let raw = u128::from(floor)
        .saturating_mul(u128::from(n))
        .saturating_mul(u128::from(n));
    let hard_cap = u128::from(cap).min(10_000);
    raw.min(hard_cap) as u16
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StakePoolQuoteState {
    pub total_lamports: u64,
    pub pool_token_supply: u64,
    pub sol_deposit_fee: (u64, u64),
    pub sol_referral_fee_pct: u8,
    pub sol_withdrawal_fee: (u64, u64),
    pub t22_transfer_fee_bps: u16,
    pub t22_max_fee: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ToroWrapVaultQuoteState {
    pub escrow_balance: u64,
    pub wrapped_supply: u64,
    pub min_initial_wrap: u64,
    pub wrap_referral_bps: u16,
    pub unwrap_fee_bps: u16,
    pub underlying_t22_fee_bps: u16,
    pub underlying_t22_max_fee: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ToroQuoteBreakdown {
    pub amount_in: u64,
    pub amount_out: u64,
    pub router_fee_lamports: u64,
    pub referral_fee_tokens: u64,
    pub t22_transfer_fee_withheld: u64,
    pub intermediate_sol_lamports: u64,
}

fn spl_fee_floor(amount: u64, (num, den): (u64, u64)) -> u64 {
    if den == 0 || num == 0 || amount == 0 {
        return 0;
    }
    let v = (u128::from(amount) * u128::from(num)) / u128::from(den);
    u64::try_from(v).unwrap_or(u64::MAX).min(amount)
}

fn spl_fee_ceil(amount: u64, (num, den): (u64, u64)) -> u64 {
    if den == 0 || num == 0 || amount == 0 {
        return 0;
    }
    let num128 = u128::from(amount) * u128::from(num);
    let den128 = u128::from(den);
    let v = (num128 + den128 - 1) / den128;
    u64::try_from(v).unwrap_or(u64::MAX).min(amount)
}

pub fn quote_toro_lst_mint_from_wsol(
    amount_in_lamports: u64,
    pool: &StakePoolQuoteState,
    base_router_fee_bps: u16,
    slot_ref_bps: u16,
) -> Result<ToroQuoteBreakdown, AdapterError> {
    if amount_in_lamports == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let effective_bps = compose_router_effective_bps(base_router_fee_bps, slot_ref_bps);
    let router_fee_lamports =
        u64::try_from(u128::from(amount_in_lamports) * u128::from(effective_bps) / 10_000)
            .map_err(|_| AdapterError::Overflow)?;
    let net_sol = amount_in_lamports
        .checked_sub(router_fee_lamports)
        .ok_or(AdapterError::Underflow)?;
    if net_sol == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let gross_lst = if pool.total_lamports == 0 || pool.pool_token_supply == 0 {
        net_sol
    } else {
        u64::try_from(
            u128::from(net_sol)
                .checked_mul(u128::from(pool.pool_token_supply))
                .ok_or(AdapterError::Overflow)?
                / u128::from(pool.total_lamports),
        )
        .map_err(|_| AdapterError::Overflow)?
    };
    let deposit_fee = spl_fee_floor(gross_lst, pool.sol_deposit_fee);
    let referral_fee_tokens =
        u64::try_from(u128::from(deposit_fee) * u128::from(pool.sol_referral_fee_pct) / 100)
            .map_err(|_| AdapterError::Overflow)?;
    let amount_out = gross_lst
        .checked_sub(deposit_fee)
        .ok_or(AdapterError::Underflow)?;
    if amount_out == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    Ok(ToroQuoteBreakdown {
        amount_in: amount_in_lamports,
        amount_out,
        router_fee_lamports,
        referral_fee_tokens,
        t22_transfer_fee_withheld: 0,
        intermediate_sol_lamports: net_sol,
    })
}

pub fn quote_toro_lst_redeem_to_wsol(
    amount_in_lst: u64,
    pool: &StakePoolQuoteState,
    base_router_fee_bps: u16,
    slot_ref_bps: u16,
) -> Result<ToroQuoteBreakdown, AdapterError> {
    if amount_in_lst == 0 || pool.pool_token_supply == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let effective_bps = compose_router_effective_bps(base_router_fee_bps, slot_ref_bps);
    let withdrawal_fee = spl_fee_ceil(amount_in_lst, pool.sol_withdrawal_fee);
    let burned_lst = amount_in_lst
        .checked_sub(withdrawal_fee)
        .ok_or(AdapterError::Underflow)?;
    if burned_lst == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let gross_sol = u64::try_from(
        u128::from(burned_lst)
            .checked_mul(u128::from(pool.total_lamports))
            .ok_or(AdapterError::Overflow)?
            / u128::from(pool.pool_token_supply),
    )
    .map_err(|_| AdapterError::Overflow)?;
    let router_fee_lamports =
        u64::try_from(u128::from(gross_sol) * u128::from(effective_bps) / 10_000)
            .map_err(|_| AdapterError::Overflow)?;
    let amount_out = gross_sol
        .checked_sub(router_fee_lamports)
        .ok_or(AdapterError::Underflow)?;
    if amount_out == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    Ok(ToroQuoteBreakdown {
        amount_in: amount_in_lst,
        amount_out,
        router_fee_lamports,
        referral_fee_tokens: 0,
        t22_transfer_fee_withheld: 0,
        intermediate_sol_lamports: gross_sol,
    })
}

pub fn quote_toro_swap_lst_to_lst(
    amount_in_lst_a: u64,
    pool_a: &StakePoolQuoteState,
    pool_b: &StakePoolQuoteState,
    base_router_fee_bps: u16,
    slot_ref_bps: u16,
) -> Result<ToroQuoteBreakdown, AdapterError> {
    let redeem =
        quote_toro_lst_redeem_to_wsol(amount_in_lst_a, pool_a, base_router_fee_bps, slot_ref_bps)?;
    let mint = quote_toro_lst_mint_from_wsol(redeem.amount_out, pool_b, 0, 0)?;
    Ok(ToroQuoteBreakdown {
        amount_in: amount_in_lst_a,
        amount_out: mint.amount_out,
        router_fee_lamports: redeem.router_fee_lamports,
        referral_fee_tokens: mint.referral_fee_tokens,
        t22_transfer_fee_withheld: 0,
        intermediate_sol_lamports: redeem.intermediate_sol_lamports,
    })
}

pub fn quote_toro_wrap_route(
    amount_in: u64,
    vault: &ToroWrapVaultQuoteState,
) -> Result<ToroQuoteBreakdown, AdapterError> {
    if amount_in == 0 || vault.wrap_referral_bps > 100 {
        return Err(AdapterError::InvalidDomain);
    }
    let t22_fee = calc_t22_transfer_fee(
        amount_in,
        vault.underlying_t22_fee_bps,
        vault.underlying_t22_max_fee,
    );
    let actual_in = amount_in
        .checked_sub(t22_fee)
        .ok_or(AdapterError::Underflow)?;
    if actual_in == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let total_minted = if vault.wrapped_supply == 0 {
        if actual_in < vault.min_initial_wrap {
            return Err(AdapterError::ZeroAmount);
        }
        actual_in
    } else {
        if vault.escrow_balance == 0 {
            return Err(AdapterError::ZeroDivisor);
        }
        u64::try_from(
            u128::from(actual_in)
                .checked_mul(u128::from(vault.wrapped_supply))
                .ok_or(AdapterError::Overflow)?
                / u128::from(vault.escrow_balance),
        )
        .map_err(|_| AdapterError::Overflow)?
    };
    if total_minted == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let referral_fee_tokens =
        u64::try_from(u128::from(total_minted) * u128::from(vault.wrap_referral_bps) / 10_000)
            .map_err(|_| AdapterError::Overflow)?;
    let amount_out = total_minted
        .checked_sub(referral_fee_tokens)
        .ok_or(AdapterError::Underflow)?;
    if amount_out == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    Ok(ToroQuoteBreakdown {
        amount_in,
        amount_out,
        router_fee_lamports: 0,
        referral_fee_tokens,
        t22_transfer_fee_withheld: t22_fee,
        intermediate_sol_lamports: 0,
    })
}

pub fn quote_toro_unwrap_route(
    amount_in: u64,
    vault: &ToroWrapVaultQuoteState,
) -> Result<ToroQuoteBreakdown, AdapterError> {
    if amount_in == 0 || vault.wrapped_supply == 0 || vault.escrow_balance == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    if amount_in > vault.wrapped_supply {
        return Err(AdapterError::ExceedsSupply);
    }
    let gross_unwrapped = u64::try_from(
        u128::from(amount_in)
            .checked_mul(u128::from(vault.escrow_balance))
            .ok_or(AdapterError::Overflow)?
            / u128::from(vault.wrapped_supply),
    )
    .map_err(|_| AdapterError::Overflow)?;
    let retained_fee =
        u64::try_from(u128::from(gross_unwrapped) * u128::from(vault.unwrap_fee_bps) / 10_000)
            .map_err(|_| AdapterError::Overflow)?;
    let sent_from_escrow = gross_unwrapped
        .checked_sub(retained_fee)
        .ok_or(AdapterError::Underflow)?;
    let t22_fee = calc_t22_transfer_fee(
        sent_from_escrow,
        vault.underlying_t22_fee_bps,
        vault.underlying_t22_max_fee,
    );
    let amount_out = sent_from_escrow
        .checked_sub(t22_fee)
        .ok_or(AdapterError::Underflow)?;
    if amount_out == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    Ok(ToroQuoteBreakdown {
        amount_in,
        amount_out,
        router_fee_lamports: 0,
        referral_fee_tokens: 0,
        t22_transfer_fee_withheld: t22_fee,
        intermediate_sol_lamports: 0,
    })
}

fn pack_toro_two_u64_ix(inner_tag: u8, amount_in: u64, min_out: u64) -> Vec<u8> {
    let mut payload = [0u8; 16];
    payload[0..8].copy_from_slice(&amount_in.to_le_bytes());
    payload[8..16].copy_from_slice(&min_out.to_le_bytes());
    pack_monolith_ix(module_id::TORO_PROTOCOL, inner_tag, &payload)
}

#[derive(Clone, Debug)]
pub struct ToroMintRouteAccounts {
    pub payer: Pubkey,
    pub swap_authority: Pubkey,
    pub wsol_source: Pubkey,
    pub lst_destination: Pubkey,
    pub wsol_mint: Pubkey,
    pub lst_mint: Pubkey,
    pub referral_token_account: Pubkey,
    pub native_token_program: Pubkey,
    pub lst_token_program: Pubkey,
    pub system_program: Pubkey,
    pub stake_pool_program: Pubkey,
    pub stake_pool: Pubkey,
    pub withdraw_authority: Pubkey,
    pub reserve_stake: Pubkey,
    pub manager_fee_account: Pubkey,
    pub sol_bridge: Pubkey,
    pub wsol_bridge: Pubkey,
}

/// Builds `0x07 toro_protocol::lst_mint_from_wsol` (18 bytes: `[0x07, 34, amount_in, min_out]`).
pub fn build_toro_lst_mint_ix(
    monolith_program: Pubkey,
    acc: &ToroMintRouteAccounts,
    amount_in: u64,
    min_out: u64,
) -> Result<Instruction, AdapterError> {
    if !is_pinned_stake_pool_program(&acc.stake_pool_program) {
        return Err(AdapterError::UnpinnedStakePoolProgram);
    }
    let data = pack_toro_two_u64_ix(ix_tags::TORO_LST_MINT_FROM_WSOL, amount_in, min_out);
    Ok(Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new(acc.payer, true),
            AccountMeta::new_readonly(acc.swap_authority, true),
            AccountMeta::new(acc.wsol_source, false),
            AccountMeta::new(acc.lst_destination, false),
            AccountMeta::new_readonly(acc.wsol_mint, false),
            AccountMeta::new(acc.lst_mint, false),
            AccountMeta::new(acc.referral_token_account, false),
            AccountMeta::new_readonly(acc.native_token_program, false),
            AccountMeta::new_readonly(acc.lst_token_program, false),
            AccountMeta::new_readonly(acc.system_program, false),
            AccountMeta::new_readonly(acc.stake_pool_program, false),
            AccountMeta::new(acc.stake_pool, false),
            AccountMeta::new_readonly(acc.withdraw_authority, false),
            AccountMeta::new(acc.reserve_stake, false),
            AccountMeta::new(acc.manager_fee_account, false),
            AccountMeta::new(acc.sol_bridge, false),
            AccountMeta::new(acc.wsol_bridge, false),
        ],
    ))
}

#[derive(Clone, Debug)]
pub struct ToroRedeemRouteAccounts {
    pub swap_authority: Pubkey,
    pub lst_source: Pubkey,
    pub wsol_destination: Pubkey,
    pub wsol_mint: Pubkey,
    pub lst_mint: Pubkey,
    pub lst_token_program: Pubkey,
    pub native_token_program: Pubkey,
    pub stake_pool_program: Pubkey,
    pub stake_pool: Pubkey,
    pub withdraw_authority: Pubkey,
    pub reserve_stake: Pubkey,
    pub manager_fee_account: Pubkey,
    pub clock: Pubkey,
    pub stake_history: Pubkey,
    pub stake_program: Pubkey,
}

/// Builds `0x07 toro_protocol::lst_redeem_to_wsol` (18 bytes: `[0x07, 35, amount_in, min_out]`).
pub fn build_toro_lst_redeem_ix(
    monolith_program: Pubkey,
    acc: &ToroRedeemRouteAccounts,
    amount_in: u64,
    min_out: u64,
) -> Result<Instruction, AdapterError> {
    if !is_pinned_stake_pool_program(&acc.stake_pool_program) {
        return Err(AdapterError::UnpinnedStakePoolProgram);
    }
    let data = pack_toro_two_u64_ix(ix_tags::TORO_LST_REDEEM_TO_WSOL, amount_in, min_out);
    Ok(Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.swap_authority, true),
            AccountMeta::new(acc.lst_source, false),
            AccountMeta::new(acc.wsol_destination, false),
            AccountMeta::new_readonly(acc.wsol_mint, false),
            AccountMeta::new(acc.lst_mint, false),
            AccountMeta::new_readonly(acc.lst_token_program, false),
            AccountMeta::new_readonly(acc.native_token_program, false),
            AccountMeta::new_readonly(acc.stake_pool_program, false),
            AccountMeta::new(acc.stake_pool, false),
            AccountMeta::new_readonly(acc.withdraw_authority, false),
            AccountMeta::new(acc.reserve_stake, false),
            AccountMeta::new(acc.manager_fee_account, false),
            AccountMeta::new_readonly(acc.clock, false),
            AccountMeta::new_readonly(acc.stake_history, false),
            AccountMeta::new_readonly(acc.stake_program, false),
        ],
    ))
}

#[derive(Clone, Debug)]
pub struct ToroSwapLstAccounts {
    pub swap_authority: Pubkey,
    pub lst_a_source: Pubkey,
    pub lst_b_destination: Pubkey,
    pub sol_bridge: Pubkey,
    pub system_program: Pubkey,
    pub clock: Pubkey,
    pub stake_history: Pubkey,
    pub stake_program: Pubkey,
    pub lst_a_mint: Pubkey,
    pub lst_a_token_program: Pubkey,
    pub pool_a_program: Pubkey,
    pub pool_a: Pubkey,
    pub pool_a_withdraw_authority: Pubkey,
    pub pool_a_reserve_stake: Pubkey,
    pub pool_a_manager_fee_account: Pubkey,
    pub lst_b_mint: Pubkey,
    pub lst_b_token_program: Pubkey,
    pub pool_b_program: Pubkey,
    pub pool_b: Pubkey,
    pub pool_b_withdraw_authority: Pubkey,
    pub pool_b_reserve_stake: Pubkey,
    pub pool_b_manager_fee_account: Pubkey,
    pub pool_b_referral_token_account: Pubkey,
}

/// Builds `0x07 toro_protocol::swap_lst_to_lst` (18 bytes: `[0x07, 36, amount_in, min_out]`).
pub fn build_toro_swap_lst_to_lst_ix(
    monolith_program: Pubkey,
    acc: &ToroSwapLstAccounts,
    amount_in: u64,
    min_out: u64,
) -> Result<Instruction, AdapterError> {
    if !is_pinned_stake_pool_program(&acc.pool_a_program)
        || !is_pinned_stake_pool_program(&acc.pool_b_program)
    {
        return Err(AdapterError::UnpinnedStakePoolProgram);
    }
    let data = pack_toro_two_u64_ix(ix_tags::TORO_SWAP_LST_TO_LST, amount_in, min_out);
    Ok(Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.swap_authority, true),
            AccountMeta::new(acc.lst_a_source, false),
            AccountMeta::new(acc.lst_b_destination, false),
            AccountMeta::new(acc.sol_bridge, false),
            AccountMeta::new_readonly(acc.system_program, false),
            AccountMeta::new_readonly(acc.clock, false),
            AccountMeta::new_readonly(acc.stake_history, false),
            AccountMeta::new_readonly(acc.stake_program, false),
            AccountMeta::new(acc.lst_a_mint, false),
            AccountMeta::new_readonly(acc.lst_a_token_program, false),
            AccountMeta::new_readonly(acc.pool_a_program, false),
            AccountMeta::new(acc.pool_a, false),
            AccountMeta::new_readonly(acc.pool_a_withdraw_authority, false),
            AccountMeta::new(acc.pool_a_reserve_stake, false),
            AccountMeta::new(acc.pool_a_manager_fee_account, false),
            AccountMeta::new(acc.lst_b_mint, false),
            AccountMeta::new_readonly(acc.lst_b_token_program, false),
            AccountMeta::new_readonly(acc.pool_b_program, false),
            AccountMeta::new(acc.pool_b, false),
            AccountMeta::new_readonly(acc.pool_b_withdraw_authority, false),
            AccountMeta::new(acc.pool_b_reserve_stake, false),
            AccountMeta::new(acc.pool_b_manager_fee_account, false),
            AccountMeta::new(acc.pool_b_referral_token_account, false),
        ],
    ))
}

#[derive(Clone, Debug)]
pub struct ToroWrapRouteAccounts {
    pub swap_authority: Pubkey,
    pub wrap_vault: Pubkey,
    pub unwrapped_mint: Pubkey,
    pub unwrapped_token_program: Pubkey,
    pub wrapped_mint: Pubkey,
    pub wrapped_token_program: Pubkey,
    pub escrow: Pubkey,
    pub user_unwrapped_account: Pubkey,
    pub user_wrapped_account: Pubkey,
    pub referrer_wrapped_account: Pubkey,
}

/// Builds `0x07 toro_protocol::wrap_route` (18 bytes: `[0x07, 37, amount_in, min_out]`, 10 accounts).
pub fn build_toro_wrap_route_ix(
    monolith_program: Pubkey,
    acc: &ToroWrapRouteAccounts,
    amount_in: u64,
    min_out: u64,
) -> Instruction {
    let data = pack_toro_two_u64_ix(ix_tags::TORO_WRAP_ROUTE, amount_in, min_out);
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.swap_authority, true),
            AccountMeta::new(acc.wrap_vault, false),
            AccountMeta::new(acc.unwrapped_mint, false),
            AccountMeta::new_readonly(acc.unwrapped_token_program, false),
            AccountMeta::new(acc.wrapped_mint, false),
            AccountMeta::new_readonly(acc.wrapped_token_program, false),
            AccountMeta::new(acc.escrow, false),
            AccountMeta::new(acc.user_unwrapped_account, false),
            AccountMeta::new(acc.user_wrapped_account, false),
            AccountMeta::new(acc.referrer_wrapped_account, false),
        ],
    )
}

/// Builds `0x07 toro_protocol::unwrap_route` (18 bytes: `[0x07, 38, amount_in, min_out]`, 9 accounts).
pub fn build_toro_unwrap_route_ix(
    monolith_program: Pubkey,
    acc: &ToroWrapRouteAccounts,
    amount_in: u64,
    min_out: u64,
) -> Instruction {
    let data = pack_toro_two_u64_ix(ix_tags::TORO_UNWRAP_ROUTE, amount_in, min_out);
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.swap_authority, true),
            AccountMeta::new(acc.wrap_vault, false),
            AccountMeta::new_readonly(acc.unwrapped_mint, false),
            AccountMeta::new_readonly(acc.unwrapped_token_program, false),
            AccountMeta::new(acc.wrapped_mint, false),
            AccountMeta::new_readonly(acc.wrapped_token_program, false),
            AccountMeta::new(acc.escrow, false),
            AccountMeta::new(acc.user_wrapped_account, false),
            AccountMeta::new(acc.user_unwrapped_account, false),
        ],
    )
}

