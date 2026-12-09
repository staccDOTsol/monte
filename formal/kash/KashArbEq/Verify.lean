import KashArbEq

/-!
# Axiom Audit for `KashArbEq` (70 Public Theorems)

Runs `#print axioms` on EVERY public theorem across all three `KashArbEq` modules:
1. `KashArbEq.DualEvEquilibrium` (21 theorems)
2. `KashArbEq.FlashAndBeacon` (22 theorems)
3. `KashArbEq.NxNInduction` (27 theorems)

Total: 70 audited public theorems. Every theorem MUST depend ONLY on Lean's
standard axioms `[propext, Classical.choice, Quot.sound]` (or a subset / none),
with zero `sorryAx`, zero `Lean.ofReduceBool`, and zero custom axioms.
-/

/-! ## 1. KashArbEq.DualEvEquilibrium (21 theorems) -/
#print axioms KashArbEq.DualEvEquilibrium.kashLiveOuterBand_eq
#print axioms KashArbEq.DualEvEquilibrium.arberTriNetProfit_eq_max_sub_sq
#print axioms KashArbEq.DualEvEquilibrium.arberTriNetProfit_le_max
#print axioms KashArbEq.DualEvEquilibrium.arber_tri_profit_pos_iff
#print axioms KashArbEq.DualEvEquilibrium.cappedEdgeNetPnL_pos_iff
#print axioms KashArbEq.DualEvEquilibrium.capped_edge_dual_ev_delta_iff
#print axioms KashArbEq.DualEvEquilibrium.capped_edge_cascade_dual_ev_fee_band
#print axioms KashArbEq.DualEvEquilibrium.capped_edge_shield_dual_ev
#print axioms KashArbEq.DualEvEquilibrium.witness_capped_edge_dual_ev_live
#print axioms KashArbEq.DualEvEquilibrium.witness_bait_unlocks_dead_arb
#print axioms KashArbEq.DualEvEquilibrium.witness_capped_edge_counterwitnesses
#print axioms KashArbEq.DualEvEquilibrium.witness_sim_dual_ev_parity
#print axioms KashArbEq.DualEvEquilibrium.sovereign_share_effectiveDepth_bridge
#print axioms KashArbEq.DualEvEquilibrium.sovereign_share_max_at_half_bridge
#print axioms KashArbEq.DualEvEquilibrium.sovereign_tenth_vs_half_bridge
#print axioms KashArbEq.DualEvEquilibrium.polTwoVenueArbProfit_max
#print axioms KashArbEq.DualEvEquilibrium.pol_optimal_allocation_dual_ev
#print axioms KashArbEq.DualEvEquilibrium.pol_oversaturation_strict_penalty
#print axioms KashArbEq.DualEvEquilibrium.witness_sovereign_pol_allocation
#print axioms KashArbEq.DualEvEquilibrium.custom_whirlpool_config_retention_dominance
#print axioms KashArbEq.DualEvEquilibrium.witness_whirlpool_fee_retention_and_steering

