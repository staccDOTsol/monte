import KashCore.CurveInvariants

/-!
# Unconditional Complete-Set Floor & Trade-Persistence Theorems

Proves the unconditional equal-share complete-set `(q, ..., q)` payoff floor across
BOTH resolution and cancellation, and its persistence across arbitrary trade sequences:
1. `ℓ₁ ≥ ℓ₂` norm inequalities (`sum_sq_le_sq_sum`, `sum_sq_lt_sq_sum`) and weighted
   Cauchy-Schwarz upper bound (`sq_weighted_sum_le_aggregateR`).
2. Resolution floor (strict): under ANY winning outcome `k`, equal-share `(q, ..., q)`
   pays strictly `> λ * q / √n` (and `> λ * q * √(w_k)` for general weights).
3. Cancellation snapshot floor (via `ℓ₁ ≥ ℓ₂`): under ANY cancellation snapshot
   (including degenerate non-negative supplies with `A > 0`), `(q, ..., q)` pays
   `≥ λ * q / √n`, and strictly `> λ * q / √n` on every valid active market.
4. Cancellation upper bound (via Cauchy-Schwarz): `(q, ..., q)` pays `≤ λ * q`.
5. Arbitrary-trade persistence (`Reachable`): any sequence of buys and sells preserves
   validity, uniformity, `λ_0 ≤ λ_t`, and the initial floor `λ_0 * q / √n`.
-/

namespace KashCore

open scoped BigOperators

/-! ## 1. `ℓ₁ ≥ ℓ₂` and Cauchy-Schwarz Norm Lemmas -/

/-- Discrete `ℓ₁ ≥ ℓ₂` norm inequality (squared form) for non-negative vectors:
    `∑_i s_i^2 ≤ (∑_i s_i)^2`. -/
theorem sum_sq_le_sq_sum {n : ℕ} (s : Fin n → ℝ) (hs : ∀ i, 0 ≤ s i) :
    ∑ i : Fin n, (s i) ^ 2 ≤ (∑ i : Fin n, s i) ^ 2 := by
  rw [sq, Finset.sum_mul_sum]
  apply Finset.sum_le_sum
  intro i _
  have hsplit := (Finset.add_sum_erase Finset.univ (fun j => s i * s j) (Finset.mem_univ i)).symm
  rw [hsplit, ← sq]
  have hrem : 0 ≤ ∑ j ∈ Finset.univ.erase i, s i * s j :=
    Finset.sum_nonneg (fun j _ => mul_nonneg (hs i) (hs j))
  linarith

/-- Strict `ℓ₁ > ℓ₂` inequality (squared form) for strictly positive vectors with `n ≥ 2`. -/
theorem sum_sq_lt_sq_sum {n : ℕ} (hn : 2 ≤ n) (s : Fin n → ℝ) (hs : ∀ i, 0 < s i) :
    ∑ i : Fin n, (s i) ^ 2 < (∑ i : Fin n, s i) ^ 2 := by
  rw [sq, Finset.sum_mul_sum]
  apply Finset.sum_lt_sum
  · intro i _
    have hsplit := (Finset.add_sum_erase Finset.univ (fun j => s i * s j) (Finset.mem_univ i)).symm
    rw [hsplit, ← sq]
    have hrem : 0 ≤ ∑ j ∈ Finset.univ.erase i, s i * s j :=
      Finset.sum_nonneg (fun j _ => mul_nonneg (le_of_lt (hs i)) (le_of_lt (hs j)))
    linarith
  · refine ⟨⟨0, by omega⟩, Finset.mem_univ _, ?_⟩
    let i0 : Fin n := ⟨0, by omega⟩
    let i1 : Fin n := ⟨1, by omega⟩
    have hne : i1 ≠ i0 := by
      intro h
      have := congrArg Fin.val h
      simp [i0, i1] at this
    have hsplit := (Finset.add_sum_erase Finset.univ (fun j => s i0 * s j) (Finset.mem_univ i0)).symm
    rw [hsplit, ← sq]
    have hrem : 0 < ∑ j ∈ Finset.univ.erase i0, s i0 * s j := by
      apply Finset.sum_pos
      · intro j _
        exact mul_pos (hs i0) (hs j)
      · exact ⟨i1, Finset.mem_erase.mpr ⟨hne, Finset.mem_univ i1⟩⟩
    linarith

