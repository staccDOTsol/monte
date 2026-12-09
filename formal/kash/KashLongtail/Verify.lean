import KashLongtail

/-!
# Axiom Audit for `KashLongtail`

Runs `#print axioms` on EVERY public theorem across all 9 `KashLongtail` modules:
1. `KashLongtail.KSetLeverage` (21 theorems)
2. `KashLongtail.FreezeCliffLending` (12 theorems)
3. `KashLongtail.Tranches` (19 theorems)
4. `KashLongtail.PerpShield` (18 theorems)
5. `KashLongtail.CascadeBand` (12 theorems)
6. `KashLongtail.LongtailW` (29 theorems)
7. `KashLongtail.LongtailExtensions` (10 theorems)
8. `KashLongtail.ExtensionsV2` (16 theorems, `E1..E11` from `research/longtail/LEAN_THEOREM_SPECS.md`)
9. `KashLongtail.Vectors` (12 theorems)

Total: 149 audited public theorems. Every theorem MUST depend ONLY on Lean's
standard axioms `[propext, Classical.choice, Quot.sound]` (or a subset / none),
with zero `sorryAx`, zero `Lean.ofReduceBool`, and zero custom axioms.
-/

-- 1. KashLongtail.KSetLeverage (21)
#print axioms KashLongtail.KSetLeverage.A_pos
#print axioms KashLongtail.KSetLeverage.norm_pos
#print axioms KashLongtail.KSetLeverage.lambda_pos
#print axioms KashLongtail.KSetLeverage.uniform_A_mul_n
#print axioms KashLongtail.KSetLeverage.sum_sq_lt_iff_exists_other
#print axioms KashLongtail.KSetLeverage.sum_sq_lt_sq_sum
#print axioms KashLongtail.KSetLeverage.completeSet_resolved_gt_floor
#print axioms KashLongtail.KSetLeverage.completeSet_multiWinner_ge_floor
#print axioms KashLongtail.KSetLeverage.completeSet_cancelled_gt_floor
#print axioms KashLongtail.KSetLeverage.afterBuy_valid_and_lambda_eq
#print axioms KashLongtail.KSetLeverage.afterSell_valid_and_lambda_ge
#print axioms KashLongtail.KSetLeverage.reachable_valid_and_lambda_ge
#print axioms KashLongtail.KSetLeverage.kset_leverage_unconditional_solvency
#print axioms KashLongtail.KSetLeverage.skewedBinaryMarket_valid
#print axioms KashLongtail.KSetLeverage.skewedBinaryMarket_A
#print axioms KashLongtail.KSetLeverage.skewedBinaryMarket_lambda
#print axioms KashLongtail.KSetLeverage.skewed_binary_closed_forms
#print axioms KashLongtail.KSetLeverage.skewed_underdog_cost_and_upside_bounds
#print axioms KashLongtail.KSetLeverage.skewed_underdog_asymptotic_limits
#print axioms KashLongtail.KSetLeverage.finite_kset_buy_cost_le_lambda_q
#print axioms KashLongtail.KSetLeverage.witness_kset_90pct_ltv_solvent

-- 2. KashLongtail.FreezeCliffLending (12)
#print axioms KashLongtail.FreezeCliffLending.netSellMark_pos_and_lt_reserve
#print axioms KashLongtail.FreezeCliffLending.netSellMark_eq_factored_release
#print axioms KashLongtail.FreezeCliffLending.FreezeCliffSchedule.exit_window_pos
#print axioms KashLongtail.FreezeCliffLending.FreezeCliffSchedule.maxLtv_le_start
#print axioms KashLongtail.FreezeCliffLending.FreezeCliffSchedule.maxLtv_zero_after_tLiq
#print axioms KashLongtail.FreezeCliffLending.FreezeCliffSchedule.maxLtv_bounds
#print axioms KashLongtail.FreezeCliffLending.FreezeCliffSchedule.maxLtv_strictAntiOn_ramp
#print axioms KashLongtail.FreezeCliffLending.FreezeCliffSchedule.positive_debt_triggers_liquidation_before_freeze
#print axioms KashLongtail.FreezeCliffLending.FreezeCliffSchedule.freeze_cliff_jump_bad_debt_bound
#print axioms KashLongtail.FreezeCliffLending.FreezeCliffSchedule.single_leg_pre_freeze_exit_and_jump_solvency
#print axioms KashLongtail.FreezeCliffLending.FreezeCliffSchedule.freeze_cliff_keeper_bonus_bad_debt_bound
#print axioms KashLongtail.FreezeCliffLending.FreezeCliffSchedule.witness_freeze_cliff_solvency

