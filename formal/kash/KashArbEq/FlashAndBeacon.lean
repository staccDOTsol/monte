import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import KashCore.Defs
import KashCore.VaultSolvency

/-!
# Zero-Fee Flash-Arb, `0x81` `TransactionV1` 4KB Bundling, Creator 90 bps Arb-Beacon & Keeper Solvency

Machine-checked Lean 4.36.0 proofs of the four execution, distribution, and keeper-incentive
dominance theorems across the 10-module Kash + Toro + Blender monolith:

1. **Zero-Fee Flash-Arb Dominance (`flash_arb_profit_pos_iff`, `flash_arb_strict_monotone_in_gamma`,
   `zero_fee_flash_arb_dominance`, `zero_fee_flash_unlocks_dead_zone`,
   `witness_flash_arb_9bps_vs_0bps`):**
   - Exact necessary and sufficient shock threshold `r_min(gamma) = c_base + gamma + 2 * sqrt(a * G)`.
   - Proves that lowering flash fee `gamma` strictly lowers `r_min(gamma)`, strictly increases
     optimal trade size `q*(gamma)` and arber net profit `Pi*(gamma)`, strictly increases
     fee-surface revenue `f_s * q*(gamma)` unconditionally, strictly increases TOTAL consolidated
     revenue `(f_s + gamma) * q*(gamma)` iff `r - c_0 < 2 * f_s + gamma`, and unlocks strictly
     positive volume/revenue across the dead-zone `(r_min(0), r_min(gamma)]`.
   - Concrete witnesses comparing `gamma = 9 bps` vs `gamma = 0 bps`.

2. **`0x81` `TransactionV1` 4KB Atomic Bundling Dominance (`tx_v1_atomic_bundling_dominance`,
   `witness_tx_v1_4kb_workloads`):**
   - Proves packing `K >= 2` legs (`W5` 16-chunk split-sell, `n`-leg `kSET`, 12-leg `bKSH-PUMP`,
     4-stage cascade triangles) into 1 atomic `0x81` `TransactionV1` (`<= 4096 B`) vs `K` separate
     legacy txs strictly cuts fixed execution friction by `(K - 1) * G`, eliminates cross-slot
     adverse drift `(K - 1) * d_slot * q`, and strictly lowers minimum profitable arb shock.

3. **Creator 90 bps Rebate + Open Arb-Beacon Dominance (`beacon_unlocks_searcher_entry`,
   `creator_beacon_dominance_iff`, `creator_90bps_rebate_beacon_dominance`,
   `witness_creator_90bps_beacon_dominance`):**
   - Proves driving searcher discovery cost `c_disc -> 0` expands executable opportunities, and
     characterizes the exact external volume threshold `V_ext > (y_self * K_self + C_beacon) / (rho_c * fee)`
     at which open beacon creator revenue (`90 bps * V_ext - C_beacon`) strictly dominates private
     solo trading with bounded capital `K_self`.

4. **Self-Funding Keeper / Cranker Bounty Solvency (`self_funding_keeper_bounty_iff`,
   `proportional_bounty_unconditional_solvency`, `harvest_and_burn_keeper_solvency`,
   `crank_liquidate_keeper_solvency`, `cancel_opt_bounty_solvency`,
   `carry_dutch_auction_keeper_solvency`, `witness_all_four_keepers_solvent`):**
   - Exact simultaneous keeper profitability (`tip > gas`) and strict vault solvency
     (`post_tip_backing >= liabilities`) bounds for `harvest_and_burn_fees`, `crank_liquidate`,
     `cancel_opt_trigger_cancel`, and `carry` Dutch-auction RFQ tips.
-/

namespace KashArbEq.FlashAndBeacon

open KashCore

/-! ## 1. Zero-Fee Flash-Arb Dominance Theorem -/

/-- Arber net profit on a fee surface with non-flash marginal cost `c_base` (incorporating
surface fee `f_s > 0` plus any base swap cost `c_0 >= 0`), flash-loan fee rate `gamma >= 0`,
quadratic impact curvature `a > 0` (e.g. `a = 1 / (2 * D)` for 2-pool arb or `3 / (2 * D)`
for a 3-pool triangle), and fixed tx/Jito execution cost `G >= 0`:
`(r - c_base - gamma) * q - a * q^2 - G`. -/
def flashArbNetProfit (r c_base gamma a G q : ℝ) : ℝ :=
  (r - c_base - gamma) * q - a * q ^ 2 - G

/-- Optimal arber trade size funded by a flash loan with fee `gamma`:
`q*(gamma) = (r - c_base - gamma) / (2 * a)`. -/
noncomputable def flashArbOptSize (r c_base gamma a : ℝ) : ℝ :=
  (r - c_base - gamma) / (2 * a)

/-- Maximum arber net profit at `q*(gamma)`:
`Pi*(gamma) = (r - c_base - gamma)^2 / (4 * a) - G`. -/
noncomputable def flashArbMaxProfit (r c_base gamma a G : ℝ) : ℝ :=
  (r - c_base - gamma) ^ 2 / (4 * a) - G

/-- Minimum profitable shock threshold for a flash-funded arb:
`r_min(gamma) = c_base + gamma + 2 * sqrt(a * G)`. -/
noncomputable def flashArbMinShock (c_base gamma a G : ℝ) : ℝ :=
  c_base + gamma + 2 * Real.sqrt (a * G)

