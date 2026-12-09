import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import KashCore.Defs
import KashLongtail.KSetLeverage

/-!
# Longtail W Structural Edge Extensions

Machine-checked Lean 4.36.0 proofs of four structural Kash longtail edges discovered
jointly with `@longtail-hunter`:
1. **Pigeonhole-Dropped Subset Floor:** Holding `(q, ..., q)` on a subset `T ⊆ Fin n`
   omitting `m_drop = (univ \ T).card < k` high-supply favorites in a `k`-winner market
   guarantees `|W ∩ T| ≥ k - m_drop` winning shares and unconditional resolution floor
   `≥ (k - m_drop) * λ * q / √(k * n)`.
2. **`harvest_genesis` Recovery Floor & Max Extractable Genesis Subsidy:**
   Treasury's equal-share genesis leg `(R_0, ..., R_0)` recovers at least `λ' * R_0 / √n`
   across arbitrary trades and terminal states, bounding net extractable genesis subsidy
   by `R_0 * (1 - 1 / √n)` (whenever `λ' ≥ 1`).
3. **L1 UI Probability vs L2 Quadratic Capital Share Distortion:**
   Kash UI displays `P_UI_i = p_i / ∑ p_j = s_i / ∑ s_j` (L1), whereas static marginal
   odds-implied win probability is `π_i = w_i s_i^2 / A = s_i^2 / ∑ s_j^2` (L2).
   For binary skew `ρ = s_1 / s_0 ∈ (0, 1)`, `P_UI_1 - π_1 = ρ(1 - ρ) / ((1 + ρ)(1 + ρ^2)) > 0`,
   with exact `+15%` (`3/20`) witness at `ρ = 1/3` (`25%` UI vs `10%` true L2 share).
4. **Binary kSET Cancellation-vs-Favorite Peak:**
   For `s_0 > s_1 > 0` (`ρ = s_1 / s_0 ∈ (0, 1)`), kSET cancellation ALWAYS beats
   favorite-win resolution: `cancel / res_0 = (1 + ρ) / (1 + ρ^2) > 1`, attaining its
   exact global maximum `(1 + √2) / 2` (`+20.71%`) uniquely at `ρ = √2 - 1`.
-/

namespace KashLongtail.LongtailExtensions

open scoped BigOperators
open KashCore KashCore.RealMarket

private lemma A_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.A := by
  rcases hm with ⟨hn, hw, _, hs, _, _, _⟩
  unfold RealMarket.A aggregateR
  exact Finset.sum_pos (fun i _ => mul_pos (hw i) (sq_pos_of_pos (hs i)))
    ⟨⟨0, by omega⟩, Finset.mem_univ _⟩

private lemma norm_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.norm :=
  Real.sqrt_pos.mpr (A_pos hm)

private lemma uniform_A_mul_n {n : ℕ} {m : RealMarket n} (hm : m.Valid) (hu : m.Uniform) :
    (n : ℝ) * m.A = ∑ i : Fin n, (m.s i) ^ 2 := by
  have hn : (n : ℝ) ≠ 0 := by have := hm.1; positivity
  unfold RealMarket.A aggregateR
  rw [Finset.mul_sum]
  refine Finset.sum_congr rfl (fun i _ => ?_)
  rw [hu i]; field_simp [hn]