/-- Weighted Cauchy-Schwarz upper bound: `(∑_i w_i s_i)^2 ≤ ∑_i w_i s_i^2` when `w_i ≥ 0, ∑ w_i = 1`. -/
theorem sq_weighted_sum_le_aggregateR {n : ℕ} (w s : Fin n → ℝ)
    (hw : ∀ i, 0 ≤ w i) (hw1 : ∑ i : Fin n, w i = 1) :
    (∑ i : Fin n, w i * s i) ^ 2 ≤ aggregateR w s := by
  have hcs := Finset.sum_mul_sq_le_sq_mul_sq Finset.univ
    (fun i : Fin n => Real.sqrt (w i)) (fun i : Fin n => Real.sqrt (w i) * s i)
  have hL :
      ∑ i : Fin n, Real.sqrt (w i) * (Real.sqrt (w i) * s i) = ∑ i : Fin n, w i * s i := by
    apply Finset.sum_congr rfl
    intro i _
    rw [← mul_assoc, Real.mul_self_sqrt (hw i)]
  have hR1 : ∑ i : Fin n, (Real.sqrt (w i)) ^ 2 = 1 := by
    calc
      ∑ i : Fin n, (Real.sqrt (w i)) ^ 2 = ∑ i : Fin n, w i :=
        Finset.sum_congr rfl (fun i _ => Real.sq_sqrt (hw i))
      _ = 1 := hw1
  have hR2 : ∑ i : Fin n, (Real.sqrt (w i) * s i) ^ 2 = aggregateR w s := by
    unfold aggregateR
    apply Finset.sum_congr rfl
    intro i _
    rw [mul_pow, Real.sq_sqrt (hw i)]
  rw [hL, hR1, hR2, one_mul] at hcs
  exact hcs

namespace RealMarket

variable {n : ℕ}

/-! ## 2. Unconditional Complete-Set Resolution Floor -/

/-- General-weight strict resolution floor: under ANY winning outcome `k`,
    holding `q > 0` shares pays strictly `> λ * q * √(w_k)`. -/
theorem completeSet_resolved_gt_general {m : RealMarket n} (hm : m.Valid) (k : Fin n)
    {q : ℝ} (hq : 0 < q) :
    m.lambda * q * Real.sqrt (m.w k) < m.resolvedPayout k q := by
  have hs_pos : 0 < m.s k := valid_s_pos hm k
  have hwk_pos : 0 < m.w k := valid_w_pos hm k
  have hterm_lt : m.w k * (m.s k) ^ 2 < m.A := by
    rw [A_eq_term_add_other m k]
    linarith [otherSum_pos hm k]
  have hsqrt_lt : Real.sqrt (m.w k) * m.s k < m.norm := by
    have hL : Real.sqrt (m.w k * (m.s k) ^ 2) = Real.sqrt (m.w k) * m.s k := by
      rw [Real.sqrt_mul (le_of_lt hwk_pos), Real.sqrt_sq (le_of_lt hs_pos)]
    rw [← hL]
    exact Real.sqrt_lt_sqrt (mul_nonneg (le_of_lt hwk_pos) (sq_nonneg _)) hterm_lt
  have hdiv_lt : Real.sqrt (m.w k) < m.norm / m.s k := (lt_div_iff₀ hs_pos).mpr hsqrt_lt
  unfold resolvedPayout
  rw [winningPayout_eq_lambda_form hm k]
  have hmul : m.lambda * q * Real.sqrt (m.w k) < m.lambda * q * (m.norm / m.s k) :=
    mul_lt_mul_of_pos_left hdiv_lt (mul_pos (lambda_pos hm) hq)
  calc
    m.lambda * q * Real.sqrt (m.w k) < m.lambda * q * (m.norm / m.s k) := hmul
    _ = q * (m.lambda * m.norm / m.s k) := by ring

/-- Uniform-weight strict resolution floor: under ANY winning outcome `k`,
    equal-share `(q, ..., q)` pays strictly `> λ * q / √n`. -/
