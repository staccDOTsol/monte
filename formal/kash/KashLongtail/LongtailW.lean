import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import Mathlib.Data.Fin.VecNotation
import KashCore.Defs

/-!
# Multi-Winner `winning_mask` Floor, Cancellation Crossover, Carry & Dispute Insurance

Machine-checked Lean 4.36.0 proofs for the long-tail `KashLongtail` primitives built
directly on `KashCore.RealMarket`:

1. **Multi-winner `winning_mask` floor generalization (`k` winners out of `n`):**
   * `multiWinner_kset_floor_ge`: under any valid uniform market and nonempty
     winning set `W` of size `k = W.card`, an equal-share complete set `(q, ..., q)`
     pays at least `λ * q * √(k / n)`.
   * `multiWinner_kset_floor_strict`: whenever `W.card < n`, the bound is STRICT
     (`λ * q * √(k / n) < multiWinnerPayout W (fun _ => q)`).
   * `multiWinner_floor_ge_single_floor`: `completeSetFloor q ≤ λ * q * √(k / n)`.
   * `multiWinner_payout_conservation`: total parimutuel payouts across `W` conserve
     reserve `R` exactly.

2. **Cancellation-vs-resolution crossover threshold:**
   * `cancel_to_resolved_ratio_eq_capitalShare`: `p_i / V_i = π_i`.
   * `single_winner_resolved_beats_cancel`: for single-winner resolution on any valid
     market (`n ≥ 2`), resolution strictly beats cancellation (`cancelledRefund < resolvedPayout`).
   * `cancel_vs_expected_resolved_crossover_iff`: cancellation beats expected
     single-winner payout `μ * resolvedPayout` iff `π_i > μ` (and `<` iff `<`, `=` iff `=`).
   * `multiWinner_cancel_vs_resolved_crossover_iff` and
     `multiWinner_cancel_vs_resolved_crossover_uniform_iff`: exact crossover criterion
     for multi-winner resolution, plus concrete non-vacuous witness
     `multiWinner_cancel_beats_resolved_witness` (`n = 3, s = ![10, 5, 1], W = {0, 1}, R = 100`).
   * `cancel_res_split_conservation`: splitting a position into Resolution-Only and
     Cancellation-Only claims conserves payoff across both terminal states.

3. **Post-freeze discount carry vault lower bound & dispute-insurance solvency:**
   * `post_freeze_carry_lower_bound` and `frozen_market_carry_lower_bound`:
     exact unlevered profit `d * V`, unlevered ROI `d / (1 - d) > d`, and exact
     levered net-profit threshold `d > L * (1 - d) * c`.
   * `dispute_insurance_solvency_and_conservation`: exact floor lock `q * V_W - prem`
     for the insured holder, zero underwriter insolvency across both upheld and
     reversed states, and exact total-value conservation.
-/

namespace KashLongtail.LongtailW

open scoped BigOperators
open KashCore KashCore.RealMarket

/-! ## 1. Basic Positivity & Structural Helpers on `RealMarket` -/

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

theorem sum_subset_s_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid)
    {W : Finset (Fin n)} (hW : W.Nonempty) : 0 < ∑ i ∈ W, m.s i := by
  rcases hm with ⟨_, _, _, hs, _, _, _⟩
  exact Finset.sum_pos (fun i _ => hs i) hW

theorem sum_sq_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) :
    0 < ∑ i : Fin n, (m.s i) ^ 2 := by
  rcases hm with ⟨hn, _, _, hs, _, _, _⟩
  exact Finset.sum_pos (fun i _ => sq_pos_of_pos (hs i)) ⟨⟨0, by omega⟩, Finset.mem_univ _⟩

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