private lemma sq_sum_le_card_mul_sum_sq_local {n : ℕ} (W : Finset (Fin n)) (f : Fin n → ℝ) :
    (∑ i ∈ W, f i) ^ 2 ≤ (W.card : ℝ) * ∑ i ∈ W, (f i) ^ 2 := by
  have hnn : (0 : ℝ) ≤ ∑ i ∈ W, ∑ j ∈ W, (f i - f j) ^ 2 :=
    Finset.sum_nonneg fun i _ => Finset.sum_nonneg fun j _ => sq_nonneg _
  have hexp :
      ∑ i ∈ W, ∑ j ∈ W, (f i - f j) ^ 2 =
        2 * ((W.card : ℝ) * ∑ i ∈ W, (f i) ^ 2 - (∑ i ∈ W, f i) ^ 2) := by
    have hinner : ∀ i ∈ W,
        ∑ j ∈ W, (f i - f j) ^ 2 =
          (W.card : ℝ) * (f i) ^ 2 - 2 * f i * (∑ j ∈ W, f j) + ∑ j ∈ W, (f j) ^ 2 := by
      intro i _
      have h1 : ∀ j ∈ W, (f i - f j) ^ 2 = (f i) ^ 2 - 2 * f i * f j + (f j) ^ 2 := by
        intro j _; ring
      rw [Finset.sum_congr rfl h1, Finset.sum_add_distrib, Finset.sum_sub_distrib,
          Finset.sum_const, nsmul_eq_mul, ← Finset.mul_sum]
    rw [Finset.sum_congr rfl hinner, Finset.sum_add_distrib, Finset.sum_sub_distrib,
        ← Finset.mul_sum, ← Finset.sum_mul, ← Finset.mul_sum, Finset.sum_const, nsmul_eq_mul]
    ring
  linarith

/-! ## 1. Pigeonhole-Dropped Subset Arbitrage Floor -/

/-- Portfolio holding `q` on every outcome in subset `T` and `0` on dropped outcomes `univ \ T`. -/
def subsetPortfolio {n : ℕ} (T : Finset (Fin n)) (q : ℝ) : Fin n → ℝ :=
  fun i => if i ∈ T then q else 0

/-- **Pigeonhole-Dropped Subset Floor Theorem:**
    In an `n`-outcome uniform market with `k`-winner mask `W` (`W.Nonempty`), a holder of
    `subsetPortfolio T q` omitting `m_drop = (Finset.univ \ T).card` outcomes (`m_drop ≤ W.card`)
    receives at least `(W.card - m_drop) * λ * q / √(W.card * n)` under ANY winning mask `W`. -/