/-- Completed-square identity for `flashArbNetProfit`. -/
theorem flashArbNetProfit_eq_max_sub_sq {a : ℝ} (ha : 0 < a) (r c_base gamma G q : ℝ) :
    flashArbNetProfit r c_base gamma a G q =
      flashArbMaxProfit r c_base gamma a G - a * (q - flashArbOptSize r c_base gamma a) ^ 2 := by
  unfold flashArbNetProfit flashArbMaxProfit flashArbOptSize
  field_simp [ha.ne']
  ring

/-- `flashArbOptSize` uniquely maximizes `flashArbNetProfit` for `a > 0`. -/
theorem flashArbNetProfit_le_max {a : ℝ} (ha : 0 < a) (r c_base gamma G q : ℝ) :
    flashArbNetProfit r c_base gamma a G q ≤ flashArbMaxProfit r c_base gamma a G ∧
    (flashArbNetProfit r c_base gamma a G q = flashArbMaxProfit r c_base gamma a G ↔
      q = flashArbOptSize r c_base gamma a) := by
  rw [flashArbNetProfit_eq_max_sub_sq ha]
  have hnn : 0 ≤ a * (q - flashArbOptSize r c_base gamma a) ^ 2 := by positivity
  constructor
  · linarith
  · constructor
    · intro h
      have hz : a * (q - flashArbOptSize r c_base gamma a) ^ 2 = 0 := by linarith
      have hsq : (q - flashArbOptSize r c_base gamma a) ^ 2 = 0 :=
        (mul_eq_zero.mp hz).resolve_left ha.ne'
      linarith [sq_eq_zero_iff.mp hsq]
    · intro h
      rw [h]
      ring

/-- Exact necessary and sufficient shock threshold for strictly positive flash-funded arb profit:
`(∃ q > 0, 0 < flashArbNetProfit r c_base gamma a G q) ↔ flashArbMinShock c_base gamma a G < r`. -/
theorem flash_arb_profit_pos_iff {a G : ℝ} (ha : 0 < a) (hG : 0 ≤ G)
    (r c_base gamma : ℝ) :
    (∃ q > 0, 0 < flashArbNetProfit r c_base gamma a G q) ↔
      flashArbMinShock c_base gamma a G < r := by
  set m := r - c_base - gamma
  have haG : 0 ≤ a * G := mul_nonneg ha.le hG
  have hsqrt_nn : 0 ≤ Real.sqrt (a * G) := Real.sqrt_nonneg _
  have hsqrt_sq : (Real.sqrt (a * G)) ^ 2 = a * G := Real.sq_sqrt haG
  unfold flashArbMinShock
  constructor
  · rintro ⟨q, hq, hprof⟩
    have hm_pos : 0 < m := by
      unfold flashArbNetProfit at hprof
      have hsq : 0 < a * q ^ 2 := by positivity
      have hmul : 0 < m * q := by dsimp [m]; linarith
      exact (mul_pos_iff_of_pos_right hq).mp hmul
    have hmax : 0 < flashArbMaxProfit r c_base gamma a G :=
      lt_of_lt_of_le hprof (flashArbNetProfit_le_max ha r c_base gamma G q).1
    unfold flashArbMaxProfit at hmax
    have h4a : 0 < 4 * a := by positivity
    have hsq_gt : (2 * Real.sqrt (a * G)) ^ 2 < m ^ 2 := by
      have h1 : 4 * a * G < m ^ 2 := by
        have hlt : G < m ^ 2 / (4 * a) := by dsimp [m]; linarith
        have := (lt_div_iff₀ h4a).mp hlt
        linarith
      calc (2 * Real.sqrt (a * G)) ^ 2 = 4 * (Real.sqrt (a * G)) ^ 2 := by ring
        _ = 4 * (a * G) := by rw [hsqrt_sq]
        _ < m ^ 2 := by linarith
    have hm_gt : 2 * Real.sqrt (a * G) < m := by nlinarith
    dsimp [m] at hm_gt
    linarith
  · intro hlt
    have hm_gt : 2 * Real.sqrt (a * G) < m := by dsimp [m]; linarith
    have hm_pos : 0 < m := by linarith
    refine ⟨flashArbOptSize r c_base gamma a, ?_, ?_⟩
    · unfold flashArbOptSize
      change 0 < m / (2 * a)
      positivity
    · rw [(flashArbNetProfit_le_max ha r c_base gamma G _).2.mpr rfl]
      unfold flashArbMaxProfit
      have h4a : 0 < 4 * a := by positivity
      have hsq_lt : (2 * Real.sqrt (a * G)) ^ 2 < m ^ 2 := by nlinarith
      have h4aG : 4 * a * G < m ^ 2 := by
        have hrew : (2 * Real.sqrt (a * G)) ^ 2 = 4 * (a * G) := by
          calc (2 * Real.sqrt (a * G)) ^ 2 = 4 * (Real.sqrt (a * G)) ^ 2 := by ring
            _ = 4 * (a * G) := by rw [hsqrt_sq]
        linarith
      have hdiv : G < m ^ 2 / (4 * a) := by
        rw [lt_div_iff₀ h4a]
        linarith
      change 0 < m ^ 2 / (4 * a) - G
      linarith

/-- **Strict Monotonicity in Flash Fee `gamma`:**
Lowering the internal flash-loan fee from `gamma1` to `gamma2` (`0 <= gamma2 < gamma1`)
when `c_base + gamma1 < r` and `f_s > 0`, `a > 0`, `G >= 0`:
1. Strictly lowers minimum profitable shock threshold (`r_min(gamma2) < r_min(gamma1)`),
2. Strictly increases optimal arber trade size (`q*(gamma1) < q*(gamma2)`),
3. Strictly increases optimal arber net profit (`Pi*(gamma1) < Pi*(gamma2)`), AND
4. Strictly increases protocol fee/burn revenue on the surface (`f_s * q*(gamma1) < f_s * q*(gamma2)`). -/
theorem flash_arb_strict_monotone_in_gamma
    {r f_s c_0 gamma1 gamma2 a G : ℝ}
    (hf : 0 < f_s) (ha : 0 < a) (hgamma : gamma2 < gamma1)
    (hr : f_s + c_0 + gamma1 < r) :
    let c_base := f_s + c_0
    flashArbMinShock c_base gamma2 a G < flashArbMinShock c_base gamma1 a G ∧
    flashArbOptSize r c_base gamma1 a < flashArbOptSize r c_base gamma2 a ∧
    flashArbMaxProfit r c_base gamma1 a G < flashArbMaxProfit r c_base gamma2 a G ∧
    f_s * flashArbOptSize r c_base gamma1 a < f_s * flashArbOptSize r c_base gamma2 a := by
  intro c_base
  have hm1 : 0 < r - c_base - gamma1 := by dsimp [c_base]; linarith
  have hm2 : r - c_base - gamma1 < r - c_base - gamma2 := by linarith
  have h2a : 0 < 2 * a := by positivity
  have h4a : 0 < 4 * a := by positivity
  have hq_lt : flashArbOptSize r c_base gamma1 a < flashArbOptSize r c_base gamma2 a := by
    unfold flashArbOptSize
    exact div_lt_div_of_pos_right hm2 h2a
  refine ⟨?_, hq_lt, ?_, mul_lt_mul_of_pos_left hq_lt hf⟩
  · unfold flashArbMinShock
    linarith
  · unfold flashArbMaxProfit
    have hsq : (r - c_base - gamma1) ^ 2 < (r - c_base - gamma2) ^ 2 := by nlinarith
    have hdiv := div_lt_div_of_pos_right hsq h4a
    linarith

/-- **Zero-Fee Flash-Arb Dominance Theorem (`gamma = 0` vs any `gamma > 0`):**
Setting the internal flash-loan fee to `0` (`gamma = 0`) vs any positive flash fee `gamma > 0`
on a fee surface `f_s > 0` (baseline non-flash friction `c_0 >= 0`, curvature `a > 0`, gas `G >= 0`):
1. Strictly lowers `r_min`: `r_min(0) < r_min(gamma)` (exact drop `gamma > 0`),
2. Strictly increases optimal trade size `q*(gamma) < q*(0)`,
3. Strictly increases arber net profit `Pi*(gamma) < Pi*(0)`,
4. Strictly increases fee-surface burn/fee revenue `f_s * q*(gamma) < f_s * q*(0)` unconditionally,
5. Strictly increases TOTAL consolidated (surface + flash) revenue
   `(f_s + gamma) * q*(gamma) < f_s * q*(0)` **if and only if** `r - c_0 < 2 * f_s + gamma`. -/
theorem zero_fee_flash_arb_dominance
    {r f_s c_0 gamma a G : ℝ}
    (hf : 0 < f_s) (hgamma : 0 < gamma) (ha : 0 < a)
    (hr : f_s + c_0 + gamma < r) :
    let c_base := f_s + c_0
    flashArbMinShock c_base 0 a G < flashArbMinShock c_base gamma a G ∧
    flashArbOptSize r c_base gamma a < flashArbOptSize r c_base 0 a ∧
    flashArbMaxProfit r c_base gamma a G < flashArbMaxProfit r c_base 0 a G ∧
    f_s * flashArbOptSize r c_base gamma a < f_s * flashArbOptSize r c_base 0 a ∧
    ((f_s + gamma) * flashArbOptSize r c_base gamma a < f_s * flashArbOptSize r c_base 0 a ↔
      r - c_0 < 2 * f_s + gamma) := by
  intro c_base
  have hmono := flash_arb_strict_monotone_in_gamma (G := G) hf ha hgamma hr
  refine ⟨hmono.1, hmono.2.1, hmono.2.2.1, hmono.2.2.2, ?_⟩
  unfold flashArbOptSize
  have h2a : 0 < 2 * a := by positivity
  have hdiff :
      f_s * ((r - c_base - 0) / (2 * a)) - (f_s + gamma) * ((r - c_base - gamma) / (2 * a)) =
        gamma * (2 * f_s + gamma - (r - c_0)) / (2 * a) := by
    dsimp [c_base]
    field_simp [ha.ne']
    ring
  constructor
  · intro hlt
    have hpos : 0 < gamma * (2 * f_s + gamma - (r - c_0)) / (2 * a) := by linarith
    have hnum : 0 < gamma * (2 * f_s + gamma - (r - c_0)) := (div_pos_iff_of_pos_right h2a).mp hpos
    have hsub : 0 < 2 * f_s + gamma - (r - c_0) := (mul_pos_iff_of_pos_left hgamma).mp hnum
    linarith
  · intro hlt
    have hsub : 0 < 2 * f_s + gamma - (r - c_0) := by linarith
    have hpos : 0 < gamma * (2 * f_s + gamma - (r - c_0)) / (2 * a) := by positivity
    linarith

/-- **Dead-Zone Activation Cliff (`r_min(0) < r <= r_min(gamma)`):**
For any shock `r` lying in the dead-zone `(flashArbMinShock c_base 0 a G, flashArbMinShock c_base gamma a G]`,
charging flash fee `gamma > 0` chokes 100% of arbers (zero profitable volume, zero protocol revenue),
whereas dropping `gamma` to `0` strictly unlocks positive arber profit AND positive surface burn. -/
theorem zero_fee_flash_unlocks_dead_zone
    {r f_s c_0 gamma a G : ℝ}
    (hf : 0 < f_s) (ha : 0 < a) (hG : 0 ≤ G)
    (hgt : flashArbMinShock (f_s + c_0) 0 a G < r)
    (hle : r ≤ flashArbMinShock (f_s + c_0) gamma a G) :
    ¬ (∃ q > 0, 0 < flashArbNetProfit r (f_s + c_0) gamma a G q) ∧
    (∃ q > 0, 0 < flashArbNetProfit r (f_s + c_0) 0 a G q) ∧
    0 < f_s * flashArbOptSize r (f_s + c_0) 0 a := by
  have hdead : ¬ (∃ q > 0, 0 < flashArbNetProfit r (f_s + c_0) gamma a G q) := by
    rw [flash_arb_profit_pos_iff ha hG]
    linarith
  have hlive : ∃ q > 0, 0 < flashArbNetProfit r (f_s + c_0) 0 a G q :=
    (flash_arb_profit_pos_iff ha hG r (f_s + c_0) 0).mpr hgt
  have hrev : 0 < f_s * flashArbOptSize r (f_s + c_0) 0 a := by
    unfold flashArbOptSize
    unfold flashArbMinShock at hgt
    have hsqrt_nn : 0 ≤ Real.sqrt (a * G) := Real.sqrt_nonneg _
    have hnum : 0 < r - (f_s + c_0) - 0 := by linarith
    positivity
  exact ⟨hdead, hlive, hrev⟩

/-- **Concrete Witness (`gamma = 9 bps` vs `gamma = 0 bps`, matching `sim_dual_ev.py`):**
At Kash primary fee surface `f_s = 100 bps` (`1 / 100`), `c_0 = 0`, `D = 100000`
(`a = 1 / (2 * D) = 1 / 200000`), fixed gas `G = 1 / 20` (`$0.05` -> exact gas hurdle `10 bps`):
1. `r_min(0 bps) = 110 bps < 119 bps = r_min(9 bps)`.
2. At shock `r = 150 bps`:
   * Optimal arber trade size jumps from `q*(9 bps) = 410` to `q*(0 bps) = 500`.
   * Arber net profit jumps from `$0.7905` to `$1.20`.
   * Surface fee revenue jumps from `$4.10` to `$5.00`.
   * Even TOTAL consolidated `(f_s + gamma) * q*` jumps from `$4.469` to `$5.00`!
3. At dead-zone shock `r = 115 bps`: `gamma = 9 bps` chokes 100% of arbers, whereas `gamma = 0 bps`
   strictly unlocks positive arber profit and `$1.50` protocol fee revenue. -/
theorem witness_flash_arb_9bps_vs_0bps :
    let f_s : ℝ := 100 / 10000
    let gamma9 : ℝ := 9 / 10000
    let a : ℝ := 1 / 200000
    let G : ℝ := 1 / 20
    flashArbMinShock f_s 0 a G = 110 / 10000 ∧
    flashArbMinShock f_s gamma9 a G = 119 / 10000 ∧
    flashArbOptSize (150 / 10000) f_s gamma9 a = 410 ∧
    flashArbOptSize (150 / 10000) f_s 0 a = 500 ∧
    flashArbMaxProfit (150 / 10000) f_s gamma9 a G = 1581 / 2000 ∧
    flashArbMaxProfit (150 / 10000) f_s 0 a G = 6 / 5 ∧
    (f_s + gamma9) * flashArbOptSize (150 / 10000) f_s gamma9 a = 4469 / 1000 ∧
    f_s * flashArbOptSize (150 / 10000) f_s 0 a = 5 ∧
    (f_s + gamma9) * flashArbOptSize (150 / 10000) f_s gamma9 a <
      f_s * flashArbOptSize (150 / 10000) f_s 0 a ∧
    ¬ (∃ q > 0, 0 < flashArbNetProfit (115 / 10000) f_s gamma9 a G q) ∧
    (∃ q > 0, 0 < flashArbNetProfit (115 / 10000) f_s 0 a G q) := by
  dsimp only
  have hsqrt : Real.sqrt ((1 / 200000 : ℝ) * (1 / 20)) = 5 / 10000 := by
    have hrat : (1 / 200000 : ℝ) * (1 / 20) = (5 / 10000 : ℝ) ^ 2 := by norm_num
    rw [hrat, Real.sqrt_sq (by norm_num)]
  have hmin0 : flashArbMinShock (100 / 10000) 0 (1 / 200000) (1 / 20) = 110 / 10000 := by
    unfold flashArbMinShock; rw [hsqrt]; norm_num
  have hmin9 : flashArbMinShock (100 / 10000) (9 / 10000) (1 / 200000) (1 / 20) = 119 / 10000 := by
    unfold flashArbMinShock; rw [hsqrt]; norm_num
  have hdom := zero_fee_flash_arb_dominance (r := 150 / 10000) (f_s := 100 / 10000) (c_0 := 0)
    (gamma := 9 / 10000) (a := 1 / 200000) (G := 1 / 20)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num)
  have hcliff := zero_fee_flash_unlocks_dead_zone (r := 115 / 10000) (f_s := 100 / 10000) (c_0 := 0)
    (gamma := 9 / 10000) (a := 1 / 200000) (G := 1 / 20)
    (by norm_num) (by norm_num) (by norm_num)
    (by rw [add_zero, hmin0]; norm_num)
    (by rw [add_zero, hmin9]; norm_num)
  refine ⟨hmin0, hmin9, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_⟩
  · unfold flashArbOptSize; norm_num
  · unfold flashArbOptSize; norm_num
  · unfold flashArbMaxProfit; norm_num
  · unfold flashArbMaxProfit; norm_num
  · unfold flashArbOptSize; norm_num
  · unfold flashArbOptSize; norm_num
  · simpa [add_zero] using hdom.2.2.2.2.mpr (by norm_num)
  · simpa [add_zero] using hcliff.1
  · simpa [add_zero] using hcliff.2.1

/-! ## 2. `0x81` `TransactionV1` 4KB Atomic Bundling Dominance Theorem -/

/-- SIMD-0385 `0x81` `TransactionV1` wire size ceiling (`4096` bytes). -/
def TX_V1_MAX_BYTES : ℕ := 4096

/-- Legacy / v0 Solana MTU wire size ceiling (`1232` bytes). -/
def TX_LEGACY_MAX_BYTES : ℕ := 1232

/-- Exact SIMD-0385 `0x81` `TransactionV1` unsigned wire byte length matching
`agents/core/tx-v1.ts` and `sim_dual_ev.py:estimate_tx_v1_wire_bytes`:
`42 + 32 * uniqueAccts + cfgBytes + 4 * numIxs + bodyBytes + 64 * numSigners`. -/
def txV1WireBytesExact (numSigners uniqueAccts cfgBytes numIxs bodyBytes : ℕ) : ℕ :=
  42 + 32 * uniqueAccts + cfgBytes + 4 * numIxs + bodyBytes + 64 * numSigners

/-- Conservative un-ALTed legacy/v0 Solana wire byte length matching
`sim_dual_ev.py:estimate_legacy_v0_wire_bytes`:
`1 + 64 * numSigners + 3 + 1 + 32 * (uniqueAccts + 1) + 32 + 1 + 18 * extraCbIxs + 3 * numIxs + bodyBytes`. -/
def txV0WireBytesExact (numSigners uniqueAccts numIxs bodyBytes extraCbIxs : ℕ) : ℕ :=
  1 + 64 * numSigners + 3 + 1 + 32 * (uniqueAccts + 1) + 32 + 1 +
    18 * extraCbIxs + 3 * numIxs + bodyBytes

/-- Exact SIMD-0385 `0x81` wire savings over un-ALTed legacy/v0 with standard 3-field config
(`cfgBytes = 16`, folding ComputeBudget limit + priority fee + loaded data size) and
`extraCbIxs = 2`: `txV0 - txV1 = 48 - numIxs`, so `0x81` is strictly smaller for all
`numIxs < 48`. -/
theorem txV1_strictly_smaller_than_v0 {numSigners uniqueAccts numIxs bodyBytes : ℕ}
    (hIxs : numIxs < 48) :
    txV1WireBytesExact numSigners uniqueAccts 16 numIxs bodyBytes + (48 - numIxs) =
      txV0WireBytesExact numSigners uniqueAccts numIxs bodyBytes 2 ∧
    txV1WireBytesExact numSigners uniqueAccts 16 numIxs bodyBytes <
      txV0WireBytesExact numSigners uniqueAccts numIxs bodyBytes 2 := by
  unfold txV1WireBytesExact txV0WireBytesExact
  omega

/-- Net profit of executing `K` legs atomically inside ONE `0x81` `TransactionV1`
(1 fixed fee `G`, zero cross-slot adverse drift):
`(r - c) * q - a * q^2 - G`. -/
def atomicBundleNetProfit (r c a G q : ℝ) : ℝ :=
  flashArbNetProfit r c 0 a G q

/-- Net profit of executing `K` legs across `K` separate legacy transactions
(`K * G` fixed fee friction plus `(K - 1) * d_slot` per-unit cross-slot adverse drift):
`(r - c - (K - 1) * d_slot) * q - a * q^2 - K * G`. -/
def separateLegsNetProfit (K : ℕ) (r c d_slot a G q : ℝ) : ℝ :=
  flashArbNetProfit r c (((K : ℝ) - 1) * d_slot) a ((K : ℝ) * G) q

/-- Minimum profitable arb shock for 1 atomic `0x81` `TransactionV1`:
`c + 2 * sqrt(a * G)`. -/
noncomputable def atomicMinShock (c a G : ℝ) : ℝ :=
  flashArbMinShock c 0 a G

/-- Minimum profitable arb shock for `K` separate legacy transactions:
`c + (K - 1) * d_slot + 2 * sqrt(a * K * G)`. -/
noncomputable def separateMinShock (K : ℕ) (c d_slot a G : ℝ) : ℝ :=
  flashArbMinShock c (((K : ℝ) - 1) * d_slot) a ((K : ℝ) * G)

/-- **`0x81` `TransactionV1` 4KB Atomic Bundling Dominance Theorem:**
For any multi-leg arb with `K >= 2` legs, fixed per-tx cost `G > 0`, curvature `a > 0`, and
cross-slot adverse drift rate `d_slot >= 0`:
1. Fixed execution friction drops by exact `(K - 1) * G > 0` (`K * G - G = (K - 1) * G`).
2. Cross-slot adverse drift drops from `(K - 1) * d_slot * q` to `0` identically.
3. For EVERY trade size `q >= 0`, atomic net profit strictly exceeds `K`-tx net profit by exact
   `(K - 1) * (G + d_slot * q) > 0`.
4. Minimum profitable arb shock is strictly lower under 1 atomic `0x81` `TransactionV1` than
   under `K` separate legacy txs (`atomicMinShock < separateMinShock`), even when `d_slot = 0`.
5. Exact necessary and sufficient profitability equivalences hold for both execution modes. -/
theorem tx_v1_atomic_bundling_dominance
    {K : ℕ} (hK : 2 ≤ K)
    {r c d_slot a G : ℝ} (ha : 0 < a) (hG : 0 < G) (hd : 0 ≤ d_slot) :
    ((K : ℝ) * G - G = ((K : ℝ) - 1) * G ∧ 0 < ((K : ℝ) - 1) * G) ∧
    (∀ q : ℝ, 0 ≤ q →
      atomicBundleNetProfit r c a G q - separateLegsNetProfit K r c d_slot a G q =
        ((K : ℝ) - 1) * (G + d_slot * q) ∧
      separateLegsNetProfit K r c d_slot a G q < atomicBundleNetProfit r c a G q) ∧
    ((∃ q > 0, 0 < atomicBundleNetProfit r c a G q) ↔ atomicMinShock c a G < r) ∧
    ((∃ q > 0, 0 < separateLegsNetProfit K r c d_slot a G q) ↔ separateMinShock K c d_slot a G < r) ∧
    atomicMinShock c a G < separateMinShock K c d_slot a G := by
  have hKr : (2 : ℝ) ≤ (K : ℝ) := by exact_mod_cast hK
  have hKm1 : (0 : ℝ) < (K : ℝ) - 1 := by linarith
  have hKG : 0 ≤ (K : ℝ) * G := by positivity
  refine ⟨⟨by ring, mul_pos hKm1 hG⟩, ?_, ?_, ?_, ?_⟩
  · intro q hq
    have hdiff :
        atomicBundleNetProfit r c a G q - separateLegsNetProfit K r c d_slot a G q =
          ((K : ℝ) - 1) * (G + d_slot * q) := by
      unfold atomicBundleNetProfit separateLegsNetProfit flashArbNetProfit
      ring
    have hpos : 0 < ((K : ℝ) - 1) * (G + d_slot * q) :=
      mul_pos hKm1 (by nlinarith [mul_nonneg hd hq])
    exact ⟨hdiff, by linarith⟩
  · exact flash_arb_profit_pos_iff ha hG.le r c 0
  · exact flash_arb_profit_pos_iff ha hKG r c (((K : ℝ) - 1) * d_slot)
  · unfold atomicMinShock separateMinShock flashArbMinShock
    have haG_lt : a * G < a * ((K : ℝ) * G) :=
      mul_lt_mul_of_pos_left (by nlinarith) ha
    have hsqrt_lt : Real.sqrt (a * G) < Real.sqrt (a * ((K : ℝ) * G)) :=
      Real.sqrt_lt_sqrt (by positivity) haG_lt
    have hdrift_nn : 0 ≤ ((K : ℝ) - 1) * d_slot := mul_nonneg hKm1.le hd
    linarith

/-- **Concrete `0x81` `TransactionV1` 4KB Witness Across ALL 4 Monolith Workloads
(Bit-Exact Parity with `sim_dual_ev.py`):**
Verifies exact SIMD-0385 `0x81` byte counts (`<= 4096 B`), legacy v0 MTU overflow (`> 1232 B`),
strict v1 wire savings via `txV1_strictly_smaller_than_v0`, and exact `(K - 1) * G` fixed-cost
savings + strict threshold dominance via `tx_v1_atomic_bundling_dominance` across ALL 4 workloads:
1. 4-stage `toro-kSH` cascade (`K = 4`, 28 accts, 5 ixs, 204 B body): `1242 B <= 4096 B` vs v0 `1285 B > 1232 B`, saves `3 * G = 3 / 20`.
2. 5-leg `kSET` mint (`K = 5`, 30 accts, 6 ixs, 294 B body): `1400 B <= 4096 B` vs v0 `1442 B > 1232 B`, saves `4 * G = 4 / 20`.
3. 12-leg `bKSH-PUMP` basket (`K = 12`, 64 accts, 13 ixs, 668 B body): `2890 B <= 4096 B` vs v0 `2925 B > 1232 B`, saves `11 * G = 11 / 20`.
4. 16-chunk `W5` split-sell (`K = 16`, 14 accts, 16 ixs, 720 B body): `1354 B <= 4096 B` vs v0 `1386 B > 1232 B`, saves `15 * G = 15 / 20`.
At `r = 125 bps`, `c = 80 bps`, `a = 1 / 200000`, `G = 1 / 20`, `d_slot = 5 bps`, 12-leg
`bKSH-PUMP` fails as 12 legacy txs yet succeeds atomically in 1 `0x81` `TransactionV1`. -/
theorem witness_tx_v1_4kb_workloads :
    (txV1WireBytesExact 1 28 16 5 204 = 1242 ∧
      txV1WireBytesExact 1 28 16 5 204 < txV0WireBytesExact 1 28 5 204 2 ∧
      txV1WireBytesExact 1 28 16 5 204 ≤ TX_V1_MAX_BYTES ∧
      TX_LEGACY_MAX_BYTES < txV0WireBytesExact 1 28 5 204 2 ∧
      (4 : ℝ) * (1 / 20) - (1 / 20) = 3 / 20 ∧
      atomicMinShock (80 / 10000) (1 / 200000) (1 / 20) <
        separateMinShock 4 (80 / 10000) (5 / 10000) (1 / 200000) (1 / 20)) ∧
    (txV1WireBytesExact 1 30 16 6 294 = 1400 ∧
      txV1WireBytesExact 1 30 16 6 294 < txV0WireBytesExact 1 30 6 294 2 ∧
      txV1WireBytesExact 1 30 16 6 294 ≤ TX_V1_MAX_BYTES ∧
      TX_LEGACY_MAX_BYTES < txV0WireBytesExact 1 30 6 294 2 ∧
      (5 : ℝ) * (1 / 20) - (1 / 20) = 4 / 20 ∧
      atomicMinShock (80 / 10000) (1 / 200000) (1 / 20) <
        separateMinShock 5 (80 / 10000) (5 / 10000) (1 / 200000) (1 / 20)) ∧
    (txV1WireBytesExact 1 64 16 13 668 = 2890 ∧
      txV1WireBytesExact 1 64 16 13 668 < txV0WireBytesExact 1 64 13 668 2 ∧
      txV1WireBytesExact 1 64 16 13 668 ≤ TX_V1_MAX_BYTES ∧
      TX_LEGACY_MAX_BYTES < txV0WireBytesExact 1 64 13 668 2 ∧
      (12 : ℝ) * (1 / 20) - (1 / 20) = 11 / 20 ∧
      atomicMinShock (80 / 10000) (1 / 200000) (1 / 20) = 90 / 10000 ∧
      (∃ q > 0, 0 < atomicBundleNetProfit (125 / 10000) (80 / 10000) (1 / 200000) (1 / 20) q) ∧
      ¬ (∃ q > 0, 0 < separateLegsNetProfit 12 (125 / 10000) (80 / 10000) (5 / 10000) (1 / 200000) (1 / 20) q)) ∧
    (txV1WireBytesExact 1 14 16 16 720 = 1354 ∧
      txV1WireBytesExact 1 14 16 16 720 < txV0WireBytesExact 1 14 16 720 2 ∧
      txV1WireBytesExact 1 14 16 16 720 ≤ TX_V1_MAX_BYTES ∧
      TX_LEGACY_MAX_BYTES < txV0WireBytesExact 1 14 16 720 2 ∧
      (16 : ℝ) * (1 / 20) - (1 / 20) = 15 / 20 ∧
      atomicMinShock (80 / 10000) (1 / 200000) (1 / 20) <
        separateMinShock 16 (80 / 10000) (5 / 10000) (1 / 200000) (1 / 20)) := by
  have hdom4 := tx_v1_atomic_bundling_dominance (K := 4) (by omega)
    (r := 125 / 10000) (c := 80 / 10000) (d_slot := 5 / 10000) (a := 1 / 200000) (G := 1 / 20)
    (by norm_num) (by norm_num) (by norm_num)
  have hdom5 := tx_v1_atomic_bundling_dominance (K := 5) (by omega)
    (r := 125 / 10000) (c := 80 / 10000) (d_slot := 5 / 10000) (a := 1 / 200000) (G := 1 / 20)
    (by norm_num) (by norm_num) (by norm_num)
  have hdom12 := tx_v1_atomic_bundling_dominance (K := 12) (by omega)
    (r := 125 / 10000) (c := 80 / 10000) (d_slot := 5 / 10000) (a := 1 / 200000) (G := 1 / 20)
    (by norm_num) (by norm_num) (by norm_num)
  have hdom16 := tx_v1_atomic_bundling_dominance (K := 16) (by omega)
    (r := 125 / 10000) (c := 80 / 10000) (d_slot := 5 / 10000) (a := 1 / 200000) (G := 1 / 20)
    (by norm_num) (by norm_num) (by norm_num)
  have hsqrt : Real.sqrt ((1 / 200000 : ℝ) * (1 / 20)) = 5 / 10000 := by
    have hrat : (1 / 200000 : ℝ) * (1 / 20) = (5 / 10000 : ℝ) ^ 2 := by norm_num
    rw [hrat, Real.sqrt_sq (by norm_num)]
  have hmin_at : atomicMinShock (80 / 10000) (1 / 200000) (1 / 20) = 90 / 10000 := by
    unfold atomicMinShock flashArbMinShock; rw [hsqrt]; norm_num
  have hmin_sep_gt : (125 / 10000 : ℝ) ≤ separateMinShock 12 (80 / 10000) (5 / 10000) (1 / 200000) (1 / 20) := by
    unfold separateMinShock flashArbMinShock
    have hnn : 0 ≤ Real.sqrt ((1 / 200000 : ℝ) * ((12 : ℕ) * (1 / 20))) := Real.sqrt_nonneg _
    norm_num at *
    linarith
  have hs4 : (4 : ℝ) * (1 / 20) - (1 / 20) = 3 / 20 := by
    have := hdom4.1.1; norm_num at this ⊢
  have hs5 : (5 : ℝ) * (1 / 20) - (1 / 20) = 4 / 20 := by
    have := hdom5.1.1; norm_num at this ⊢
  have hs12 : (12 : ℝ) * (1 / 20) - (1 / 20) = 11 / 20 := by
    have := hdom12.1.1; norm_num at this ⊢
  have hs16 : (16 : ℝ) * (1 / 20) - (1 / 20) = 15 / 20 := by
    have := hdom16.1.1; norm_num at this ⊢
  refine ⟨⟨by unfold txV1WireBytesExact; norm_num,
      (txV1_strictly_smaller_than_v0 (numSigners := 1) (uniqueAccts := 28) (numIxs := 5) (bodyBytes := 204) (by omega)).2,
      by unfold txV1WireBytesExact TX_V1_MAX_BYTES; norm_num,
      by unfold txV0WireBytesExact TX_LEGACY_MAX_BYTES; norm_num, hs4, hdom4.2.2.2.2⟩,
    ⟨by unfold txV1WireBytesExact; norm_num,
      (txV1_strictly_smaller_than_v0 (numSigners := 1) (uniqueAccts := 30) (numIxs := 6) (bodyBytes := 294) (by omega)).2,
      by unfold txV1WireBytesExact TX_V1_MAX_BYTES; norm_num,
      by unfold txV0WireBytesExact TX_LEGACY_MAX_BYTES; norm_num, hs5, hdom5.2.2.2.2⟩,
    ⟨by unfold txV1WireBytesExact; norm_num,
      (txV1_strictly_smaller_than_v0 (numSigners := 1) (uniqueAccts := 64) (numIxs := 13) (bodyBytes := 668) (by omega)).2,
      by unfold txV1WireBytesExact TX_V1_MAX_BYTES; norm_num,
      by unfold txV0WireBytesExact TX_LEGACY_MAX_BYTES; norm_num, hs12, hmin_at,
      hdom12.2.2.1.mpr (by rw [hmin_at]; norm_num),
      by rw [hdom12.2.2.2.1]; linarith⟩,
    ⟨by unfold txV1WireBytesExact; norm_num,
      (txV1_strictly_smaller_than_v0 (numSigners := 1) (uniqueAccts := 14) (numIxs := 16) (bodyBytes := 720) (by omega)).2,
      by unfold txV1WireBytesExact TX_V1_MAX_BYTES; norm_num,
      by unfold txV0WireBytesExact TX_LEGACY_MAX_BYTES; norm_num, hs16, hdom16.2.2.2.2⟩⟩

/-! ## 3. Creator 90 bps Rebate + Open Arb-Beacon Dominance Theorem -/

/-- External searcher net profit on an opportunity with gross edge `grossProfit`, execution
cost `G`, and discovery/infra cost `c_disc`: `grossProfit - G - c_disc`. -/
def searcherNetProfit (grossProfit G c_disc : ℝ) : ℝ :=
  grossProfit - G - c_disc

/-- Creator net profit from publishing a free open arb-beacon attracting external volume
`V_ext` on a fee surface charging `fee` with creator rebate share `rho_c` and hosting cost
`C_beacon`: `rho_c * fee * V_ext - C_beacon`. -/
def creatorBeaconProfit (rho_c fee V_ext C_beacon : ℝ) : ℝ :=
  rho_c * fee * V_ext - C_beacon

/-- Creator net profit from keeping arb signals private and trading solo with bounded capital
`K_self` earning net solo ROI `y_self`: `y_self * K_self`. -/
def creatorSoloProfit (y_self K_self : ℝ) : ℝ :=
  y_self * K_self

/-- Exact external volume threshold above which publishing a free open arb-beacon strictly
dominates private solo trading with bounded capital `K_self`:
`(y_self * K_self + C_beacon) / (rho_c * fee)`. -/
noncomputable def beaconDominanceVolumeThreshold (rho_c fee y_self K_self C_beacon : ℝ) : ℝ :=
  (y_self * K_self + C_beacon) / (rho_c * fee)

/-- **Beacon Discovery-Cost Elimination Theorem (`c_disc -> 0`):**
Publishing a free arb-beacon that eliminates searcher discovery cost (`c_disc : c_hi -> 0`,
`c_hi > 0`) strictly raises every searcher's net profit by `c_hi`, lowers the entry hurdle
from `G + c_hi` to `G`, and unlocks strictly positive profit on every opportunity in `(G, G + c_hi]`. -/
theorem beacon_unlocks_searcher_entry {grossProfit G c_hi : ℝ} (hc : 0 < c_hi) :
    searcherNetProfit grossProfit G 0 - searcherNetProfit grossProfit G c_hi = c_hi ∧
    searcherNetProfit grossProfit G c_hi < searcherNetProfit grossProfit G 0 ∧
    (0 < searcherNetProfit grossProfit G 0 ↔ G < grossProfit) ∧
    (0 < searcherNetProfit grossProfit G c_hi ↔ G + c_hi < grossProfit) ∧
    (G < grossProfit ∧ grossProfit ≤ G + c_hi →
      ¬ (0 < searcherNetProfit grossProfit G c_hi) ∧ 0 < searcherNetProfit grossProfit G 0) := by
  unfold searcherNetProfit
  refine ⟨by ring, by linarith, ⟨fun h => by linarith, fun h => by linarith⟩,
    ⟨fun h => by linarith, fun h => by linarith⟩, ?_⟩
  rintro ⟨h1, h2⟩
  exact ⟨by linarith, by linarith⟩

/-- **General Open Arb-Beacon vs Private Solo Trading Dominance (`↔`):**
For positive creator fee share `rho_c > 0` and protocol fee rate `fee > 0`, publishing a free
open arb-beacon strictly beats private solo trading with bounded capital `K_self`
**if and only if** attracted external volume satisfies
`V_ext > (y_self * K_self + C_beacon) / (rho_c * fee)`. -/
theorem creator_beacon_dominance_iff {rho_c fee V_ext C_beacon y_self K_self : ℝ}
    (hrho : 0 < rho_c) (hfee : 0 < fee) :
    creatorSoloProfit y_self K_self < creatorBeaconProfit rho_c fee V_ext C_beacon ↔
      beaconDominanceVolumeThreshold rho_c fee y_self K_self C_beacon < V_ext := by
  unfold creatorSoloProfit creatorBeaconProfit beaconDominanceVolumeThreshold
  have hrate : 0 < rho_c * fee := mul_pos hrho hfee
  rw [div_lt_iff₀ hrate]
  constructor <;> intro h <;> linarith

/-- **Creator 90 bps Rebate + Open Arb-Beacon Dominance Theorem (Live Kash Rate):**
At live Kash statutory creator share `rho_c = 90 / 100` (`90%`) and `fee = PROTOCOL_FEE_BPS / BPS`
(`100 bps`), net creator rebate is exact `90 / 10000` (`90 bps`), and open arb-beacon revenue
strictly beats solo trading with bounded capital `K_self` **if and only if**
`V_ext > (1000 / 9) * (y_self * K_self + C_beacon)` (when `C_beacon = 0`, equivalently external
volume multiple `V_ext / K_self > (1000 / 9) * y_self`). -/
theorem creator_90bps_rebate_beacon_dominance {V_ext C_beacon y_self K_self : ℝ} :
    (90 / 100 : ℝ) * ((PROTOCOL_FEE_BPS : ℝ) / (BPS : ℝ)) = 90 / 10000 ∧
    (creatorSoloProfit y_self K_self <
      creatorBeaconProfit (90 / 100) ((PROTOCOL_FEE_BPS : ℝ) / (BPS : ℝ)) V_ext C_beacon ↔
      (1000 / 9 : ℝ) * (y_self * K_self + C_beacon) < V_ext) := by
  have hrate : (90 / 100 : ℝ) * ((PROTOCOL_FEE_BPS : ℝ) / (BPS : ℝ)) = 90 / 10000 := by
    unfold PROTOCOL_FEE_BPS BPS; norm_num
  refine ⟨hrate, ?_⟩
  rw [creator_beacon_dominance_iff (by norm_num) (by unfold PROTOCOL_FEE_BPS BPS; norm_num)]
  unfold beaconDominanceVolumeThreshold
  rw [hrate]
  have hrew : (y_self * K_self + C_beacon) / (90 / 10000 : ℝ) =
      (1000 / 9 : ℝ) * (y_self * K_self + C_beacon) := by ring
  rw [hrew]

/-- **Concrete Creator 90 bps + Open Arb-Beacon Witnesses:**
1. `#143` monthly calibration: `K_self = $500`, `y_self = 10%` (`$50` solo profit),
   `C_beacon = $2`, `V_ext = $25,000` -> open beacon nets `$223 > $50` (`4.46x` solo profit!).
2. Live Kash 40-market creator snapshot (`V_ext = $7,112`, `K_self = $1,000`, `y_self = 2%`,
   `C_beacon = $1`): open beacon nets `$63.008 > $20` (`3.15x` solo profit!), while driving
   searcher discovery cost from `$0.50` to `$0` unlocks an opportunity of `$0.25` above `$0.05` gas. -/
theorem witness_creator_90bps_beacon_dominance :
    creatorBeaconProfit (90 / 100) ((PROTOCOL_FEE_BPS : ℝ) / (BPS : ℝ)) 25000 2 = 223 ∧
    creatorSoloProfit (1 / 10) 500 = 50 ∧
    creatorSoloProfit (1 / 10) 500 <
      creatorBeaconProfit (90 / 100) ((PROTOCOL_FEE_BPS : ℝ) / (BPS : ℝ)) 25000 2 ∧
    creatorSoloProfit (2 / 100) 1000 <
      creatorBeaconProfit (90 / 100) ((PROTOCOL_FEE_BPS : ℝ) / (BPS : ℝ)) 7112 1 ∧
    ¬ (0 < searcherNetProfit (1 / 4) (1 / 20) (1 / 2)) ∧
    0 < searcherNetProfit (1 / 4) (1 / 20) 0 := by
  have h90 := creator_90bps_rebate_beacon_dominance (V_ext := 25000) (C_beacon := 2)
    (y_self := 1 / 10) (K_self := 500)
  have hlive := creator_90bps_rebate_beacon_dominance (V_ext := 7112) (C_beacon := 1)
    (y_self := 2 / 100) (K_self := 1000)
  have hdisc := beacon_unlocks_searcher_entry (grossProfit := 1 / 4) (G := 1 / 20) (c_hi := 1 / 2)
    (by norm_num)
  have hunlock := hdisc.2.2.2.2 ⟨by norm_num, by norm_num⟩
  refine ⟨?_, ?_, h90.2.mpr (by norm_num), hlive.2.mpr (by norm_num), hunlock.1, hunlock.2⟩
  · unfold creatorBeaconProfit PROTOCOL_FEE_BPS BPS; norm_num
  · unfold creatorSoloProfit; norm_num

/-! ## 4. Self-Funding Keeper / Cranker Bounty Solvency Theorems -/

/-- **General Self-Funding Keeper / Cranker Bounty Solvency Theorem (`↔`):**
Given vault backing `B`, liabilities `L` (`surplus = B - L`), keeper execution gas `gas > 0`,
and keeper tip `tip`:
1. Strictly positive keeper profit (`tip > gas`) AND strict post-tip vault surplus (`B - tip > L`)
   with `0 < tip` hold simultaneously **if and only if** `gas < tip ∧ tip < B - L`.
2. Strictly positive keeper profit (`tip > gas`) AND post-tip vault solvency (`B - tip >= L`)
   with `0 < tip` hold simultaneously **if and only if** `gas < tip ∧ tip <= B - L`.
3. A strictly solvent self-funding tip exists **if and only if** `gas < B - L`. -/
theorem self_funding_keeper_bounty_iff {B L gas tip : ℝ} (hgas : 0 < gas) :
    ((0 < tip ∧ gas < tip ∧ L < B - tip) ↔ (gas < tip ∧ tip < B - L)) ∧
    ((0 < tip ∧ gas < tip ∧ L ≤ B - tip) ↔ (gas < tip ∧ tip ≤ B - L)) ∧
    ((∃ t : ℝ, 0 < t ∧ gas < t ∧ L < B - t) ↔ gas < B - L) := by
  refine ⟨⟨fun ⟨_, h1, h2⟩ => ⟨h1, by linarith⟩, fun ⟨h1, h2⟩ => ⟨lt_trans hgas h1, h1, by linarith⟩⟩,
    ⟨fun ⟨_, h1, h2⟩ => ⟨h1, by linarith⟩, fun ⟨h1, h2⟩ => ⟨lt_trans hgas h1, h1, by linarith⟩⟩, ?_⟩
  constructor
  · rintro ⟨t, _, h1, h2⟩
    linarith
  · intro hlt
    refine ⟨(gas + (B - L)) / 2, by linarith, by linarith, by linarith⟩

/-- **Proportional Capped Bounty Unconditional Solvency:**
Setting `tip = min (beta * (B - L)) tip_cap` with `0 < beta < 1`, `0 < tip_cap`, and `0 < B - L`
UNCONDITIONALLY guarantees `0 < tip < B - L` (strict post-tip vault solvency `L < B - tip`),
and yields strictly positive keeper profit `gas < tip` iff `gas < beta * (B - L) ∧ gas < tip_cap`. -/
theorem proportional_bounty_unconditional_solvency {B L beta tip_cap gas : ℝ}
    (hS : 0 < B - L) (hbeta0 : 0 < beta) (hbeta1 : beta < 1) (hcap : 0 < tip_cap) :
    let tip := min (beta * (B - L)) tip_cap
    0 < tip ∧ tip < B - L ∧ L < B - tip ∧
    (gas < tip ↔ gas < beta * (B - L) ∧ gas < tip_cap) := by
  intro tip
  have h1 : 0 < beta * (B - L) := mul_pos hbeta0 hS
  have h2 : beta * (B - L) < B - L := by nlinarith
  have hpos : 0 < tip := lt_min h1 hcap
  have hlt : tip < B - L := lt_of_le_of_lt (min_le_left _ _) h2
  exact ⟨hpos, hlt, by linarith, lt_min_iff⟩

/-- **1a. `harvest_and_burn_fees` (`kash_wrap` / `toro-kSH`) Continuous Keeper & NAV-Appreciation Solvency:**
Given intact vault reserve `B > 0`, share supply `S_tot > 0`, withheld fee shares `F_fee < S_tot`,
keeper share tip `tip_sh`, per-share `nav = B / S_tot`, and `gas > 0`:
Burning `F_burn = F_fee - tip_sh` shares leaves reserve `B` 100% intact, and BOTH
(a) strictly positive keeper profit (`tip_sh * nav > gas`) AND
(b) strict post-harvest NAV appreciation (`B / (S_tot - F_burn) > B / S_tot`)
hold simultaneously **if and only if** `gas / nav < tip_sh < F_fee`.
See `harvest_and_burn_wrapVault_nat_solvency` immediately below for the general `ℕ`
`KashCore.WrapVault` bridge. -/
theorem harvest_and_burn_keeper_solvency {B S_tot F_fee tip_sh gas : ℝ}
    (hB : 0 < B) (hS : 0 < S_tot) (hFlt : F_fee < S_tot) (hgas : 0 < gas) :
    let nav := B / S_tot
    let F_burn := F_fee - tip_sh
    ((0 < tip_sh ∧ gas < tip_sh * nav ∧ nav < B / (S_tot - F_burn)) ↔
      (gas / nav < tip_sh ∧ tip_sh < F_fee)) := by
  intro nav F_burn
  have hnav : 0 < nav := div_pos hB hS
  constructor
  · rintro ⟨ht0, hprof, happ⟩
    have hgt : gas / nav < tip_sh := (div_lt_iff₀ hnav).mpr hprof
    have hrem_pos : 0 < S_tot - F_burn := by
      dsimp [F_burn]
      linarith
    have hlt_S : S_tot - F_burn < S_tot := by
      have hdiv : B / S_tot < B / (S_tot - F_burn) := happ
      rw [div_lt_div_iff₀ hS hrem_pos] at hdiv
      have : B * (S_tot - F_burn) < B * S_tot := by linarith
      exact (mul_lt_mul_iff_right₀ hB).mp this
    exact ⟨hgt, by dsimp [F_burn] at hlt_S; linarith⟩
  · rintro ⟨hgt, hlt⟩
    have ht0 : 0 < tip_sh := lt_trans (div_pos hgas hnav) hgt
    have hprof : gas < tip_sh * nav := (div_lt_iff₀ hnav).mp hgt
    have hrem_pos : 0 < S_tot - F_burn := by dsimp [F_burn]; linarith
    have hrem_lt : S_tot - F_burn < S_tot := by dsimp [F_burn]; linarith
    have happ : nav < B / (S_tot - F_burn) := by
      dsimp [nav]
      rw [div_lt_div_iff₀ hS hrem_pos]
      exact mul_lt_mul_of_pos_left hrem_lt hB
    exact ⟨ht0, hprof, happ⟩

/-- **1b. General Integer `KashCore.WrapVault` `harvest_and_burn_fees` Bridge (`ℕ`):**
For ANY `v : KashCore.WrapVault` with `0 < v.posBalance`, 1:1 backing `v.totalSupply <= v.posBalance`,
withheld fee shares `feeShares <= v.totalSupply`, and keeper tip `tipShares < feeShares`, burning
the net shares `burnShares = feeShares - tipShares > 0` via `v.burnFee` preserves 1:1 backing
(`v'.totalSupply <= v'.posBalance`) AND strictly appreciates backing per share via
`KashCore.WrapVault.burnFee_strictly_appreciates`. -/
theorem harvest_and_burn_wrapVault_nat_solvency (v : WrapVault) {feeShares tipShares : ℕ}
    (hB : 0 < v.posBalance) (hback : v.totalSupply ≤ v.posBalance)
    (htip : tipShares < feeShares) (hf_le : feeShares ≤ v.totalSupply) :
    let v' := v.burnFee (feeShares - tipShares)
    0 < feeShares - tipShares ∧
    v'.totalSupply ≤ v'.posBalance ∧
    v.posBalance * v'.totalSupply < v'.posBalance * v.totalSupply := by
  intro v'
  have hburn_pos : 0 < feeShares - tipShares := by omega
  have hburn_le : feeShares - tipShares ≤ v.totalSupply := by omega
  exact ⟨hburn_pos, (WrapVault.burnFee_invariants v (feeShares - tipShares)).1 hback,
    WrapVault.burnFee_strictly_appreciates v hB hburn_pos hburn_le⟩

/-- **2. `crank_liquidate` (`kash_lending`) Keeper Bonus & Zero-Bad-Debt Solvency:**
Given collateral realized exit value `V_exit`, debt `D_debt > 0`, liquidation bonus rate `b_liq`,
keeper tip `tip = b_liq * D_debt`, and `gas > 0`:
Strictly positive keeper profit (`tip > gas`) AND strict post-tip lender solvency
(`V_exit - tip >= D_debt`) hold simultaneously **if and only if**
`gas / D_debt < b_liq <= (V_exit - D_debt) / D_debt`. -/
theorem crank_liquidate_keeper_solvency {V_exit D_debt b_liq gas : ℝ}
    (hD : 0 < D_debt) (hgas : 0 < gas) :
    let tip := b_liq * D_debt
    (0 < tip ∧ gas < tip ∧ D_debt ≤ V_exit - tip) ↔
      (gas / D_debt < b_liq ∧ b_liq ≤ (V_exit - D_debt) / D_debt) := by
  intro tip
  rw [self_funding_keeper_bounty_iff hgas |>.2.1]
  dsimp [tip]
  rw [div_lt_iff₀ hD, le_div_iff₀ hD]

/-- **3. `cancel_opt_trigger_cancel` (`kash_cancel_opt`) Isolated Bounty Escrow & Combined Solvency:**
With isolated cancel-bounty escrow `E_bounty > 0`, separately backed settlement reserve
`B_cancel >= L_cancel`, bounty payout share `alpha_b`, keeper payout `tip = alpha_b * E_bounty`,
and `gas > 0`:
1. Strictly positive keeper profit (`0 < tip ∧ gas < tip`) AND non-negative post-tip bounty
   escrow (`0 <= E_bounty - tip`) hold simultaneously **if and only if**
   `gas / E_bounty < alpha_b <= 1`.
2. Whenever `alpha_b <= 1`, the remaining bounty escrow `E_bounty - tip >= 0` guarantees
   combined post-tip vault backing covers both settlement reserve `B_cancel` and liabilities
   `L_cancel` (`B_cancel <= B_cancel + (E_bounty - tip)` and `L_cancel <= B_cancel + (E_bounty - tip)`). -/
theorem cancel_opt_bounty_solvency {B_cancel L_cancel E_bounty alpha_b gas : ℝ}
    (hsolv : L_cancel ≤ B_cancel) (hE : 0 < E_bounty) (hgas : 0 < gas) :
    let tip := alpha_b * E_bounty
    ((0 < tip ∧ gas < tip ∧ 0 ≤ E_bounty - tip) ↔
      (gas / E_bounty < alpha_b ∧ alpha_b ≤ 1)) ∧
    (alpha_b ≤ 1 →
      0 ≤ E_bounty - tip ∧
      B_cancel ≤ B_cancel + (E_bounty - tip) ∧
      L_cancel ≤ B_cancel + (E_bounty - tip)) := by
  intro tip
  constructor
  · constructor
    · rintro ⟨_, hprof, hesc⟩
      dsimp [tip] at hprof hesc
      refine ⟨(div_lt_iff₀ hE).mpr hprof, ?_⟩
      nlinarith
    · rintro ⟨hgt, hle1⟩
      have hprof : gas < tip := by
        dsimp [tip]; exact (div_lt_iff₀ hE).mp hgt
      have hpos : 0 < tip := lt_trans hgas hprof
      have hesc : 0 ≤ E_bounty - tip := by dsimp [tip]; nlinarith
      exact ⟨hpos, hprof, hesc⟩
  · intro hle1
    have hesc : 0 ≤ E_bounty - tip := by dsimp [tip]; nlinarith
    exact ⟨hesc, by linarith, by linarith⟩

/-- Linear Dutch-auction discount schedule for `kash_carry` post-freeze RFQ fills:
`d(t) = d_min + (d_max - d_min) * (t / T_auc)`. -/
noncomputable def carryDutchDiscount (d_min d_max T_auc t : ℝ) : ℝ :=
  d_min + (d_max - d_min) * (t / T_auc)

/-- **4. `carry` Dutch-Auction RFQ Tip & Vault Solvency Theorem (`kash_carry`):**
Given frozen settlement payout `V_frozen > 0`, Dutch-auction window `T_auc > 0`, discount bounds
`0 < d_min < d_max < 1`, LP carry obligation `L_carry <= (1 - d_max) * V_frozen`, and `gas > 0`:
1. `carryDutchDiscount` is strictly increasing on `[0, T_auc]` and bounded in `[d_min, d_max]`.
2. At EVERY time `t ∈ [0, T_auc]`, filler spread `tip(t) = carryDutchDiscount * V_frozen`
   satisfies `0 < tip(t) < V_frozen` AND strict post-tip vault solvency `L_carry <= V_frozen - tip(t)`.
3. Filler/keeper profit `gas < tip(t)` holds **if and only if** `gas / V_frozen < carryDutchDiscount d_min d_max T_auc t`. -/
theorem carry_dutch_auction_keeper_solvency
    {V_frozen d_min d_max T_auc L_carry gas : ℝ}
    (hV : 0 < V_frozen) (hT : 0 < T_auc) (hd0 : 0 < d_min) (hd_lt : d_min < d_max) (hd1 : d_max < 1)
    (hL : L_carry ≤ (1 - d_max) * V_frozen) :
    StrictMonoOn (carryDutchDiscount d_min d_max T_auc) (Set.Icc 0 T_auc) ∧
    (∀ t ∈ Set.Icc 0 T_auc,
      let tip := carryDutchDiscount d_min d_max T_auc t * V_frozen
      d_min ≤ carryDutchDiscount d_min d_max T_auc t ∧
      carryDutchDiscount d_min d_max T_auc t ≤ d_max ∧
      0 < tip ∧ tip < V_frozen ∧ L_carry ≤ V_frozen - tip ∧
      (gas < tip ↔ gas / V_frozen < carryDutchDiscount d_min d_max T_auc t)) := by
  constructor
  · intro t1 _ t2 _ hlt
    unfold carryDutchDiscount
    have hdiv : t1 / T_auc < t2 / T_auc := div_lt_div_of_pos_right hlt hT
    have hdiff : 0 < d_max - d_min := by linarith
    have hmul := mul_lt_mul_of_pos_left hdiv hdiff
    linarith
  · intro t ht tip
    have hfrac0 : 0 ≤ t / T_auc := div_nonneg ht.1 hT.le
    have hfrac1 : t / T_auc ≤ 1 := (div_le_one hT).mpr ht.2
    have hd_ge : d_min ≤ carryDutchDiscount d_min d_max T_auc t := by
      unfold carryDutchDiscount; nlinarith
    have hd_le : carryDutchDiscount d_min d_max T_auc t ≤ d_max := by
      unfold carryDutchDiscount; nlinarith
    have htip_pos : 0 < tip := mul_pos (lt_of_lt_of_le hd0 hd_ge) hV
    have htip_lt : tip < V_frozen := by
      dsimp [tip]; nlinarith
    have hsolv : L_carry ≤ V_frozen - tip := by
      dsimp [tip]; nlinarith
    have hiff : gas < tip ↔ gas / V_frozen < carryDutchDiscount d_min d_max T_auc t := by
      dsimp [tip]
      rw [div_lt_iff₀ hV]
    exact ⟨hd_ge, hd_le, htip_pos, htip_lt, hsolv, hiff⟩

/-- **Concrete Self-Funding Keeper Solvency Witness (ALL 4 Monolith Keepers + Integer Burn + Proportional Bounty):**
Instantiates EVERY keeper theorem in Section 4 at live Solana gas `gas = $0.05` (`1 / 20`):
0. `proportional_bounty_unconditional_solvency`: `B = 1200`, `L = 1000`, `beta = 10%`, `tip_cap = 50`
   (`tip = $20 ∈ ($0.05, $200)`, strict post-tip surplus `$1,000 < $1,180`).
1. `harvest_and_burn_fees`: `B = 10000`, `S_tot = 10000` (`nav = 1`), `F_fee = 25`, `tip_sh = 1`
   (`+$0.95` keeper profit, strict NAV jump `1 -> 10000/9976 > 1`), PLUS general `ℕ`
   `harvest_and_burn_wrapVault_nat_solvency` (`totalSupply = 10000 -> 9976`, backing preserved & strictly appreciated).
2. `crank_liquidate`: `V_exit = 1200`, `D_debt = 1000`, `b_liq = 5%` (`tip = $50 > $0.05`,
   post-tip backing `$1,150 >= $1,000` debt, zero bad debt).
3. `cancel_opt_trigger_cancel`: `B_cancel = 5000`, `L_cancel = 5000`, `E_bounty = 10`,
   `alpha_b = 1` (`tip = $10 > $0.05`, combined solvency `5000 <= 5000 + (10 - 10)`).
4. `carry` Dutch auction: `V_frozen = 1000`, `d_min = 50 bps`, `d_max = 300 bps`, `T_auc = 100`,
   `L_carry = 960`, at `t = 50` (`d = 175 bps`, `tip = $17.50 > $0.05`, post-tip `$982.50 >= $960`). -/
theorem witness_all_four_keepers_solvent :
    let gas : ℝ := 1 / 20
    (0 < min ((1 / 10 : ℝ) * (1200 - 1000)) 50 ∧
      gas < min ((1 / 10 : ℝ) * (1200 - 1000)) 50 ∧
      (1000 : ℝ) < 1200 - min ((1 / 10 : ℝ) * (1200 - 1000)) 50) ∧
    (0 < (1 : ℝ) ∧ gas < (1 : ℝ) * (10000 / 10000) ∧
      (10000 / 10000 : ℝ) < 10000 / (10000 - (25 - 1))) ∧
    (let v : WrapVault := ⟨10000, 10000, 0⟩;
      (v.burnFee (25 - 1)).totalSupply ≤ (v.burnFee (25 - 1)).posBalance ∧
      v.posBalance * (v.burnFee (25 - 1)).totalSupply < (v.burnFee (25 - 1)).posBalance * v.totalSupply) ∧
    (0 < (5 / 100 : ℝ) * 1000 ∧ gas < (5 / 100 : ℝ) * 1000 ∧ (1000 : ℝ) ≤ 1200 - (5 / 100) * 1000) ∧
    (0 < (1 : ℝ) * 10 ∧ gas < (1 : ℝ) * 10 ∧ 0 ≤ (10 : ℝ) - 1 * 10 ∧
      (5000 : ℝ) ≤ 5000 + (10 - 1 * 10)) ∧
    (carryDutchDiscount (50 / 10000) (300 / 10000) 100 50 = 175 / 10000 ∧
      gas < carryDutchDiscount (50 / 10000) (300 / 10000) 100 50 * 1000 ∧
      (960 : ℝ) ≤ 1000 - carryDutchDiscount (50 / 10000) (300 / 10000) 100 50 * 1000) := by
  dsimp only
  have h0 := proportional_bounty_unconditional_solvency (B := 1200) (L := 1000)
    (beta := 1 / 10) (tip_cap := 50) (gas := 1 / 20)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num)
  have h1 := (harvest_and_burn_keeper_solvency (B := 10000) (S_tot := 10000) (F_fee := 25)
    (tip_sh := 1) (gas := 1 / 20) (by norm_num) (by norm_num) (by norm_num)
    (by norm_num)).mpr (by norm_num)
  have h1_int := harvest_and_burn_wrapVault_nat_solvency ⟨10000, 10000, 0⟩
    (feeShares := 25) (tipShares := 1) (by norm_num) (by norm_num) (by norm_num) (by norm_num)
  have h2 := (crank_liquidate_keeper_solvency (V_exit := 1200) (D_debt := 1000)
    (b_liq := 5 / 100) (gas := 1 / 20) (by norm_num) (by norm_num)).mpr (by norm_num)
  have h3 := cancel_opt_bounty_solvency (B_cancel := 5000) (L_cancel := 5000)
    (E_bounty := 10) (alpha_b := 1) (gas := 1 / 20) (by norm_num) (by norm_num) (by norm_num)
  have h3_iff := h3.1.mpr (by norm_num)
  have h3_solv := h3.2 le_rfl
  have h4 := (carry_dutch_auction_keeper_solvency (V_frozen := 1000) (d_min := 50 / 10000)
    (d_max := 300 / 10000) (T_auc := 100) (L_carry := 960) (gas := 1 / 20)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)).2
    50 ⟨by norm_num, by norm_num⟩
  have hd50 : carryDutchDiscount (50 / 10000) (300 / 10000) 100 50 = 175 / 10000 := by
    unfold carryDutchDiscount; norm_num
  refine ⟨⟨h0.1, h0.2.2.2.mpr (by norm_num), h0.2.2.1⟩, h1, ⟨h1_int.2.1, h1_int.2.2⟩, h2,
    ⟨h3_iff.1, h3_iff.2.1, h3_iff.2.2, h3_solv.2.2⟩,
    ⟨hd50, h4.2.2.2.2.2.mpr (by rw [hd50]; norm_num), h4.2.2.2.2.1⟩⟩

end KashArbEq.FlashAndBeacon