theorem uniform_A_eq {n : ℕ} {m : RealMarket n} (hm : m.Valid) (hu : m.Uniform) :
    m.A = (∑ i : Fin n, (m.s i) ^ 2) / (n : ℝ) := by
  have hn : (0 : ℝ) < (n : ℝ) := by
    have : 2 ≤ n := hm.1
    positivity
  rw [eq_div_iff hn.ne', mul_comm]
  exact uniform_A_mul_n hm hu

theorem capitalShare_lt_one {n : ℕ} {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    m.capitalShare i < 1 := by
  have hA : 0 < m.A := A_pos hm
  rcases hm with ⟨hn, hw, _, hs, _, _, _⟩
  unfold RealMarket.capitalShare
  rw [div_lt_one hA]
  have hex : ∃ j : Fin n, j ≠ i := by
    by_cases hi : i.val = 0
    · refine ⟨⟨1, by omega⟩, ?_⟩
      intro h
      have hv : (1 : ℕ) = i.val := congrArg Fin.val h
      omega
    · refine ⟨⟨0, by omega⟩, ?_⟩
      intro h
      have hv : (0 : ℕ) = i.val := congrArg Fin.val h
      omega
  rcases hex with ⟨j, hji⟩
  unfold RealMarket.A aggregateR
  rw [← Finset.add_sum_erase _ _ (Finset.mem_univ i)]
  have hrem : 0 < ∑ k ∈ Finset.univ.erase i, m.w k * (m.s k) ^ 2 := by
    refine Finset.sum_pos (fun k _ => mul_pos (hw k) (sq_pos_of_pos (hs k))) ?_
    exact ⟨j, Finset.mem_erase.mpr ⟨hji, Finset.mem_univ j⟩⟩
  linarith

/-! ## 2. Multi-Winner `winning_mask` Floor Generalization (`k` Winners out of `n`) -/

/-- Exact Cauchy-Schwarz inequality on a subset `W : Finset (Fin n)`:
`(∑_{i ∈ W} s_i)^2 ≤ |W| * ∑_{i ∈ W} s_i^2`. -/
theorem sq_sum_subset_le_card_mul_sum_sq {n : ℕ} (s : Fin n → ℝ) (W : Finset (Fin n)) :
    (∑ i ∈ W, s i) ^ 2 ≤ (W.card : ℝ) * ∑ i ∈ W, (s i) ^ 2 := by
  have hcs := Finset.sum_mul_sq_le_sq_mul_sq W (fun _ : Fin n => (1 : ℝ)) s
  simp only [one_mul, one_pow, Finset.sum_const, nsmul_eq_mul, mul_one] at hcs
  exact hcs

/-- Simplification of the uniform multi-winner floor expression:
`λ * q * √(k / n) = R * q * √k / √(∑_i s_i^2)`. -/
private theorem uniform_multiWinner_floor_eq {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) (q : ℝ) (W : Finset (Fin n)) :
    m.lambda * q * Real.sqrt ((W.card : ℝ) / (n : ℝ)) =
      m.R * q * Real.sqrt (W.card : ℝ) / Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by
    have : 2 ≤ n := hm.1
    positivity
  have hsq_pos : 0 < ∑ i : Fin n, (m.s i) ^ 2 := sum_sq_pos hm
  have hsqrt_n_pos : 0 < Real.sqrt (n : ℝ) := Real.sqrt_pos.mpr hn_pos
  have hsqrt_sq_pos : 0 < Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := Real.sqrt_pos.mpr hsq_pos
  unfold RealMarket.lambda RealMarket.norm
  rw [uniform_A_eq hm hu, Real.sqrt_div hsq_pos.le, Real.sqrt_div (Nat.cast_nonneg W.card)]
  field_simp [hsqrt_n_pos.ne', hsqrt_sq_pos.ne']

/-- **Multi-Winner Complete-Set Floor (Non-Strict):**
For any valid uniform market `m`, `q > 0`, and nonempty winning set `W : Finset (Fin n)`
with `k = W.card`, holding an equal-share complete set `(q, ..., q)` pays at least
`λ * q * √(k / n)`. -/
theorem multiWinner_kset_floor_ge {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) {q : ℝ} (hq : 0 < q)
    (W : Finset (Fin n)) (hW : W.Nonempty) :
    m.lambda * q * Real.sqrt ((W.card : ℝ) / (n : ℝ)) ≤
      m.multiWinnerPayout W (fun _ => q) := by
  have hR_pos : 0 < m.R := hm.2.2.2.2.1
  have hSW_pos : 0 < ∑ i ∈ W, m.s i := sum_subset_s_pos hm hW
  have hsq_pos : 0 < ∑ i : Fin n, (m.s i) ^ 2 := sum_sq_pos hm
  have hsqrt_sq_pos : 0 < Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := Real.sqrt_pos.mpr hsq_pos
  have hk_pos : (0 : ℝ) < (W.card : ℝ) := by
    exact_mod_cast hW.card_pos
  have hsqrt_k_pos : 0 < Real.sqrt (W.card : ℝ) := Real.sqrt_pos.mpr hk_pos
  rw [uniform_multiWinner_floor_eq hm hu q W]
  unfold RealMarket.multiWinnerPayout
  simp only [Finset.sum_const, nsmul_eq_mul]
  rw [div_le_div_iff₀ hsqrt_sq_pos hSW_pos]
  -- Reduce to `√k * ∑_{i ∈ W} s_i ≤ k * √(∑_i s_i^2)`
  have hsubset_sq : ∑ i ∈ W, (m.s i) ^ 2 ≤ ∑ i : Fin n, (m.s i) ^ 2 :=
    Finset.sum_le_univ_sum_of_nonneg (fun i => sq_nonneg (m.s i))
  have hcs : (∑ i ∈ W, m.s i) ^ 2 ≤ (W.card : ℝ) * ∑ i : Fin n, (m.s i) ^ 2 := by
    calc
      (∑ i ∈ W, m.s i) ^ 2 ≤ (W.card : ℝ) * ∑ i ∈ W, (m.s i) ^ 2 :=
        sq_sum_subset_le_card_mul_sum_sq m.s W
      _ ≤ (W.card : ℝ) * ∑ i : Fin n, (m.s i) ^ 2 :=
        mul_le_mul_of_nonneg_left hsubset_sq hk_pos.le
  have hsqrt_ineq :
      ∑ i ∈ W, m.s i ≤ Real.sqrt (W.card : ℝ) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by
    rw [← Real.sqrt_mul hk_pos.le]
    have h1 := Real.sqrt_le_sqrt hcs
    rwa [Real.sqrt_sq hSW_pos.le] at h1
  have hmul_k :
      Real.sqrt (W.card : ℝ) * ∑ i ∈ W, m.s i ≤
        (W.card : ℝ) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by
    have h1 := mul_le_mul_of_nonneg_left hsqrt_ineq hsqrt_k_pos.le
    calc
      Real.sqrt (W.card : ℝ) * ∑ i ∈ W, m.s i
          ≤ Real.sqrt (W.card : ℝ) *
              (Real.sqrt (W.card : ℝ) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2)) := h1
      _ = (Real.sqrt (W.card : ℝ) * Real.sqrt (W.card : ℝ)) *
            Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by ring
      _ = (W.card : ℝ) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by
            rw [Real.mul_self_sqrt hk_pos.le]
  have hRq : 0 < m.R * q := mul_pos hR_pos hq
  have hfinal := mul_le_mul_of_nonneg_left hmul_k hRq.le
  calc
    m.R * q * Real.sqrt (W.card : ℝ) * ∑ i ∈ W, m.s i
        = m.R * q * (Real.sqrt (W.card : ℝ) * ∑ i ∈ W, m.s i) := by ring
    _ ≤ m.R * q * ((W.card : ℝ) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2)) := hfinal
    _ = m.R * ((W.card : ℝ) * q) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by ring

