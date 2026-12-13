// =============================================================================
// Comprehensive Self-Test Suite (rustc unit test harness)
// =============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn pk(seed: u8) -> Pubkey {
        let mut b = [0u8; 32];
        b[0] = seed;
        b[31] = seed.wrapping_mul(37).wrapping_add(1);
        Pubkey(b)
    }

    #[test]
    fn monolith_program_ids_and_collision_free_seeds_are_exact() {
        let mono = Pubkey::from_base58(KASH_PROTOCOL_MONOLITH_STR).unwrap();
        assert_eq!(mono.to_base58(), KASH_PROTOCOL_MONOLITH_STR);
        let kash = Pubkey::from_base58(KASH_MARKET_PROGRAM_STR).unwrap();
        assert_eq!(kash.to_base58(), KASH_MARKET_PROGRAM_STR);
        let usdc = Pubkey::from_base58(USDC_MINT_STR).unwrap();
        assert_eq!(usdc.to_base58(), USDC_MINT_STR);
        let wsol = Pubkey::from_base58(WSOL_MINT_STR).unwrap();
        assert_eq!(wsol.to_base58(), WSOL_MINT_STR);

        // Verify all key collision-free seeds locked across 0x01..0x0A are strictly pairwise disjoint.
        let seeds: [&[u8]; 28] = [
            monolith_seeds::WRAP_VAULT,
            monolith_seeds::KSH_MINT,
            monolith_seeds::WRAP_USDC,
            monolith_seeds::WRAP_FEE,
            monolith_seeds::TRANCHE_VAULT,
            monolith_seeds::SENIOR_MINT,
            monolith_seeds::JUNIOR_MINT,
            monolith_seeds::TRANCHE_USDC,
            monolith_seeds::TRANCHE_KSH,
            monolith_seeds::KSET_VAULT,
            monolith_seeds::KSET_MINT,
            monolith_seeds::KSET_USDC,
            monolith_seeds::KSET_KSH,
            monolith_seeds::LENDING_POOL,
            monolith_seeds::LEND_USDC,
            monolith_seeds::COLL_VAULT,
            monolith_seeds::LENDER_POS,
            monolith_seeds::OBLIGATION,
            monolith_seeds::PERP_USDC,
            monolith_seeds::ROUTER_CONFIG,
            monolith_seeds::ROUTER_FEE_VAULT,
            monolith_seeds::TOROSOL_SINK,
            monolith_seeds::ROUTER_REFERRAL,
            monolith_seeds::SOL_BRIDGE,
            monolith_seeds::WSOL_BRIDGE,
            monolith_seeds::VENUE_PERP_POS,
            monolith_seeds::VENUE_LP_POS,
            monolith_seeds::BINARY_MARKET,
        ];
        let set: HashSet<&[u8]> = seeds.iter().copied().collect();
        assert_eq!(set.len(), seeds.len());
        assert_eq!(monolith_seeds::LEND_USDC, b"lend_usdc");
        assert_eq!(monolith_seeds::PERP_USDC, b"perp_usdc");
        assert_eq!(monolith_seeds::VENUE_PERP_POS, b"venue_perp_pos");
        assert_eq!(monolith_seeds::VENUE_LP_POS, b"venue_lp_pos");
        assert_eq!(monolith_seeds::DISC_DISPUTE_POLICY, 0x18);
        assert_eq!(monolith_seeds::MAX_BASKET_LEGS, 16);
    }

    #[test]
    fn kash_l2_buy_sell_and_248_005_bps_round_trip_parity() {
        // Large pool benchmark: R0 = $10,000, n = 2 equal supplies, 100 bps protocol + 50 bps sell fee.
        let r0: u128 = 10_000_000_000u128 * KASH_USDC_TO_WAD; // 10,000 USDC in WAD
        let supplies = [r0, r0];
        let a0 = kash_aggregate(&supplies).unwrap();
        let gross_in: u64 = 100_000_000; // $100.000000 USDC

        let buy = kash_buy_quote_usdc(
            a0,
            r0,
            2,
            0,
            supplies[0],
            gross_in,
            KASH_DEFAULT_PROTOCOL_FEE_BPS,
        )
        .unwrap();
        assert_eq!(buy.protocol_fee_usdc, 1_000_000);
        let s0_after = supplies[0] + buy.tokens_wad;
        let a1 = kash_replace_term(a0, kash_weight(2, 0).unwrap(), supplies[0], s0_after).unwrap();
        let r1 = r0 + buy.incoming_wad;

        let sell = kash_sell_quote_usdc(
            a1,
            r1,
            2,
            0,
            s0_after,
            buy.tokens_wad,
            KASH_DEFAULT_SELL_FEE_BPS,
            KASH_DEFAULT_PROTOCOL_FEE_BPS,
        )
        .unwrap();

        // Exact analytical round-trip retention: 0.99 * 0.995 * 0.99 = 0.9751995 -> loss = 248.005 bps!
        // On $100,000,000 atomic USDC: expected net ~= 97,519,950 (loss ~= 2,480,050).
        let rt_loss_bps_x1000 = ((gross_in - sell.net_usdc) as u128) * 10_000_000 / (gross_in as u128);
        assert!(
            (248_000..=248_020).contains(&rt_loss_bps_x1000),
            "expected ~248.005 bps, got {}.{:03} bps",
            rt_loss_bps_x1000 / 1000,
            rt_loss_bps_x1000 % 1000
        );

        // Also match kash_exact.py n=3 self-check: genesis(3, $20), buy(0, $50), buy(1, $10), sell(0, t0/2).
        let seed_r = 20_000_000u128 * KASH_USDC_TO_WAD;
        let mut s3 = [seed_r, seed_r, seed_r];
        let mut a3 = kash_aggregate(&s3).unwrap();
        let mut r3 = seed_r;

        let b0 = kash_buy_quote_usdc(a3, r3, 3, 0, s3[0], 50_000_000, 100).unwrap();
        a3 = kash_replace_term(a3, kash_weight(3, 0).unwrap(), s3[0], s3[0] + b0.tokens_wad).unwrap();
        s3[0] += b0.tokens_wad;
        r3 += b0.incoming_wad;

        let b1 = kash_buy_quote_usdc(a3, r3, 3, 1, s3[1], 10_000_000, 100).unwrap();
        a3 = kash_replace_term(a3, kash_weight(3, 1).unwrap(), s3[1], s3[1] + b1.tokens_wad).unwrap();
        s3[1] += b1.tokens_wad;
        r3 += b1.incoming_wad;

        assert_eq!(b0.tokens_wad, 97_007_478_393_477_055_622u128);
        assert_eq!(b1.tokens_wad, 49_442_998_207_162_685_872u128);

        let sl = kash_sell_quote_usdc(a3, r3, 3, 0, s3[0], b0.tokens_wad / 2, 50, 100).unwrap();
        assert_eq!(sl.net_usdc, 21_583_040u64);
        // Verify lambda rises monotonically on sell and matches kash_exact.py to the last wei.
        let lam_before = kash_liquidity_coeff(r3, a3).unwrap();
        let a3_after =
            kash_replace_term(a3, kash_weight(3, 0).unwrap(), s3[0], s3[0] - b0.tokens_wad / 2)
                .unwrap();
        let r3_after = r3 - (sl.gross_usdc as u128) * KASH_USDC_TO_WAD;
        let lam_after = kash_liquidity_coeff(r3_after, a3_after).unwrap();
        assert!(lam_after > lam_before);
        assert_eq!(lam_after, 1_001_905_621_888_138_619u128);
    }

    #[test]
    fn kash_wrap_virtual_offset_exempt_vs_taxable_and_wire_prefix() {
        let r0 = 110_574_922u128 * KASH_USDC_TO_WAD;
        let supplies = [
            150_956_866_989_952_404_533u128,
            24_744_158_265_518_810_635u128,
        ];
        let a0 = kash_aggregate(&supplies).unwrap();
        let snap = KashWrapMarketSnapshot {
            vault: pk(10),
            ksh_mint: pk(11),
            usdc_mint: Pubkey::from_base58(USDC_MINT_STR).unwrap(),
            kash_market: pk(12),
            kash_config: Pubkey::from_base58(KASH_CONFIG_PDA_STR).unwrap(),
            kash_collateral: pk(13),
            vault_position: pk(14),
            kash_event_auth: pk(15),
            fee_vault: Some(pk(16)),
            market_id: 1153,
            outcome: 1,
            num_outcomes: 2,
            reserve_wad: r0,
            aggregate_a: a0,
            outcome_supply_wad: supplies[1],
            genesis_leg_wad: 20_000_000 * KASH_USDC_TO_WAD,
            protocol_fee_bps: 100,
            sell_fee_bps: 50,
            wrapped_supply: 0,
            tracked_position_wad: 0,
            transfer_fee_bps: 20, // 20 bps toro-kSH secondary transfer fee
            max_transfer_fee: u64::MAX,
        };

        // Primary wrap is strictly exempt (tau_m = 0), matching 1:1 on launch via 1000 / 10^15 offset.
        let q_buy = quote_kash_wrap_from_buy(&snap, 5_000_000).unwrap();
        assert_eq!(q_buy.wrap_mint_or_burn_fee_tokens, 0);
        assert_eq!(
            q_buy.out_amount as u128,
            q_buy.position_wad_delta / KASH_USDC_TO_WAD
        );

        // Secondary transfer taxes at exact ceiling 20 bps, feeding burn ratchet!
        let (net_sec, fee_sec) = quote_secondary_ksh_transfer(q_buy.out_amount, 20, u64::MAX);
        assert_eq!(fee_sec, q_buy.secondary_transfer_fee_if_swapped);
        assert_eq!(net_sec + fee_sec, q_buy.out_amount);
        assert!(fee_sec > 0);

        // After fee harvest burns `fee_sec` from supply while `tracked_position_wad` is unchanged,
        // each remaining `toro-kSH` share redeems strictly MORE Kash Position WAD!
        let mut snap_after_burn = snap.clone();
        snap_after_burn.wrapped_supply = q_buy.out_amount - fee_sec;
        snap_after_burn.tracked_position_wad = q_buy.position_wad_delta;
        let redeemed_wad = wrap_redeem_pos_virtual_floor(
            1_000_000,
            snap_after_burn.wrapped_supply,
            snap_after_burn.tracked_position_wad,
        )
        .unwrap();
        assert!(redeemed_wad > 1_000_000 * KASH_USDC_TO_WAD);

        // Check exact wire prefixes [0x01, tag, ...] and lengths.
        let mono = monolith_program_id();
        let buy_ix = build_kash_wrap_from_buy_ix(
            mono,
            &snap,
            pk(1),
            pk(2),
            pk(3),
            5_000_000,
            1,
            1_800_000_000,
            1,
        );
        assert_eq!(buy_ix.data.len(), 51);
        assert_eq!(&buy_ix.data[0..2], &[module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY]);
        assert_eq!(buy_ix.accounts.len(), 13);

        let sell_ix = build_kash_unwrap_and_sell_ix(
            mono,
            &snap,
            pk(1),
            pk(3),
            pk(2),
            1_000_000,
            1,
            1_800_000_000,
        );
        assert_eq!(sell_ix.data.len(), 35);
        assert_eq!(&sell_ix.data[0..2], &[module_id::KASH_WRAP, ix_tags::UNWRAP_AND_SELL]);

        let harvest_ix = build_kash_harvest_and_burn_fees_ix(
            mono,
            snap.vault,
            snap.ksh_mint,
            pk(16),
            1153,
            1,
            &[pk(30), pk(31)],
        );
        assert_eq!(harvest_ix.data.len(), 11);
        assert_eq!(
            &harvest_ix.data[0..2],
            &[module_id::KASH_WRAP, ix_tags::HARVEST_AND_BURN_FEES]
        );
        assert_eq!(harvest_ix.accounts.len(), 6);
    }

    #[test]
    fn kash_tranche_kset_floor_and_sksh_jksh_parity() {
        // Live #1153 skewed binary state: lambda ~= 1.02226, n = 2 -> floor per 1.0 share ~= 0.722847 USDC.
        let r0 = 110_574_922u128 * KASH_USDC_TO_WAD;
        let supplies = [
            150_956_866_989_952_404_533u128,
            24_744_158_265_518_810_635u128,
        ];
        let a0 = kash_aggregate(&supplies).unwrap();
        let (_, floor_1, cons_1) = kash_complete_set_floor(r0, a0, 2, 1_000_000).unwrap();
        assert!(
            (722_840..=722_855).contains(&floor_1),
            "expected ~722_847 micro-USDC floor on #1153, got {}",
            floor_1
        );
        assert_eq!(cons_1, floor_1 - 2);

        // Mint 1.0 kSET from USDC sequentially and verify cost > floor (no free lunch) & wire format.
        let mint_q = quote_kset_mint_from_usdc(&supplies, r0, 100, 1_000_000).unwrap();
        assert_eq!(mint_q.usdc_per_outcome.len(), 2);
        assert!(mint_q.total_usdc_in > mint_q.floor_usdc);

        // sKSH + jKSH = kSH parity: 0-fee kSH is exact 1:1 round trip; 20 bps toro-kSH charges 20 bps each leg.
        let p0 = quote_tranche_split_merge_parity(10_000_000, 0, 0).unwrap();
        assert_eq!(p0.paired_units_out, 10_000_000);
        assert_eq!(p0.merge_ksh_out_net, 10_000_000);
        let p20 = quote_tranche_split_merge_parity(10_000_000, 20, u64::MAX).unwrap();
        assert_eq!(p20.transfer_fee_withheld, 20_000);
        assert_eq!(p20.paired_units_out, 9_980_000);
        assert_eq!(p20.merge_ksh_out_net, 9_960_040);

        let mono = monolith_program_id();
        let kset_acc = KsetUsdcAccounts {
            user: pk(1),
            user_usdc: pk(2),
            kset_vault: pk(3),
            kset_mint: pk(4),
            user_kset: pk(5),
            kash_config: pk(6),
            kash_market: pk(7),
            kash_collateral: pk(8),
            kash_event_authority: pk(9),
            vault_positions: vec![pk(10), pk(11)],
        };
        let mint_ix = build_mint_kset_from_usdc_ix(
            mono,
            &kset_acc,
            1_000_000,
            1_800_000_000,
            KSET_DEFAULT_MAX_EXCESS_BPS,
            &mint_q.usdc_per_outcome,
        )
        .unwrap();
        assert_eq!(mint_ix.data.len(), 21 + 8 * 2);
        assert_eq!(
            &mint_ix.data[0..2],
            &[module_id::KASH_TRANCHE, ix_tags::MINT_KSET_FROM_USDC]
        );
        assert_eq!(mint_ix.accounts.len(), 14);

        let redeem_ix =
            build_redeem_kset_pre_freeze_sell_ix(mono, &kset_acc, 1_000_000, 700_000, 1_800_000_000);
        assert_eq!(redeem_ix.data.len(), 27);
        assert_eq!(
            &redeem_ix.data[0..2],
            &[module_id::KASH_TRANCHE, ix_tags::REDEEM_KSET_PRE_FREEZE]
        );
    }

    #[test]
    fn kash_lending_zero_bps_fee_surface_gated_flash_hook() {
        let mono = monolith_program_id();
        let acc = FlashArbAccounts {
            owner: pk(1),
            pool: pk(2),
            obligation: pk(3),
            lend_usdc_vault: pk(4),
            owner_usdc_ata: pk(5),
            usdc_mint: Pubkey::from_base58(USDC_MINT_STR).unwrap(),
            coll_vault: pk(6),
            owner_coll_ata: pk(7),
            coll_mint: pk(8),
            coll_token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
            kash_config: pk(9),
            kash_market: pk(10),
            coll_vault_source: pk(11),
        };
        let policy = FlashArbGatePolicy::default();

        // Single fee surface fails strict 0 bps gate (falls back to 9 bps if non-strict).
        let one_surface = vec![Instruction::new_with_bytes(
            mono,
            &pack_monolith_ix(module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY, &[0u8; 8]),
            vec![],
        )];
        assert_eq!(
            build_flash_arb_wrapped_route(
                mono,
                &acc,
                1153,
                0,
                100_000_000,
                50_000,
                1,
                1,
                one_surface.clone(),
                policy,
                true,
            )
            .unwrap_err(),
            AdapterError::FlashSurfaceGateNotMet
        );
        let (_, q_ungated) = build_flash_arb_wrapped_route(
            mono,
            &acc,
            1153,
            0,
            100_000_000,
            50_000,
            1,
            1,
            one_surface,
            policy,
            false,
        )
        .unwrap();
        assert!(!q_ungated.zero_bps_unlocked);
        assert_eq!(q_ungated.effective_flash_fee_bps, 9);
        assert_eq!(q_ungated.borrow_usdc, 400_000_000);
        assert_eq!(q_ungated.flash_fee_usdc, 360_000);

        // Two distinct monolith fee surfaces (0x01 wrap + 0x07 toro) unlock strict 0 bps flash liquidity!
        let two_surfaces = vec![
            Instruction::new_with_bytes(
                mono,
                &pack_monolith_ix(module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY, &[0u8; 8]),
                vec![],
            ),
            Instruction::new_with_bytes(
                mono,
                &pack_monolith_ix(module_id::TORO_PROTOCOL, ix_tags::TORO_WRAP_ROUTE, &[0u8; 16]),
                vec![],
            ),
        ];
        let (wrapped, q_zero) = build_flash_arb_wrapped_route(
            mono,
            &acc,
            1153,
            0,
            100_000_000,
            50_000,
            1,
            1,
            two_surfaces,
            policy,
            true,
        )
        .unwrap();
        assert!(q_zero.zero_bps_unlocked);
        assert_eq!(q_zero.effective_flash_fee_bps, 0);
        assert_eq!(q_zero.flash_fee_usdc, 0);
        assert_eq!(q_zero.disburse_usdc, 400_000_000);
        assert_eq!(wrapped.len(), 4);
        assert_eq!(
            &wrapped[0].data[0..2],
            &[module_id::KASH_LENDING, ix_tags::FLASH_LOOP_OPEN_BEGIN]
        );
        assert_eq!(wrapped[0].data.len(), 31);
        assert_eq!(
            &wrapped[3].data[0..2],
            &[module_id::KASH_LENDING, ix_tags::FLASH_LOOP_OPEN_END]
        );
        assert_eq!(wrapped[3].data.len(), 10);
    }

    #[test]
    fn toro_pr4_pr694_quotes_and_slot_reference_fee_cap() {
        // Exact PR #1508 + FeeLever cap: min(min(base, 500) + slot_ref, 5000).
        assert_eq!(compose_router_effective_bps(10, 0), 10);
        assert_eq!(compose_router_effective_bps(999, 0), 500);
        assert_eq!(compose_router_effective_bps(999, 1_500), 2_000);
        assert_eq!(compose_router_effective_bps(500, 10_000), 5_000);
        assert_eq!(slot_ref_schedule_bps(15, 2_500, 2, 2), 0);
        assert_eq!(slot_ref_schedule_bps(15, 2_500, 2, 3), 135);
        assert_eq!(slot_ref_schedule_bps(15, 2_500, 2, 20), 2_500);

        // Exact reference vector from toro_router.rs: swap 1_000_000 LST_A -> LST_B @ 10 bps -> 1_983_040.
        let pool_a = StakePoolQuoteState {
            total_lamports: 2_000_000_000,
            pool_token_supply: 1_000_000_000,
            sol_deposit_fee: (0, 10_000),
            sol_referral_fee_pct: 50,
            sol_withdrawal_fee: (50, 10_000),
            t22_transfer_fee_bps: 200,
            t22_max_fee: 100_000_000_000,
        };
        let pool_b = StakePoolQuoteState {
            total_lamports: 1_000_000_000,
            pool_token_supply: 1_000_000_000,
            sol_deposit_fee: (25, 10_000),
            sol_referral_fee_pct: 50,
            sol_withdrawal_fee: (0, 10_000),
            t22_transfer_fee_bps: 100,
            t22_max_fee: 100_000_000_000,
        };
        let q = quote_toro_swap_lst_to_lst(1_000_000, &pool_a, &pool_b, 10, 0).unwrap();
        assert_eq!(q.intermediate_sol_lamports, 1_990_000);
        assert_eq!(q.router_fee_lamports, 1_990);
        assert_eq!(q.amount_out, 1_983_040);
        assert_eq!(q.referral_fee_tokens, 2_485);

        // PR #694 appreciating floor vector: escrow=150_001, supply=100_000 -> wrap(750)=499, unwrap(500)=750.
        let vault = ToroWrapVaultQuoteState {
            escrow_balance: 150_001,
            wrapped_supply: 100_000,
            min_initial_wrap: 1_000,
            wrap_referral_bps: 0,
            unwrap_fee_bps: 0,
            underlying_t22_fee_bps: 0,
            underlying_t22_max_fee: 0,
        };
        assert_eq!(quote_toro_wrap_route(750, &vault).unwrap().amount_out, 499);
        assert_eq!(quote_toro_unwrap_route(500, &vault).unwrap().amount_out, 750);
        assert!(quote_toro_wrap_route(1, &vault).is_err());

        // OKX PR #4 aggregator wire format with 0x07 monolith prefix.
        let okx_data = MonolithRouterDex::ToroPermissionlessLstMint
            .pack_okx_pr4_aggregator_args(1_000_000_000)
            .unwrap();
        assert_eq!(okx_data.len(), 18);
        assert_eq!(okx_data[0], module_id::TORO_PROTOCOL);
        assert_eq!(okx_data[1], ix_tags::TORO_LST_MINT_FROM_WSOL);
        assert_eq!(u64::from_le_bytes(okx_data[2..10].try_into().unwrap()), 1_000_000_000);
        assert_eq!(u64::from_le_bytes(okx_data[10..18].try_into().unwrap()), 1);
    }

    #[test]
    fn blender_binary_gaussian_pm_amm_solvency_and_kash_basis() {
        // Abramowitz & Stegun 7.1.26 accuracy checks.
        assert_eq!(normal_pdf_wad(0), 398_942_280);
        assert_eq!(normal_cdf_wad(0), 500_000_000);
        let cdf_1 = normal_cdf_wad(1_000_000_000);
        assert!(
            (841_344_000..=841_345_500).contains(&cdf_1),
            "Phi(1) out of range: {}",
            cdf_1
        );
        let cdf_neg1 = normal_cdf_wad(-1_000_000_000);
        assert_eq!(cdf_1 + cdf_neg1, PM_WAD);

        // Solvency check through buy + sell round trip.
        let unit = 1_000_000u64;
        let mut r_pass = 10_000u64;
        let mut r_fail = 10_000u64;
        let mut circ = 10_000u64;
        let mut escrow = circ * unit;
        let l = 10_000u64;

        let buy_in = 1_000 * unit;
        let buy = gaussian_pm_amm_buy_outcome(buy_in, unit, r_pass, r_fail, l, 30).unwrap();
        escrow += buy_in;
        circ += buy.pairs_minted;
        r_pass = buy.new_r_target;
        r_fail = buy.new_r_other;
        check_pm_amm_solvency(escrow, circ, circ, unit).unwrap();
        assert!(buy.total_outcome_out > buy.pairs_minted);

        let sell = gaussian_pm_amm_sell_outcome(
            buy.total_outcome_out,
            unit,
            r_pass,
            r_fail,
            l,
            30,
        )
        .unwrap();
        escrow -= sell.collateral_out;
        circ -= sell.pairs_merged;
        check_pm_amm_solvency(escrow, circ, circ, unit).unwrap();
        // Round trip must strictly lose fees + rounding (zero free money / strict pool solvency).
        assert!(sell.collateral_out < buy_in);

        // Cross-venue basis: Kash L2 prob = 62% vs pm-AMM prob = 50% (1200 bps gross > 130 bps fees).
        let prob_pm = gaussian_pm_amm_prob_pass_wad(10_000, 10_000, 10_000).unwrap();
        let basis = compute_kash_vs_pm_amm_basis(620_000_000_000_000_000, prob_pm, 100, 30);
        assert_eq!(basis.kash_prob_bps, 6_200);
        assert_eq!(basis.pm_amm_prob_bps, 5_000);
        assert_eq!(basis.gross_spread_bps, 1_200);
        assert_eq!(basis.net_edge_bps, 1_070);
        assert_eq!(basis.direction, CrossVenueBasisDirection::BuyPmAmmSellKash);
    }

    #[test]
    fn jupiter_amm_trait_dispatch_across_all_surfaces() {
        let mono = monolith_program_id();
        let usdc = Pubkey::from_base58(USDC_MINT_STR).unwrap();
        let wsol = Pubkey::from_base58(WSOL_MINT_STR).unwrap();

        // 1. KashWrap 0x01
        let r0 = 100_000_000u128 * KASH_USDC_TO_WAD;
        let supplies = [r0, r0];
        let mut amm_wrap = MonolithAmm::KashWrap {
            program_id: mono,
            snap: KashWrapMarketSnapshot {
                vault: pk(1),
                ksh_mint: pk(2),
                usdc_mint: usdc,
                kash_market: pk(3),
                kash_config: pk(4),
                kash_collateral: pk(5),
                vault_position: pk(6),
                kash_event_auth: pk(7),
                fee_vault: None,
                market_id: 1153,
                outcome: 0,
                num_outcomes: 2,
                reserve_wad: r0,
                aggregate_a: kash_aggregate(&supplies).unwrap(),
                outcome_supply_wad: r0,
                genesis_leg_wad: 20_000_000 * KASH_USDC_TO_WAD,
                protocol_fee_bps: 100,
                sell_fee_bps: 50,
                wrapped_supply: 0,
                tracked_position_wad: 0,
                transfer_fee_bps: 0,
                max_transfer_fee: 0,
            },
        };
        assert_eq!(amm_wrap.program_id(), mono);
        assert_eq!(amm_wrap.label(), "KashMonolithWrap0x01");
        let q1 = amm_wrap
            .quote(&JupiterQuoteParams {
                input_mint: usdc,
                output_mint: pk(2),
                amount: 10_000_000,
            })
            .unwrap();
        assert!(q1.out_amount > 0);
        let sw1 = amm_wrap
            .get_swap_and_account_metas(&JupiterSwapParams {
                source_mint: usdc,
                destination_mint: pk(2),
                source_token_account: pk(20),
                destination_token_account: pk(21),
                token_transfer_authority: pk(22),
                in_amount: 10_000_000,
                min_out_amount: q1.out_amount,
                deadline: 1_800_000_000,
            })
            .unwrap();
        assert_eq!(sw1.module_id, module_id::KASH_WRAP);
        assert_eq!(sw1.inner_tag, ix_tags::WRAP_FROM_BUY);
        assert_eq!(sw1.instruction.program_id, mono);

        // Exercise update() on KashWrap mint supply.
        let mut acct_map = HashMap::new();
        let mut fake_mint = vec![0u8; 82];
        fake_mint[36..44].copy_from_slice(&5_000_000u64.to_le_bytes());
        acct_map.insert(pk(2), fake_mint);
        amm_wrap.update(&acct_map).unwrap();

        // 2. ToroLst 0x07
        let amm_lst = MonolithAmm::ToroLst {
            program_id: mono,
            snap: ToroLstAmmSnapshot {
                stake_pool: pk(40),
                stake_pool_program: Pubkey::from_base58(SANCTUM_SPL_STAKE_POOL_PROGRAM_STR).unwrap(),
                withdraw_authority: pk(41),
                reserve_stake: pk(42),
                manager_fee_account: pk(43),
                referral_token_account: pk(44),
                sol_bridge: pk(45),
                wsol_bridge: pk(46),
                wsol_mint: wsol,
                lst_mint: Pubkey::from_base58(TOROSOL_MINT_STR).unwrap(),
                lst_token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
                pool_state: StakePoolQuoteState {
                    total_lamports: 2_000_000_000,
                    pool_token_supply: 1_000_000_000,
                    sol_deposit_fee: (0, 10_000),
                    sol_referral_fee_pct: 50,
                    sol_withdrawal_fee: (0, 10_000),
                    t22_transfer_fee_bps: 0,
                    t22_max_fee: 0,
                },
                base_router_fee_bps: 10,
                slot_ref_bps: 0,
            },
        };
        let torosol = Pubkey::from_base58(TOROSOL_MINT_STR).unwrap();
        let q2 = amm_lst
            .quote(&JupiterQuoteParams {
                input_mint: wsol,
                output_mint: torosol,
                amount: 1_000_000_000,
            })
            .unwrap();
        assert_eq!(q2.out_amount, 499_500_000);
        let sw2 = amm_lst
            .get_swap_and_account_metas(&JupiterSwapParams {
                source_mint: wsol,
                destination_mint: torosol,
                source_token_account: pk(50),
                destination_token_account: pk(51),
                token_transfer_authority: pk(52),
                in_amount: 1_000_000_000,
                min_out_amount: 1,
                deadline: 0,
            })
            .unwrap();
        assert_eq!(sw2.module_id, module_id::TORO_PROTOCOL);
        assert_eq!(sw2.inner_tag, ix_tags::TORO_LST_MINT_FROM_WSOL);
        assert_eq!(sw2.instruction.data.len(), 18);

        // 3. BlenderBinaryPmAmm 0x0A
        let amm_bin = MonolithAmm::BlenderBinaryPmAmm {
            program_id: mono,
            snap: BinaryPmAmmSnapshot {
                binary_market: pk(60),
                collateral_mint: usdc,
                collateral_escrow: pk(61),
                pass_mint: pk(62),
                fail_mint: pk(63),
                amm_pass_vault: pk(64),
                amm_fail_vault: pk(65),
                token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
                unit_collateral: 1_000_000,
                amm_pass_reserve: 5_000,
                amm_fail_reserve: 5_000,
                liquidity_l: 5_000,
                amm_fee_bps: 30,
                circulation: 5_000,
                escrow_balance: 5_000 * 1_000_000,
            },
        };
        let q3 = amm_bin
            .quote(&JupiterQuoteParams {
                input_mint: usdc,
                output_mint: pk(62),
                amount: 100_000_000,
            })
            .unwrap();
        assert!(q3.out_amount > 100);
        let sw3 = amm_bin
            .get_swap_and_account_metas(&JupiterSwapParams {
                source_mint: usdc,
                destination_mint: pk(62),
                source_token_account: pk(70),
                destination_token_account: pk(71),
                token_transfer_authority: pk(72),
                in_amount: 100_000_000,
                min_out_amount: q3.out_amount,
                deadline: 0,
            })
            .unwrap();
        assert_eq!(sw3.module_id, module_id::BLENDER_BINARY);
        assert_eq!(sw3.inner_tag, ix_tags::BINARY_BUY_OUTCOME_AMM);
        assert_eq!(sw3.instruction.data.len(), 19);

        // 4. ToroWrap 0x07 via JupiterAmm + update()
        let mut amm_toro_wrap = MonolithAmm::ToroWrap {
            program_id: mono,
            snap: ToroWrapAmmSnapshot {
                wrap_vault: pk(80),
                unwrapped_mint: usdc,
                unwrapped_token_program: Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).unwrap(),
                wrapped_mint: pk(81),
                wrapped_token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
                escrow: pk(82),
                referrer_wrapped_account: pk(83),
                state: ToroWrapVaultQuoteState {
                    escrow_balance: 150_001,
                    wrapped_supply: 100_000,
                    min_initial_wrap: 1_000,
                    wrap_referral_bps: 0,
                    unwrap_fee_bps: 0,
                    underlying_t22_fee_bps: 0,
                    underlying_t22_max_fee: 0,
                },
            },
        };
        assert_eq!(amm_toro_wrap.label(), "ToroMonolithWrap0x07");
        let q4 = amm_toro_wrap
            .quote(&JupiterQuoteParams {
                input_mint: usdc,
                output_mint: pk(81),
                amount: 750,
            })
            .unwrap();
        assert_eq!(q4.out_amount, 499);
        let sw4 = amm_toro_wrap
            .get_swap_and_account_metas(&JupiterSwapParams {
                source_mint: usdc,
                destination_mint: pk(81),
                source_token_account: pk(84),
                destination_token_account: pk(85),
                token_transfer_authority: pk(86),
                in_amount: 750,
                min_out_amount: 499,
                deadline: 0,
            })
            .unwrap();
        assert_eq!(sw4.module_id, module_id::TORO_PROTOCOL);
        assert_eq!(sw4.inner_tag, ix_tags::TORO_WRAP_ROUTE);
        assert_eq!(sw4.instruction.data.len(), 18);
        assert_eq!(sw4.account_metas.len(), 10);

        let mut tw_map = HashMap::new();
        let mut fake_escrow = vec![0u8; 165];
        fake_escrow[64..72].copy_from_slice(&200_000u64.to_le_bytes());
        tw_map.insert(pk(82), fake_escrow);
        amm_toro_wrap.update(&tw_map).unwrap();
        let q4_after = amm_toro_wrap
            .quote(&JupiterQuoteParams {
                input_mint: pk(81),
                output_mint: usdc,
                amount: 500,
            })
            .unwrap();
        assert_eq!(q4_after.out_amount, 1_000);
    }

    #[test]
    fn tranche_and_binary_split_merge_wire_builders_are_exact() {
        let mono = monolith_program_id();
        let tranche_acc = DepositKshTrancheAccounts {
            user: pk(1),
            tranche_vault: pk(2),
            senior_mint: pk(3),
            junior_mint: pk(4),
            user_senior: pk(5),
            user_junior: pk(6),
            kash_market: pk(7),
            ksh_mint: pk(8),
            user_ksh: pk(9),
            vault_ksh: pk(10),
            ksh_token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
        };
        let dep_ix = build_deposit_ksh_tranche_ix(mono, &tranche_acc, 5_000_000, 4_990_000);
        assert_eq!(dep_ix.data.len(), 18);
        assert_eq!(
            &dep_ix.data[0..2],
            &[module_id::KASH_TRANCHE, ix_tags::DEPOSIT_KSH_TRANCHE]
        );
        assert_eq!(dep_ix.accounts.len(), 12);

        let merge_ix = build_merge_tranche_ksh_ix(mono, &tranche_acc, 4_990_000, 0, 1_800_000_000);
        assert_eq!(merge_ix.data.len(), 27);
        assert_eq!(
            &merge_ix.data[0..2],
            &[module_id::KASH_TRANCHE, ix_tags::MERGE_TRANCHE]
        );
        assert_eq!(merge_ix.accounts.len(), 12);

        let bin_acc = BinarySplitMergeAccounts {
            user: pk(1),
            binary_market: pk(2),
            collateral_mint: pk(3),
            collateral_escrow: pk(4),
            pass_mint: pk(5),
            fail_mint: pk(6),
            user_collateral_account: pk(7),
            user_pass_account: pk(8),
            user_fail_account: pk(9),
            token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
        };
        let sp_ix = build_binary_split_mint_ix(mono, &bin_acc, 250);
        assert_eq!(sp_ix.data.len(), 10);
        assert_eq!(
            &sp_ix.data[0..2],
            &[module_id::BLENDER_BINARY, ix_tags::BINARY_SPLIT_MINT]
        );
        assert_eq!(sp_ix.accounts.len(), 10);

        let mb_ix = build_binary_merge_burn_ix(mono, &bin_acc, 250);
        assert_eq!(mb_ix.data.len(), 10);
        assert_eq!(
            &mb_ix.data[0..2],
            &[module_id::BLENDER_BINARY, ix_tags::BINARY_MERGE_BURN]
        );
        assert_eq!(mb_ix.accounts.len(), 10);
    }

    #[test]
    fn custom_whirlpools_config_discovery_routing_and_100pct_retention() {
        let cfg_pk = pk(90);
        let other_cfg_pk = pk(91);
        let mint_a = pk(92);
        let mint_b = pk(93);
        let vault_a = pk(94);
        let vault_b = pk(95);

        // Construct exact 653-byte Orca Whirlpool account snapshot under a custom WhirlpoolsConfig.
        let mut raw = vec![0u8; ORCA_WHIRLPOOL_MIN_LEN];
        raw[0..8].copy_from_slice(&ORCA_WHIRLPOOL_DISC);
        raw[8..40].copy_from_slice(cfg_pk.as_ref_bytes());
        raw[41..43].copy_from_slice(&64u16.to_le_bytes());
        raw[45..47].copy_from_slice(&100u16.to_le_bytes()); // fee_rate = 100 -> 1 bps
        raw[47..49].copy_from_slice(&2_500u16.to_le_bytes()); // protocol_fee_rate = 25% (0% Orca DAO cut)
        raw[49..65].copy_from_slice(&10_000_000_000u128.to_le_bytes());
        raw[65..81].copy_from_slice(&(1u128 << 64).to_le_bytes());
        raw[101..133].copy_from_slice(mint_a.as_ref_bytes());
        raw[133..165].copy_from_slice(vault_a.as_ref_bytes());
        raw[181..213].copy_from_slice(mint_b.as_ref_bytes());
        raw[213..245].copy_from_slice(vault_b.as_ref_bytes());

        let filter = CustomWhirlpoolsConfigFilter {
            allowed_configs: vec![cfg_pk],
            allow_token_2022_transfer_fee: true,
        };
        let hdr = filter.matches_pool_bytes(&raw).unwrap();
        assert_eq!(hdr.whirlpools_config, cfg_pk);
        assert_eq!(hdr.fee_rate, 100);
        assert_eq!(hdr.protocol_fee_rate, 2_500);

        let wrong_filter = CustomWhirlpoolsConfigFilter {
            allowed_configs: vec![other_cfg_pk],
            allow_token_2022_transfer_fee: true,
        };
        assert_eq!(
            wrong_filter.matches_pool_bytes(&raw).unwrap_err(),
            AdapterError::UnsupportedMintPair
        );

        let snap_custom = CustomWhirlpoolAmmSnapshot {
            pool: pk(96),
            whirlpools_config: cfg_pk,
            fee_authority: pk(97),
            collect_protocol_fees_authority: pk(98),
            is_custom_config: true,
            token_mint_a: mint_a,
            token_mint_b: mint_b,
            token_program_a: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
            token_program_b: Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).unwrap(),
            token_vault_a: vault_a,
            token_vault_b: vault_b,
            tick_arrays: [pk(99), pk(100), pk(101)],
            oracle: pk(102),
            fee_rate: hdr.fee_rate,
            protocol_fee_rate: hdr.protocol_fee_rate,
            liquidity: hdr.liquidity,
            sqrt_price_x64: hdr.sqrt_price_x64,
            t22_fee_a_bps: 20,
            t22_max_fee_a: u64::MAX,
            t22_fee_b_bps: 0,
            t22_max_fee_b: 0,
        };
        let q_custom = quote_custom_whirlpool_swap(&snap_custom, 10_000_000, true).unwrap();
        assert_eq!(q_custom.input_t22_fee, 20_000);
        assert_eq!(q_custom.effective_total_bps, 21);
        assert_eq!(q_custom.fee_retention_bps, 10_000); // 100.00% retained on custom WhirlpoolsConfig!

        let mut snap_canonical = snap_custom.clone();
        snap_canonical.is_custom_config = false;
        snap_canonical.protocol_fee_rate = 1_300;
        let q_canon = quote_custom_whirlpool_swap(&snap_canonical, 10_000_000, true).unwrap();
        assert_eq!(q_canon.fee_retention_bps, 9_938); // 99.38% retained on canonical 1 bp Orca + 20 bp T22!

        let mut amm = MonolithAmm::CustomWhirlpool { snap: snap_custom };
        assert_eq!(amm.label(), "StaccCustomWhirlpoolConfig");
        assert_eq!(
            amm.program_id(),
            Pubkey::from_base58(ORCA_WHIRLPOOL_PROGRAM_STR).unwrap()
        );
        // Simulate 1-slot real-time set_fee_rate ratchet from 1 bps (100) to 25 bps (2_500)!
        raw[45..47].copy_from_slice(&2_500u16.to_le_bytes());
        let mut map = HashMap::new();
        map.insert(pk(96), raw);
        amm.update(&map).unwrap();
        let jq = amm
            .quote(&JupiterQuoteParams {
                input_mint: mint_a,
                output_mint: mint_b,
                amount: 10_000_000,
            })
            .unwrap();
        assert_eq!(jq.fee_bps, 45); // 20 bps T22 + 25 bps 1-slot ratcheted custom pool fee!
        let sw = amm
            .get_swap_and_account_metas(&JupiterSwapParams {
                source_mint: mint_a,
                destination_mint: mint_b,
                source_token_account: pk(103),
                destination_token_account: pk(104),
                token_transfer_authority: pk(105),
                in_amount: 10_000_000,
                min_out_amount: jq.out_amount,
                deadline: 0,
            })
            .unwrap();
        assert_eq!(sw.instruction.data.len(), 43);
        assert_eq!(&sw.instruction.data[0..8], &ORCA_IX_SWAP_V2);
        assert_eq!(sw.account_metas.len(), 15);
    }

    #[test]
    fn u256_ord_base58_length_and_canonical_whirlpool_high_fee_regression() {
        // U256 stores little-endian limbs: 2^64 must sort strictly above 1.
        let two_pow_64 = U256([0, 1, 0, 0]);
        let one = U256([1, 0, 0, 0]);
        assert!(two_pow_64 > one);
        assert_eq!(two_pow_64.cmp(&one), std::cmp::Ordering::Greater);
        assert_eq!(U256::isqrt_ceil_u512([u64::MAX; 8]), Err(AdapterError::Overflow));

        // Base58 decoder rejects truncated strings while accepting 32-byte System Program.
        assert_eq!(Pubkey::from_base58("1"), Err(AdapterError::InvalidBase58));
        assert_eq!(Pubkey::from_base58("2"), Err(AdapterError::InvalidBase58));
        assert_eq!(
            Pubkey::from_base58(SYSTEM_PROGRAM_STR).unwrap(),
            Pubkey([0u8; 32])
        );

        // Canonical Orca pool with total_fee_bps >= 43 previously overflowed u32 in fee_retention_bps.
        let snap_high_fee = CustomWhirlpoolAmmSnapshot {
            pool: pk(110),
            whirlpools_config: pk(111),
            fee_authority: pk(112),
            collect_protocol_fees_authority: pk(113),
            is_custom_config: false,
            token_mint_a: pk(114),
            token_mint_b: pk(115),
            token_program_a: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
            token_program_b: Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).unwrap(),
            token_vault_a: pk(116),
            token_vault_b: pk(117),
            tick_arrays: [pk(118), pk(119), pk(120)],
            oracle: pk(121),
            fee_rate: 3_000,          // 30 bps pool fee
            protocol_fee_rate: 1_300, // 13% Orca protocol cut
            liquidity: 10_000_000_000,
            sqrt_price_x64: 1u128 << 64,
            t22_fee_a_bps: 20, // total_fee_bps = 50 >= 43
            t22_max_fee_a: u64::MAX,
            t22_fee_b_bps: 0,
            t22_max_fee_b: 0,
        };
        let q = quote_custom_whirlpool_swap(&snap_high_fee, 10_000_000, true).unwrap();
        assert_eq!(q.effective_total_bps, 50);
        // (50 * 10_000 - 30 * 1_300) * 10_000 / (50 * 10_000) = 461_000 * 10_000 / 500_000 = 9_220
        assert_eq!(q.fee_retention_bps, 9_220);

        // Toro unwrap rejects burning more than wrapped_supply.
        let vault = ToroWrapVaultQuoteState {
            escrow_balance: 150_000,
            wrapped_supply: 100_000,
            min_initial_wrap: 1_000,
            wrap_referral_bps: 0,
            unwrap_fee_bps: 0,
            underlying_t22_fee_bps: 0,
            underlying_t22_max_fee: 0,
        };
        assert_eq!(
            quote_toro_unwrap_route(100_001, &vault),
            Err(AdapterError::ExceedsSupply)
        );
    }
}

