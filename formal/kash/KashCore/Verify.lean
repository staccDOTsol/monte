import KashCore

/-!
# Axiom Audit for `KashCore` (99 Public Theorems)

Prints the exact axioms depended upon by every public theorem across all modules of
`KashCore` (`CurveInvariants`, `CompleteSetFloor`, `IntMath`, `VaultSolvency`, `Parity`).
Every theorem MUST depend exclusively on Lean's standard axioms
(`propext`, `Classical.choice`, `Quot.sound`) or no axioms at all, with ZERO `sorryAx`,
ZERO `Lean.ofReduceBool`, and ZERO custom axioms.
-/

/-! ## CurveInvariants (35 theorems) -/

#print axioms KashCore.RealMarket.A_pos
#print axioms KashCore.RealMarket.norm_pos
#print axioms KashCore.RealMarket.norm_sq
#print axioms KashCore.RealMarket.lambda_pos
#print axioms KashCore.RealMarket.R_eq_lambda_mul_norm
#print axioms KashCore.RealMarket.marginalPrice_pos
#print axioms KashCore.RealMarket.winningPayoutPerShare_pos
#print axioms KashCore.RealMarket.euler_market_cap_conservation
#print axioms KashCore.RealMarket.capitalShare_pos
#print axioms KashCore.RealMarket.capitalShare_lt_one
#print axioms KashCore.RealMarket.capitalShare_sum_eq_one
#print axioms KashCore.RealMarket.marketCap_eq_reserve_mul_capitalShare
#print axioms KashCore.RealMarket.marginalPrice_eq_lambda_form
#print axioms KashCore.RealMarket.winningPayout_eq_lambda_form
#print axioms KashCore.RealMarket.price_mul_winningPayout_eq
#print axioms KashCore.RealMarket.afterBuy_valid
#print axioms KashCore.RealMarket.afterBuy_norm
#print axioms KashCore.RealMarket.lambda_conserved_on_buy
#print axioms KashCore.RealMarket.afterBuySupply_valid
#print axioms KashCore.RealMarket.lambda_conserved_on_buySupply
#print axioms KashCore.RealMarket.sellRelease_pos
#print axioms KashCore.RealMarket.afterSell_R_exact
#print axioms KashCore.RealMarket.afterSell_valid
#print axioms KashCore.RealMarket.lambda_afterSell_exact
#print axioms KashCore.RealMarket.lambda_nondecreasing_on_sell
#print axioms KashCore.RealMarket.lambda_strictMono_on_sell
#print axioms KashCore.RealMarket.lambda_conserved_on_zero_fee_sell
#print axioms KashCore.RealMarket.buy_same_dilutes_winningPayout
#print axioms KashCore.RealMarket.buy_same_raises_marginalPrice
#print axioms KashCore.RealMarket.buy_other_lowers_marginalPrice
#print axioms KashCore.RealMarket.buy_other_increases_winningPayout
#print axioms KashCore.RealMarket.markToMarket_vs_winningPayout_inversion
#print axioms KashCore.RealMarket.genesisRealMarket_uniform
#print axioms KashCore.RealMarket.genesisRealMarket_valid
#print axioms KashCore.RealMarket.genesisRealMarket_lambda_eq_one

/-! ## CompleteSetFloor (14 theorems) -/

#print axioms KashCore.sum_sq_le_sq_sum
#print axioms KashCore.sum_sq_lt_sq_sum
#print axioms KashCore.sq_weighted_sum_le_aggregateR
#print axioms KashCore.RealMarket.completeSet_resolved_gt_general
#print axioms KashCore.RealMarket.completeSet_resolved_gt_floor
#print axioms KashCore.RealMarket.completeSet_cancelled_ge_floor_nonneg
#print axioms KashCore.RealMarket.completeSet_cancelled_ge_floor
#print axioms KashCore.RealMarket.completeSet_cancelled_gt_floor
#print axioms KashCore.RealMarket.completeSet_cancelled_le_lambda_mul_q
#print axioms KashCore.RealMarket.completeSet_unconditional_floor
#print axioms KashCore.RealMarket.Reachable.valid
#print axioms KashCore.RealMarket.Reachable.uniform
#print axioms KashCore.RealMarket.Reachable.lambda_ge
#print axioms KashCore.RealMarket.completeSet_floor_persists_across_trades