/-- **Multi-Winner Complete-Set Floor (Strict for Proper Winning Subsets):**
Whenever `W` is a nonempty proper subset of `Fin n` (`W.card < n`), the multi-winner
complete-set payout is STRICTLY greater than `λ * q * √(k / n)`. -/
theorem multiWinner_kset_floor_strict {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) {q : ℝ} (hq : 0 < q)
    (W : Finset (Fin n)) (hW : W.Nonempty) (hproper : W.card < n) :
    m.lambda * q * Real.sqrt ((W.card : ℝ) / (n : ℝ)) <
      m.multiWinnerPayout W (fun _ => q) := by
  have hR_pos : 0 < m.R := hm.2.2.2.2.1
  have hs_pos : ∀ i, 0 < m.s i := hm.2.2.2.1
  have hSW_pos : 0 < ∑ i ∈ W, m.s i := sum_subset_s_pos hm hW
  have hsq_pos : 0 < ∑ i : Fin n, (m.s i) ^ 2 := sum_sq_pos hm
  have hsqrt_sq_pos : 0 < Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := Real.sqrt_pos.mpr hsq_pos
  have hk_pos : (0 : ℝ) < (W.card : ℝ) := by
    exact_mod_cast hW.card_pos
  have hsqrt_k_pos : 0 < Real.sqrt (W.card : ℝ) := Real.sqrt_pos.mpr hk_pos
  -- There exists at least one losing outcome `j ∉ W`
  have hex_outside : ∃ j : Fin n, j ∉ W := by
    by_contra hall
    push Not at hall
    have hsub : (Finset.univ : Finset (Fin n)) ⊆ W := fun x _ => hall x
    have hcard : n ≤ W.card := by
      simpa [Finset.card_univ, Fintype.card_fin] using Finset.card_le_card hsub
    omega
  rcases hex_outside with ⟨j, hj⟩
  have hstrict_sq : ∑ i ∈ W, (m.s i) ^ 2 < ∑ i : Fin n, (m.s i) ^ 2 := by
    have hdisj : Disjoint W ({j} : Finset (Fin n)) := Finset.disjoint_singleton_right.mpr hj
    have hle : ∑ i ∈ W ∪ {j}, (m.s i) ^ 2 ≤ ∑ i : Fin n, (m.s i) ^ 2 :=
      Finset.sum_le_univ_sum_of_nonneg (fun i => sq_nonneg (m.s i))
    rw [Finset.sum_union hdisj, Finset.sum_singleton] at hle
    have hj_pos : 0 < (m.s j) ^ 2 := sq_pos_of_pos (hs_pos j)
    linarith
  have hcs_strict : (∑ i ∈ W, m.s i) ^ 2 < (W.card : ℝ) * ∑ i : Fin n, (m.s i) ^ 2 := by
    calc
      (∑ i ∈ W, m.s i) ^ 2 ≤ (W.card : ℝ) * ∑ i ∈ W, (m.s i) ^ 2 :=
        sq_sum_subset_le_card_mul_sum_sq m.s W
      _ < (W.card : ℝ) * ∑ i : Fin n, (m.s i) ^ 2 :=
        mul_lt_mul_of_pos_left hstrict_sq hk_pos
  have hsqrt_strict :
      ∑ i ∈ W, m.s i < Real.sqrt (W.card : ℝ) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by
    rw [← Real.sqrt_mul hk_pos.le]
    have h1 := Real.sqrt_lt_sqrt (sq_nonneg _) hcs_strict
    rwa [Real.sqrt_sq hSW_pos.le] at h1
  have hmul_k :
      Real.sqrt (W.card : ℝ) * ∑ i ∈ W, m.s i <
        (W.card : ℝ) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by
    have h1 := mul_lt_mul_of_pos_left hsqrt_strict hsqrt_k_pos
    calc
      Real.sqrt (W.card : ℝ) * ∑ i ∈ W, m.s i
          < Real.sqrt (W.card : ℝ) *
              (Real.sqrt (W.card : ℝ) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2)) := h1
      _ = (Real.sqrt (W.card : ℝ) * Real.sqrt (W.card : ℝ)) *
            Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by ring
      _ = (W.card : ℝ) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by
            rw [Real.mul_self_sqrt hk_pos.le]
  rw [uniform_multiWinner_floor_eq hm hu q W]
  unfold RealMarket.multiWinnerPayout
  simp only [Finset.sum_const, nsmul_eq_mul]
  rw [div_lt_div_iff₀ hsqrt_sq_pos hSW_pos]
  have hRq : 0 < m.R * q := mul_pos hR_pos hq
  have hfinal := mul_lt_mul_of_pos_left hmul_k hRq
  calc
    m.R * q * Real.sqrt (W.card : ℝ) * ∑ i ∈ W, m.s i
        = m.R * q * (Real.sqrt (W.card : ℝ) * ∑ i ∈ W, m.s i) := by ring
    _ < m.R * q * ((W.card : ℝ) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2)) := hfinal
    _ = m.R * ((W.card : ℝ) * q) * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by ring

/-- Multi-winner floor `λ * q * √(k / n)` always dominates the single-winner complete-set
floor `λ * q / √n` for any nonempty winning set `W`. -/
theorem multiWinner_floor_ge_single_floor {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) {q : ℝ} (hq : 0 ≤ q) (W : Finset (Fin n)) (hW : W.Nonempty) :
    m.completeSetFloor q ≤ m.lambda * q * Real.sqrt ((W.card : ℝ) / (n : ℝ)) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by
    have : 2 ≤ n := hm.1
    positivity
  have hlam_pos : 0 < m.lambda := lambda_pos hm
  have hk_ge : (1 : ℝ) ≤ (W.card : ℝ) := by
    have : 1 ≤ W.card := hW.card_pos
    exact_mod_cast this
  have hdiv_le : (1 : ℝ) / (n : ℝ) ≤ (W.card : ℝ) / (n : ℝ) :=
    div_le_div_of_nonneg_right hk_ge hn_pos.le
  have hsqrt_le : Real.sqrt ((1 : ℝ) / (n : ℝ)) ≤ Real.sqrt ((W.card : ℝ) / (n : ℝ)) :=
    Real.sqrt_le_sqrt hdiv_le
  have hrew : m.completeSetFloor q = m.lambda * q * Real.sqrt ((1 : ℝ) / (n : ℝ)) := by
    unfold RealMarket.completeSetFloor
    rw [Real.sqrt_div (by norm_num : (0 : ℝ) ≤ 1), Real.sqrt_one]
    ring
  rw [hrew]
  exact mul_le_mul_of_nonneg_left hsqrt_le (mul_nonneg hlam_pos.le hq)