theorem completeSet_resolved_gt_floor {m : RealMarket n} (hm : m.Valid) (hu : m.Uniform)
    (k : Fin n) {q : ℝ} (hq : 0 < q) :
    m.completeSetFloor q < m.resolvedPayout k q := by
  have hgen := completeSet_resolved_gt_general hm k hq
  unfold completeSetFloor
  have hwk : Real.sqrt (m.w k) = 1 / Real.sqrt (n : ℝ) := by
    rw [hu k, Real.sqrt_div zero_le_one, Real.sqrt_one]
  rw [hwk] at hgen
  linarith [show m.lambda * q * (1 / Real.sqrt (n : ℝ)) = m.lambda * q / Real.sqrt (n : ℝ) by ring]

/-! ## 3. Unconditional Complete-Set Cancellation Floor (`ℓ₁ ≥ ℓ₂`) & Upper Bound (Cauchy-Schwarz) -/

/-- Exact uniform-weight formula for `A`: `n * A = ∑_i s_i^2`. -/
lemma uniform_n_mul_A {m : RealMarket n} (hu : m.Uniform) (hn : 0 < n) :
    (n : ℝ) * m.A = ∑ i : Fin n, (m.s i) ^ 2 := by
  have hnR : (n : ℝ) ≠ 0 := Nat.cast_ne_zero.mpr (ne_of_gt hn)
  have hwu : ∀ i : Fin n, m.w i = (1 : ℝ) / (n : ℝ) := hu
  unfold A aggregateR
  simp_rw [hwu]
  rw [← Finset.mul_sum]
  field_simp [hnR]

/-- Degenerate-safe cancellation floor: holds for ANY non-negative supply snapshot
    with `A > 0` and uniform weights `w_i = 1 / n` (equality attained on single-outcome support). -/
theorem completeSet_cancelled_ge_floor_nonneg {m : RealMarket n}
    (hn : 0 < n) (hu : m.Uniform) (hs : ∀ i, 0 ≤ m.s i) (hA : 0 < m.A)
    (hR : 0 ≤ m.R) {q : ℝ} (hq : 0 ≤ q) :
    m.completeSetFloor q ≤ m.completeSetCancelledRefund q := by
  have hnR_pos : (0 : ℝ) < (n : ℝ) := Nat.cast_pos.mpr hn
  have hnR : (n : ℝ) ≠ 0 := ne_of_gt hnR_pos
  have hS2_eq : (n : ℝ) * m.A = ∑ i : Fin n, (m.s i) ^ 2 := uniform_n_mul_A hu hn
  have hS2_pos : 0 < ∑ i : Fin n, (m.s i) ^ 2 := by
    rw [← hS2_eq]
    exact mul_pos hnR_pos hA
  have hsqrtS2_pos : 0 < Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := Real.sqrt_pos.mpr hS2_pos
  have hl1_ge : Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) ≤ ∑ i : Fin n, m.s i := by
    rw [Real.sqrt_le_iff]
    exact ⟨Finset.sum_nonneg (fun i _ => hs i), sum_sq_le_sq_sum m.s hs⟩
  have hrefund :
      m.completeSetCancelledRefund q =
        q * m.R * (∑ i : Fin n, m.s i) / (∑ i : Fin n, (m.s i) ^ 2) := by
    have hwu : ∀ i : Fin n, m.w i = (1 : ℝ) / (n : ℝ) := hu
    unfold completeSetCancelledRefund cancelledRefund marginalPrice
    simp_rw [hwu]
    have hterm : ∀ i : Fin n, q * (m.R * (1 / (n : ℝ)) * m.s i / m.A) =
        (q * m.R / ((n : ℝ) * m.A)) * m.s i := by
      intro i
      field_simp [hnR, ne_of_gt hA]
    simp_rw [hterm, ← Finset.mul_sum, hS2_eq]
    ring
  have hfloor :
      m.completeSetFloor q =
        q * m.R * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) / (∑ i : Fin n, (m.s i) ^ 2) := by
    unfold completeSetFloor lambda norm
    have hsqrt_prod :
        Real.sqrt m.A * Real.sqrt (n : ℝ) = Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by
      rw [← Real.sqrt_mul (le_of_lt hA), mul_comm, hS2_eq]
    have hsq : (Real.sqrt (∑ i : Fin n, (m.s i) ^ 2)) ^ 2 = ∑ i : Fin n, (m.s i) ^ 2 :=
      Real.sq_sqrt (le_of_lt hS2_pos)
    rw [div_mul_eq_mul_div, div_div, hsqrt_prod]
    have hne : Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) ≠ 0 := ne_of_gt hsqrtS2_pos
    field_simp [hne, ne_of_gt hS2_pos]
    rw [hsq]
  rw [hfloor, hrefund]
  apply div_le_div_of_nonneg_right _ (le_of_lt hS2_pos)
  exact mul_le_mul_of_nonneg_left hl1_ge (mul_nonneg hq hR)