-- 3. KashLongtail.Tranches (19)
#print axioms KashLongtail.Tranches.tranche_conservation
#print axioms KashLongtail.Tranches.senior_le_cap_and_total
#print axioms KashLongtail.Tranches.junior_nonneg_and_le_total
#print axioms KashLongtail.Tranches.settlementTotalRedeemed_nonneg
#print axioms KashLongtail.Tranches.tranche_zero_liquidation_solvency
#print axioms KashLongtail.Tranches.tranche_solvency_le_market_reserve
#print axioms KashLongtail.Tranches.junior_convex_in_total
#print axioms KashLongtail.Tranches.realMarket_R_eq_reserveOfOpposing
#print axioms KashLongtail.Tranches.reserveOfOpposing_strictMonoOn
#print axioms KashLongtail.Tranches.reserveOfOpposing_strictConvexOn
#print axioms KashLongtail.Tranches.convex_itmOpposingRegion
#print axioms KashLongtail.Tranches.junior_strictly_convex_opposing_inflow
#print axioms KashLongtail.Tranches.junior_strict_mono_lambda
#print axioms KashLongtail.Tranches.nat_pool_conservation
#print axioms KashLongtail.Tranches.nat_proRata_sum_le_pool
#print axioms KashLongtail.Tranches.nat_tranche_waterfall_solvency
#print axioms KashLongtail.Tranches.witnessMarket_valid
#print axioms KashLongtail.Tranches.witness_real_tranche_solvency_and_elasticity
#print axioms KashLongtail.Tranches.witness_nat_tranche_dust_safe

-- 4. KashLongtail.PerpShield (18)
#print axioms KashLongtail.PerpShield.capitalShare_mem_Icc
#print axioms KashLongtail.PerpShield.capitalShare_sum_eq_one
#print axioms KashLongtail.PerpShield.perp_bounded_pnl_conservation
#print axioms KashLongtail.PerpShield.min_reserve_delta_exact
#print axioms KashLongtail.PerpShield.realMarket_afterBuy_reserve_delta_exact
#print axioms KashLongtail.PerpShield.min_reserve_delta_linear_lower_bound
#print axioms KashLongtail.PerpShield.roundTripFeeFactor_gt_sum
#print axioms KashLongtail.PerpShield.roundTripFeeFactor_pos
#print axioms KashLongtail.PerpShield.attacker_round_trip_cost_lower_bound
#print axioms KashLongtail.PerpShield.twap_capped_edge_unprofitable
#print axioms KashLongtail.PerpShield.perp_clamp_binding_unprofitable
#print axioms KashLongtail.PerpShield.min_reserve_delta_down_exact
#print axioms KashLongtail.PerpShield.realMarket_afterBuy_opposing_reserve_delta_down
#print axioms KashLongtail.PerpShield.min_reserve_delta_down_linear_lower_bound
#print axioms KashLongtail.PerpShield.twap_downward_dump_unprofitable
#print axioms KashLongtail.PerpShield.realMarket_roundTrip_unwind_exact
#print axioms KashLongtail.PerpShield.thinGenesisMarket_valid
#print axioms KashLongtail.PerpShield.thin_pool_vs_deep_pool_witness

-- 5. KashLongtail.CascadeBand (12)
#print axioms KashLongtail.CascadeBand.kash_outer_band_gap_eq
#print axioms KashLongtail.CascadeBand.kash_outer_band_exact_values
#print axioms KashLongtail.CascadeBand.kash_roundTrip_lt_linear
#print axioms KashLongtail.CascadeBand.tax_choke_threshold_bridge
#print axioms KashLongtail.CascadeBand.singleShockNetPnL_pos_iff_bridge
#print axioms KashLongtail.CascadeBand.cascade_netPnL_pos_iff
#print axioms KashLongtail.CascadeBand.toro_ksh_feasible_fee_band
#print axioms KashLongtail.CascadeBand.toro_ksh_feasible_fee_band_nonempty_iff
#print axioms KashLongtail.CascadeBand.toro_ksh_choke_counterwitness
#print axioms KashLongtail.CascadeBand.toro_ksh_band_breach_counterwitness
#print axioms KashLongtail.CascadeBand.toro_ksh_support_choke_counterwitness
#print axioms KashLongtail.CascadeBand.toro_ksh_band_nonempty_witness