/-- Exact parimutuel reserve conservation across any nonempty multi-winner set `W`:
`∑_{i ∈ W} s_i * (R / ∑_{j ∈ W} s_j) = R`. -/
theorem multiWinner_payout_conservation {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (W : Finset (Fin n)) (hW : W.Nonempty) :
    ∑ i ∈ W, m.s i * (m.R / (∑ j ∈ W, m.s j)) = m.R := by
  have hSW_pos : 0 < ∑ j ∈ W, m.s j := sum_subset_s_pos hm hW
  rw [← Finset.sum_mul]
  field_simp [hSW_pos.ne']

/-! ## 3. Cancellation-vs-Resolution Crossover Threshold -/

/-- Exact ratio identity: for any valid market and outcome `i`, the ratio of
cancellation snapshot price `p_i` to single-winner payout per share `V_i = R / s_i`
equals the capital share `π_i = w_i * s_i^2 / A`. -/
theorem cancel_to_resolved_ratio_eq_capitalShare {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (i : Fin n) :
    m.marginalPrice i / m.winningPayoutPerShare i = m.capitalShare i := by
  have hA : 0 < m.A := A_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hs : 0 < m.s i := hm.2.2.2.1 i
  unfold RealMarket.marginalPrice RealMarket.winningPayoutPerShare RealMarket.capitalShare
  field_simp [hA.ne', hR.ne', hs.ne']

/-- Exact factorization `cancelledRefund i q = capitalShare i * resolvedPayout i q`. -/
theorem cancelledRefund_eq_capitalShare_mul_resolvedPayout {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (i : Fin n) (q : ℝ) :
    m.cancelledRefund i q = m.capitalShare i * m.resolvedPayout i q := by
  have hA : 0 < m.A := A_pos hm
  have hs : 0 < m.s i := hm.2.2.2.1 i
  unfold RealMarket.cancelledRefund RealMarket.marginalPrice RealMarket.capitalShare
    RealMarket.resolvedPayout RealMarket.winningPayoutPerShare
  field_simp [hA.ne', hs.ne']

/-- In single-winner resolution on any valid market (`n ≥ 2`), holding `q > 0` winning
shares pays strictly more upon resolution than upon cancellation (`π_i < 1`). -/
theorem single_winner_resolved_beats_cancel {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (i : Fin n) {q : ℝ} (hq : 0 < q) :
    m.cancelledRefund i q < m.resolvedPayout i q := by
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hs : 0 < m.s i := hm.2.2.2.1 i
  have hres_pos : 0 < m.resolvedPayout i q := by
    unfold RealMarket.resolvedPayout RealMarket.winningPayoutPerShare
    exact mul_pos hq (div_pos hR hs)
  rw [cancelledRefund_eq_capitalShare_mul_resolvedPayout hm i q]
  calc
    m.capitalShare i * m.resolvedPayout i q
        < 1 * m.resolvedPayout i q := mul_lt_mul_of_pos_right (capitalShare_lt_one hm i) hres_pos
    _ = m.resolvedPayout i q := one_mul _

/-- **Cancellation vs Expected Single-Winner Resolution Crossover:**
For win probability `μ : ℝ` and `q > 0`, cancellation refund compares to expected
resolution payout `μ * resolvedPayout i q` strictly/equally according to `π_i` vs `μ`. -/
theorem cancel_vs_expected_resolved_crossover_iff {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (i : Fin n) {q : ℝ} (hq : 0 < q) (mu : ℝ) :
    (m.cancelledRefund i q > mu * m.resolvedPayout i q ↔ m.capitalShare i > mu) ∧
    (m.cancelledRefund i q < mu * m.resolvedPayout i q ↔ m.capitalShare i < mu) ∧
    (m.cancelledRefund i q = mu * m.resolvedPayout i q ↔ m.capitalShare i = mu) := by
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hs : 0 < m.s i := hm.2.2.2.1 i
  have hres_pos : 0 < m.resolvedPayout i q := by
    unfold RealMarket.resolvedPayout RealMarket.winningPayoutPerShare
    exact mul_pos hq (div_pos hR hs)
  rw [cancelledRefund_eq_capitalShare_mul_resolvedPayout hm i q]
  refine ⟨?_, ?_, ?_⟩
  · exact mul_lt_mul_iff_left₀ hres_pos
  · exact mul_lt_mul_iff_left₀ hres_pos
  · exact mul_left_inj' hres_pos.ne'

/-- **Multi-Winner Cancellation vs Resolution Crossover (General Weights):**
For a nonempty winning set `W` with `i ∈ W` and `q > 0`, the cancellation snapshot
refund strictly exceeds multi-winner parimutuel payout iff
`w_i * s_i * (∑_{j ∈ W} s_j) > A`. -/
theorem multiWinner_cancel_vs_resolved_crossover_iff {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) {q : ℝ} (hq : 0 < q) (W : Finset (Fin n)) (hW : W.Nonempty)
    {i : Fin n} (_hi : i ∈ W) :
    m.cancelledRefund i q > q * (m.R / (∑ j ∈ W, m.s j)) ↔
      m.w i * m.s i * (∑ j ∈ W, m.s j) > m.A := by
  have hA : 0 < m.A := A_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hSW : 0 < ∑ j ∈ W, m.s j := sum_subset_s_pos hm hW
  have hqR : 0 < q * m.R := mul_pos hq hR
  unfold RealMarket.cancelledRefund RealMarket.marginalPrice
  have hL : q * (m.R * m.w i * m.s i / m.A) = (q * m.R) * (m.w i * m.s i / m.A) := by ring
  have hR' : q * (m.R / ∑ j ∈ W, m.s j) = (q * m.R) * (1 / ∑ j ∈ W, m.s j) := by ring
  rw [gt_iff_lt, gt_iff_lt, hL, hR', mul_lt_mul_iff_right₀ hqR, div_lt_div_iff₀ hSW hA, one_mul]

/-- **Multi-Winner Cancellation vs Resolution Crossover (Uniform Weights):**
Under uniform weights `w_i = 1 / n`, cancellation strictly beats multi-winner
resolution iff `s_i * (∑_{j ∈ W} s_j) > ∑_j s_j^2`. -/
theorem multiWinner_cancel_vs_resolved_crossover_uniform_iff {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (hu : m.Uniform) {q : ℝ} (hq : 0 < q) (W : Finset (Fin n))
    (hW : W.Nonempty) {i : Fin n} (hi : i ∈ W) :
    m.cancelledRefund i q > q * (m.R / (∑ j ∈ W, m.s j)) ↔
      m.s i * (∑ j ∈ W, m.s j) > ∑ j : Fin n, (m.s j) ^ 2 := by
  rw [multiWinner_cancel_vs_resolved_crossover_iff hm hq W hW hi]
  have hn_pos : (0 : ℝ) < (n : ℝ) := by
    have : 2 ≤ n := hm.1
    positivity
  rw [gt_iff_lt, gt_iff_lt, ← mul_lt_mul_iff_right₀ hn_pos, uniform_A_mul_n hm hu, hu i]
  have hsimp : (n : ℝ) * (1 / (n : ℝ) * m.s i * ∑ j ∈ W, m.s j) = m.s i * ∑ j ∈ W, m.s j := by
    field_simp [hn_pos.ne']
  rw [hsimp]

/-- Explicit 3-outcome uniform witness market (`s = ![10, 5, 1]`, `R = 100`,
`sellFeeRate = 1/200`) demonstrating that multi-winner cancellation strictly beats
multi-winner resolution for the dominant outcome (`i = 0`, `W = {0, 1}`). -/
noncomputable def multiWinnerWitnessMarket : RealMarket 3 where
  w := uniformWeight 3
  s := ![10, 5, 1]
  R := 100
  sellFeeRate := 1 / 200

/-- **Non-Vacuous Witness (`multiWinner_cancel_beats_resolved_witness`):**
At `n = 3`, uniform `w = 1/3`, `s = ![10, 5, 1]`, `W = {0, 1}`, `R = 100`:
* `multiWinnerWitnessMarket` is `Valid` and `Uniform`.
* `cancelledRefund 0 1 = 500 / 63 > 20 / 3 = 1 * (R / (s 0 + s 1))` strictly!
* Multi-winner complete-set strict floor also holds strictly on `W = {0, 1}`. -/
theorem multiWinner_cancel_beats_resolved_witness :
    let m := multiWinnerWitnessMarket
    let W : Finset (Fin 3) := {0, 1}
    m.Valid ∧
    m.Uniform ∧
    m.cancelledRefund 0 1 = 500 / 63 ∧
    1 * (m.R / (m.s 0 + m.s 1)) = 20 / 3 ∧
    m.cancelledRefund 0 1 > 1 * (m.R / (m.s 0 + m.s 1)) ∧
    m.cancelledRefund 0 1 > 1 * (m.R / (∑ j ∈ W, m.s j)) ∧
    m.lambda * 1 * Real.sqrt ((W.card : ℝ) / (3 : ℝ)) <
      m.multiWinnerPayout W (fun _ => 1) := by
  dsimp only
  have hvalid : multiWinnerWitnessMarket.Valid := by
    refine ⟨by omega, ?_, ?_, ?_, ?_, ?_, ?_⟩
    · intro i
      unfold multiWinnerWitnessMarket uniformWeight
      norm_num
    · unfold multiWinnerWitnessMarket uniformWeight
      rw [Fin.sum_univ_three]
      norm_num
    · intro i
      fin_cases i <;> simp [multiWinnerWitnessMarket]
    · unfold multiWinnerWitnessMarket; norm_num
    · unfold multiWinnerWitnessMarket; norm_num
    · unfold multiWinnerWitnessMarket; norm_num
  have hunif : multiWinnerWitnessMarket.Uniform := by
    intro i
    rfl
  have hA : multiWinnerWitnessMarket.A = 42 := by
    unfold RealMarket.A aggregateR multiWinnerWitnessMarket uniformWeight
    rw [Fin.sum_univ_three]
    norm_num
  have hcancel : multiWinnerWitnessMarket.cancelledRefund 0 1 = 500 / 63 := by
    unfold RealMarket.cancelledRefund RealMarket.marginalPrice
    rw [hA]
    unfold multiWinnerWitnessMarket uniformWeight
    norm_num
  have hres : 1 * (multiWinnerWitnessMarket.R /
      (multiWinnerWitnessMarket.s 0 + multiWinnerWitnessMarket.s 1)) = 20 / 3 := by
    unfold multiWinnerWitnessMarket
    norm_num
  have hsumW : ∑ j ∈ ({0, 1} : Finset (Fin 3)), multiWinnerWitnessMarket.s j =
      multiWinnerWitnessMarket.s 0 + multiWinnerWitnessMarket.s 1 := by
    rw [Finset.sum_pair (by decide : (0 : Fin 3) ≠ 1)]
  have hgt1 : multiWinnerWitnessMarket.cancelledRefund 0 1 >
      1 * (multiWinnerWitnessMarket.R /
        (multiWinnerWitnessMarket.s 0 + multiWinnerWitnessMarket.s 1)) := by
    rw [hcancel, hres]
    norm_num
  have hgtW : multiWinnerWitnessMarket.cancelledRefund 0 1 >
      1 * (multiWinnerWitnessMarket.R /
        ∑ j ∈ ({0, 1} : Finset (Fin 3)), multiWinnerWitnessMarket.s j) := by
    rw [hsumW]
    exact hgt1
  have hW_ne : ({0, 1} : Finset (Fin 3)).Nonempty := ⟨0, by simp⟩
  have hW_card : ({0, 1} : Finset (Fin 3)).card < 3 := by decide
  have hfloor := multiWinner_kset_floor_strict hvalid hunif (by norm_num : (0 : ℝ) < 1)
    ({0, 1} : Finset (Fin 3)) hW_ne hW_card
  exact ⟨hvalid, hunif, hcancel, hres, hgt1, hgtW, hfloor⟩

/-! ### Resolution-Only + Cancellation-Only Tranche Split Conservation -/

/-- Terminal market settlement outcome: either resolved with winning set `W`
(single-winner `W = {k}` or multi-winner `W`) or cancelled at snapshot. -/
inductive TerminalState (n : ℕ) where
  | resolved (W : Finset (Fin n))
  | cancelled

/-- Full unsplit payoff for holding `q` shares of outcome `i` in terminal state `st`. -/
noncomputable def fullPositionPayoff {n : ℕ} (m : RealMarket n) (i : Fin n) (q : ℝ) :
    TerminalState n → ℝ
  | .resolved W => if i ∈ W then q * (m.R / (∑ j ∈ W, m.s j)) else 0
  | .cancelled => m.cancelledRefund i q

/-- Resolution-Only split claim payoff: pays full resolution claim on `.resolved W`,
`0` on `.cancelled`. -/
noncomputable def resOnlyPayoff {n : ℕ} (m : RealMarket n) (i : Fin n) (q : ℝ) :
    TerminalState n → ℝ
  | .resolved W => if i ∈ W then q * (m.R / (∑ j ∈ W, m.s j)) else 0
  | .cancelled => 0

/-- Cancellation-Only split claim payoff: pays `0` on `.resolved W`, full snapshot
refund on `.cancelled`. -/
noncomputable def cancelOnlyPayoff {n : ℕ} (m : RealMarket n) (i : Fin n) (q : ℝ) :
    TerminalState n → ℝ
  | .resolved _ => 0
  | .cancelled => m.cancelledRefund i q

/-- **Resolution-Only + Cancellation-Only Split Conservation:**
Splitting any position `(i, q)` into a Resolution-Only claim and a Cancellation-Only
claim conserves exact payoff across ALL terminal states (single-winner resolution,
multi-winner resolution, and cancellation). -/
theorem cancel_res_split_conservation {n : ℕ} (m : RealMarket n) (i : Fin n) (q : ℝ) :
    (∀ st : TerminalState n,
      resOnlyPayoff m i q st + cancelOnlyPayoff m i q st = fullPositionPayoff m i q st) ∧
    (resOnlyPayoff m i q (.resolved {i}) = m.resolvedPayout i q ∧
      cancelOnlyPayoff m i q (.resolved {i}) = 0) ∧
    (resOnlyPayoff m i q .cancelled = 0 ∧
      cancelOnlyPayoff m i q .cancelled = m.cancelledRefund i q) := by
  refine ⟨?_, ?_, ?_⟩
  · intro st
    cases st with
    | resolved W => simp [resOnlyPayoff, cancelOnlyPayoff, fullPositionPayoff]
    | cancelled => simp [resOnlyPayoff, cancelOnlyPayoff, fullPositionPayoff]
  · simp [resOnlyPayoff, cancelOnlyPayoff, RealMarket.resolvedPayout,
      RealMarket.winningPayoutPerShare]
  · simp [resOnlyPayoff, cancelOnlyPayoff]

/-- Non-negativity of both Resolution-Only and Cancellation-Only split legs for valid markets
    and non-negative position size `q ≥ 0`. -/
theorem cancel_res_split_nonneg {n : ℕ} {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {q : ℝ} (hq : 0 ≤ q) (st : TerminalState n) :
    0 ≤ resOnlyPayoff m i q st ∧ 0 ≤ cancelOnlyPayoff m i q st := by
  cases st with
  | resolved W =>
      refine ⟨?_, le_rfl⟩
      dsimp only [resOnlyPayoff]
      split_ifs with hi
      · exact mul_nonneg hq (div_nonneg hm.2.2.2.2.1.le (sum_subset_s_pos hm ⟨i, hi⟩).le)
      · exact le_rfl
  | cancelled =>
      refine ⟨le_rfl, ?_⟩
      unfold cancelOnlyPayoff RealMarket.cancelledRefund RealMarket.marginalPrice
      have hA : 0 < m.A := A_pos hm
      have hwi : 0 < m.w i := hm.2.1 i
      have hsi : 0 < m.s i := hm.2.2.2.1 i
      have hR : 0 < m.R := hm.2.2.2.2.1
      positivity

/-! ## 4. Post-Freeze Discount Carry Vault Lower Bound & Dispute-Insurance Solvency -/

/-- Levered net profit of purchasing one frozen winning share with immutable payout `V`
at discount price `P_bid = (1 - d) * V`, funded with equity fraction `1 - L` and debt
fraction `L` at borrow rate-horizon cost `c = r_b * dt`. -/
def leveredCarryNetProfit (V d L c : ℝ) : ℝ :=
  let P_bid := (1 - d) * V
  V - (1 - L) * P_bid - L * P_bid * (1 + c)

/-- Exact threshold characterization for `leveredCarryNetProfit`:
for `V > 0`, `leveredCarryNetProfit V d L c > 0 ↔ L * (1 - d) * c < d`. -/
theorem leveredCarryNetProfit_pos_iff {V d L c : ℝ} (hV : 0 < V) :
    0 < leveredCarryNetProfit V d L c ↔ L * (1 - d) * c < d := by
  unfold leveredCarryNetProfit
  have hfac :
      V - (1 - L) * ((1 - d) * V) - L * ((1 - d) * V) * (1 + c) =
        V * (d - L * (1 - d) * c) := by
    ring
  rw [hfac, mul_pos_iff_of_pos_left hV, sub_pos]

/-- **Post-Freeze Discount Carry Vault Lower Bound:**
For any frozen market payout `V > 0` (immutable `R`, `s`), purchasing winning shares
at discount `P_bid = (1 - d) * V` (`0 < d < 1`):
1. Yields exact unlevered profit `V - P_bid = d * V > 0`.
2. Yields exact unlevered ROI `(V - P_bid) / P_bid = d / (1 - d) > d`.
3. With leverage `L ∈ [0, 1)` and borrow rate-horizon `c = r_b * dt ≥ 0`, exact
   levered net profit satisfies
   `V - (1 - L) * P_bid - L * P_bid * (1 + c) = V * (d - L * (1 - d) * c)`,
   which is strictly positive **if and only if** `d > L * (1 - d) * c`. -/
theorem post_freeze_carry_lower_bound {V d L r_b dt : ℝ}
    (hV : 0 < V) (hd0 : 0 < d) (hd1 : d < 1)
    (_hL0 : 0 ≤ L) (_hL1 : L < 1) (_hrb : 0 ≤ r_b) (_hdt : 0 ≤ dt) :
    let P_bid := (1 - d) * V
    let c := r_b * dt
    (V - P_bid = d * V ∧ 0 < V - P_bid) ∧
    ((V - P_bid) / P_bid = d / (1 - d) ∧ d < (V - P_bid) / P_bid) ∧
    (V - (1 - L) * P_bid - L * P_bid * (1 + c) = V * (d - L * (1 - d) * c)) ∧
    (0 < V - (1 - L) * P_bid - L * P_bid * (1 + c) ↔ L * (1 - d) * c < d) := by
  intro P_bid c
  have h1md_pos : 0 < 1 - d := sub_pos.mpr hd1
  have hP_pos : 0 < P_bid := mul_pos h1md_pos hV
  have hunlev_eq : V - P_bid = d * V := by
    dsimp [P_bid]
    ring
  have hunlev_pos : 0 < V - P_bid := by
    rw [hunlev_eq]
    exact mul_pos hd0 hV
  have hroi_eq : (V - P_bid) / P_bid = d / (1 - d) := by
    rw [hunlev_eq]
    dsimp [P_bid]
    field_simp [hV.ne', h1md_pos.ne']
  have hroi_gt : d < (V - P_bid) / P_bid := by
    rw [hroi_eq, lt_div_iff₀ h1md_pos]
    have hsq : 0 < d ^ 2 := sq_pos_of_pos hd0
    nlinarith
  have hlev_eq :
      V - (1 - L) * P_bid - L * P_bid * (1 + c) = V * (d - L * (1 - d) * c) := by
    dsimp [P_bid]
    ring
  have hlev_iff :
      0 < V - (1 - L) * P_bid - L * P_bid * (1 + c) ↔ L * (1 - d) * c < d := by
    rw [hlev_eq, mul_pos_iff_of_pos_left hV, sub_pos]
  exact ⟨⟨hunlev_eq, hunlev_pos⟩, ⟨hroi_eq, hroi_gt⟩, hlev_eq, hlev_iff⟩

/-- Market-level instantiation of `post_freeze_carry_lower_bound` on a valid frozen
`RealMarket` with nonempty winning set `W`, where frozen payout per winning share is
`V = m.R / (∑ j ∈ W, m.s j) > 0`. -/
theorem frozen_market_carry_lower_bound {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (W : Finset (Fin n)) (hW : W.Nonempty)
    {d L r_b dt : ℝ} (hd0 : 0 < d) (hd1 : d < 1)
    (hL0 : 0 ≤ L) (hL1 : L < 1) (hrb : 0 ≤ r_b) (hdt : 0 ≤ dt) :
    let V := m.R / (∑ j ∈ W, m.s j)
    let P_bid := (1 - d) * V
    let c := r_b * dt
    0 < V ∧
    V - P_bid = d * V ∧
    d < (V - P_bid) / P_bid ∧
    (0 < V - (1 - L) * P_bid - L * P_bid * (1 + c) ↔ L * (1 - d) * c < d) := by
  intro V P_bid c
  have hV : 0 < V := div_pos hm.2.2.2.2.1 (sum_subset_s_pos hm hW)
  have h := post_freeze_carry_lower_bound hV hd0 hd1 hL0 hL1 hrb hdt
  exact ⟨hV, h.1.1, h.2.1.2, h.2.2.2⟩

/-- **Dispute-Insurance Solvency & Value Conservation:**
Given frozen shares `q > 0`, upheld payout per share `V_W ≥ 0`, reversed payout per
share `V_rev` (`0 ≤ V_rev ≤ V_W`), fully collateralized underwriter reserve
`K_ins ≥ q * (V_W - V_rev)`, and premium `prem ≥ 0`:
1. **Upheld state:** holder receives `q * V_W - prem`; underwriter ends with
   `K_ins + prem ≥ K_ins ≥ 0`; total value conserved at `q * V_W + K_ins`.
2. **Reversed state:** holder receives `q * V_rev + q * (V_W - V_rev) - prem = q * V_W - prem`
   (exact floor lock identical to upheld payoff); underwriter ends with
   `K_ins - q * (V_W - V_rev) + prem ≥ prem ≥ 0` (zero insolvency); total value
   conserved at `q * V_rev + K_ins`. -/
theorem dispute_insurance_solvency_and_conservation
    {q V_W V_rev K_ins prem : ℝ}
    (hq : 0 < q) (_hVW : 0 ≤ V_W) (_hVrev0 : 0 ≤ V_rev) (hVrev_le : V_rev ≤ V_W)
    (hK : q * (V_W - V_rev) ≤ K_ins) (hprem : 0 ≤ prem) :
    let claim := q * (V_W - V_rev)
    let holderUpheld := q * V_W - prem
    let underwriterUpheld := K_ins + prem
    let holderReversed := q * V_rev + claim - prem
    let underwriterReversed := K_ins - claim + prem
    -- Upheld state
    (K_ins ≤ underwriterUpheld ∧ 0 ≤ K_ins ∧ 0 ≤ underwriterUpheld ∧
      holderUpheld + underwriterUpheld = q * V_W + K_ins) ∧
    -- Reversed state (exact floor lock, zero insolvency, exact conservation)
    (holderReversed = q * V_W - prem ∧
      holderReversed = holderUpheld ∧
      prem ≤ underwriterReversed ∧
      0 ≤ underwriterReversed ∧
      holderReversed + underwriterReversed = q * V_rev + K_ins) := by
  intro claim holderUpheld underwriterUpheld holderReversed underwriterReversed
  have hclaim_nonneg : 0 ≤ claim := mul_nonneg hq.le (sub_nonneg.mpr hVrev_le)
  have hK_nonneg : 0 ≤ K_ins := le_trans hclaim_nonneg hK
  refine ⟨⟨?_, hK_nonneg, ?_, ?_⟩, ⟨?_, ?_, ?_, ?_, ?_⟩⟩
  · dsimp [underwriterUpheld]; linarith
  · dsimp [underwriterUpheld]; linarith
  · dsimp [holderUpheld, underwriterUpheld]; ring
  · dsimp [holderReversed, claim]; ring
  · dsimp [holderReversed, holderUpheld, claim]; ring
  · dsimp [underwriterReversed, claim]; linarith
  · dsimp [underwriterReversed, claim]; linarith
  · dsimp [holderReversed, underwriterReversed, claim]; ring

/-- **Composed Insured Post-Freeze Carry Theorem:**
Combining post-freeze discount acquisition (`P_bid = (1 - d) * V_W`) with 100%-collateralized
dispute insurance (`K_ins ≥ q * (V_W - V_rev)` at per-share premium rate `rho_prem * V_W`) locks
an identical deterministic net profit `q * V_W * (d - rho_prem)` across BOTH upheld and
reversed dispute states (strictly positive iff `rho_prem < d`), with zero underwriter insolvency. -/
theorem insured_post_freeze_carry_lower_bound
    {q V_W V_rev K_ins d rho_prem : ℝ}
    (hq : 0 < q) (hVW : 0 < V_W) (hVrev0 : 0 ≤ V_rev) (hVrev_le : V_rev ≤ V_W)
    (hK : q * (V_W - V_rev) ≤ K_ins) (hrho : 0 ≤ rho_prem) :
    let P_bid := (1 - d) * V_W
    let prem := q * rho_prem * V_W
    let claim := q * (V_W - V_rev)
    let netUpheld := (q * V_W - prem) - q * P_bid
    let netReversed := (q * V_rev + claim - prem) - q * P_bid
    netUpheld = q * V_W * (d - rho_prem) ∧
    netReversed = netUpheld ∧
    0 ≤ K_ins - claim + prem ∧
    (0 < netUpheld ↔ rho_prem < d) := by
  intro P_bid prem claim netUpheld netReversed
  have hprem_nn : 0 ≤ prem := by dsimp [prem]; positivity
  have hins := dispute_insurance_solvency_and_conservation hq hVW.le hVrev0 hVrev_le hK hprem_nn
  have hup : netUpheld = q * V_W * (d - rho_prem) := by dsimp [netUpheld, prem, P_bid]; ring
  have hrev : netReversed = netUpheld := by dsimp [netReversed, netUpheld, claim]; ring
  refine ⟨hup, hrev, hins.2.2.2.2.1, ?_⟩
  rw [hup, mul_pos_iff_of_pos_left (mul_pos hq hVW), sub_pos]

/-- Concrete calibration witness for post-freeze discount carry (`V = 20/3`, `d = 1/10`,
`L = 1/2`, `r_b = 1/10`, `dt = 1/2`): unlevered profit `2/3`, ROI `1/9 > 1/10`,
and strictly positive levered net profit (`c = 1/20`, `L * (1 - d) * c = 9/400 < 1/10`). -/
theorem post_freeze_carry_witness :
    let V : ℝ := 20 / 3
    let d : ℝ := 1 / 10
    let L : ℝ := 1 / 2
    let r_b : ℝ := 1 / 10
    let dt : ℝ := 1 / 2
    let P_bid := (1 - d) * V
    let c := r_b * dt
    V - P_bid = 2 / 3 ∧
    (V - P_bid) / P_bid = 1 / 9 ∧
    d < (V - P_bid) / P_bid ∧
    0 < V - (1 - L) * P_bid - L * P_bid * (1 + c) := by
  dsimp only
  have h := post_freeze_carry_lower_bound
    (V := 20 / 3) (d := 1 / 10) (L := 1 / 2) (r_b := 1 / 10) (dt := 1 / 2)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)
    (by norm_num) (by norm_num)
  refine ⟨?_, ?_, h.2.1.2, h.2.2.2.mpr (by norm_num)⟩
  · rw [h.1.1]; norm_num
  · rw [h.2.1.1]; norm_num

/-- Concrete non-vacuous witness for dispute insurance (`q = 10`, `V_W = 20/3`,
`V_rev = 0`, `K_ins = 200/3`, `prem = 2`): exact floor lock `194/3`, zero underwriter
insolvency (`underwriterReversed = 2 ≥ 0`), and exact conservation in both states. -/
theorem dispute_insurance_witness :
    let q : ℝ := 10
    let V_W : ℝ := 20 / 3
    let V_rev : ℝ := 0
    let K_ins : ℝ := 200 / 3
    let prem : ℝ := 2
    let claim := q * (V_W - V_rev)
    (q * V_W - prem = 194 / 3) ∧
    (q * V_rev + claim - prem = 194 / 3) ∧
    (0 ≤ K_ins + prem) ∧
    (0 ≤ K_ins - claim + prem) ∧
    ((q * V_W - prem) + (K_ins + prem) = q * V_W + K_ins) ∧
    ((q * V_rev + claim - prem) + (K_ins - claim + prem) = q * V_rev + K_ins) := by
  dsimp only
  have h := dispute_insurance_solvency_and_conservation
    (q := 10) (V_W := 20 / 3) (V_rev := 0) (K_ins := 200 / 3) (prem := 2)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)
  refine ⟨by norm_num, ?_, h.1.2.2.1, h.2.2.2.2.1, h.1.2.2.2, h.2.2.2.2.2⟩
  rw [h.2.1]
  norm_num

end KashLongtail.LongtailW