/-- Cancellation floor on every valid uniform market: `λ * q / √n ≤ ∑_i q * p_i`. -/
theorem completeSet_cancelled_ge_floor {m : RealMarket n} (hm : m.Valid) (hu : m.Uniform)
    {q : ℝ} (hq : 0 ≤ q) :
    m.completeSetFloor q ≤ m.completeSetCancelledRefund q :=
  completeSet_cancelled_ge_floor_nonneg (by have := hm.1; omega) hu
    (fun i => le_of_lt (valid_s_pos hm i)) (A_pos hm) (le_of_lt (valid_R_pos hm)) hq

/-- Strict cancellation floor on every valid uniform market with `n ≥ 2` and `q > 0`:
    `λ * q / √n < ∑_i q * p_i`. -/
theorem completeSet_cancelled_gt_floor {m : RealMarket n} (hm : m.Valid) (hu : m.Uniform)
    {q : ℝ} (hq : 0 < q) :
    m.completeSetFloor q < m.completeSetCancelledRefund q := by
  have hn : 0 < n := by have := hm.1; omega
  have hnR_pos : (0 : ℝ) < (n : ℝ) := Nat.cast_pos.mpr hn
  have hnR : (n : ℝ) ≠ 0 := ne_of_gt hnR_pos
  have hA : 0 < m.A := A_pos hm
  have hS2_eq : (n : ℝ) * m.A = ∑ i : Fin n, (m.s i) ^ 2 := uniform_n_mul_A hu hn
  have hS2_pos : 0 < ∑ i : Fin n, (m.s i) ^ 2 := by
    rw [← hS2_eq]
    exact mul_pos hnR_pos hA
  have hsqrtS2_pos : 0 < Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := Real.sqrt_pos.mpr hS2_pos
  have hl1_gt : Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) < ∑ i : Fin n, m.s i := by
    have hsum_pos : 0 < ∑ i : Fin n, m.s i :=
      Finset.sum_pos (fun i _ => valid_s_pos hm i) ⟨⟨0, hn⟩, Finset.mem_univ _⟩
    rw [← Real.sqrt_sq (le_of_lt hsum_pos)]
    exact Real.sqrt_lt_sqrt (le_of_lt hS2_pos) (sum_sq_lt_sq_sum hm.1 m.s (valid_s_pos hm))
  have hrefund :
      m.completeSetCancelledRefund q =
        q * m.R * (∑ i : Fin n, m.s i) / (∑ i : Fin n, (m.s i) ^ 2) := by
    have hwu : ∀ i : Fin n, m.w i = (1 : ℝ) / (n : ℝ) := hu
    unfold completeSetCancelledRefund cancelledRefund marginalPrice
    simp_rw [hwu]
    have hterm : ∀ i : Fin n, q * (m.R * (1 / (n : ℝ)) * m.s i / m.A) =
        (q * m.R / ((n : ℝ) * m.A)) * m.s i := by
      intro i
      field_simp [hnR, ne_of_gt hA]
    simp_rw [hterm, ← Finset.mul_sum, hS2_eq]
    ring
  have hfloor :
      m.completeSetFloor q =
        q * m.R * Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) / (∑ i : Fin n, (m.s i) ^ 2) := by
    unfold completeSetFloor lambda norm
    have hsqrt_prod :
        Real.sqrt m.A * Real.sqrt (n : ℝ) = Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) := by
      rw [← Real.sqrt_mul (le_of_lt hA), mul_comm, hS2_eq]
    have hsq : (Real.sqrt (∑ i : Fin n, (m.s i) ^ 2)) ^ 2 = ∑ i : Fin n, (m.s i) ^ 2 :=
      Real.sq_sqrt (le_of_lt hS2_pos)
    rw [div_mul_eq_mul_div, div_div, hsqrt_prod]
    have hne : Real.sqrt (∑ i : Fin n, (m.s i) ^ 2) ≠ 0 := ne_of_gt hsqrtS2_pos
    field_simp [hne, ne_of_gt hS2_pos]
    rw [hsq]
  rw [hfloor, hrefund]
  apply div_lt_div_of_pos_right _ hS2_pos
  exact mul_lt_mul_of_pos_left hl1_gt (mul_pos hq (valid_R_pos hm))