/-! ## 2. KashArbEq.FlashAndBeacon (22 theorems) -/
#print axioms KashArbEq.FlashAndBeacon.flashArbNetProfit_eq_max_sub_sq
#print axioms KashArbEq.FlashAndBeacon.flashArbNetProfit_le_max
#print axioms KashArbEq.FlashAndBeacon.flash_arb_profit_pos_iff
#print axioms KashArbEq.FlashAndBeacon.flash_arb_strict_monotone_in_gamma
#print axioms KashArbEq.FlashAndBeacon.zero_fee_flash_arb_dominance
#print axioms KashArbEq.FlashAndBeacon.zero_fee_flash_unlocks_dead_zone
#print axioms KashArbEq.FlashAndBeacon.witness_flash_arb_9bps_vs_0bps
#print axioms KashArbEq.FlashAndBeacon.txV1_strictly_smaller_than_v0
#print axioms KashArbEq.FlashAndBeacon.tx_v1_atomic_bundling_dominance
#print axioms KashArbEq.FlashAndBeacon.witness_tx_v1_4kb_workloads
#print axioms KashArbEq.FlashAndBeacon.beacon_unlocks_searcher_entry
#print axioms KashArbEq.FlashAndBeacon.creator_beacon_dominance_iff
#print axioms KashArbEq.FlashAndBeacon.creator_90bps_rebate_beacon_dominance
#print axioms KashArbEq.FlashAndBeacon.witness_creator_90bps_beacon_dominance
#print axioms KashArbEq.FlashAndBeacon.self_funding_keeper_bounty_iff
#print axioms KashArbEq.FlashAndBeacon.proportional_bounty_unconditional_solvency
#print axioms KashArbEq.FlashAndBeacon.harvest_and_burn_keeper_solvency
#print axioms KashArbEq.FlashAndBeacon.harvest_and_burn_wrapVault_nat_solvency
#print axioms KashArbEq.FlashAndBeacon.crank_liquidate_keeper_solvency
#print axioms KashArbEq.FlashAndBeacon.cancel_opt_bounty_solvency
#print axioms KashArbEq.FlashAndBeacon.carry_dutch_auction_keeper_solvency
#print axioms KashArbEq.FlashAndBeacon.witness_all_four_keepers_solvent

/-! ## 3. KashArbEq.NxNInduction (27 theorems) -/
#print axioms KashArbEq.NxNInduction.closed_system_zero_sum
#print axioms KashArbEq.NxNInduction.no_closed_loop_free_lunch
#print axioms KashArbEq.NxNInduction.unorderedPairs_card_exact
#print axioms KashArbEq.NxNInduction.directShockedEdges_card_exact
#print axioms KashArbEq.NxNInduction.indirectTriangles_card_exact
#print axioms KashArbEq.NxNInduction.totalShockK_singleShock
#print axioms KashArbEq.NxNInduction.exogenous_shock_nxn_amplification
#print axioms KashArbEq.NxNInduction.fixedCapitalYield_strictMono_and_tendsto
#print axioms KashArbEq.NxNInduction.floor_ratchet_exact_gain
#print axioms KashArbEq.NxNInduction.edge_arb_profit_pos_iff
#print axioms KashArbEq.NxNInduction.burn_ratchet_induces_strict_arb_wave
#print axioms KashArbEq.NxNInduction.burn_ratchet_geometric_wave_hasSum
#print axioms KashArbEq.NxNInduction.clmm_kappa_bridge_and_mono
#print axioms KashArbEq.NxNInduction.clmm_tight_range_micro_capital_induction
#print axioms KashArbEq.NxNInduction.hub_mesh_edge_expansion
#print axioms KashArbEq.NxNInduction.companion_hub_mesh_injection_and_boundary_conservation
#print axioms KashArbEq.NxNInduction.kash_l2_coupled_oscillator_fanout
#print axioms KashArbEq.NxNInduction.primary_sandwich_impossible_above_pi_ceiling
#print axioms KashArbEq.NxNInduction.opposing_flow_kset_floor_immune
#print axioms KashArbEq.NxNInduction.zero_cost_ratio_vol_spread_dominance
#print axioms KashArbEq.NxNInduction.perp_gamma_scalp_dominates_primary
#print axioms KashArbEq.NxNInduction.witness_nxn_amplification_12_and_16
#print axioms KashArbEq.NxNInduction.witness_burn_ratchet_wave_k12
#print axioms KashArbEq.NxNInduction.witness_clmm_micro_capital_100usd
#print axioms KashArbEq.NxNInduction.witness_companion_hub_mesh_and_ceiling
#print axioms KashArbEq.NxNInduction.witness_kash_100_outcome_coupled_oscillator
#print axioms KashArbEq.NxNInduction.witness_coined_mev_vol_mv1_mv4