theorem pigeonhole_dropped_subset_floor {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) {q : ℝ} (hq : 0 < q)
    (W T : Finset (Fin n)) (hW : W.Nonempty)
    (hdrop : (Finset.univ \ T).card ≤ W.card) :
    ((W.card : ℝ) - ((Finset.univ \ T).card : ℝ)) * m.lambda * q /
        Real.sqrt ((W.card : ℝ) * (n : ℝ)) ≤
      m.multiWinnerPayout W (subsetPortfolio T q) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by have := hm.1; positivity
  have hk_nat : 1 ≤ W.card := Finset.one_le_card.mpr hW
  have hk_pos : (0 : ℝ) < (W.card : ℝ) := by positivity
  have hA : 0 < m.A := A_pos hm
  have hnorm : 0 < m.norm := norm_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hS_pos : 0 < ∑ i ∈ W, m.s i := Finset.sum_pos (fun i _ => hm.2.2.2.1 i) hW
  -- Pigeonhole: W ⊆ (W ∩ T) ∪ (univ \ T)
  have hsub : W ⊆ (W ∩ T) ∪ (Finset.univ \ T) := by
    intro i hi
    by_cases hT : i ∈ T
    · exact Finset.mem_union_left _ (Finset.mem_inter.mpr ⟨hi, hT⟩)
    · exact Finset.mem_union_right _ (Finset.mem_sdiff.mpr ⟨Finset.mem_univ i, hT⟩)
  have hcard_nat : W.card ≤ (W ∩ T).card + (Finset.univ \ T).card :=
    le_trans (Finset.card_le_card hsub) (Finset.card_union_le _ _)
  have hcard_real : (W.card : ℝ) - ((Finset.univ \ T).card : ℝ) ≤ ((W ∩ T).card : ℝ) := by
    have : (W.card : ℝ) ≤ ((W ∩ T).card : ℝ) + ((Finset.univ \ T).card : ℝ) := by
      exact_mod_cast hcard_nat
    linarith
  have hnum_nonneg : 0 ≤ (W.card : ℝ) - ((Finset.univ \ T).card : ℝ) := by
    have : ((Finset.univ \ T).card : ℝ) ≤ (W.card : ℝ) := by exact_mod_cast hdrop
    linarith
  -- Cauchy-Schwarz denominator bound
  have hcs := sq_sum_le_card_mul_sum_sq_local W m.s
  have hsub_sq : ∑ i ∈ W, (m.s i) ^ 2 ≤ ∑ i : Fin n, (m.s i) ^ 2 :=
    Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ W) (fun i _ _ => sq_nonneg _)
  have hsq_bound : (∑ i ∈ W, m.s i) ^ 2 ≤ ((W.card : ℝ) * (n : ℝ)) * m.A := by
    have := mul_le_mul_of_nonneg_left hsub_sq hk_pos.le
    rw [← uniform_A_mul_n hm hu] at this
    linarith
  have hS_le : ∑ i ∈ W, m.s i ≤ Real.sqrt ((W.card : ℝ) * (n : ℝ)) * m.norm := by
    unfold RealMarket.norm
    rw [← Real.sqrt_mul (by positivity)]
    have hseq : ∑ i ∈ W, m.s i = Real.sqrt ((∑ i ∈ W, m.s i) ^ 2) := (Real.sqrt_sq hS_pos.le).symm
    rw [hseq]
    exact Real.sqrt_le_sqrt hsq_bound
  -- Evaluate numerator ∑_{i ∈ W} subsetPortfolio T q i = (W ∩ T).card * q
  have hsum_port : ∑ i ∈ W, subsetPortfolio T q i = ((W ∩ T).card : ℝ) * q := by
    unfold subsetPortfolio
    rw [Finset.sum_ite_mem, Finset.sum_const, nsmul_eq_mul]
  unfold RealMarket.multiWinnerPayout RealMarket.lambda
  rw [hsum_port]
  have hkn_pos : 0 < Real.sqrt ((W.card : ℝ) * (n : ℝ)) := Real.sqrt_pos.mpr (by positivity)
  have hleft :
      ((W.card : ℝ) - ((Finset.univ \ T).card : ℝ)) * (m.R / m.norm) * q /
          Real.sqrt ((W.card : ℝ) * (n : ℝ)) =
        m.R * (((W.card : ℝ) - ((Finset.univ \ T).card : ℝ)) * q) /
          (Real.sqrt ((W.card : ℝ) * (n : ℝ)) * m.norm) := by
    field_simp [hnorm.ne', hkn_pos.ne']
  rw [hleft]
  calc m.R * (((W.card : ℝ) - ((Finset.univ \ T).card : ℝ)) * q) /
        (Real.sqrt ((W.card : ℝ) * (n : ℝ)) * m.norm)
      ≤ m.R * (((W ∩ T).card : ℝ) * q) / (Real.sqrt ((W.card : ℝ) * (n : ℝ)) * m.norm) := by
        refine div_le_div_of_nonneg_right ?_ (by positivity)
        exact mul_le_mul_of_nonneg_left (mul_le_mul_of_nonneg_right hcard_real hq.le) hR.le
    _ ≤ m.R * (((W ∩ T).card : ℝ) * q) / (∑ i ∈ W, m.s i) :=
        div_le_div_of_nonneg_left (by positivity) hS_pos hS_le

/-- Concrete non-vacuous witness for `pigeonhole_dropped_subset_floor`:
    4-outcome 2-winner market (`s = ![1000, 10, 10, 10]`, `R = 1000`, uniform `w = 1/4`)
    omitting favorite outcome `0` (`T = {1, 2, 3}`, `m_drop = 1 < 2 = k`): under worst-case
    mask `W = {0, 1}`, guaranteed floor `(2 - 1) * λ * 1 / √8 > 0` holds strictly. -/