/-- Cauchy-Schwarz upper bound on equal-share complete-set cancellation refund:
    `∑_i q * p_i ≤ λ * q` (achieved with equality at balanced supplies `s_i = c`). -/
theorem completeSet_cancelled_le_lambda_mul_q {m : RealMarket n} (hm : m.Valid)
    {q : ℝ} (hq : 0 ≤ q) :
    m.completeSetCancelledRefund q ≤ m.lambda * q := by
  have hA : 0 < m.A := A_pos hm
  have hnorm : 0 < m.norm := norm_pos hm
  have hcs_sq : (∑ i : Fin n, m.w i * m.s i) ^ 2 ≤ m.A :=
    sq_weighted_sum_le_aggregateR m.w m.s (fun i => le_of_lt (valid_w_pos hm i)) (valid_w_sum hm)
  have hws_nonneg : 0 ≤ ∑ i : Fin n, m.w i * m.s i :=
    Finset.sum_nonneg (fun i _ => mul_nonneg (le_of_lt (valid_w_pos hm i)) (le_of_lt (valid_s_pos hm i)))
  have hcs : ∑ i : Fin n, m.w i * m.s i ≤ m.norm := by
    rw [← Real.sqrt_sq hws_nonneg]
    exact Real.sqrt_le_sqrt hcs_sq
  have hrefund :
      m.completeSetCancelledRefund q = (m.lambda * q / m.norm) * (∑ i : Fin n, m.w i * m.s i) := by
    unfold completeSetCancelledRefund cancelledRefund
    have hterm : ∀ i : Fin n, q * m.marginalPrice i = (m.lambda * q / m.norm) * (m.w i * m.s i) := by
      intro i
      rw [marginalPrice_eq_lambda_form hm i]
      ring
    simp_rw [hterm, ← Finset.mul_sum]
  rw [hrefund]
  have hcoeff : 0 ≤ m.lambda * q / m.norm :=
    div_nonneg (mul_nonneg (le_of_lt (lambda_pos hm)) hq) (le_of_lt hnorm)
  calc
    (m.lambda * q / m.norm) * (∑ i : Fin n, m.w i * m.s i)
        ≤ (m.lambda * q / m.norm) * m.norm := mul_le_mul_of_nonneg_left hcs hcoeff
    _ = m.lambda * q := div_mul_cancel₀ (m.lambda * q) (ne_of_gt hnorm)

/-- Combined Unconditional Complete-Set Floor Theorem:
    An equal-share complete set `(q, ..., q)` pays strictly `> λ * q / √n` under ANY
    winning outcome AND `≥ λ * q / √n` (in fact strictly `>`) under ANY cancellation snapshot. -/
theorem completeSet_unconditional_floor {m : RealMarket n} (hm : m.Valid) (hu : m.Uniform)
    {q : ℝ} (hq : 0 < q) :
    (∀ k : Fin n, m.completeSetFloor q < m.resolvedPayout k q) ∧
    (m.completeSetFloor q ≤ m.completeSetCancelledRefund q) ∧
    (m.completeSetCancelledRefund q ≤ m.lambda * q) :=
  ⟨fun k => completeSet_resolved_gt_floor hm hu k hq,
   completeSet_cancelled_ge_floor hm hu (le_of_lt hq),
   completeSet_cancelled_le_lambda_mul_q hm (le_of_lt hq)⟩

/-! ## 4. Persistence Across Arbitrary Trade Sequences -/

