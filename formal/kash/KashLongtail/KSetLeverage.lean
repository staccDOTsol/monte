import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import Mathlib.Analysis.SpecialFunctions.Pow.Real
import Mathlib.Topology.Algebra.Order.LiminfLimsup
import KashCore.Defs

/-!
# kSET Floor-Backed Leverage Solvency & Skewed Underdog Convexity

Machine-checked Lean 4.36.0 proofs of:
1. Unconditional equal-share complete-set (`kSET`) floor across ALL terminal states:
   - Single-winner resolution: strictly `> λ * q / √n`.
   - Multi-winner resolution (`k` winners out of `n`): `≥ λ * q * √(k/n) ≥ λ * q / √n`.
   - Cancellation snapshot: strictly `> λ * q / √n`.
2. Lambda non-decreasing invariance across arbitrary sequences of buys, sells
   (with `sellFeeRate ∈ [0, 1)`), and freeze transitions.
3. **kSET Floor-Backed Leverage Solvency:** Any debt `D ≤ α * (λ_0 * q / √n)`
   (with `0 < α ≤ 1`, or accrued debt `D_final ≤ λ_0 * q / √n`) remains strictly
   solvent (zero bad debt) across arbitrary future trades, freeze, resolution,
   and cancellation.
4. **Skewed Underdog Cost vs Floor Bound & Asymptotic Limits:**
   For 2-outcome markets with `s_1 / s_0 = ρ > 0`:
   - Complete-set marginal cost `p_0 + p_1 = (λ / √2) * (1 + ρ) / √(1 + ρ^2)` satisfies
     `λ / √2 < p_0 + p_1 ≤ λ` and `(p_0 + p_1) - λ / √2 ≤ (λ / √2) * ρ`.
   - As `ρ → 0⁺`, `p_0 + p_1 → λ / √2` while underdog payout `R / s_1 → +∞`.
   - Finite-size complete-set acquisition cost satisfies `ΔR_kSET ≤ λ * q` (Minkowski).
-/

namespace KashLongtail.KSetLeverage

open scoped BigOperators Topology
open Filter KashCore KashCore.RealMarket

/-! ## 1. Basic Positivity & Structural Lemmas for `RealMarket` -/

theorem A_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.A := by
  rcases hm with ⟨hn, hw, _, hs, _, _, _⟩
  unfold RealMarket.A aggregateR
  have h0 : (⟨0, by omega⟩ : Fin n) ∈ (Finset.univ : Finset (Fin n)) := Finset.mem_univ _
  refine Finset.sum_pos (fun i _ => ?_) ⟨⟨0, by omega⟩, h0⟩
  exact mul_pos (hw i) (sq_pos_of_pos (hs i))

theorem norm_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.norm :=
  Real.sqrt_pos.mpr (A_pos hm)

theorem lambda_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.lambda :=
  div_pos hm.2.2.2.2.1 (norm_pos hm)

theorem uniform_A_mul_n {n : ℕ} {m : RealMarket n} (hm : m.Valid) (hu : m.Uniform) :
    (n : ℝ) * m.A = ∑ i : Fin n, (m.s i) ^ 2 := by
  have hn : (n : ℝ) ≠ 0 := by
    have : 2 ≤ n := hm.1
    positivity
  unfold RealMarket.A aggregateR
  rw [Finset.mul_sum]
  refine Finset.sum_congr rfl (fun i _ => ?_)
  rw [hu i]
  field_simp [hn]