/-! ## IntMath (22 theorems) -/

#print axioms KashCore.weight_pos
#print axioms KashCore.weight_le_WAD
#print axioms KashCore.weight_sum_eq_WAD
#print axioms KashCore.weight_fin_sum_eq_WAD
#print axioms KashCore.aggregate_ofFn
#print axioms KashCore.replaceTerm_eq_aggregateFin_update
#print axioms KashCore.capitalShares_parts_sum_le_WAD
#print axioms KashCore.capitalShares_sum_eq_WAD
#print axioms KashCore.buyQuote_quoteAggregate_bound
#print axioms KashCore.buyQuote_replaceTerm_le_quoteAggregate
#print axioms KashCore.buyQuote_lambda_nondecreasing_exact
#print axioms KashCore.buyQuote_real_lambda_nondecreasing
#print axioms KashCore.sellQuote_replaceTerm_le_quoteAggregate
#print axioms KashCore.sellQuote_release_le_reserve
#print axioms KashCore.sellQuote_net_le_release
#print axioms KashCore.sellQuote_net_lt_release_of_fee
#print axioms KashCore.sellQuote_norm_ratio_nondecreasing
#print axioms KashCore.sellQuote_norm_ratio_strict_of_fee
#print axioms KashCore.sellQuote_liquidityCoefficient_nondecreasing
#print axioms KashCore.redemptionWad_partition_le
#print axioms KashCore.resolved_toUsdc_partition_le
#print axioms KashCore.genesis_invariants

/-! ## VaultSolvency (18 theorems) -/

#print axioms KashCore.WrapVault.sum_mulDiv_le
#print axioms KashCore.WrapVault.partition_redeem_solvency
#print axioms KashCore.WrapVault.partition_usdc_claim_solvency
#print axioms KashCore.WrapVault.deposit_exchange_rate_nondecreasing
#print axioms KashCore.WrapVault.deposit_preserves_backing
#print axioms KashCore.WrapVault.redeemAmount_le_posBalance
#print axioms KashCore.WrapVault.redeem_exchange_rate_nondecreasing
#print axioms KashCore.WrapVault.redeem_preserves_backing
#print axioms KashCore.WrapVault.redeem_full_exhausts
#print axioms KashCore.WrapVault.burnFee_invariants
#print axioms KashCore.WrapVault.burnFee_strictly_appreciates
#print axioms KashCore.WrapVault.redeemSeq_solvency
#print axioms KashCore.WrapVault.redeemSeq_totalOut_le_posBalance
#print axioms KashCore.WrapVault.redeemSeq_later_holder_fairness
#print axioms KashCore.WrapVault.redeemSeq_full_exhausts
#print axioms KashCore.WrapVault.claimUsdc_exchange_rate_nondecreasing
#print axioms KashCore.WrapVault.claimUsdcSeq_solvency
#print axioms KashCore.WrapVault.claimUsdcSeq_full_exhausts

/-! ## Parity (10 theorems) -/

#print axioms KashCore.parity_weight_3_odd
#print axioms KashCore.parity_genesis_2_min_seed
#print axioms KashCore.parity_buy_binary_100_step1
#print axioms KashCore.parity_sell_binary_100_step3
#print axioms KashCore.parity_cancel_3_outcome_skewed
#print axioms KashCore.parity_wrapVault_dust_sweep
#print axioms KashCore.parity_buyMarket_binary_100_step1
#print axioms KashCore.parity_sellMarket_binary_100_step3
#print axioms KashCore.parity_resolveMarket_and_resolvedPayout
#print axioms KashCore.parity_cancelMarket_and_cancelledPayout