/-- Single valid AMM trade step (either a buy with `dR > 0` or a sell with `0 < ds < s_i`). -/
inductive TradeStep {n : ℕ} : RealMarket n → RealMarket n → Prop
  | buy {m : RealMarket n} (hm : m.Valid) (i : Fin n) {dR : ℝ} (hdR : 0 < dR) :
      TradeStep m (m.afterBuy i dR)
  | sell {m : RealMarket n} (hm : m.Valid) (i : Fin n) {ds : ℝ} (hds_pos : 0 < ds)
      (hds_lt : ds < m.s i) :
      TradeStep m (m.afterSell i ds)

/-- Reflexive-transitive closure of valid AMM buys and sells. -/
inductive Reachable {n : ℕ} : RealMarket n → RealMarket n → Prop
  | refl (m : RealMarket n) : Reachable m m
  | step {m0 m1 m2 : RealMarket n} (h01 : Reachable m0 m1) (h12 : TradeStep m1 m2) :
      Reachable m0 m2

lemma TradeStep.valid {m1 m2 : RealMarket n} (h : TradeStep m1 m2) : m2.Valid := by
  cases h with
  | buy hm i hdR => exact afterBuy_valid hm i hdR
  | sell hm i hds_pos hds_lt => exact afterSell_valid hm i hds_pos hds_lt

lemma TradeStep.uniform {m1 m2 : RealMarket n} (h : TradeStep m1 m2) (hu : m1.Uniform) :
    m2.Uniform := by
  cases h <;> exact hu

lemma TradeStep.lambda_ge {m1 m2 : RealMarket n} (h : TradeStep m1 m2) :
    m1.lambda ≤ m2.lambda := by
  cases h with
  | buy hm i hdR => exact le_of_eq (lambda_conserved_on_buy hm i hdR).symm
  | sell hm i hds_pos hds_lt => exact lambda_nondecreasing_on_sell hm i hds_pos hds_lt

theorem Reachable.valid {m0 m1 : RealMarket n} (hm0 : m0.Valid) (h : Reachable m0 m1) :
    m1.Valid := by
  induction h with
  | refl => exact hm0
  | step _ hstep _ => exact hstep.valid

theorem Reachable.uniform {m0 m1 : RealMarket n} (hu0 : m0.Uniform) (h : Reachable m0 m1) :
    m1.Uniform := by
  induction h with
  | refl => exact hu0
  | step _ hstep ih => exact hstep.uniform ih

/-- `λ` is monotonically non-decreasing across ANY arbitrary sequence of buys and sells. -/
theorem Reachable.lambda_ge {m0 m1 : RealMarket n} (h : Reachable m0 m1) :
    m0.lambda ≤ m1.lambda := by
  induction h with
  | refl => exact le_rfl
  | step _ hstep ih => exact le_trans ih hstep.lambda_ge

/-- Unconditional Floor Persistence Theorem:
    Across ANY arbitrary sequence of future buys and sells `m0 →* m1`, an equal-share
    complete set `(q, ..., q)` retains its initial floor `λ_0 * q / √n` under BOTH
    every winning outcome AND any cancellation snapshot. -/
theorem completeSet_floor_persists_across_trades {m0 m1 : RealMarket n}
    (hm0 : m0.Valid) (hu0 : m0.Uniform) (hreach : Reachable m0 m1)
    {q : ℝ} (hq : 0 < q) :
    (∀ k : Fin n, m0.completeSetFloor q < m1.resolvedPayout k q) ∧
    (m0.completeSetFloor q ≤ m1.completeSetCancelledRefund q) := by
  have hm1 : m1.Valid := hreach.valid hm0
  have hu1 : m1.Uniform := hreach.uniform hu0
  have hlam : m0.lambda ≤ m1.lambda := hreach.lambda_ge
  have hfloor_le : m0.completeSetFloor q ≤ m1.completeSetFloor q := by
    unfold completeSetFloor
    have hsqrt_nonneg : 0 ≤ Real.sqrt (n : ℝ) := Real.sqrt_nonneg _
    exact div_le_div_of_nonneg_right (mul_le_mul_of_nonneg_right hlam (le_of_lt hq)) hsqrt_nonneg
  obtain ⟨hres, hcan, _⟩ := completeSet_unconditional_floor hm1 hu1 hq
  exact ⟨fun k => lt_of_le_of_lt hfloor_le (hres k), le_trans hfloor_le hcan⟩

end RealMarket

end KashCore

