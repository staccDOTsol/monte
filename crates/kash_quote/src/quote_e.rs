// =============================================================================
// Jupiter Metis V8 `Amm`-Compatible Trait & Unified Monolith Adapter
// =============================================================================

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct JupiterQuoteParams {
    pub input_mint: Pubkey,
    pub output_mint: Pubkey,
    pub amount: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct JupiterQuote {
    pub in_amount: u64,
    pub out_amount: u64,
    pub fee_amount: u64,
    pub fee_mint: Pubkey,
    pub fee_bps: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct JupiterSwapParams {
    pub source_mint: Pubkey,
    pub destination_mint: Pubkey,
    pub source_token_account: Pubkey,
    pub destination_token_account: Pubkey,
    pub token_transfer_authority: Pubkey,
    pub in_amount: u64,
    pub min_out_amount: u64,
    pub deadline: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SwapAndAccountMetas {
    pub module_id: u8,
    pub inner_tag: u8,
    pub instruction: Instruction,
    pub account_metas: Vec<AccountMeta>,
}

/// Jupiter `jupiter-amm-interface::Amm`-compatible trait for Metis V8 / DFlow / Titan integration.
pub trait JupiterAmm {
    fn label(&self) -> String;
    fn program_id(&self) -> Pubkey;
    fn key(&self) -> Pubkey;
    fn get_reserve_mints(&self) -> Vec<Pubkey>;
    fn get_accounts_to_update(&self) -> Vec<Pubkey>;
    fn update(&mut self, account_map: &HashMap<Pubkey, Vec<u8>>) -> Result<(), AdapterError>;
    fn quote(&self, quote_params: &JupiterQuoteParams) -> Result<JupiterQuote, AdapterError>;
    fn get_swap_and_account_metas(
        &self,
        swap_params: &JupiterSwapParams,
    ) -> Result<SwapAndAccountMetas, AdapterError>;
}

#[derive(Clone, Debug)]
pub struct BinaryPmAmmSnapshot {
    pub binary_market: Pubkey,
    pub collateral_mint: Pubkey,
    pub collateral_escrow: Pubkey,
    pub pass_mint: Pubkey,
    pub fail_mint: Pubkey,
    pub amm_pass_vault: Pubkey,
    pub amm_fail_vault: Pubkey,
    pub token_program: Pubkey,
    pub unit_collateral: u64,
    pub amm_pass_reserve: u64,
    pub amm_fail_reserve: u64,
    pub liquidity_l: u64,
    pub amm_fee_bps: u16,
    pub circulation: u64,
    pub escrow_balance: u64,
}

#[derive(Clone, Debug)]
pub struct ToroWrapAmmSnapshot {
    pub wrap_vault: Pubkey,
    pub unwrapped_mint: Pubkey,
    pub unwrapped_token_program: Pubkey,
    pub wrapped_mint: Pubkey,
    pub wrapped_token_program: Pubkey,
    pub escrow: Pubkey,
    pub referrer_wrapped_account: Pubkey,
    pub state: ToroWrapVaultQuoteState,
}

#[derive(Clone, Debug)]
pub struct ToroLstAmmSnapshot {
    pub stake_pool: Pubkey,
    pub stake_pool_program: Pubkey,
    pub withdraw_authority: Pubkey,
    pub reserve_stake: Pubkey,
    pub manager_fee_account: Pubkey,
    pub referral_token_account: Pubkey,
    pub sol_bridge: Pubkey,
    pub wsol_bridge: Pubkey,
    pub wsol_mint: Pubkey,
    pub lst_mint: Pubkey,
    pub lst_token_program: Pubkey,
    pub pool_state: StakePoolQuoteState,
    pub base_router_fee_bps: u16,
    pub slot_ref_bps: u16,
}

/// Unified multi-surface Jupiter `Amm` implementation for the 10-module `kash_protocol` monolith.
#[derive(Clone, Debug)]
pub enum MonolithAmm {
    KashWrap {
        program_id: Pubkey,
        snap: KashWrapMarketSnapshot,
    },
    ToroWrap {
        program_id: Pubkey,
        snap: ToroWrapAmmSnapshot,
    },
    ToroLst {
        program_id: Pubkey,
        snap: ToroLstAmmSnapshot,
    },
    BlenderBinaryPmAmm {
        program_id: Pubkey,
        snap: BinaryPmAmmSnapshot,
    },
    /// Direct Jupiter/OKX routing hook for grandfathered custom `WhirlpoolsConfig` pools
    /// (bypassing canonical Orca config filters; 0% Orca DAO cut and 1-slot `set_fee_rate`).
    CustomWhirlpool {
        snap: CustomWhirlpoolAmmSnapshot,
    },
}

impl JupiterAmm for MonolithAmm {
    fn label(&self) -> String {
        match self {
            Self::KashWrap { .. } => "KashMonolithWrap0x01".to_string(),
            Self::ToroWrap { .. } => "ToroMonolithWrap0x07".to_string(),
            Self::ToroLst { .. } => "ToroMonolithLst0x07".to_string(),
            Self::BlenderBinaryPmAmm { .. } => "BlenderMonolithPmAmm0x0A".to_string(),
            Self::CustomWhirlpool { .. } => "StaccCustomWhirlpoolConfig".to_string(),
        }
    }

    fn program_id(&self) -> Pubkey {
        match self {
            Self::KashWrap { program_id, .. }
            | Self::ToroWrap { program_id, .. }
            | Self::ToroLst { program_id, .. }
            | Self::BlenderBinaryPmAmm { program_id, .. } => *program_id,
            Self::CustomWhirlpool { .. } => {
                Pubkey::from_base58(ORCA_WHIRLPOOL_PROGRAM_STR).expect("whirlpool prog")
            }
        }
    }

    fn key(&self) -> Pubkey {
        match self {
            Self::KashWrap { snap, .. } => snap.vault,
            Self::ToroWrap { snap, .. } => snap.wrap_vault,
            Self::ToroLst { snap, .. } => snap.stake_pool,
            Self::BlenderBinaryPmAmm { snap, .. } => snap.binary_market,
            Self::CustomWhirlpool { snap } => snap.pool,
        }
    }

    fn get_reserve_mints(&self) -> Vec<Pubkey> {
        match self {
            Self::KashWrap { snap, .. } => vec![snap.usdc_mint, snap.ksh_mint],
            Self::ToroWrap { snap, .. } => vec![snap.unwrapped_mint, snap.wrapped_mint],
            Self::ToroLst { snap, .. } => vec![snap.wsol_mint, snap.lst_mint],
            Self::BlenderBinaryPmAmm { snap, .. } => {
                vec![snap.collateral_mint, snap.pass_mint, snap.fail_mint]
            }
            Self::CustomWhirlpool { snap } => vec![snap.token_mint_a, snap.token_mint_b],
        }
    }

    fn get_accounts_to_update(&self) -> Vec<Pubkey> {
        match self {
            Self::KashWrap { snap, .. } => vec![snap.vault, snap.ksh_mint, snap.kash_market],
            Self::ToroWrap { snap, .. } => {
                vec![snap.wrap_vault, snap.escrow, snap.wrapped_mint]
            }
            Self::ToroLst { snap, .. } => vec![snap.stake_pool],
            Self::BlenderBinaryPmAmm { snap, .. } => {
                vec![snap.binary_market, snap.collateral_escrow]
            }
            Self::CustomWhirlpool { snap } => vec![snap.pool],
        }
    }

    fn update(&mut self, account_map: &HashMap<Pubkey, Vec<u8>>) -> Result<(), AdapterError> {
        match self {
            Self::KashWrap { snap, .. } => {
                if let Some(mint_bytes) = account_map.get(&snap.ksh_mint) {
                    if mint_bytes.len() < 44 {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.wrapped_supply =
                        u64::from_le_bytes(mint_bytes[36..44].try_into().unwrap());
                }
                if let Some(vault_bytes) = account_map.get(&snap.vault) {
                    if vault_bytes.len() >= 272 {
                        snap.tracked_position_wad =
                            u128::from_le_bytes(vault_bytes[256..272].try_into().unwrap());
                    }
                }
                Ok(())
            }
            Self::ToroWrap { snap, .. } => {
                if let Some(escrow_bytes) = account_map.get(&snap.escrow) {
                    if escrow_bytes.len() < 72 {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.state.escrow_balance =
                        u64::from_le_bytes(escrow_bytes[64..72].try_into().unwrap());
                }
                if let Some(mint_bytes) = account_map.get(&snap.wrapped_mint) {
                    if mint_bytes.len() < 44 {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.state.wrapped_supply =
                        u64::from_le_bytes(mint_bytes[36..44].try_into().unwrap());
                }
                Ok(())
            }
            Self::ToroLst { snap, .. } => {
                if let Some(pool_bytes) = account_map.get(&snap.stake_pool) {
                    if pool_bytes.len() < 274 {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.pool_state.total_lamports =
                        u64::from_le_bytes(pool_bytes[258..266].try_into().unwrap());
                    snap.pool_state.pool_token_supply =
                        u64::from_le_bytes(pool_bytes[266..274].try_into().unwrap());
                }
                Ok(())
            }
            Self::BlenderBinaryPmAmm { snap, .. } => {
                if let Some(escrow_bytes) = account_map.get(&snap.collateral_escrow) {
                    if escrow_bytes.len() < 72 {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.escrow_balance =
                        u64::from_le_bytes(escrow_bytes[64..72].try_into().unwrap());
                }
                Ok(())
            }
            Self::CustomWhirlpool { snap } => {
                if let Some(pool_bytes) = account_map.get(&snap.pool) {
                    let hdr = DecodedWhirlpoolHeader::decode(pool_bytes)?;
                    if hdr.whirlpools_config != snap.whirlpools_config {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.fee_rate = hdr.fee_rate;
                    snap.protocol_fee_rate = hdr.protocol_fee_rate;
                    snap.liquidity = hdr.liquidity;
                    snap.sqrt_price_x64 = hdr.sqrt_price_x64;
                }
                Ok(())
            }
        }
    }

    fn quote(&self, params: &JupiterQuoteParams) -> Result<JupiterQuote, AdapterError> {
        match self {
            Self::KashWrap { snap, .. } => {
                if params.input_mint == snap.usdc_mint && params.output_mint == snap.ksh_mint {
                    let q = quote_kash_wrap_from_buy(snap, params.amount)?;
                    Ok(JupiterQuote {
                        in_amount: q.in_amount,
                        out_amount: q.out_amount,
                        fee_amount: q.kash_protocol_fee_usdc,
                        fee_mint: snap.usdc_mint,
                        fee_bps: snap.protocol_fee_bps,
                    })
                } else if params.input_mint == snap.ksh_mint && params.output_mint == snap.usdc_mint
                {
                    let q = quote_kash_unwrap_and_sell(snap, params.amount)?;
                    Ok(JupiterQuote {
                        in_amount: q.in_amount,
                        out_amount: q.out_amount,
                        fee_amount: q.kash_protocol_fee_usdc,
                        fee_mint: snap.usdc_mint,
                        fee_bps: snap.protocol_fee_bps.saturating_add(snap.sell_fee_bps),
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::ToroWrap { snap, .. } => {
                if params.input_mint == snap.unwrapped_mint
                    && params.output_mint == snap.wrapped_mint
                {
                    let q = quote_toro_wrap_route(params.amount, &snap.state)?;
                    Ok(JupiterQuote {
                        in_amount: q.amount_in,
                        out_amount: q.amount_out,
                        fee_amount: q
                            .t22_transfer_fee_withheld
                            .saturating_add(q.referral_fee_tokens),
                        fee_mint: snap.unwrapped_mint,
                        fee_bps: snap
                            .state
                            .underlying_t22_fee_bps
                            .saturating_add(snap.state.wrap_referral_bps),
                    })
                } else if params.input_mint == snap.wrapped_mint
                    && params.output_mint == snap.unwrapped_mint
                {
                    let q = quote_toro_unwrap_route(params.amount, &snap.state)?;
                    Ok(JupiterQuote {
                        in_amount: q.amount_in,
                        out_amount: q.amount_out,
                        fee_amount: q.t22_transfer_fee_withheld,
                        fee_mint: snap.unwrapped_mint,
                        fee_bps: snap
                            .state
                            .unwrap_fee_bps
                            .saturating_add(snap.state.underlying_t22_fee_bps),
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::ToroLst { snap, .. } => {
                let eff_bps =
                    compose_router_effective_bps(snap.base_router_fee_bps, snap.slot_ref_bps);
                if params.input_mint == snap.wsol_mint && params.output_mint == snap.lst_mint {
                    let q = quote_toro_lst_mint_from_wsol(
                        params.amount,
                        &snap.pool_state,
                        snap.base_router_fee_bps,
                        snap.slot_ref_bps,
                    )?;
                    Ok(JupiterQuote {
                        in_amount: q.amount_in,
                        out_amount: q.amount_out,
                        fee_amount: q.router_fee_lamports,
                        fee_mint: snap.wsol_mint,
                        fee_bps: eff_bps,
                    })
                } else if params.input_mint == snap.lst_mint && params.output_mint == snap.wsol_mint
                {
                    let q = quote_toro_lst_redeem_to_wsol(
                        params.amount,
                        &snap.pool_state,
                        snap.base_router_fee_bps,
                        snap.slot_ref_bps,
                    )?;
                    Ok(JupiterQuote {
                        in_amount: q.amount_in,
                        out_amount: q.amount_out,
                        fee_amount: q.router_fee_lamports,
                        fee_mint: snap.wsol_mint,
                        fee_bps: eff_bps,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::BlenderBinaryPmAmm { snap, .. } => {
                if params.input_mint == snap.collateral_mint
                    && (params.output_mint == snap.pass_mint
                        || params.output_mint == snap.fail_mint)
                {
                    let buy_pass = params.output_mint == snap.pass_mint;
                    let (r_t, r_o) = if buy_pass {
                        (snap.amm_pass_reserve, snap.amm_fail_reserve)
                    } else {
                        (snap.amm_fail_reserve, snap.amm_pass_reserve)
                    };
                    let q = gaussian_pm_amm_buy_outcome(
                        params.amount,
                        snap.unit_collateral,
                        r_t,
                        r_o,
                        snap.liquidity_l,
                        snap.amm_fee_bps,
                    )?;
                    Ok(JupiterQuote {
                        in_amount: params.amount,
                        out_amount: q.total_outcome_out,
                        fee_amount: q.fee_tokens,
                        fee_mint: params.output_mint,
                        fee_bps: snap.amm_fee_bps,
                    })
                } else if (params.input_mint == snap.pass_mint
                    || params.input_mint == snap.fail_mint)
                    && params.output_mint == snap.collateral_mint
                {
                    let sell_pass = params.input_mint == snap.pass_mint;
                    let (r_in, r_o) = if sell_pass {
                        (snap.amm_pass_reserve, snap.amm_fail_reserve)
                    } else {
                        (snap.amm_fail_reserve, snap.amm_pass_reserve)
                    };
                    let q = gaussian_pm_amm_sell_outcome(
                        params.amount,
                        snap.unit_collateral,
                        r_in,
                        r_o,
                        snap.liquidity_l,
                        snap.amm_fee_bps,
                    )?;
                    Ok(JupiterQuote {
                        in_amount: params.amount,
                        out_amount: q.collateral_out,
                        fee_amount: q.fee_tokens,
                        fee_mint: params.input_mint,
                        fee_bps: snap.amm_fee_bps,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::CustomWhirlpool { snap } => {
                let a_to_b = if params.input_mint == snap.token_mint_a
                    && params.output_mint == snap.token_mint_b
                {
                    true
                } else if params.input_mint == snap.token_mint_b
                    && params.output_mint == snap.token_mint_a
                {
                    false
                } else {
                    return Err(AdapterError::UnsupportedMintPair);
                };
                let q = quote_custom_whirlpool_swap(snap, params.amount, a_to_b)?;
                Ok(JupiterQuote {
                    in_amount: q.in_amount,
                    out_amount: q.out_amount,
                    fee_amount: q.input_t22_fee + q.pool_fee_in,
                    fee_mint: params.input_mint,
                    fee_bps: q.effective_total_bps,
                })
            }
        }
    }

    fn get_swap_and_account_metas(
        &self,
        swap: &JupiterSwapParams,
    ) -> Result<SwapAndAccountMetas, AdapterError> {
        match self {
            Self::KashWrap { program_id, snap } => {
                if swap.source_mint == snap.usdc_mint && swap.destination_mint == snap.ksh_mint {
                    let ix = build_kash_wrap_from_buy_ix(
                        *program_id,
                        snap,
                        swap.token_transfer_authority,
                        swap.source_token_account,
                        swap.destination_token_account,
                        swap.in_amount,
                        1,
                        swap.deadline,
                        swap.min_out_amount,
                    );
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::KASH_WRAP,
                        inner_tag: ix_tags::WRAP_FROM_BUY,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else if swap.source_mint == snap.ksh_mint
                    && swap.destination_mint == snap.usdc_mint
                {
                    let ix = build_kash_unwrap_and_sell_ix(
                        *program_id,
                        snap,
                        swap.token_transfer_authority,
                        swap.source_token_account,
                        swap.destination_token_account,
                        swap.in_amount,
                        swap.min_out_amount,
                        swap.deadline,
                    );
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::KASH_WRAP,
                        inner_tag: ix_tags::UNWRAP_AND_SELL,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::ToroWrap { program_id, snap } => {
                let is_wrap = swap.source_mint == snap.unwrapped_mint
                    && swap.destination_mint == snap.wrapped_mint;
                let is_unwrap = swap.source_mint == snap.wrapped_mint
                    && swap.destination_mint == snap.unwrapped_mint;
                if !is_wrap && !is_unwrap {
                    return Err(AdapterError::UnsupportedMintPair);
                }
                let acc = ToroWrapRouteAccounts {
                    swap_authority: swap.token_transfer_authority,
                    wrap_vault: snap.wrap_vault,
                    unwrapped_mint: snap.unwrapped_mint,
                    unwrapped_token_program: snap.unwrapped_token_program,
                    wrapped_mint: snap.wrapped_mint,
                    wrapped_token_program: snap.wrapped_token_program,
                    escrow: snap.escrow,
                    user_unwrapped_account: if is_wrap {
                        swap.source_token_account
                    } else {
                        swap.destination_token_account
                    },
                    user_wrapped_account: if is_wrap {
                        swap.destination_token_account
                    } else {
                        swap.source_token_account
                    },
                    referrer_wrapped_account: snap.referrer_wrapped_account,
                };
                let (tag, ix) = if is_wrap {
                    (
                        ix_tags::TORO_WRAP_ROUTE,
                        build_toro_wrap_route_ix(
                            *program_id,
                            &acc,
                            swap.in_amount,
                            swap.min_out_amount.max(1),
                        ),
                    )
                } else {
                    (
                        ix_tags::TORO_UNWRAP_ROUTE,
                        build_toro_unwrap_route_ix(
                            *program_id,
                            &acc,
                            swap.in_amount,
                            swap.min_out_amount.max(1),
                        ),
                    )
                };
                Ok(SwapAndAccountMetas {
                    module_id: module_id::TORO_PROTOCOL,
                    inner_tag: tag,
                    account_metas: ix.accounts.clone(),
                    instruction: ix,
                })
            }
            Self::ToroLst { program_id, snap } => {
                let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
                let sys = Pubkey::from_base58(SYSTEM_PROGRAM_STR).expect("sys");
                let clk = Pubkey::from_base58(CLOCK_SYSVAR_STR).expect("clk");
                let hist = Pubkey::from_base58(STAKE_HISTORY_SYSVAR_STR).expect("hist");
                let stk = Pubkey::from_base58(STAKE_PROGRAM_STR).expect("stk");
                if swap.source_mint == snap.wsol_mint && swap.destination_mint == snap.lst_mint {
                    let acc = ToroMintRouteAccounts {
                        payer: swap.token_transfer_authority,
                        swap_authority: swap.token_transfer_authority,
                        wsol_source: swap.source_token_account,
                        lst_destination: swap.destination_token_account,
                        wsol_mint: snap.wsol_mint,
                        lst_mint: snap.lst_mint,
                        referral_token_account: snap.referral_token_account,
                        native_token_program: spl,
                        lst_token_program: snap.lst_token_program,
                        system_program: sys,
                        stake_pool_program: snap.stake_pool_program,
                        stake_pool: snap.stake_pool,
                        withdraw_authority: snap.withdraw_authority,
                        reserve_stake: snap.reserve_stake,
                        manager_fee_account: snap.manager_fee_account,
                        sol_bridge: snap.sol_bridge,
                        wsol_bridge: snap.wsol_bridge,
                    };
                    let ix = build_toro_lst_mint_ix(
                        *program_id,
                        &acc,
                        swap.in_amount,
                        swap.min_out_amount.max(TORO_PR4_AGGREGATOR_MIN_OUT),
                    )?;
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::TORO_PROTOCOL,
                        inner_tag: ix_tags::TORO_LST_MINT_FROM_WSOL,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else if swap.source_mint == snap.lst_mint
                    && swap.destination_mint == snap.wsol_mint
                {
                    let acc = ToroRedeemRouteAccounts {
                        swap_authority: swap.token_transfer_authority,
                        lst_source: swap.source_token_account,
                        wsol_destination: swap.destination_token_account,
                        wsol_mint: snap.wsol_mint,
                        lst_mint: snap.lst_mint,
                        lst_token_program: snap.lst_token_program,
                        native_token_program: spl,
                        stake_pool_program: snap.stake_pool_program,
                        stake_pool: snap.stake_pool,
                        withdraw_authority: snap.withdraw_authority,
                        reserve_stake: snap.reserve_stake,
                        manager_fee_account: snap.manager_fee_account,
                        clock: clk,
                        stake_history: hist,
                        stake_program: stk,
                    };
                    let ix = build_toro_lst_redeem_ix(
                        *program_id,
                        &acc,
                        swap.in_amount,
                        swap.min_out_amount.max(TORO_PR4_AGGREGATOR_MIN_OUT),
                    )?;
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::TORO_PROTOCOL,
                        inner_tag: ix_tags::TORO_LST_REDEEM_TO_WSOL,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::BlenderBinaryPmAmm { program_id, snap } => {
                if swap.source_mint == snap.collateral_mint
                    && (swap.destination_mint == snap.pass_mint
                        || swap.destination_mint == snap.fail_mint)
                {
                    let buy_pass = swap.destination_mint == snap.pass_mint;
                    let acc = BinaryAmmTradeAccounts {
                        trader: swap.token_transfer_authority,
                        binary_market: snap.binary_market,
                        collateral_mint: snap.collateral_mint,
                        collateral_escrow: snap.collateral_escrow,
                        pass_mint: snap.pass_mint,
                        fail_mint: snap.fail_mint,
                        amm_pass_vault: snap.amm_pass_vault,
                        amm_fail_vault: snap.amm_fail_vault,
                        trader_collateral_account: swap.source_token_account,
                        trader_outcome_account: swap.destination_token_account,
                        token_program: snap.token_program,
                    };
                    let ix = build_binary_buy_outcome_amm_ix(
                        *program_id,
                        &acc,
                        swap.in_amount,
                        buy_pass,
                        swap.min_out_amount,
                    );
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::BLENDER_BINARY,
                        inner_tag: ix_tags::BINARY_BUY_OUTCOME_AMM,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else if (swap.source_mint == snap.pass_mint
                    || swap.source_mint == snap.fail_mint)
                    && swap.destination_mint == snap.collateral_mint
                {
                    let sell_pass = swap.source_mint == snap.pass_mint;
                    let acc = BinaryAmmTradeAccounts {
                        trader: swap.token_transfer_authority,
                        binary_market: snap.binary_market,
                        collateral_mint: snap.collateral_mint,
                        collateral_escrow: snap.collateral_escrow,
                        pass_mint: snap.pass_mint,
                        fail_mint: snap.fail_mint,
                        amm_pass_vault: snap.amm_pass_vault,
                        amm_fail_vault: snap.amm_fail_vault,
                        trader_collateral_account: swap.destination_token_account,
                        trader_outcome_account: swap.source_token_account,
                        token_program: snap.token_program,
                    };
                    let ix = build_binary_sell_outcome_amm_ix(
                        *program_id,
                        &acc,
                        swap.in_amount,
                        sell_pass,
                        swap.min_out_amount,
                    );
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::BLENDER_BINARY,
                        inner_tag: ix_tags::BINARY_SELL_OUTCOME_AMM,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::CustomWhirlpool { snap } => {
                let a_to_b = if swap.source_mint == snap.token_mint_a
                    && swap.destination_mint == snap.token_mint_b
                {
                    true
                } else if swap.source_mint == snap.token_mint_b
                    && swap.destination_mint == snap.token_mint_a
                {
                    false
                } else {
                    return Err(AdapterError::UnsupportedMintPair);
                };
                let (acct_a, acct_b) = if a_to_b {
                    (swap.source_token_account, swap.destination_token_account)
                } else {
                    (swap.destination_token_account, swap.source_token_account)
                };
                let ix = build_custom_whirlpool_swap_v2_ix(
                    snap,
                    swap.token_transfer_authority,
                    acct_a,
                    acct_b,
                    swap.in_amount,
                    swap.min_out_amount,
                    a_to_b,
                );
                Ok(SwapAndAccountMetas {
                    module_id: module_id::KASH_BLENDER_BRIDGE,
                    inner_tag: 0xFE,
                    account_metas: ix.accounts.clone(),
                    instruction: ix,
                })
            }
        }
    }
}

// =============================================================================
// OKX PR #4 `MonolithRouterDex` Adapter Enum & Dispatch Helper
// =============================================================================

/// OKX PR #4 DEX variants routing natively into the unified 10-module monolith.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MonolithRouterDex {
    KashWrapBuy,
    KashUnwrapSell,
    KashHarvestBurn,
    KashTrancheDepositKsh,
    KashTrancheMerge,
    KashKsetMintUsdc,
    KashKsetRedeemPreFreeze,
    KashLendingFlashOpenBegin,
    KashLendingFlashOpenEnd,
    ToroPermissionlessLstMint,
    ToroPermissionlessLstRedeem,
    ToroSwapLstToLst,
    ToroWrapRoute,
    ToroUnwrapRoute,
    BlenderBinarySplitMint,
    BlenderBinaryMergeBurn,
    BlenderBinaryBuyOutcomeAmm,
    BlenderBinarySellOutcomeAmm,
    /// Direct Orca `swap_v2` passthrough for grandfathered custom `WhirlpoolsConfig` pools.
    CustomWhirlpoolSwapV2,
}

impl MonolithRouterDex {
    pub const fn module_and_tag(self) -> (u8, u8) {
        match self {
            Self::KashWrapBuy => (module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY),
            Self::KashUnwrapSell => (module_id::KASH_WRAP, ix_tags::UNWRAP_AND_SELL),
            Self::KashHarvestBurn => (module_id::KASH_WRAP, ix_tags::HARVEST_AND_BURN_FEES),
            Self::KashTrancheDepositKsh => {
                (module_id::KASH_TRANCHE, ix_tags::DEPOSIT_KSH_TRANCHE)
            }
            Self::KashTrancheMerge => (module_id::KASH_TRANCHE, ix_tags::MERGE_TRANCHE),
            Self::KashKsetMintUsdc => (module_id::KASH_TRANCHE, ix_tags::MINT_KSET_FROM_USDC),
            Self::KashKsetRedeemPreFreeze => {
                (module_id::KASH_TRANCHE, ix_tags::REDEEM_KSET_PRE_FREEZE)
            }
            Self::KashLendingFlashOpenBegin => {
                (module_id::KASH_LENDING, ix_tags::FLASH_LOOP_OPEN_BEGIN)
            }
            Self::KashLendingFlashOpenEnd => {
                (module_id::KASH_LENDING, ix_tags::FLASH_LOOP_OPEN_END)
            }
            Self::ToroPermissionlessLstMint => {
                (module_id::TORO_PROTOCOL, ix_tags::TORO_LST_MINT_FROM_WSOL)
            }
            Self::ToroPermissionlessLstRedeem => {
                (module_id::TORO_PROTOCOL, ix_tags::TORO_LST_REDEEM_TO_WSOL)
            }
            Self::ToroSwapLstToLst => (module_id::TORO_PROTOCOL, ix_tags::TORO_SWAP_LST_TO_LST),
            Self::ToroWrapRoute => (module_id::TORO_PROTOCOL, ix_tags::TORO_WRAP_ROUTE),
            Self::ToroUnwrapRoute => (module_id::TORO_PROTOCOL, ix_tags::TORO_UNWRAP_ROUTE),
            Self::BlenderBinarySplitMint => {
                (module_id::BLENDER_BINARY, ix_tags::BINARY_SPLIT_MINT)
            }
            Self::BlenderBinaryMergeBurn => {
                (module_id::BLENDER_BINARY, ix_tags::BINARY_MERGE_BURN)
            }
            Self::BlenderBinaryBuyOutcomeAmm => {
                (module_id::BLENDER_BINARY, ix_tags::BINARY_BUY_OUTCOME_AMM)
            }
            Self::BlenderBinarySellOutcomeAmm => {
                (module_id::BLENDER_BINARY, ix_tags::BINARY_SELL_OUTCOME_AMM)
            }
            Self::CustomWhirlpoolSwapV2 => (module_id::KASH_BLENDER_BRIDGE, 0xFE),
        }
    }

    /// Packs OKX PR #4 aggregator-mode payload `[mod_id, tag, amount_in:u64, min_out=1:u64]` for
    /// 2-u64 Toro routes (`tags 34..=38`).
    pub fn pack_okx_pr4_aggregator_args(self, amount_in: u64) -> Option<Vec<u8>> {
        let (m, t) = self.module_and_tag();
        if m == module_id::TORO_PROTOCOL
            && (ix_tags::TORO_LST_MINT_FROM_WSOL..=ix_tags::TORO_UNWRAP_ROUTE).contains(&t)
        {
            Some(pack_toro_two_u64_ix(t, amount_in, TORO_PR4_AGGREGATOR_MIN_OUT))
        } else {
            None
        }
    }
}