theorem witness_pigeonhole_dropped_subset :
    let m : RealMarket 4 :=
      { w := uniformWeight 4
        s := ![1000, 10, 10, 10]
        R := 1000
        sellFeeRate := 1 / 200 }
    let W : Finset (Fin 4) := {0, 1}
    let T : Finset (Fin 4) := {1, 2, 3}
    m.Valid ∧ m.Uniform ∧
    ((W.card : ℝ) - ((Finset.univ \ T).card : ℝ)) * m.lambda * 1 /
        Real.sqrt ((W.card : ℝ) * (4 : ℝ)) ≤
      m.multiWinnerPayout W (subsetPortfolio T 1) := by
  intro m W T
  have hval : m.Valid := by
    refine ⟨by norm_num, ?_, ?_, ?_, by norm_num [m], by norm_num [m], by norm_num [m]⟩
    · intro i; unfold m uniformWeight; norm_num
    · unfold m uniformWeight; rw [Fin.sum_univ_four]; norm_num
    · intro i; fin_cases i <;> norm_num [m]
  have hunif : m.Uniform := fun _ => rfl
  have hW : W.Nonempty := ⟨0, by simp [W]⟩
  have hdrop : (Finset.univ \ T).card ≤ W.card := by decide
  exact ⟨hval, hunif, pigeonhole_dropped_subset_floor hval hunif (by norm_num) W T hW hdrop⟩

/-! ## 2. `harvest_genesis` End-to-End Recovery Floor & Max Extractable Genesis Subsidy -/

/-- Canonical `n`-outcome uniform genesis `RealMarket` seeded with `R_0 > 0`
    (`s_i = R_0` for all `i`, `R = R_0`, `w_i = 1 / n`, `λ_0 = 1`). -/
noncomputable def genesisRealMarket (n : ℕ) (R0 sellFeeRate : ℝ) : RealMarket n :=
  { w := uniformWeight n
    s := fun _ => R0
    R := R0
    sellFeeRate := sellFeeRate }

/-- A uniform genesis market with `2 ≤ n`, `0 < R0`, `sellFeeRate ∈ [0, 1)` is valid,
    uniform, and has exact liquidity coefficient `λ_0 = 1`. -/