theorem sum_sq_lt_iff_exists_other {n : ℕ} {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    (m.s i) ^ 2 < ∑ k : Fin n, (m.s k) ^ 2 := by
  rcases hm with ⟨hn, _, _, hs, _, _, _⟩
  have hex : ∃ j : Fin n, j ≠ i := by
    by_cases hi : i.val = 0
    · refine ⟨⟨1, by omega⟩, ?_⟩
      intro h
      have hval : (1 : ℕ) = i.val := congrArg Fin.val h
      omega
    · refine ⟨⟨0, by omega⟩, ?_⟩
      intro h
      have hval : (0 : ℕ) = i.val := congrArg Fin.val h
      omega
  rcases hex with ⟨j, hji⟩
  rw [← Finset.add_sum_erase _ _ (Finset.mem_univ i)]
  have hpos : 0 < ∑ k ∈ Finset.univ.erase i, (m.s k) ^ 2 := by
    refine Finset.sum_pos (fun k _ => sq_pos_of_pos (hs k)) ⟨j, Finset.mem_erase.mpr ⟨hji, Finset.mem_univ j⟩⟩
  linarith

theorem sum_sq_lt_sq_sum {n : ℕ} {m : RealMarket n} (hm : m.Valid) :
    ∑ i : Fin n, (m.s i) ^ 2 < (∑ i : Fin n, m.s i) ^ 2 := by
  rcases hm with ⟨hn, _, _, hs, _, _, _⟩
  have hdecomp :
      (∑ i : Fin n, m.s i) ^ 2 =
        (∑ i : Fin n, (m.s i) ^ 2) +
          ∑ i : Fin n, m.s i * (∑ j ∈ Finset.univ.erase i, m.s j) := by
    rw [sq, Finset.sum_mul]
    have hstep :
        ∀ i : Fin n,
          m.s i * (∑ j : Fin n, m.s j) =
            (m.s i) ^ 2 + m.s i * (∑ j ∈ Finset.univ.erase i, m.s j) := by
      intro i
      rw [← Finset.add_sum_erase _ _ (Finset.mem_univ i), mul_add, sq]
    simp_rw [hstep, Finset.sum_add_distrib]
  rw [hdecomp]
  have hcross : 0 < ∑ i : Fin n, m.s i * (∑ j ∈ Finset.univ.erase i, m.s j) := by
    refine Finset.sum_pos (fun i _ => ?_) ⟨⟨0, by omega⟩, Finset.mem_univ _⟩
    have hex : ∃ j : Fin n, j ≠ i := by
      by_cases hi : i.val = 0
      · exact ⟨⟨1, by omega⟩, fun h => by have hval : (1 : ℕ) = i.val := congrArg Fin.val h; omega⟩
      · exact ⟨⟨0, by omega⟩, fun h => by have hval : (0 : ℕ) = i.val := congrArg Fin.val h; omega⟩
    rcases hex with ⟨j, hji⟩
    exact mul_pos (hs i) (Finset.sum_pos (fun k _ => hs k) ⟨j, Finset.mem_erase.mpr ⟨hji, Finset.mem_univ j⟩⟩)
  linarith

/-! ## 2. Unconditional Complete-Set Floor Theorems -/

/-- Under ANY single-winner outcome `i`, an equal-share complete set `(q, ..., q)` pays
    strictly more than `λ * q / √n`. -/
theorem completeSet_resolved_gt_floor {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) {q : ℝ} (hq : 0 < q) (i : Fin n) :
    m.completeSetFloor q < m.resolvedPayout i q := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by have := hm.1; positivity
  have hA : 0 < m.A := A_pos hm
  have hnorm : 0 < m.norm := norm_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hsi : 0 < m.s i := hm.2.2.2.1 i
  have hsq : (m.s i) ^ 2 < (n : ℝ) * m.A := by
    rw [uniform_A_mul_n hm hu]
    exact sum_sq_lt_iff_exists_other hm i
  have hlt : m.s i < Real.sqrt (n : ℝ) * m.norm := by
    unfold RealMarket.norm
    rw [← Real.sqrt_mul hn_pos.le]
    have hsi_eq : m.s i = Real.sqrt ((m.s i) ^ 2) := (Real.sqrt_sq hsi.le).symm
    rw [hsi_eq]
    exact Real.sqrt_lt_sqrt (sq_nonneg _) hsq
  unfold RealMarket.completeSetFloor RealMarket.lambda RealMarket.resolvedPayout
    RealMarket.winningPayoutPerShare
  have hden1 : 0 < Real.sqrt (n : ℝ) * m.norm := mul_pos (Real.sqrt_pos.mpr hn_pos) hnorm
  have hrewrite : m.R / m.norm * q / Real.sqrt (n : ℝ) = q * (m.R / (Real.sqrt (n : ℝ) * m.norm)) := by
    field_simp [hnorm.ne', (Real.sqrt_pos.mpr hn_pos).ne']
  rw [hrewrite]
  have hdiv : m.R / (Real.sqrt (n : ℝ) * m.norm) < m.R / m.s i :=
    div_lt_div_of_pos_left hR hsi hlt
  exact mul_lt_mul_of_pos_left hdiv hq

/-- Under ANY non-empty multi-winner mask `W` (`k = W.card`), an equal-share complete set
    `(q, ..., q)` pays at least `λ * q * √(k / n) ≥ λ * q / √n`. -/
theorem completeSet_multiWinner_ge_floor {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) {q : ℝ} (hq : 0 < q)
    (W : Finset (Fin n)) (hW : W.Nonempty) :
    m.completeSetFloor q ≤ m.multiWinnerPayout W (fun _ => q) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by have := hm.1; positivity
  have hk_nat : 1 ≤ W.card := Finset.one_le_card.mpr hW
  have hk_pos : (0 : ℝ) < (W.card : ℝ) := by positivity
  have hA : 0 < m.A := A_pos hm
  have hnorm : 0 < m.norm := norm_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hS_pos : 0 < ∑ i ∈ W, m.s i :=
    Finset.sum_pos (fun i _ => hm.2.2.2.1 i) hW
  have hcs : (∑ i ∈ W, m.s i) ^ 2 ≤ (W.card : ℝ) * ∑ i ∈ W, (m.s i) ^ 2 := by
    have hnn : (0 : ℝ) ≤ ∑ i ∈ W, ∑ j ∈ W, (m.s i - m.s j) ^ 2 :=
      Finset.sum_nonneg fun i _ => Finset.sum_nonneg fun j _ => sq_nonneg _
    have hexp :
        ∑ i ∈ W, ∑ j ∈ W, (m.s i - m.s j) ^ 2 =
          2 * ((W.card : ℝ) * ∑ i ∈ W, (m.s i) ^ 2 - (∑ i ∈ W, m.s i) ^ 2) := by
      have hinner : ∀ i ∈ W,
          ∑ j ∈ W, (m.s i - m.s j) ^ 2 =
            (W.card : ℝ) * (m.s i) ^ 2 - 2 * m.s i * (∑ j ∈ W, m.s j) + ∑ j ∈ W, (m.s j) ^ 2 := by
        intro i _
        have h1 : ∀ j ∈ W, (m.s i - m.s j) ^ 2 = (m.s i) ^ 2 - 2 * m.s i * m.s j + (m.s j) ^ 2 := by
          intro j _; ring
        rw [Finset.sum_congr rfl h1, Finset.sum_add_distrib, Finset.sum_sub_distrib,
            Finset.sum_const, nsmul_eq_mul, ← Finset.mul_sum]
      rw [Finset.sum_congr rfl hinner, Finset.sum_add_distrib, Finset.sum_sub_distrib,
          ← Finset.mul_sum, ← Finset.sum_mul, ← Finset.mul_sum, Finset.sum_const, nsmul_eq_mul]
      ring
    linarith
  have hsub : ∑ i ∈ W, (m.s i) ^ 2 ≤ ∑ i : Fin n, (m.s i) ^ 2 :=
    Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ W) (fun i _ _ => sq_nonneg _)
  have hsq_bound : (∑ i ∈ W, m.s i) ^ 2 ≤ ((W.card : ℝ) * (n : ℝ)) * m.A := by
    have := mul_le_mul_of_nonneg_left hsub hk_pos.le
    rw [← uniform_A_mul_n hm hu] at this
    linarith
  have hS_le : ∑ i ∈ W, m.s i ≤ Real.sqrt (W.card : ℝ) * (Real.sqrt (n : ℝ) * m.norm) := by
    unfold RealMarket.norm
    rw [← Real.sqrt_mul hn_pos.le, ← Real.sqrt_mul hk_pos.le, ← mul_assoc]
    have hseq : ∑ i ∈ W, m.s i = Real.sqrt ((∑ i ∈ W, m.s i) ^ 2) := (Real.sqrt_sq hS_pos.le).symm
    rw [hseq]
    exact Real.sqrt_le_sqrt hsq_bound
  have hsqrt_k_ge : (1 : ℝ) ≤ Real.sqrt (W.card : ℝ) := by
    have hk1 : (1 : ℝ) ≤ (W.card : ℝ) := by exact_mod_cast hk_nat
    calc (1 : ℝ) = Real.sqrt 1 := Real.sqrt_one.symm
      _ ≤ Real.sqrt (W.card : ℝ) := Real.sqrt_le_sqrt hk1
  have hden_le : ∑ i ∈ W, m.s i ≤ (W.card : ℝ) * (Real.sqrt (n : ℝ) * m.norm) := by
    have h1 : Real.sqrt (W.card : ℝ) ≤ (W.card : ℝ) := by
      have hsqk : Real.sqrt (W.card : ℝ) * Real.sqrt (W.card : ℝ) = (W.card : ℝ) :=
        Real.mul_self_sqrt hk_pos.le
      nlinarith
    have hpos2 : 0 ≤ Real.sqrt (n : ℝ) * m.norm := by positivity
    calc ∑ i ∈ W, m.s i ≤ Real.sqrt (W.card : ℝ) * (Real.sqrt (n : ℝ) * m.norm) := hS_le
      _ ≤ (W.card : ℝ) * (Real.sqrt (n : ℝ) * m.norm) :=
        mul_le_mul_of_nonneg_right h1 hpos2
  unfold RealMarket.completeSetFloor RealMarket.lambda RealMarket.multiWinnerPayout
  simp only [Finset.sum_const, nsmul_eq_mul]
  have hleft : m.R / m.norm * q / Real.sqrt (n : ℝ) =
      m.R * ((W.card : ℝ) * q) / ((W.card : ℝ) * (Real.sqrt (n : ℝ) * m.norm)) := by
    field_simp [hnorm.ne', (Real.sqrt_pos.mpr hn_pos).ne', hk_pos.ne']
  rw [hleft]
  exact div_le_div_of_nonneg_left (by positivity) hS_pos hden_le

/-- Under cancellation at ANY valid uniform state, an equal-share complete set `(q, ..., q)`
    receives strictly more than `λ * q / √n`. -/
theorem completeSet_cancelled_gt_floor {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) {q : ℝ} (hq : 0 < q) :
    m.completeSetFloor q < m.completeSetCancelledRefund q := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by have := hm.1; positivity
  have hA : 0 < m.A := A_pos hm
  have hnorm : 0 < m.norm := norm_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hS_pos : 0 < ∑ i : Fin n, m.s i :=
    Finset.sum_pos (fun i _ => hm.2.2.2.1 i) ⟨⟨0, by have := hm.1; omega⟩, Finset.mem_univ _⟩
  have hsq : (n : ℝ) * m.A < (∑ i : Fin n, m.s i) ^ 2 := by
    rw [uniform_A_mul_n hm hu]
    exact sum_sq_lt_sq_sum hm
  have hgt : Real.sqrt (n : ℝ) * m.norm < ∑ i : Fin n, m.s i := by
    unfold RealMarket.norm
    rw [← Real.sqrt_mul hn_pos.le]
    have hseq : ∑ i : Fin n, m.s i = Real.sqrt ((∑ i : Fin n, m.s i) ^ 2) := (Real.sqrt_sq hS_pos.le).symm
    rw [hseq]
    exact Real.sqrt_lt_sqrt (by positivity) hsq
  have href : m.completeSetCancelledRefund q =
      (q * m.R / ((n : ℝ) * m.A)) * (∑ i : Fin n, m.s i) := by
    unfold RealMarket.completeSetCancelledRefund RealMarket.cancelledRefund RealMarket.marginalPrice
    rw [Finset.mul_sum]
    refine Finset.sum_congr rfl (fun i _ => ?_)
    rw [hu i]
    field_simp [hn_pos.ne', hA.ne']
  rw [href]
  have hfloor : m.completeSetFloor q =
      (q * m.R / ((n : ℝ) * m.A)) * (Real.sqrt (n : ℝ) * m.norm) := by
    unfold RealMarket.completeSetFloor RealMarket.lambda RealMarket.norm
    have hsqn : Real.sqrt (n : ℝ) * Real.sqrt (n : ℝ) = (n : ℝ) := Real.mul_self_sqrt hn_pos.le
    have hsqA : Real.sqrt m.A * Real.sqrt m.A = m.A := Real.mul_self_sqrt hA.le
    have hsn_ne : Real.sqrt (n : ℝ) ≠ 0 := (Real.sqrt_pos.mpr hn_pos).ne'
    have hsA_ne : Real.sqrt m.A ≠ 0 := (Real.sqrt_pos.mpr hA).ne'
    field_simp [hn_pos.ne', hA.ne', hsn_ne, hsA_ne]
    rw [Real.sq_sqrt hA.le, Real.sq_sqrt hn_pos.le]
    ring
  rw [hfloor]
  exact mul_lt_mul_of_pos_left hgt (by positivity)

/-! ## 3. Lambda Monotonicity Across Arbitrary Trade Sequences & Freeze -/

/-- Exact buy transition preserves validity, uniformity, and `λ` identically. -/
theorem afterBuy_valid_and_lambda_eq {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) (i : Fin n) {dR : ℝ} (hdR : 0 < dR) :
    (m.afterBuy i dR).Valid ∧ (m.afterBuy i dR).Uniform ∧
      (m.afterBuy i dR).lambda = m.lambda := by
  have hA : 0 < m.A := A_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hwi : 0 < m.w i := hm.2.1 i
  have hsi : 0 < m.s i := hm.2.2.2.1 i
  have hR' : 0 < m.R + dR := by linarith
  have hratio_gt1 : 1 < (m.R + dR) / m.R := by
    rw [one_lt_div hR]; linarith
  have hA'_gt : m.A < m.A * ((m.R + dR) / m.R) ^ 2 := by
    have hsq1 : (1 : ℝ) < ((m.R + dR) / m.R) ^ 2 := by nlinarith
    nlinarith
  have hdisc_pos : 0 < (m.s i) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i := by
    have : 0 < (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i := div_pos (by linarith) hwi
    positivity
  have hA_eq : (m.afterBuy i dR).A = m.A * ((m.R + dR) / m.R) ^ 2 := by
    unfold RealMarket.A aggregateR RealMarket.afterBuy
    dsimp only
    rw [← Finset.add_sum_erase _ _ (Finset.mem_univ i)]
    have hupd : ∀ k ∈ Finset.univ.erase i,
        m.w k * (Function.update m.s i (Real.sqrt ((m.s i) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i)) k) ^ 2 =
        m.w k * (m.s k) ^ 2 := by
      intro k hk
      rw [Function.update_of_ne (Finset.ne_of_mem_erase hk)]
    rw [Finset.sum_congr rfl hupd, Function.update_self, Real.sq_sqrt hdisc_pos.le]
    have hrest : ∑ k ∈ Finset.univ.erase i, m.w k * (m.s k) ^ 2 = m.A - m.w i * (m.s i) ^ 2 := by
      have hsum : m.w i * (m.s i) ^ 2 + ∑ k ∈ Finset.univ.erase i, m.w k * (m.s k) ^ 2 = m.A := by
        unfold RealMarket.A aggregateR
        exact Finset.add_sum_erase _ _ (Finset.mem_univ i)
      linarith
    rw [hrest]
    have hA_def : ∑ x : Fin n, m.w x * m.s x ^ 2 = m.A := rfl
    field_simp [hwi.ne']
    rw [hA_def]
    ring
  have hvalid : (m.afterBuy i dR).Valid := by
    refine ⟨hm.1, hm.2.1, hm.2.2.1, ?_, hR', hm.2.2.2.2.2.1, hm.2.2.2.2.2.2⟩
    intro k
    unfold RealMarket.afterBuy
    dsimp only
    by_cases hki : k = i
    · subst hki; rw [Function.update_self]; exact Real.sqrt_pos.mpr hdisc_pos
    · rw [Function.update_of_ne hki]; exact hm.2.2.2.1 k
  have hunif : (m.afterBuy i dR).Uniform := hu
  have hlam : (m.afterBuy i dR).lambda = m.lambda := by
    unfold RealMarket.lambda RealMarket.norm
    rw [hA_eq, Real.sqrt_mul hA.le, Real.sqrt_sq (div_pos hR' hR).le]
    change (m.R + dR) / (Real.sqrt m.A * ((m.R + dR) / m.R)) = m.R / Real.sqrt m.A
    have hsA : Real.sqrt m.A ≠ 0 := (Real.sqrt_pos.mpr hA).ne'
    field_simp [hR.ne', hR'.ne', hsA]
  exact ⟨hvalid, hunif, hlam⟩

/-- Exact sell transition with `0 < ds < m.s i` preserves validity, uniformity, and
    never decreases `λ` (strictly increasing when `sellFeeRate > 0`). -/
theorem afterSell_valid_and_lambda_ge {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) (i : Fin n) {ds : ℝ} (hds0 : 0 < ds) (hds1 : ds < m.s i) :
    (m.afterSell i ds).Valid ∧ (m.afterSell i ds).Uniform ∧
      m.lambda ≤ (m.afterSell i ds).lambda := by
  have hA : 0 < m.A := A_pos hm
  have hnorm : 0 < m.norm := norm_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hwi : 0 < m.w i := hm.2.1 i
  have hsi : 0 < m.s i := hm.2.2.2.1 i
  have hf0 : 0 ≤ m.sellFeeRate := hm.2.2.2.2.2.1
  have hf1 : m.sellFeeRate < 1 := hm.2.2.2.2.2.2
  have hs'_pos : ∀ k : Fin n, 0 < Function.update m.s i (m.s i - ds) k := by
    intro k
    by_cases hki : k = i
    · subst hki; rw [Function.update_self]; linarith
    · rw [Function.update_of_ne hki]; exact hm.2.2.2.1 k
  have hA'_pos : 0 < (m.afterSell i ds).A := by
    unfold RealMarket.A aggregateR RealMarket.afterSell
    dsimp only
    exact Finset.sum_pos (fun k _ => mul_pos (hm.2.1 k) (sq_pos_of_pos (hs'_pos k)))
      ⟨i, Finset.mem_univ i⟩
  have hA'_lt : (m.afterSell i ds).A < m.A := by
    unfold RealMarket.A aggregateR RealMarket.afterSell
    dsimp only
    rw [← Finset.add_sum_erase _ _ (Finset.mem_univ i)]
    conv_rhs => rw [← Finset.add_sum_erase _ _ (Finset.mem_univ i)]
    have hupd : ∀ k ∈ Finset.univ.erase i,
        m.w k * (Function.update m.s i (m.s i - ds) k) ^ 2 = m.w k * (m.s k) ^ 2 := by
      intro k hk; rw [Function.update_of_ne (Finset.ne_of_mem_erase hk)]
    rw [Finset.sum_congr rfl hupd, Function.update_self]
    have hsq_lt : (m.s i - ds) ^ 2 < (m.s i) ^ 2 := by nlinarith
    have := mul_lt_mul_of_pos_left hsq_lt hwi
    linarith
  have hnorm'_pos : 0 < (m.afterSell i ds).norm := Real.sqrt_pos.mpr hA'_pos
  have hnorm'_lt : (m.afterSell i ds).norm < m.norm :=
    Real.sqrt_lt_sqrt hA'_pos.le hA'_lt
  have hrel_pos : 0 < m.sellRelease i ds := by
    unfold RealMarket.sellRelease
    have hlt' : Real.sqrt (aggregateR m.w (Function.update m.s i (m.s i - ds))) < m.norm := hnorm'_lt
    exact div_pos (mul_pos hR (by linarith)) hnorm
  have hR'_eq : (m.afterSell i ds).R =
      m.R * ((m.afterSell i ds).norm / m.norm) + m.sellFeeRate * m.sellRelease i ds := by
    have hne : Real.sqrt (aggregateR m.w m.s) ≠ 0 := (Real.sqrt_pos.mpr hA).ne'
    unfold RealMarket.afterSell RealMarket.sellNetOut RealMarket.sellRelease RealMarket.norm
      RealMarket.A
    dsimp only
    field_simp [hne]
    ring
  have hR'_pos : 0 < (m.afterSell i ds).R := by
    rw [hR'_eq]
    have h1 : 0 < m.R * ((m.afterSell i ds).norm / m.norm) := by positivity
    have h2 : 0 ≤ m.sellFeeRate * m.sellRelease i ds := by positivity
    linarith
  have hvalid : (m.afterSell i ds).Valid :=
    ⟨hm.1, hm.2.1, hm.2.2.1, hs'_pos, hR'_pos, hf0, hf1⟩
  have hlam : m.lambda ≤ (m.afterSell i ds).lambda := by
    unfold RealMarket.lambda
    rw [hR'_eq, add_div]
    have hbase : m.R * ((m.afterSell i ds).norm / m.norm) / (m.afterSell i ds).norm = m.R / m.norm := by
      field_simp [hnorm.ne', hnorm'_pos.ne']
    rw [hbase]
    have hgain : 0 ≤ m.sellFeeRate * m.sellRelease i ds / (m.afterSell i ds).norm := by positivity
    linarith
  exact ⟨hvalid, hu, hlam⟩

/-- Inductive reachability relation capturing arbitrary sequences of buys, sells, and freeze. -/
inductive Reachable {n : ℕ} : RealMarket n → RealMarket n → Prop
  | refl (m : RealMarket n) : Reachable m m
  | buy {m m1 : RealMarket n} (h : Reachable m m1) (i : Fin n) {dR : ℝ} (hdR : 0 < dR) :
      Reachable m (m1.afterBuy i dR)
  | sell {m m1 : RealMarket n} (h : Reachable m m1) (i : Fin n) {ds : ℝ}
      (hds0 : 0 < ds) (hds1 : ds < m1.s i) :
      Reachable m (m1.afterSell i ds)
  | freeze {m m1 : RealMarket n} (h : Reachable m m1) :
      Reachable m m1

/-- Every reachable future market state preserves `Valid`, `Uniform`, and `λ_0 ≤ λ'`. -/
theorem reachable_valid_and_lambda_ge {n : ℕ} {m0 m' : RealMarket n}
    (hm0 : m0.Valid) (hu0 : m0.Uniform) (hr : Reachable m0 m') :
    m'.Valid ∧ m'.Uniform ∧ m0.lambda ≤ m'.lambda := by
  induction hr with
  | refl => exact ⟨hm0, hu0, le_rfl⟩
  | buy _ i hdR ih =>
      rcases ih with ⟨hv1, hu1, hlam1⟩
      rcases afterBuy_valid_and_lambda_eq hv1 hu1 i hdR with ⟨hv2, hu2, hlam2⟩
      exact ⟨hv2, hu2, by linarith⟩
  | sell _ i hds0 hds1 ih =>
      rcases ih with ⟨hv1, hu1, hlam1⟩
      rcases afterSell_valid_and_lambda_ge hv1 hu1 i hds0 hds1 with ⟨hv2, hu2, hlam2⟩
      exact ⟨hv2, hu2, le_trans hlam1 hlam2⟩
  | freeze _ ih => exact ih

/-! ## 4. Headline Theorem: kSET Floor-Backed Leverage Solvency -/

/-- **kSET Floor-Backed Leverage Unconditional Solvency Theorem:**
    If a borrower locks `q > 0` equal-share complete sets (`kSET`) at valid uniform state `m0`
    and borrows debt `D ≤ α * (λ_0 * q / √n)` with `0 < α ≤ 1`, then for EVERY future state `m'`
    reachable via arbitrary buys, sells, and freeze:
    1. Single-winner resolution on ANY outcome `i` strictly exceeds debt `D < resolvedPayout`.
    2. Multi-winner resolution on ANY non-empty subset `W` covers debt `D ≤ multiWinnerPayout`.
    3. Cancellation at `m'` strictly exceeds debt `D < completeSetCancelledRefund`.
    4. Bad debt `max 0 (D - payout)` is identically `0` in all three terminal regimes. -/
theorem kset_leverage_unconditional_solvency {n : ℕ} {m0 m' : RealMarket n}
    (hm0 : m0.Valid) (hu0 : m0.Uniform) (hr : Reachable m0 m')
    {q α D : ℝ} (hq : 0 < q) (hα1 : α ≤ 1)
    (hD : D ≤ α * m0.completeSetFloor q) :
    (∀ i : Fin n, D < m'.resolvedPayout i q ∧ max 0 (D - m'.resolvedPayout i q) = 0) ∧
    (∀ W : Finset (Fin n), W.Nonempty →
      D ≤ m'.multiWinnerPayout W (fun _ => q) ∧
      max 0 (D - m'.multiWinnerPayout W (fun _ => q)) = 0) ∧
    (D < m'.completeSetCancelledRefund q ∧
      max 0 (D - m'.completeSetCancelledRefund q) = 0) := by
  rcases reachable_valid_and_lambda_ge hm0 hu0 hr with ⟨hm', hu', hlam⟩
  have hn_pos : (0 : ℝ) < (n : ℝ) := by have := hm0.1; positivity
  have hfloor0_pos : 0 < m0.completeSetFloor q := by
    unfold RealMarket.completeSetFloor
    exact div_pos (mul_pos (lambda_pos hm0) hq) (Real.sqrt_pos.mpr hn_pos)
  have hD_le_floor0 : D ≤ m0.completeSetFloor q := by nlinarith
  have hfloor_mono : m0.completeSetFloor q ≤ m'.completeSetFloor q := by
    unfold RealMarket.completeSetFloor
    exact div_le_div_of_nonneg_right (mul_le_mul_of_nonneg_right hlam hq.le)
      (Real.sqrt_nonneg _)
  have hD_le_floor' : D ≤ m'.completeSetFloor q := le_trans hD_le_floor0 hfloor_mono
  refine ⟨?_, ?_, ?_⟩
  · intro i
    have hgt := completeSet_resolved_gt_floor hm' hu' hq i
    have hlt : D < m'.resolvedPayout i q := lt_of_le_of_lt hD_le_floor' hgt
    exact ⟨hlt, max_eq_left (by linarith)⟩
  · intro W hW
    have hge := completeSet_multiWinner_ge_floor hm' hu' hq W hW
    have hle : D ≤ m'.multiWinnerPayout W (fun _ => q) := le_trans hD_le_floor' hge
    exact ⟨hle, max_eq_left (by linarith)⟩
  · have hgt := completeSet_cancelled_gt_floor hm' hu' hq
    have hlt : D < m'.completeSetCancelledRefund q := lt_of_le_of_lt hD_le_floor' hgt
    exact ⟨hlt, max_eq_left (by linarith)⟩

/-! ## 5. Skewed Underdog Cost vs Floor Bound & Asymptotic Limits -/

/-- Canonical 2-outcome uniform Kash market parameterized by `(lam, s0, ρ)` with
    `s = ![s0, ρ * s0]` and `R = lam * √((s0^2 + (ρ*s0)^2) / 2)`. -/
noncomputable def skewedBinaryMarket (lam s0 ρ : ℝ) : RealMarket 2 :=
  { w := uniformWeight 2
    s := ![s0, ρ * s0]
    R := lam * Real.sqrt ((s0 ^ 2 + (ρ * s0) ^ 2) / 2)
    sellFeeRate := 1 / 200 }

/-- Complete-set marginal cost `p_0 + p_1` for a 2-outcome market. -/
noncomputable def binaryKSetMarginalCost (m : RealMarket 2) : ℝ :=
  m.marginalPrice 0 + m.marginalPrice 1

theorem skewedBinaryMarket_valid {lam s0 ρ : ℝ}
    (hlam : 0 < lam) (hs0 : 0 < s0) (hρ : 0 < ρ) :
    (skewedBinaryMarket lam s0 ρ).Valid ∧ (skewedBinaryMarket lam s0 ρ).Uniform := by
  refine ⟨⟨le_rfl, ?_, ?_, ?_, ?_, by unfold skewedBinaryMarket; norm_num,
      by unfold skewedBinaryMarket; norm_num⟩, ?_⟩
  · intro i; unfold skewedBinaryMarket uniformWeight; norm_num
  · unfold skewedBinaryMarket uniformWeight; rw [Fin.sum_univ_two]; norm_num
  · intro i
    fin_cases i
    · simpa [skewedBinaryMarket] using hs0
    · simpa [skewedBinaryMarket] using mul_pos hρ hs0
  · unfold skewedBinaryMarket
    have hrad : 0 < (s0 ^ 2 + (ρ * s0) ^ 2) / 2 := by positivity
    exact mul_pos hlam (Real.sqrt_pos.mpr hrad)
  · intro i; rfl

theorem skewedBinaryMarket_A {lam s0 ρ : ℝ} :
    (skewedBinaryMarket lam s0 ρ).A = (s0 ^ 2 + (ρ * s0) ^ 2) / 2 := by
  unfold RealMarket.A aggregateR skewedBinaryMarket uniformWeight
  rw [Fin.sum_univ_two]
  simp only [Matrix.cons_val_zero, Matrix.cons_val_one, Nat.cast_ofNat]
  ring

theorem skewedBinaryMarket_lambda {lam s0 ρ : ℝ} (hs0 : 0 < s0) :
    (skewedBinaryMarket lam s0 ρ).lambda = lam := by
  unfold RealMarket.lambda RealMarket.norm
  rw [skewedBinaryMarket_A]
  have hrad : 0 < (s0 ^ 2 + (ρ * s0) ^ 2) / 2 := by positivity
  have hsq : Real.sqrt ((s0 ^ 2 + (ρ * s0) ^ 2) / 2) ≠ 0 := (Real.sqrt_pos.mpr hrad).ne'
  change (lam * Real.sqrt ((s0 ^ 2 + (ρ * s0) ^ 2) / 2)) /
      Real.sqrt ((s0 ^ 2 + (ρ * s0) ^ 2) / 2) = lam
  exact mul_div_cancel_right₀ lam hsq

/-- Exact closed-form complete-set marginal cost and underdog winning payout for a skewed
    2-outcome market with `s_1 / s_0 = ρ > 0`. -/
theorem skewed_binary_closed_forms {lam s0 ρ : ℝ}
    (hs0 : 0 < s0) (hρ : 0 < ρ) :
    binaryKSetMarginalCost (skewedBinaryMarket lam s0 ρ) =
      (lam / Real.sqrt 2) * ((1 + ρ) / Real.sqrt (1 + ρ ^ 2)) ∧
    (skewedBinaryMarket lam s0 ρ).winningPayoutPerShare 1 =
      (lam / Real.sqrt 2) * Real.sqrt (1 + 1 / ρ ^ 2) := by
  have h1ρ : 0 < 1 + ρ ^ 2 := by positivity
  have hA : (skewedBinaryMarket lam s0 ρ).A = s0 ^ 2 * (1 + ρ ^ 2) / 2 := by
    rw [skewedBinaryMarket_A]; ring
  have hsqrtA : Real.sqrt ((s0 ^ 2 + (ρ * s0) ^ 2) / 2) =
      s0 * Real.sqrt (1 + ρ ^ 2) / Real.sqrt 2 := by
    have hrew : (s0 ^ 2 + (ρ * s0) ^ 2) / 2 = (s0 ^ 2 * (1 + ρ ^ 2)) / 2 := by ring
    rw [hrew, Real.sqrt_div (by positivity), Real.sqrt_mul (sq_nonneg s0), Real.sqrt_sq hs0.le]
  have hs2_ne : Real.sqrt 2 ≠ 0 := (Real.sqrt_pos.mpr (by norm_num)).ne'
  have hs1ρ_ne : Real.sqrt (1 + ρ ^ 2) ≠ 0 := (Real.sqrt_pos.mpr h1ρ).ne'
  have hsq1ρ : Real.sqrt (1 + ρ ^ 2) * Real.sqrt (1 + ρ ^ 2) = 1 + ρ ^ 2 :=
    Real.mul_self_sqrt h1ρ.le
  constructor
  · unfold binaryKSetMarginalCost RealMarket.marginalPrice
    rw [hA]
    change (lam * Real.sqrt ((s0 ^ 2 + (ρ * s0) ^ 2) / 2)) * (1 / 2) * s0 /
          (s0 ^ 2 * (1 + ρ ^ 2) / 2) +
        (lam * Real.sqrt ((s0 ^ 2 + (ρ * s0) ^ 2) / 2)) * (1 / 2) * (ρ * s0) /
          (s0 ^ 2 * (1 + ρ ^ 2) / 2) =
        lam / Real.sqrt 2 * ((1 + ρ) / Real.sqrt (1 + ρ ^ 2))
    rw [hsqrtA]
    field_simp [hs0.ne', h1ρ.ne', hs2_ne, hs1ρ_ne]
    rw [Real.sq_sqrt h1ρ.le]
  · unfold RealMarket.winningPayoutPerShare
    change (lam * Real.sqrt ((s0 ^ 2 + (ρ * s0) ^ 2) / 2)) / (ρ * s0) =
      lam / Real.sqrt 2 * Real.sqrt (1 + 1 / ρ ^ 2)
    rw [hsqrtA]
    have hinv : Real.sqrt (1 + 1 / ρ ^ 2) = Real.sqrt (1 + ρ ^ 2) / ρ := by
      have heq : 1 + 1 / ρ ^ 2 = (1 + ρ ^ 2) / ρ ^ 2 := by field_simp [hρ.ne']; ring
      rw [heq, Real.sqrt_div h1ρ.le, Real.sqrt_sq hρ.le]
    rw [hinv]
    field_simp [hs0.ne', hρ.ne', hs2_ne]

/-- **Skewed Underdog Cost vs Floor Sandwich Bounds:**
    For any `lam > 0, s0 > 0, ρ > 0`:
    1. `λ / √2 < p_0 + p_1 ≤ λ` (strictly above the hard floor, bounded by `λ`).
    2. Excess cost above floor is bounded linearly in skew: `(p_0 + p_1) - λ / √2 ≤ (λ / √2) * ρ`.
    3. Underdog winning payout exceeds `(λ / √2) / ρ`. -/
theorem skewed_underdog_cost_and_upside_bounds {lam s0 ρ : ℝ}
    (hlam : 0 < lam) (hs0 : 0 < s0) (hρ : 0 < ρ) :
    lam / Real.sqrt 2 < binaryKSetMarginalCost (skewedBinaryMarket lam s0 ρ) ∧
    binaryKSetMarginalCost (skewedBinaryMarket lam s0 ρ) ≤ lam ∧
    binaryKSetMarginalCost (skewedBinaryMarket lam s0 ρ) - lam / Real.sqrt 2 ≤
      (lam / Real.sqrt 2) * ρ ∧
    (lam / Real.sqrt 2) / ρ < (skewedBinaryMarket lam s0 ρ).winningPayoutPerShare 1 := by
  rcases skewed_binary_closed_forms (lam := lam) hs0 hρ with ⟨hcost, hup⟩
  rw [hcost, hup]
  have h1ρ : 0 < 1 + ρ ^ 2 := by positivity
  have hs1ρ : 0 < Real.sqrt (1 + ρ ^ 2) := Real.sqrt_pos.mpr h1ρ
  have hfloor_pos : 0 < lam / Real.sqrt 2 := div_pos hlam (Real.sqrt_pos.mpr (by norm_num))
  have hgt1 : 1 < (1 + ρ) / Real.sqrt (1 + ρ ^ 2) := by
    rw [one_lt_div hs1ρ]
    have hsq : 1 + ρ ^ 2 < (1 + ρ) ^ 2 := by nlinarith
    have := Real.sqrt_lt_sqrt h1ρ.le hsq
    rwa [Real.sqrt_sq (by linarith)] at this
  have hle_sqrt2 : (1 + ρ) / Real.sqrt (1 + ρ ^ 2) ≤ Real.sqrt 2 := by
    rw [div_le_iff₀ hs1ρ]
    have hsq : (1 + ρ) ^ 2 ≤ 2 * (1 + ρ ^ 2) := by nlinarith [sq_nonneg (1 - ρ)]
    have := Real.sqrt_le_sqrt hsq
    rw [Real.sqrt_sq (by linarith), Real.sqrt_mul (by norm_num)] at this
    linarith
  have hge1 : 1 ≤ Real.sqrt (1 + ρ ^ 2) := by
    calc (1 : ℝ) = Real.sqrt 1 := Real.sqrt_one.symm
      _ ≤ Real.sqrt (1 + ρ ^ 2) := Real.sqrt_le_sqrt (by nlinarith)
  have hle_1ρ : (1 + ρ) / Real.sqrt (1 + ρ ^ 2) ≤ 1 + ρ :=
    div_le_self (by linarith) hge1
  have hup_gt : 1 / ρ < Real.sqrt (1 + 1 / ρ ^ 2) := by
    have hsq : (1 / ρ) ^ 2 < 1 + 1 / ρ ^ 2 := by rw [div_pow, one_pow]; linarith
    have := Real.sqrt_lt_sqrt (sq_nonneg (1 / ρ)) hsq
    rwa [Real.sqrt_sq (by positivity)] at this
  refine ⟨?_, ?_, ?_, ?_⟩
  · nlinarith
  · have hmul := mul_le_mul_of_nonneg_left hle_sqrt2 hfloor_pos.le
    have hsimp : lam / Real.sqrt 2 * Real.sqrt 2 = lam :=
      div_mul_cancel₀ lam (Real.sqrt_pos.mpr (by norm_num)).ne'
    linarith
  · nlinarith
  · have hmul := mul_lt_mul_of_pos_left hup_gt hfloor_pos
    have heq : lam / Real.sqrt 2 * (1 / ρ) = lam / Real.sqrt 2 / ρ := by ring
    linarith

/-- **Asymptotic Skewed Underdog Limit Theorem:**
    As `ρ = s_1 / s_0 → 0⁺` (for fixed `lam > 0, s0 > 0`):
    1. Complete-set marginal cost `p_0 + p_1` converges to the exact hard floor `λ / √2`.
    2. Underdog winning payout `R / s_1` diverges to `+∞`. -/
theorem skewed_underdog_asymptotic_limits {lam s0 : ℝ}
    (hlam : 0 < lam) (hs0 : 0 < s0) :
    Tendsto (fun ρ => binaryKSetMarginalCost (skewedBinaryMarket lam s0 ρ))
      (𝓝[>] (0 : ℝ)) (𝓝 (lam / Real.sqrt 2)) ∧
    Tendsto (fun ρ => (skewedBinaryMarket lam s0 ρ).winningPayoutPerShare 1)
      (𝓝[>] (0 : ℝ)) atTop := by
  have hfloor_pos : 0 < lam / Real.sqrt 2 := div_pos hlam (Real.sqrt_pos.mpr (by norm_num))
  constructor
  · have hmem : Set.Ioi (0 : ℝ) ∈ 𝓝[>] (0 : ℝ) := self_mem_nhdsWithin
    have hcont : ContinuousAt (fun ρ : ℝ => (lam / Real.sqrt 2) * ((1 + ρ) / Real.sqrt (1 + ρ ^ 2))) 0 := by
      fun_prop (disch := norm_num)
    have hlim : Tendsto (fun ρ : ℝ => (lam / Real.sqrt 2) * ((1 + ρ) / Real.sqrt (1 + ρ ^ 2)))
        (𝓝[>] (0 : ℝ)) (𝓝 (lam / Real.sqrt 2)) := by
      have h0 : (lam / Real.sqrt 2) * ((1 + (0 : ℝ)) / Real.sqrt (1 + (0 : ℝ) ^ 2)) =
          lam / Real.sqrt 2 := by simp
      simpa [h0] using hcont.tendsto.mono_left (nhdsWithin_le_nhds (s := Set.Ioi (0 : ℝ)))
    refine hlim.congr' ?_
    filter_upwards [hmem] with ρ hρ
    exact (skewed_binary_closed_forms (lam := lam) hs0 hρ).1.symm
  · rw [tendsto_atTop]
    intro M
    have hpos_M : 0 < max M 1 := lt_of_lt_of_le zero_lt_one (le_max_right M 1)
    let δ : ℝ := (lam / Real.sqrt 2) / max M 1
    have hδ : 0 < δ := div_pos hfloor_pos hpos_M
    have hmem : Set.Ioo (0 : ℝ) δ ∈ 𝓝[>] (0 : ℝ) := Ioo_mem_nhdsGT hδ
    filter_upwards [hmem] with ρ hρ
    have hgt := (skewed_underdog_cost_and_upside_bounds hlam hs0 hρ.1).2.2.2
    have h1 : max M 1 < (lam / Real.sqrt 2) / ρ := by
      rw [lt_div_iff₀ hρ.1]
      have h2 : ρ * max M 1 < δ * max M 1 := mul_lt_mul_of_pos_right hρ.2 hpos_M
      have h3 : δ * max M 1 = lam / Real.sqrt 2 := div_mul_cancel₀ _ hpos_M.ne'
      linarith
    linarith [le_max_left M 1]

/-- **Finite-Size kSET Acquisition Cost Upper Bound (Minkowski / L2 Triangle Inequality):**
    Acquiring `q > 0` complete sets `(q, q)` on a 2-outcome constant-`λ` curve increases
    the reserve by `ΔR = λ * (√(((s0+q)^2 + (s1+q)^2)/2) - √((s0^2 + s1^2)/2)) ≤ λ * q`. -/
theorem finite_kset_buy_cost_le_lambda_q {lam s0 s1 q : ℝ}
    (hlam : 0 < lam) (hs0 : 0 < s0) (hs1 : 0 < s1) (hq : 0 < q) :
    lam * (Real.sqrt (((s0 + q) ^ 2 + (s1 + q) ^ 2) / 2) -
      Real.sqrt ((s0 ^ 2 + s1 ^ 2) / 2)) ≤ lam * q := by
  refine mul_le_mul_of_nonneg_left ?_ hlam.le
  have h1 : 0 ≤ Real.sqrt ((s0 ^ 2 + s1 ^ 2) / 2) + q := by positivity
  have hsq : ((s0 + q) ^ 2 + (s1 + q) ^ 2) / 2 ≤
      (Real.sqrt ((s0 ^ 2 + s1 ^ 2) / 2) + q) ^ 2 := by
    have hcs : ((s0 + s1) / 2) ^ 2 ≤ (s0 ^ 2 + s1 ^ 2) / 2 := by
      nlinarith [sq_nonneg (s0 - s1)]
    have hle : (s0 + s1) / 2 ≤ Real.sqrt ((s0 ^ 2 + s1 ^ 2) / 2) := by
      have := Real.sqrt_le_sqrt hcs
      rwa [Real.sqrt_sq (by linarith)] at this
    have hsq_r : (Real.sqrt ((s0 ^ 2 + s1 ^ 2) / 2) + q) ^ 2 =
        (s0 ^ 2 + s1 ^ 2) / 2 + 2 * Real.sqrt ((s0 ^ 2 + s1 ^ 2) / 2) * q + q ^ 2 := by
      rw [add_sq, Real.sq_sqrt (by positivity)]
    rw [hsq_r]
    nlinarith
  have hsqrt := Real.sqrt_le_sqrt hsq
  rw [Real.sqrt_sq h1] at hsqrt
  linarith

/-- Concrete non-vacuous witness: 90% LTV kSET borrowing (`α = 9/10`, `n = 2`, `λ = 1`, `q = 100`)
    remains strictly solvent after a non-trivial sequence of buy + sell + freeze trades
    (`m0 → buy(0, 500) → sell(0, 10) → freeze`) across single-winner resolution, multi-winner
    resolution, and cancellation, with zero bad debt. -/
theorem witness_kset_90pct_ltv_solvent :
    let m0 := skewedBinaryMarket 1 1000 (1 / 100)
    let m1 := m0.afterBuy 0 500
    let m2 := m1.afterSell 0 10
    m0.Valid ∧ m0.Uniform ∧
    Reachable m0 m2 ∧
    (∀ i : Fin 2, (9 / 10 : ℝ) * m0.completeSetFloor 100 < m2.resolvedPayout i 100) ∧
    (∀ W : Finset (Fin 2), W.Nonempty →
      (9 / 10 : ℝ) * m0.completeSetFloor 100 ≤ m2.multiWinnerPayout W (fun _ => 100)) ∧
    (9 / 10 : ℝ) * m0.completeSetFloor 100 < m2.completeSetCancelledRefund 100 := by
  intro m0 m1 m2
  have hvu := skewedBinaryMarket_valid (lam := 1) (s0 := 1000) (ρ := 1 / 100)
    (by norm_num) (by norm_num) (by norm_num)
  have hr1 : Reachable m0 m1 := Reachable.buy (Reachable.refl m0) 0 (by norm_num)
  have hs1_gt : (10 : ℝ) < m1.s 0 := by
    have hA : 0 < m0.A := A_pos hvu.1
    have hR : 0 < m0.R := hvu.1.2.2.2.2.1
    have hrat : 1 < (m0.R + 500) / m0.R := by rw [one_lt_div hR]; linarith
    have hA_lt : m0.A < m0.A * ((m0.R + 500) / m0.R) ^ 2 := by
      have : (1 : ℝ) < ((m0.R + 500) / m0.R) ^ 2 := by nlinarith
      nlinarith
    have hw0 : 0 < m0.w 0 := hvu.1.2.1 0
    have hs0_eq : m0.s 0 = 1000 := rfl
    have hdisc_gt : (10 : ℝ) ^ 2 < (m0.s 0) ^ 2 + (m0.A * ((m0.R + 500) / m0.R) ^ 2 - m0.A) / m0.w 0 := by
      have : 0 < (m0.A * ((m0.R + 500) / m0.R) ^ 2 - m0.A) / m0.w 0 := div_pos (by linarith) hw0
      rw [hs0_eq]; linarith
    unfold m1 RealMarket.afterBuy; dsimp only; rw [Function.update_self]
    have hsq := Real.sqrt_lt_sqrt (by norm_num) hdisc_gt
    rwa [Real.sqrt_sq (by norm_num)] at hsq
  have hr2 : Reachable m0 m2 := Reachable.freeze (Reachable.sell hr1 0 (by norm_num) hs1_gt)
  have hsol := kset_leverage_unconditional_solvency hvu.1 hvu.2 hr2
    (q := 100) (α := 9 / 10) (D := (9 / 10 : ℝ) * m0.completeSetFloor 100)
    (by norm_num) (by norm_num) le_rfl
  exact ⟨hvu.1, hvu.2, hr2, fun i => (hsol.1 i).1, fun W hW => (hsol.2.1 W hW).1, hsol.2.2.1⟩

end KashLongtail.KSetLeverage