-- 6. KashLongtail.LongtailW (29)
#print axioms KashLongtail.LongtailW.A_pos
#print axioms KashLongtail.LongtailW.norm_pos
#print axioms KashLongtail.LongtailW.lambda_pos
#print axioms KashLongtail.LongtailW.sum_subset_s_pos
#print axioms KashLongtail.LongtailW.sum_sq_pos
#print axioms KashLongtail.LongtailW.uniform_A_mul_n
#print axioms KashLongtail.LongtailW.uniform_A_eq
#print axioms KashLongtail.LongtailW.capitalShare_lt_one
#print axioms KashLongtail.LongtailW.sq_sum_subset_le_card_mul_sum_sq
#print axioms KashLongtail.LongtailW.multiWinner_kset_floor_ge
#print axioms KashLongtail.LongtailW.multiWinner_kset_floor_strict
#print axioms KashLongtail.LongtailW.multiWinner_floor_ge_single_floor
#print axioms KashLongtail.LongtailW.multiWinner_payout_conservation
#print axioms KashLongtail.LongtailW.cancel_to_resolved_ratio_eq_capitalShare
#print axioms KashLongtail.LongtailW.cancelledRefund_eq_capitalShare_mul_resolvedPayout
#print axioms KashLongtail.LongtailW.single_winner_resolved_beats_cancel
#print axioms KashLongtail.LongtailW.cancel_vs_expected_resolved_crossover_iff
#print axioms KashLongtail.LongtailW.multiWinner_cancel_vs_resolved_crossover_iff
#print axioms KashLongtail.LongtailW.multiWinner_cancel_vs_resolved_crossover_uniform_iff
#print axioms KashLongtail.LongtailW.multiWinner_cancel_beats_resolved_witness
#print axioms KashLongtail.LongtailW.cancel_res_split_conservation
#print axioms KashLongtail.LongtailW.cancel_res_split_nonneg
#print axioms KashLongtail.LongtailW.leveredCarryNetProfit_pos_iff
#print axioms KashLongtail.LongtailW.post_freeze_carry_lower_bound
#print axioms KashLongtail.LongtailW.frozen_market_carry_lower_bound
#print axioms KashLongtail.LongtailW.dispute_insurance_solvency_and_conservation
#print axioms KashLongtail.LongtailW.insured_post_freeze_carry_lower_bound
#print axioms KashLongtail.LongtailW.post_freeze_carry_witness
#print axioms KashLongtail.LongtailW.dispute_insurance_witness

-- 7. KashLongtail.LongtailExtensions (10)
#print axioms KashLongtail.LongtailExtensions.pigeonhole_dropped_subset_floor
#print axioms KashLongtail.LongtailExtensions.witness_pigeonhole_dropped_subset
#print axioms KashLongtail.LongtailExtensions.genesisRealMarket_valid_uniform_lambda
#print axioms KashLongtail.LongtailExtensions.harvest_genesis_reachable_max_subsidy
#print axioms KashLongtail.LongtailExtensions.harvest_genesis_max_subsidy
#print axioms KashLongtail.LongtailExtensions.uiDisplayProb_eq_l1_and_capitalShare_eq_l2
#print axioms KashLongtail.LongtailExtensions.binary_l1_vs_l2_distortion
#print axioms KashLongtail.LongtailExtensions.witness_l1_vs_l2_15pct_gap
#print axioms KashLongtail.LongtailExtensions.binary_kset_cancel_beats_favorite_peak
#print axioms KashLongtail.LongtailExtensions.skewedBinaryMarket_distortion_and_cancel_ratio

-- 8. KashLongtail.ExtensionsV2 (16)
#print axioms KashLongtail.ExtensionsV2.split_sell_strictly_dominates_single
#print axioms KashLongtail.ExtensionsV2.multiWinner_cancel_div_resolved_le_peak
#print axioms KashLongtail.ExtensionsV2.completeSet_cancel_div_resolved_le_peak
#print axioms KashLongtail.ExtensionsV2.ctd_payout_per_dollar_ratio
#print axioms KashLongtail.ExtensionsV2.subset_buy_immediate_cancel_ge_reserveDelta
#print axioms KashLongtail.ExtensionsV2.parimutuel_marginal_replication
#print axioms KashLongtail.ExtensionsV2.finite_replication_convexity
#print axioms KashLongtail.ExtensionsV2.dilution_drift_and_conservation
#print axioms KashLongtail.ExtensionsV2.l2_vs_l1_covariance_identity
#print axioms KashLongtail.ExtensionsV2.tail_variance_underpricing
#print axioms KashLongtail.ExtensionsV2.binary_sqrt_pi_gt_ui_prob
#print axioms KashLongtail.ExtensionsV2.same_side_dilution_floor_and_accretion
#print axioms KashLongtail.ExtensionsV2.locked_cross_venue_basis_profit
#print axioms KashLongtail.ExtensionsV2.kset_equity_beats_direct_underdogs_iff
#print axioms KashLongtail.ExtensionsV2.antidilution_sell_beats_hold_iff
#print axioms KashLongtail.ExtensionsV2.resolved_dust_sweep_telescoping

-- 9. KashLongtail.Vectors (12)
#print axioms KashLongtail.Vectors.isqrt_eq_of_bounds
#print axioms KashLongtail.Vectors.ceilIsqrt_eq_of_perfect
#print axioms KashLongtail.Vectors.ceilIsqrt_eq_of_strict
#print axioms KashLongtail.Vectors.vec_genesis_2_min_seed
#print axioms KashLongtail.Vectors.vec_genesis_3_odd_weight
#print axioms KashLongtail.Vectors.vec_buy_step_0
#print axioms KashLongtail.Vectors.vec_lambda_drift_round_1
#print axioms KashLongtail.Vectors.vec_multi_winner_k2_k5
#print axioms KashLongtail.Vectors.vec_cancel_beats_multi_winner_01
#print axioms KashLongtail.Vectors.vec_tranches_conservation_and_dust
#print axioms KashLongtail.Vectors.vec_freeze_cliff_and_cascade_band
#print axioms KashLongtail.Vectors.vec_perp_manipulation_floor