theorem genesisRealMarket_valid_uniform_lambda {n : ℕ} (hn : 2 ≤ n)
    {R0 sellFeeRate : ℝ} (hR0 : 0 < R0) (hsf0 : 0 ≤ sellFeeRate) (hsf1 : sellFeeRate < 1) :
    (genesisRealMarket n R0 sellFeeRate).Valid ∧
    (genesisRealMarket n R0 sellFeeRate).Uniform ∧
    (genesisRealMarket n R0 sellFeeRate).lambda = 1 := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by positivity
  have hw_sum : ∑ _i : Fin n, uniformWeight n _i = 1 := by
    unfold uniformWeight
    rw [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul]
    field_simp [hn_pos.ne']
  have hA : (genesisRealMarket n R0 sellFeeRate).A = R0 ^ 2 := by
    unfold RealMarket.A aggregateR genesisRealMarket uniformWeight
    dsimp only
    rw [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul]
    field_simp [hn_pos.ne']
  refine ⟨⟨hn, fun _ => div_pos one_pos hn_pos, hw_sum, fun _ => hR0, hR0, hsf0, hsf1⟩,
    fun _ => rfl, ?_⟩
  unfold RealMarket.lambda RealMarket.norm
  rw [hA, Real.sqrt_sq hR0.le]
  exact div_self hR0.ne'

/-- **End-to-End Genesis Subsidy Ceiling Theorem (Derived from Genesis + Arbitrary Trades):**
    Starting from `m0 = genesisRealMarket n R0 sellFeeRate`, across ANY reachable future market
    state `m'` (`KSetLeverage.Reachable m0 m'`, arbitrary buys, sells, and freeze):
    1. `1 ≤ m'.lambda` is derived directly from genesis `λ_0 = 1` and `Reachable` monotonicity.
    2. Under ANY single-winner resolution `i`, treasury recovers strictly `> R_0 / √n`,
       bounding net genesis subsidy `< R_0 * (1 - 1 / √n)`.
    3. Under ANY multi-winner resolution `W` (`W.Nonempty`), treasury recovers `≥ R_0 / √n`,
       bounding net genesis subsidy `≤ R_0 * (1 - 1 / √n)`.
    4. Under cancellation at `m'`, treasury recovers strictly `> R_0 / √n`,
       bounding net genesis subsidy `< R_0 * (1 - 1 / √n)`. -/
theorem harvest_genesis_reachable_max_subsidy {n : ℕ} (hn : 2 ≤ n)
    {R0 sellFeeRate : ℝ} (hR0 : 0 < R0) (hsf0 : 0 ≤ sellFeeRate) (hsf1 : sellFeeRate < 1)
    {m' : RealMarket n}
    (hr : KSetLeverage.Reachable (genesisRealMarket n R0 sellFeeRate) m') :
    1 ≤ m'.lambda ∧
    (∀ i : Fin n, R0 / Real.sqrt (n : ℝ) < m'.resolvedPayout i R0 ∧
      R0 - m'.resolvedPayout i R0 < R0 * (1 - 1 / Real.sqrt (n : ℝ))) ∧
    (∀ W : Finset (Fin n), W.Nonempty →
      R0 / Real.sqrt (n : ℝ) ≤ m'.multiWinnerPayout W (fun _ => R0) ∧
      R0 - m'.multiWinnerPayout W (fun _ => R0) ≤ R0 * (1 - 1 / Real.sqrt (n : ℝ))) ∧
    (R0 / Real.sqrt (n : ℝ) < m'.completeSetCancelledRefund R0 ∧
      R0 - m'.completeSetCancelledRefund R0 < R0 * (1 - 1 / Real.sqrt (n : ℝ))) := by
  rcases genesisRealMarket_valid_uniform_lambda hn hR0 hsf0 hsf1 with ⟨hv0, hu0, hlam0⟩
  rcases KSetLeverage.reachable_valid_and_lambda_ge hv0 hu0 hr with ⟨hv', hu', hlam_ge⟩
  rw [hlam0] at hlam_ge
  have hn_pos : (0 : ℝ) < (n : ℝ) := by positivity
  have hsn : 0 < Real.sqrt (n : ℝ) := Real.sqrt_pos.mpr hn_pos
  have hfloor : R0 / Real.sqrt (n : ℝ) ≤ m'.completeSetFloor R0 := by
    unfold RealMarket.completeSetFloor
    exact div_le_div_of_nonneg_right (by nlinarith) hsn.le
  have hrew : R0 * (1 - 1 / Real.sqrt (n : ℝ)) = R0 - R0 / Real.sqrt (n : ℝ) := by ring
  refine ⟨hlam_ge, ?_, ?_, ?_⟩
  · intro i
    have hgt := lt_of_le_of_lt hfloor (KSetLeverage.completeSet_resolved_gt_floor hv' hu' hR0 i)
    exact ⟨hgt, by linarith⟩
  · intro W hW
    have hge := le_trans hfloor (KSetLeverage.completeSet_multiWinner_ge_floor hv' hu' hR0 W hW)
    exact ⟨hge, by linarith⟩
  · have hgt := lt_of_le_of_lt hfloor (KSetLeverage.completeSet_cancelled_gt_floor hv' hu' hR0)
    exact ⟨hgt, by linarith⟩

/-- Algebraic corollary: for any recovery `P_gen ≥ m'.completeSetFloor R0` with `1 ≤ m'.lambda`,
    net extractable genesis subsidy satisfies `R0 - P_gen ≤ R0 * (1 - 1 / √n)`. -/
theorem harvest_genesis_max_subsidy {n : ℕ} {m' : RealMarket n}
    (hm' : m'.Valid) {R0 P_gen : ℝ} (hR0 : 0 < R0)
    (hlam : 1 ≤ m'.lambda) (hrec : m'.completeSetFloor R0 ≤ P_gen) :
    R0 / Real.sqrt (n : ℝ) ≤ P_gen ∧
    R0 - P_gen ≤ R0 * (1 - 1 / Real.sqrt (n : ℝ)) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by have := hm'.1; positivity
  have hsn : 0 < Real.sqrt (n : ℝ) := Real.sqrt_pos.mpr hn_pos
  have hfloor : R0 / Real.sqrt (n : ℝ) ≤ m'.completeSetFloor R0 := by
    unfold RealMarket.completeSetFloor
    have hmul : R0 ≤ m'.lambda * R0 := by nlinarith
    exact div_le_div_of_nonneg_right hmul hsn.le
  have hge : R0 / Real.sqrt (n : ℝ) ≤ P_gen := le_trans hfloor hrec
  refine ⟨hge, ?_⟩
  have hrew : R0 * (1 - 1 / Real.sqrt (n : ℝ)) = R0 - R0 / Real.sqrt (n : ℝ) := by ring
  linarith

/-! ## 3. L1 UI Probability vs L2 Quadratic Capital Share Distortion -/

/-- L1-normalized UI display probability `P_UI_i = p_i / ∑_j p_j` (from SDK `accounts.ts`). -/
noncomputable def uiDisplayProb {n : ℕ} (m : RealMarket n) (i : Fin n) : ℝ :=
  m.marginalPrice i / (∑ j : Fin n, m.marginalPrice j)

/-- On any uniform valid Kash market, `uiDisplayProb` equals the L1 supply share `s_i / ∑ s_j`,
    whereas `capitalShare` equals the L2 quadratic share `s_i^2 / ∑ s_j^2`. -/
theorem uiDisplayProb_eq_l1_and_capitalShare_eq_l2 {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) (i : Fin n) :
    uiDisplayProb m i = m.s i / (∑ j : Fin n, m.s j) ∧
    m.capitalShare i = (m.s i) ^ 2 / (∑ j : Fin n, (m.s j) ^ 2) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by have := hm.1; positivity
  have hA : 0 < m.A := A_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hS : 0 < ∑ j : Fin n, m.s j :=
    Finset.sum_pos (fun j _ => hm.2.2.2.1 j) ⟨⟨0, by have := hm.1; omega⟩, Finset.mem_univ _⟩
  have hS2 : 0 < ∑ j : Fin n, (m.s j) ^ 2 := by
    rw [← uniform_A_mul_n hm hu]; positivity
  constructor
  · unfold uiDisplayProb RealMarket.marginalPrice
    have hsum : ∑ j : Fin n, m.R * m.w j * m.s j / m.A =
        (m.R / ((n : ℝ) * m.A)) * ∑ j : Fin n, m.s j := by
      rw [Finset.mul_sum]
      refine Finset.sum_congr rfl (fun j _ => ?_)
      rw [hu j]; field_simp [hn_pos.ne', hA.ne']
    rw [hsum, hu i]
    field_simp [hn_pos.ne', hA.ne', hR.ne', hS.ne']
  · unfold RealMarket.capitalShare
    rw [hu i, ← uniform_A_mul_n hm hu]
    field_simp [hn_pos.ne', hA.ne']

/-- **Binary L1-vs-L2 Distortion Theorem & 15% Witness:**
    For binary skew `ρ = s_1 / s_0 ∈ (0, 1)`:
    1. `P_UI(ρ) - π(ρ) = ρ / (1 + ρ) - ρ^2 / (1 + ρ^2) = ρ * (1 - ρ) / ((1 + ρ) * (1 + ρ^2)) > 0`.
    2. At `ρ = 1/3`, UI displays `25%` (`1/4`), true L2 capital share is `10%` (`1/10`),
       yielding an exact `+15%` (`3/20`) distortion gap (`10×` static payout vs `4×` UI implied). -/
theorem binary_l1_vs_l2_distortion {ρ : ℝ} (hρ0 : 0 < ρ) (hρ1 : ρ < 1) :
    ρ / (1 + ρ) - ρ ^ 2 / (1 + ρ ^ 2) = ρ * (1 - ρ) / ((1 + ρ) * (1 + ρ ^ 2)) ∧
    0 < ρ / (1 + ρ) - ρ ^ 2 / (1 + ρ ^ 2) := by
  have h1 : 0 < 1 + ρ := by linarith
  have h2 : 0 < 1 + ρ ^ 2 := by positivity
  have heq : ρ / (1 + ρ) - ρ ^ 2 / (1 + ρ ^ 2) =
      ρ * (1 - ρ) / ((1 + ρ) * (1 + ρ ^ 2)) := by
    field_simp [h1.ne', h2.ne']
    ring
  refine ⟨heq, ?_⟩
  rw [heq]
  have h1m : 0 < 1 - ρ := by linarith
  positivity

theorem witness_l1_vs_l2_15pct_gap :
    (1 / 3 : ℝ) / (1 + 1 / 3) = 1 / 4 ∧
    ((1 / 3 : ℝ) ^ 2) / (1 + (1 / 3) ^ 2) = 1 / 10 ∧
    (1 / 3 : ℝ) / (1 + 1 / 3) - ((1 / 3 : ℝ) ^ 2) / (1 + (1 / 3) ^ 2) = 3 / 20 := by
  norm_num

/-! ## 4. Binary kSET Cancellation-vs-Favorite Peak (`(1 + √2) / 2` at `ρ = √2 - 1`) -/

/-- **Binary kSET Cancellation-vs-Favorite Crossover Peak Theorem (with Uniqueness):**
    For a skewed binary market with `s_1 / s_0 = ρ`:
    1. For ALL `ρ ∈ (0, 1)`, kSET cancellation strictly beats favorite-win resolution:
       `(1 + ρ) / (1 + ρ^2) > 1`.
    2. For ALL `ρ : ℝ`, `(1 + ρ) / (1 + ρ^2) ≤ (1 + √2) / 2` (`≈ 1.207107`, `+20.71%`).
    3. Equality `(1 + ρ) / (1 + ρ^2) = (1 + √2) / 2` holds **if and only if** `ρ = √2 - 1`
       (uniquely attained global maximum). -/
theorem binary_kset_cancel_beats_favorite_peak :
    (∀ ρ : ℝ, 0 < ρ → ρ < 1 → 1 < (1 + ρ) / (1 + ρ ^ 2)) ∧
    (∀ ρ : ℝ, (1 + ρ) / (1 + ρ ^ 2) ≤ (1 + Real.sqrt 2) / 2) ∧
    (∀ ρ : ℝ, (1 + ρ) / (1 + ρ ^ 2) = (1 + Real.sqrt 2) / 2 ↔ ρ = Real.sqrt 2 - 1) := by
  have hs2_sq : Real.sqrt 2 ^ 2 = 2 := Real.sq_sqrt (by norm_num)
  have hs2_pos : 0 < Real.sqrt 2 := Real.sqrt_pos.mpr (by norm_num)
  have hs2_cube : Real.sqrt 2 ^ 3 = 2 * Real.sqrt 2 := by
    calc Real.sqrt 2 ^ 3 = Real.sqrt 2 ^ 2 * Real.sqrt 2 := by ring
      _ = 2 * Real.sqrt 2 := by rw [hs2_sq]
  have hid_all : ∀ ρ : ℝ,
      (1 + Real.sqrt 2) * (1 + ρ ^ 2) - 2 * (1 + ρ) =
        (1 + Real.sqrt 2) * (ρ - (Real.sqrt 2 - 1)) ^ 2 := by
    intro ρ; ring_nf; rw [hs2_sq, hs2_cube]; ring
  refine ⟨?_, ?_, ?_⟩
  · intro ρ hρ0 hρ1
    have hden : 0 < 1 + ρ ^ 2 := by positivity
    rw [one_lt_div hden]
    nlinarith
  · intro ρ
    have hden : 0 < 1 + ρ ^ 2 := by positivity
    rw [div_le_iff₀ hden]
    have hsq_nonneg : 0 ≤ (1 + Real.sqrt 2) * (ρ - (Real.sqrt 2 - 1)) ^ 2 := by positivity
    linarith [hid_all ρ]
  · intro ρ
    have hden : 0 < 1 + ρ ^ 2 := by positivity
    rw [div_eq_div_iff hden.ne' (by norm_num : (2 : ℝ) ≠ 0)]
    constructor
    · intro heq
      have hzero : (1 + Real.sqrt 2) * (ρ - (Real.sqrt 2 - 1)) ^ 2 = 0 := by linarith [hid_all ρ]
      have h1s2 : (1 + Real.sqrt 2) ≠ 0 := by positivity
      have hsq0 : (ρ - (Real.sqrt 2 - 1)) ^ 2 = 0 := (mul_eq_zero.mp hzero).resolve_left h1s2
      have hsub0 : ρ - (Real.sqrt 2 - 1) = 0 := sq_eq_zero_iff.mp hsq0
      linarith
    · intro hρ
      subst hρ
      have := hid_all (Real.sqrt 2 - 1)
      linarith

/-- Direct `RealMarket 2` bridge connecting `skewedBinaryMarket` to both the L1-vs-L2
    distortion ratio and the binary kSET cancellation-vs-favorite ratio `(1 + ρ) / (1 + ρ^2)`. -/
theorem skewedBinaryMarket_distortion_and_cancel_ratio {lam s0 ρ q : ℝ}
    (hlam : 0 < lam) (hs0 : 0 < s0) (hρ : 0 < ρ) (hq : 0 < q) :
    let m := KSetLeverage.skewedBinaryMarket lam s0 ρ
    uiDisplayProb m 1 - m.capitalShare 1 = ρ * (1 - ρ) / ((1 + ρ) * (1 + ρ ^ 2)) ∧
    m.completeSetCancelledRefund q / m.resolvedPayout 0 q = (1 + ρ) / (1 + ρ ^ 2) := by
  intro m
  have hvu := KSetLeverage.skewedBinaryMarket_valid hlam hs0 hρ
  have hA_eq : m.A = s0 ^ 2 * (1 + ρ ^ 2) / 2 := by
    rw [KSetLeverage.skewedBinaryMarket_A]; ring
  have hR_pos : 0 < m.R := hvu.1.2.2.2.2.1
  have h1ρ : 0 < 1 + ρ := by linarith
  have h1ρ2 : 0 < 1 + ρ ^ 2 := by positivity
  constructor
  · rcases uiDisplayProb_eq_l1_and_capitalShare_eq_l2 hvu.1 hvu.2 1 with ⟨hui, hpi⟩
    rw [hui, hpi, Fin.sum_univ_two, Fin.sum_univ_two]
    change (ρ * s0) / (s0 + ρ * s0) - (ρ * s0) ^ 2 / (s0 ^ 2 + (ρ * s0) ^ 2) =
      ρ * (1 - ρ) / ((1 + ρ) * (1 + ρ ^ 2))
    have hs1 : 0 < s0 + ρ * s0 := by positivity
    have hs2 : 0 < s0 ^ 2 + (ρ * s0) ^ 2 := by positivity
    field_simp [hs0.ne', hs1.ne', hs2.ne', h1ρ.ne', h1ρ2.ne']
    ring
  · unfold RealMarket.completeSetCancelledRefund RealMarket.cancelledRefund RealMarket.marginalPrice
      RealMarket.resolvedPayout RealMarket.winningPayoutPerShare
    rw [Fin.sum_univ_two, hA_eq]
    change (q * (m.R * (1 / 2) * s0 / (s0 ^ 2 * (1 + ρ ^ 2) / 2)) +
        q * (m.R * (1 / 2) * (ρ * s0) / (s0 ^ 2 * (1 + ρ ^ 2) / 2))) /
        (q * (m.R / s0)) = (1 + ρ) / (1 + ρ ^ 2)
    field_simp [hq.ne', hR_pos.ne', hs0.ne', h1ρ2.ne']

end KashLongtail.LongtailExtensions

