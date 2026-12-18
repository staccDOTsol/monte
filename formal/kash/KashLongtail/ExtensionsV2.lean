import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import KashCore.Defs

/-!
# Longtail W Extension Theorems (`KashLongtail.ExtensionsV2`)

Machine-checked Lean 4.36.0 proofs of ALL 15 extension theorems (`E1..E11`)
from `research/longtail/LEAN_THEOREM_SPECS.md`:
- `E1` (`W5`): `split_sell_strictly_dominates_single` — super-additive split-sell `λ` self-rebate.
- `E2` (`W8/W12`): `multiWinner_cancel_div_resolved_le_peak` (`(1 + √k) / 2`),
  `completeSet_cancel_div_resolved_le_peak` (`(1 + √n) / 2`), `ctd_payout_per_dollar_ratio`.
- `E3` (`W8/W10/W11`): `subset_buy_immediate_cancel_ge_reserveDelta` — immediate cancellation
  after equal subset buy pays `≥ ΔR` (bounds immediate cancel loss strictly by buy fee).
- `E4` (`W3`): `parimutuel_marginal_replication` and `finite_replication_convexity`.
- `E5` (`W3`): `dilution_drift_and_conservation`, `l2_vs_l1_covariance_identity`,
  `tail_variance_underpricing`.
- `E6..E8` (`W1`): `binary_sqrt_pi_gt_ui_prob`, `same_side_dilution_floor_and_accretion`,
  `locked_cross_venue_basis_profit`.
- `E9..E10` (`W4/W7`): `kset_equity_beats_direct_underdogs_iff`, `antidilution_sell_beats_hold_iff`.
- `E11` (`W9`): `resolved_dust_sweep_telescoping` — exact rational telescoping identity for
  resolved sequential floor-dust sweeps.

Zero `sorry`, zero `native_decide`, strict axioms `[propext, Classical.choice, Quot.sound]`.
-/

namespace KashLongtail.ExtensionsV2

open scoped BigOperators
open KashCore KashCore.RealMarket

/-- L1-normalized UI display probability `P_UI_i = p_i / ∑_j p_j`. -/
noncomputable def uiProb {n : ℕ} (m : RealMarket n) (i : Fin n) : ℝ :=
  m.marginalPrice i / (∑ j : Fin n, m.marginalPrice j)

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

private lemma capitalShare_sum_eq_one_local {n : ℕ} {m : RealMarket n} (hm : m.Valid) :
    ∑ i : Fin n, m.capitalShare i = 1 := by
  have hA : 0 < m.A := A_pos hm
  unfold RealMarket.capitalShare
  rw [← Finset.sum_div]
  change m.A / m.A = 1
  exact div_self hA.ne'

private lemma sq_sum_le_card_mul_sum_sq_local {ι : Type*} (S : Finset ι) (f : ι → ℝ) :
    (∑ i ∈ S, f i) ^ 2 ≤ (S.card : ℝ) * ∑ i ∈ S, (f i) ^ 2 := by
  have hnn : (0 : ℝ) ≤ ∑ i ∈ S, ∑ j ∈ S, (f i - f j) ^ 2 :=
    Finset.sum_nonneg fun i _ => Finset.sum_nonneg fun j _ => sq_nonneg _
  have hexp :
      ∑ i ∈ S, ∑ j ∈ S, (f i - f j) ^ 2 =
        2 * ((S.card : ℝ) * ∑ i ∈ S, (f i) ^ 2 - (∑ i ∈ S, f i) ^ 2) := by
    have hinner : ∀ i ∈ S,
        ∑ j ∈ S, (f i - f j) ^ 2 =
          (S.card : ℝ) * (f i) ^ 2 - 2 * f i * (∑ j ∈ S, f j) + ∑ j ∈ S, (f j) ^ 2 := by
      intro i _
      have h1 : ∀ j ∈ S, (f i - f j) ^ 2 = (f i) ^ 2 - 2 * f i * f j + (f j) ^ 2 := by
        intro j _; ring
      rw [Finset.sum_congr rfl h1, Finset.sum_add_distrib, Finset.sum_sub_distrib,
          Finset.sum_const, nsmul_eq_mul, ← Finset.mul_sum]
    rw [Finset.sum_congr rfl hinner, Finset.sum_add_distrib, Finset.sum_sub_distrib,
        ← Finset.mul_sum, ← Finset.sum_mul, ← Finset.mul_sum, Finset.sum_const, nsmul_eq_mul]
    ring
  linarith

private lemma cauchy_schwarz_finset {ι : Type*} (S : Finset ι) (a b : ι → ℝ) :
    (∑ i ∈ S, a i * b i) ^ 2 ≤ (∑ i ∈ S, (a i) ^ 2) * (∑ i ∈ S, (b i) ^ 2) := by
  have hnn : (0 : ℝ) ≤ ∑ i ∈ S, ∑ j ∈ S, (a i * b j - a j * b i) ^ 2 :=
    Finset.sum_nonneg fun i _ => Finset.sum_nonneg fun j _ => sq_nonneg _
  have hexp :
      ∑ i ∈ S, ∑ j ∈ S, (a i * b j - a j * b i) ^ 2 =
        2 * ((∑ i ∈ S, (a i) ^ 2) * (∑ i ∈ S, (b i) ^ 2) - (∑ i ∈ S, a i * b i) ^ 2) := by
    have hinner : ∀ i ∈ S,
        ∑ j ∈ S, (a i * b j - a j * b i) ^ 2 =
          (a i) ^ 2 * (∑ j ∈ S, (b j) ^ 2) - 2 * (a i * b i) * (∑ j ∈ S, a j * b j) +
            (b i) ^ 2 * (∑ j ∈ S, (a j) ^ 2) := by
      intro i _
      have h1 : ∀ j ∈ S,
          (a i * b j - a j * b i) ^ 2 =
            (a i) ^ 2 * (b j) ^ 2 - 2 * (a i * b i) * (a j * b j) + (b i) ^ 2 * (a j) ^ 2 := by
        intro j _; ring
      rw [Finset.sum_congr rfl h1, Finset.sum_add_distrib, Finset.sum_sub_distrib,
          ← Finset.mul_sum, ← Finset.mul_sum, ← Finset.mul_sum]
    rw [Finset.sum_congr rfl hinner, Finset.sum_add_distrib, Finset.sum_sub_distrib,
        ← Finset.sum_mul, ← Finset.sum_mul, ← Finset.sum_mul, ← Finset.mul_sum]
    ring
  linarith

/-! ## E1 (W5): Super-Additive Split-Sell `λ` Self-Rebate -/

/-- Selling from norm `a0 → a1 → a2` (`a0 > a1 > a2 > 0`) with `sellFeeRate φ_s ∈ (0, 1)`
    yields strictly more net reserve release than a single atomic sell `a0 → a2`,
    with exact excess `(1 - φ_s) * φ_s * λ_0 * (a0 - a1) * (a1 - a2) / a1 > 0`. -/
theorem split_sell_strictly_dominates_single
    {lam0 phi_s a0 a1 a2 : ℝ}
    (hlam : 0 < lam0) (hphi0 : 0 < phi_s) (hphi1 : phi_s < 1)
    (ha2 : 0 < a2) (ha1 : a2 < a1) (ha0 : a1 < a0) :
    let netSingle := (1 - phi_s) * lam0 * (a0 - a2)
    let net1 := (1 - phi_s) * lam0 * (a0 - a1)
    let lam1 := (lam0 * a0 - net1) / a1
    let net2 := (1 - phi_s) * lam1 * (a1 - a2)
    (net1 + net2) - netSingle =
      (1 - phi_s) * phi_s * lam0 * (a0 - a1) * (a1 - a2) / a1 ∧
    netSingle < net1 + net2 := by
  have ha1_pos : 0 < a1 := lt_trans ha2 ha1
  have hid :
      (1 - phi_s) * lam0 * (a0 - a1) +
          (1 - phi_s) * ((lam0 * a0 - (1 - phi_s) * lam0 * (a0 - a1)) / a1) * (a1 - a2) -
          (1 - phi_s) * lam0 * (a0 - a2) =
        (1 - phi_s) * phi_s * lam0 * (a0 - a1) * (a1 - a2) / a1 := by
    field_simp [ha1_pos.ne']
    ring
  refine ⟨hid, ?_⟩
  have h1mp : 0 < 1 - phi_s := by linarith
  have hd1 : 0 < a0 - a1 := by linarith
  have hd2 : 0 < a1 - a2 := by linarith
  have hpos : 0 < (1 - phi_s) * phi_s * lam0 * (a0 - a1) * (a1 - a2) / a1 := by positivity
  linarith

/-! ## E2 (W8/W12): Universal Peak Bounds `(1 + √k)/2`, `(1 + √n)/2`, and Intra-Winner CTD Ratio -/

/-- Universal multi-winner favorite cancel-vs-resolved peak: for any uniform valid market and
    winning subset `W` (`|W| = k ≥ 2`) containing `i`, `(w_i * s_i * ∑_{j ∈ W} s_j) / A ≤ (1 + √k) / 2`. -/
theorem multiWinner_cancel_div_resolved_le_peak
    {n : ℕ} (m : RealMarket n) (hV : m.Valid) (hU : m.Uniform)
    (W : Finset (Fin n)) (i : Fin n) (hi : i ∈ W) (hk : 2 ≤ W.card) :
    (m.w i * m.s i * (∑ j ∈ W, m.s j)) / m.A ≤ (1 + Real.sqrt (W.card : ℝ)) / 2 := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by have := hV.1; positivity
  have hA : 0 < m.A := A_pos hV
  have hsi : 0 < m.s i := hV.2.2.2.1 i
  have hk_real : (2 : ℝ) ≤ (W.card : ℝ) := by exact_mod_cast hk
  have hk_pos : (0 : ℝ) < (W.card : ℝ) := by linarith
  have hkm1_pos : (0 : ℝ) < (W.card : ℝ) - 1 := by linarith
  have hcard_erase : ((W.erase i).card : ℝ) = (W.card : ℝ) - 1 := by
    rw [Finset.card_erase_of_mem hi, Nat.cast_sub (by omega : 1 ≤ W.card), Nat.cast_one]
  set S' : ℝ := ∑ j ∈ W.erase i, m.s j
  set Q' : ℝ := ∑ j ∈ W.erase i, (m.s j) ^ 2
  have hS'_nonneg : 0 ≤ S' := Finset.sum_nonneg fun j _ => (hV.2.2.2.1 j).le
  have hQ'_nonneg : 0 ≤ Q' := Finset.sum_nonneg fun j _ => sq_nonneg _
  have hcs : S' ^ 2 ≤ ((W.card : ℝ) - 1) * Q' := by
    have := sq_sum_le_card_mul_sum_sq_local (W.erase i) m.s
    rwa [hcard_erase] at this
  have hsumW : ∑ j ∈ W, m.s j = m.s i + S' := (Finset.add_sum_erase W m.s hi).symm
  have hsumSqW : ∑ j ∈ W, (m.s j) ^ 2 = (m.s i) ^ 2 + Q' :=
    (Finset.add_sum_erase W (fun j => (m.s j) ^ 2) hi).symm
  have hsumSq_le : (m.s i) ^ 2 + Q' ≤ (n : ℝ) * m.A := by
    rw [← hsumSqW, uniform_A_mul_n hV hU]
    exact Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ W) (fun j _ _ => sq_nonneg _)
  have hlhs_eq :
      (m.w i * m.s i * (∑ j ∈ W, m.s j)) / m.A =
        (m.s i * (m.s i + S')) / ((n : ℝ) * m.A) := by
    rw [hU i, hsumW]
    field_simp [hn_pos.ne', hA.ne']
  rw [hlhs_eq]
  have hden1_pos : 0 < (m.s i) ^ 2 + Q' := by positivity
  have hstep1 :
      (m.s i * (m.s i + S')) / ((n : ℝ) * m.A) ≤
        (m.s i * (m.s i + S')) / ((m.s i) ^ 2 + Q') :=
    div_le_div_of_nonneg_left (by positivity) hden1_pos hsumSq_le
  refine le_trans hstep1 ?_
  rw [div_le_div_iff₀ hden1_pos (by norm_num : (0 : ℝ) < 2)]
  -- Show 2 * (s_i * (s_i + S')) ≤ (1 + √k) * (s_i^2 + Q') using Q' ≥ S'^2 / (k - 1)
  have hQ'_bound : S' ^ 2 / ((W.card : ℝ) - 1) ≤ Q' :=
    (div_le_iff₀ hkm1_pos).mpr (by linarith)
  have hsk_pos : 0 < Real.sqrt (W.card : ℝ) := Real.sqrt_pos.mpr hk_pos
  have hsk_sq : Real.sqrt (W.card : ℝ) ^ 2 = (W.card : ℝ) := Real.sq_sqrt hk_pos.le
  have hsk_cube : Real.sqrt (W.card : ℝ) ^ 3 = (W.card : ℝ) * Real.sqrt (W.card : ℝ) := by
    calc Real.sqrt (W.card : ℝ) ^ 3 = Real.sqrt (W.card : ℝ) ^ 2 * Real.sqrt (W.card : ℝ) := by ring
      _ = (W.card : ℝ) * Real.sqrt (W.card : ℝ) := by rw [hsk_sq]
  -- Multiply desired inequality by (k - 1) > 0:
  -- (1 + √k) * ((k - 1) * s_i^2 + S'^2) - 2 * (k - 1) * (s_i^2 + s_i * S')
  -- = (1 + √k) * (S' - (√k - 1) * s_i)^2 ≥ 0
  have hsq_nn : 0 ≤ (1 + Real.sqrt (W.card : ℝ)) * (S' - (Real.sqrt (W.card : ℝ) - 1) * m.s i) ^ 2 := by
    positivity
  have hid :
      (1 + Real.sqrt (W.card : ℝ)) * (((W.card : ℝ) - 1) * (m.s i) ^ 2 + S' ^ 2) -
          2 * ((W.card : ℝ) - 1) * (m.s i * (m.s i + S')) =
        (1 + Real.sqrt (W.card : ℝ)) * (S' - (Real.sqrt (W.card : ℝ) - 1) * m.s i) ^ 2 := by
    ring_nf
    rw [hsk_sq, hsk_cube]
    ring
  have hmul_k :
      2 * ((W.card : ℝ) - 1) * (m.s i * (m.s i + S')) ≤
        (1 + Real.sqrt (W.card : ℝ)) * (((W.card : ℝ) - 1) * (m.s i) ^ 2 + ((W.card : ℝ) - 1) * Q') := by
    have h1 : (1 + Real.sqrt (W.card : ℝ)) * (((W.card : ℝ) - 1) * (m.s i) ^ 2 + S' ^ 2) ≤
        (1 + Real.sqrt (W.card : ℝ)) * (((W.card : ℝ) - 1) * (m.s i) ^ 2 + ((W.card : ℝ) - 1) * Q') :=
      mul_le_mul_of_nonneg_left (by linarith) (by positivity)
    linarith
  have hfac :
      ((W.card : ℝ) - 1) * (m.s i * (m.s i + S') * 2) ≤
        ((W.card : ℝ) - 1) * ((1 + Real.sqrt (W.card : ℝ)) * ((m.s i) ^ 2 + Q')) := by
    linarith
  exact le_of_mul_le_mul_left hfac hkm1_pos

/-- General `n`-outcome kSET cancellation-vs-resolution peak: `(s_w * (∑ s_i / n)) / A ≤ (1 + √n) / 2`. -/
theorem completeSet_cancel_div_resolved_le_peak
    {n : ℕ} (m : RealMarket n) (hV : m.Valid) (hU : m.Uniform) (w : Fin n) :
    (m.s w * ((∑ i : Fin n, m.s i) / (n : ℝ))) / m.A ≤ (1 + Real.sqrt (n : ℝ)) / 2 := by
  have hk : 2 ≤ (Finset.univ : Finset (Fin n)).card := by
    simpa [Finset.card_univ, Fintype.card_fin] using hV.1
  have hpeak := multiWinner_cancel_div_resolved_le_peak m hV hU Finset.univ w (Finset.mem_univ w) hk
  simp only [Finset.card_univ, Fintype.card_fin] at hpeak
  have hrew : (m.w w * m.s w * ∑ j : Fin n, m.s j) / m.A =
      (m.s w * ((∑ i : Fin n, m.s i) / (n : ℝ))) / m.A := by
    rw [hU w]; ring
  rwa [hrew] at hpeak

/-- Intra-winner Cheapest-to-Deliver (CTD) payout-per-dollar ratio equals `s_f / s_u`. -/
theorem ctd_payout_per_dollar_ratio
    {n : ℕ} (m : RealMarket n) (hV : m.Valid) (hU : m.Uniform)
    (W : Finset (Fin n)) (f u : Fin n) (hf : f ∈ W) (_hu : u ∈ W) :
    let Vw := m.R / (∑ i ∈ W, m.s i)
    (Vw / m.marginalPrice u) / (Vw / m.marginalPrice f) = m.s f / m.s u := by
  have hA : 0 < m.A := A_pos hV
  have hR : 0 < m.R := hV.2.2.2.2.1
  have hS : 0 < ∑ i ∈ W, m.s i := Finset.sum_pos (fun i _ => hV.2.2.2.1 i) ⟨f, hf⟩
  have hsf : 0 < m.s f := hV.2.2.2.1 f
  have hsu : 0 < m.s u := hV.2.2.2.1 u
  have hwf : 0 < m.w f := hV.2.1 f
  have hwu : 0 < m.w u := hV.2.1 u
  have hVw : 0 < m.R / (∑ i ∈ W, m.s i) := div_pos hR hS
  have hpf : 0 < m.marginalPrice f := by
    unfold RealMarket.marginalPrice; positivity
  have hpu : 0 < m.marginalPrice u := by
    unfold RealMarket.marginalPrice; positivity
  dsimp only
  unfold RealMarket.marginalPrice
  rw [hU f, hU u]
  have hn : (n : ℝ) ≠ 0 := by have := hV.1; positivity
  field_simp [hA.ne', hR.ne', hS.ne', hsf.ne', hsu.ne', hn]

/-! ## E3 (W8/W10/W11): Immediate Cancellation After Equal Subset Buy Pays `≥ ΔR` -/

/-- Buying `q ≥ 0` on every outcome in non-empty subset `T ⊆ Fin n` at constant `λ` produces
    immediate cancellation refund `∑_{i ∈ T} m'.cancelledRefund i q ≥ R' - m.R`. -/
theorem subset_buy_immediate_cancel_ge_reserveDelta
    {n : ℕ} (m : RealMarket n) (hV : m.Valid) (_hU : m.Uniform)
    (T : Finset (Fin n)) (_hT : T.Nonempty) (q : ℝ) (hq : 0 ≤ q) :
    let s' : Fin n → ℝ := fun i => if i ∈ T then m.s i + q else m.s i
    let A' := aggregateR m.w s'
    let R' := m.lambda * Real.sqrt A'
    let m' : RealMarket n := { m with s := s', R := R' }
    (∑ i ∈ T, m'.cancelledRefund i q) ≥ R' - m.R := by
  intro s' A' R' m'
  have hA : 0 < m.A := A_pos hV
  have hnorm : 0 < m.norm := norm_pos hV
  have hlam : 0 < m.lambda := div_pos hV.2.2.2.2.1 hnorm
  have hs'_pos : ∀ i : Fin n, 0 < s' i := by
    intro i
    dsimp [s']
    split_ifs <;> linarith [hV.2.2.2.1 i]
  have hA'_pos : 0 < A' := by
    dsimp [A']
    unfold aggregateR
    exact Finset.sum_pos (fun i _ => mul_pos (hV.2.1 i) (sq_pos_of_pos (hs'_pos i)))
      ⟨⟨0, by have := hV.1; omega⟩, Finset.mem_univ _⟩
  have hsqrtA'_pos : 0 < Real.sqrt A' := Real.sqrt_pos.mpr hA'_pos
  -- Define vectors a_i = √(w_i) * s_i, b_i = √(w_i) * s'_i
  let a : Fin n → ℝ := fun i => Real.sqrt (m.w i) * m.s i
  let b : Fin n → ℝ := fun i => Real.sqrt (m.w i) * s' i
  have hsum_a2 : ∑ i : Fin n, (a i) ^ 2 = m.A := by
    unfold RealMarket.A aggregateR
    refine Finset.sum_congr rfl fun i _ => ?_
    dsimp [a]; rw [mul_pow, Real.sq_sqrt (hV.2.1 i).le]
  have hsum_b2 : ∑ i : Fin n, (b i) ^ 2 = A' := by
    dsimp [A']; unfold aggregateR
    refine Finset.sum_congr rfl fun i _ => ?_
    dsimp [b]; rw [mul_pow, Real.sq_sqrt (hV.2.1 i).le]
  have hcs_sq : (∑ i : Fin n, a i * b i) ^ 2 ≤ m.A * A' := by
    have := cauchy_schwarz_finset Finset.univ a b
    rwa [hsum_a2, hsum_b2] at this
  have hdot_le : ∑ i : Fin n, a i * b i ≤ m.norm * Real.sqrt A' := by
    have hnn : 0 ≤ ∑ i : Fin n, a i * b i := by
      refine Finset.sum_nonneg fun i _ => ?_
      dsimp [a, b]; exact mul_nonneg (mul_nonneg (Real.sqrt_nonneg _) (hV.2.2.2.1 i).le)
        (mul_nonneg (Real.sqrt_nonneg _) (hs'_pos i).le)
    have hsq := Real.sqrt_le_sqrt hcs_sq
    rw [Real.sqrt_sq hnn, Real.sqrt_mul hA.le] at hsq
    exact hsq
  have hdiff_sum : A' - ∑ i : Fin n, a i * b i = ∑ i ∈ T, q * m.w i * s' i := by
    rw [← hsum_b2, ← Finset.sum_sub_distrib]
    have hterm : ∀ i : Fin n, (b i) ^ 2 - a i * b i = if i ∈ T then q * m.w i * s' i else 0 := by
      intro i
      dsimp [a, b, s']
      have hwsq : Real.sqrt (m.w i) ^ 2 = m.w i := Real.sq_sqrt (hV.2.1 i).le
      split_ifs with hi
      · calc (Real.sqrt (m.w i) * (m.s i + q)) ^ 2 -
              Real.sqrt (m.w i) * m.s i * (Real.sqrt (m.w i) * (m.s i + q))
            = Real.sqrt (m.w i) ^ 2 * q * (m.s i + q) := by ring
          _ = q * m.w i * (m.s i + q) := by rw [hwsq]; ring
      · ring
    simp_rw [hterm, Finset.sum_ite_mem, Finset.univ_inter]
  have href_eq : ∑ i ∈ T, m'.cancelledRefund i q = (R' / A') * (A' - ∑ i : Fin n, a i * b i) := by
    rw [hdiff_sum, Finset.mul_sum]
    refine Finset.sum_congr rfl fun i _ => ?_
    unfold RealMarket.cancelledRefund RealMarket.marginalPrice
    change q * (R' * m.w i * s' i / A') = R' / A' * (q * m.w i * s' i)
    ring
  rw [href_eq]
  have hR'_div : R' / A' = m.lambda / Real.sqrt A' := by
    dsimp [R']
    have hsq : Real.sqrt A' * Real.sqrt A' = A' := Real.mul_self_sqrt hA'_pos.le
    field_simp [hA'_pos.ne', hsqrtA'_pos.ne']
    nlinarith [hsq]
  rw [hR'_div]
  have hR_eq : m.R = m.lambda * m.norm := by
    unfold RealMarket.lambda; exact (div_mul_cancel₀ m.R hnorm.ne').symm
  have hsub_ge : A' - m.norm * Real.sqrt A' ≤ A' - ∑ i : Fin n, a i * b i := by linarith
  have hmul_ge :
      (m.lambda / Real.sqrt A') * (A' - m.norm * Real.sqrt A') ≤
        (m.lambda / Real.sqrt A') * (A' - ∑ i : Fin n, a i * b i) :=
    mul_le_mul_of_nonneg_left hsub_ge (by positivity)
  have hsimp : (m.lambda / Real.sqrt A') * (A' - m.norm * Real.sqrt A') = R' - m.R := by
    rw [hR_eq]
    dsimp [R']
    have hsq : Real.sqrt A' * Real.sqrt A' = A' := Real.mul_self_sqrt hA'_pos.le
    field_simp [hsqrtA'_pos.ne']
    nlinarith [hsq]
  linarith

/-! ## E4 (W3): Exact Parimutuel Marginal Replication & Finite-Size Convexity Lower Bound -/

/-- Supply-proportional shares `q_i = v_i * s_i / R` replicate exact payoff `v_i` on every
    outcome `i`, with both marginal buy cost and cancellation refund equal to `∑ π_i * v_i`. -/
theorem parimutuel_marginal_replication
    {n : ℕ} (m : RealMarket n) (hm : m.Valid) (v : Fin n → ℝ) :
    let q : Fin n → ℝ := fun i => v i * m.s i / m.R
    (∀ i, m.resolvedPayout i (q i) = v i) ∧
    (∑ i : Fin n, q i * m.marginalPrice i = ∑ i : Fin n, m.capitalShare i * v i) ∧
    (∑ i : Fin n, m.cancelledRefund i (q i) = ∑ i : Fin n, m.capitalShare i * v i) := by
  have hA : 0 < m.A := A_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  intro q
  refine ⟨?_, ?_, ?_⟩
  · intro i
    have hsi : 0 < m.s i := hm.2.2.2.1 i
    unfold RealMarket.resolvedPayout RealMarket.winningPayoutPerShare
    dsimp [q]
    field_simp [hR.ne', hsi.ne']
  · refine Finset.sum_congr rfl fun i _ => ?_
    unfold RealMarket.marginalPrice RealMarket.capitalShare
    dsimp [q]
    field_simp [hR.ne', hA.ne']
  · refine Finset.sum_congr rfl fun i _ => ?_
    unfold RealMarket.cancelledRefund RealMarket.marginalPrice RealMarket.capitalShare
    dsimp [q]
    field_simp [hR.ne', hA.ne']

/-- Finite-size replication convexity lower bound: solving `∑ π_i * (R / (R' - v_i))^2 = 1`
    with `v_i < R'` forces `∑ π_i * v_i ≤ R' - R` (positive convexity cost above marginal). -/
theorem finite_replication_convexity
    {n : ℕ} (m : RealMarket n) (hm : m.Valid) (v : Fin n → ℝ) (R' : ℝ)
    (hR' : ∀ i, v i < R')
    (hfix : ∑ i : Fin n, m.capitalShare i * (m.R / (R' - v i)) ^ 2 = 1) :
    ∑ i : Fin n, m.capitalShare i * v i ≤ R' - m.R := by
  have hA : 0 < m.A := A_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hpi_pos : ∀ i : Fin n, 0 < m.capitalShare i := by
    intro i; unfold RealMarket.capitalShare
    exact div_pos (mul_pos (hm.2.1 i) (sq_pos_of_pos (hm.2.2.2.1 i))) hA
  have hsum_pi : ∑ i : Fin n, m.capitalShare i = 1 := capitalShare_sum_eq_one_local hm
  -- Step 1: Cauchy-Schwarz gives ∑ π_i * (R / (R' - v_i)) ≤ 1
  have hcs1 :
      (∑ i : Fin n, m.capitalShare i * (m.R / (R' - v i))) ^ 2 ≤ 1 := by
    let a : Fin n → ℝ := fun i => Real.sqrt (m.capitalShare i) * (m.R / (R' - v i))
    let b : Fin n → ℝ := fun i => Real.sqrt (m.capitalShare i)
    have h1 := cauchy_schwarz_finset Finset.univ a b
    have hab : ∑ i : Fin n, a i * b i = ∑ i : Fin n, m.capitalShare i * (m.R / (R' - v i)) := by
      refine Finset.sum_congr rfl fun i _ => ?_
      dsimp [a, b]
      have hsq : Real.sqrt (m.capitalShare i) * Real.sqrt (m.capitalShare i) = m.capitalShare i :=
        Real.mul_self_sqrt (hpi_pos i).le
      calc Real.sqrt (m.capitalShare i) * (m.R / (R' - v i)) * Real.sqrt (m.capitalShare i)
          = (Real.sqrt (m.capitalShare i) * Real.sqrt (m.capitalShare i)) * (m.R / (R' - v i)) := by ring
        _ = m.capitalShare i * (m.R / (R' - v i)) := by rw [hsq]
    have ha2 : ∑ i : Fin n, (a i) ^ 2 = 1 := by
      rw [← hfix]
      refine Finset.sum_congr rfl fun i _ => ?_
      dsimp [a]; rw [mul_pow, Real.sq_sqrt (hpi_pos i).le]
    have hb2 : ∑ i : Fin n, (b i) ^ 2 = 1 := by
      rw [← hsum_pi]
      refine Finset.sum_congr rfl fun i _ => ?_
      dsimp [b]; rw [Real.sq_sqrt (hpi_pos i).le]
    rw [hab, ha2, hb2] at h1
    linarith
  have hharm_le : ∑ i : Fin n, m.capitalShare i * (m.R / (R' - v i)) ≤ 1 := by
    have hnn : 0 ≤ ∑ i : Fin n, m.capitalShare i * (m.R / (R' - v i)) :=
      Finset.sum_nonneg fun i _ => mul_nonneg (hpi_pos i).le (div_nonneg hR.le (by linarith [hR' i]))
    nlinarith
  -- Step 2: Cauchy-Schwarz gives 1 ≤ (∑ π_i * (R' - v_i)) * (∑ π_i / (R' - v_i))
  have hcs2 :
      1 ≤ (∑ i : Fin n, m.capitalShare i * (R' - v i)) *
            (∑ i : Fin n, m.capitalShare i / (R' - v i)) := by
    let c : Fin n → ℝ := fun i => Real.sqrt (m.capitalShare i) * Real.sqrt (R' - v i)
    let d : Fin n → ℝ := fun i => Real.sqrt (m.capitalShare i) / Real.sqrt (R' - v i)
    have h2 := cauchy_schwarz_finset Finset.univ c d
    have hcd : ∑ i : Fin n, c i * d i = 1 := by
      rw [← hsum_pi]
      refine Finset.sum_congr rfl fun i _ => ?_
      dsimp [c, d]
      have hdi : 0 < R' - v i := by linarith [hR' i]
      have hsdi : Real.sqrt (R' - v i) ≠ 0 := (Real.sqrt_pos.mpr hdi).ne'
      have hsq : Real.sqrt (m.capitalShare i) ^ 2 = m.capitalShare i :=
        Real.sq_sqrt (hpi_pos i).le
      field_simp [hsdi]
      exact hsq
    have hc2 : ∑ i : Fin n, (c i) ^ 2 = ∑ i : Fin n, m.capitalShare i * (R' - v i) := by
      refine Finset.sum_congr rfl fun i _ => ?_
      dsimp [c]; rw [mul_pow, Real.sq_sqrt (hpi_pos i).le, Real.sq_sqrt (by linarith [hR' i])]
    have hd2 : ∑ i : Fin n, (d i) ^ 2 = ∑ i : Fin n, m.capitalShare i / (R' - v i) := by
      refine Finset.sum_congr rfl fun i _ => ?_
      dsimp [d]; rw [div_pow, Real.sq_sqrt (hpi_pos i).le, Real.sq_sqrt (by linarith [hR' i])]
    rw [hcd, hc2, hd2] at h2
    linarith
  have hmul_R :
      m.R ≤ (∑ i : Fin n, m.capitalShare i * (R' - v i)) *
            (∑ i : Fin n, m.capitalShare i * (m.R / (R' - v i))) := by
    have hrew :
        ∑ i : Fin n, m.capitalShare i * (m.R / (R' - v i)) =
          m.R * ∑ i : Fin n, m.capitalShare i / (R' - v i) := by
      rw [Finset.mul_sum]
      refine Finset.sum_congr rfl fun i _ => ?_; ring
    rw [hrew]
    have := mul_le_mul_of_nonneg_left hcs2 hR.le
    linarith
  have hsum_diff_nn : 0 ≤ ∑ i : Fin n, m.capitalShare i * (R' - v i) :=
    Finset.sum_nonneg fun i _ => mul_nonneg (hpi_pos i).le (by linarith [hR' i])
  have hR_le_diff : m.R ≤ ∑ i : Fin n, m.capitalShare i * (R' - v i) := by
    have h1 := mul_le_mul_of_nonneg_left hharm_le hsum_diff_nn
    linarith
  have hsplit : ∑ i : Fin n, m.capitalShare i * (R' - v i) = R' - ∑ i : Fin n, m.capitalShare i * v i := by
    have : ∀ i : Fin n, m.capitalShare i * (R' - v i) = m.capitalShare i * R' - m.capitalShare i * v i := by
      intro i; ring
    simp_rw [this, Finset.sum_sub_distrib, ← Finset.sum_mul, hsum_pi, one_mul]
  linarith

/-! ## E5 (W3): Exact Dilution Drift Conservation & L2-vs-L1 Tail Variance Underpricing -/

/-- Exact dilution drift law `ρ_i = (λ_T / λ_0) * √(π_i(0) / π_i(T))` and conservation
    `∑_i π_i(T) * ρ_i^2 = (λ_T / λ_0)^2`. -/
theorem dilution_drift_and_conservation
    {n : ℕ} (m0 mT : RealMarket n) (h0 : m0.Valid) (hT : mT.Valid)
    (hu0 : m0.Uniform) (huT : mT.Uniform) :
    let rho : Fin n → ℝ := fun i => (m0.s i / mT.s i) * (mT.R / m0.R)
    (∀ i, rho i = (mT.lambda / m0.lambda) * Real.sqrt (m0.capitalShare i / mT.capitalShare i)) ∧
    (∑ i : Fin n, mT.capitalShare i * (rho i) ^ 2 = (mT.lambda / m0.lambda) ^ 2) := by
  have hn : (n : ℝ) ≠ 0 := by have := h0.1; positivity
  have hA0 : 0 < m0.A := A_pos h0
  have hAT : 0 < mT.A := A_pos hT
  have hnorm0 : 0 < m0.norm := norm_pos h0
  have hnormT : 0 < mT.norm := norm_pos hT
  have hR0 : 0 < m0.R := h0.2.2.2.2.1
  have hRT : 0 < mT.R := hT.2.2.2.2.1
  have hlam0 : 0 < m0.lambda := div_pos hR0 hnorm0
  intro rho
  have hrho_eq : ∀ i : Fin n,
      rho i = (mT.lambda / m0.lambda) * Real.sqrt (m0.capitalShare i / mT.capitalShare i) := by
    intro i
    have hs0 : 0 < m0.s i := h0.2.2.2.1 i
    have hsT : 0 < mT.s i := hT.2.2.2.1 i
    have hratio : m0.capitalShare i / mT.capitalShare i =
        ((m0.s i / mT.s i) * (mT.norm / m0.norm)) ^ 2 := by
      unfold RealMarket.capitalShare RealMarket.norm
      rw [hu0 i, huT i, mul_pow, div_pow, div_pow, Real.sq_sqrt hAT.le, Real.sq_sqrt hA0.le]
      field_simp [hn, hA0.ne', hAT.ne', hsT.ne']
    rw [hratio, Real.sqrt_sq (by positivity)]
    unfold RealMarket.lambda
    dsimp [rho]
    field_simp [hR0.ne', hnorm0.ne', hnormT.ne', hsT.ne']
  refine ⟨hrho_eq, ?_⟩
  have hterm : ∀ i : Fin n,
      mT.capitalShare i * (rho i) ^ 2 = (mT.lambda / m0.lambda) ^ 2 * m0.capitalShare i := by
    intro i
    have hpi0_nn : 0 ≤ m0.capitalShare i := by
      unfold RealMarket.capitalShare
      exact div_nonneg (mul_nonneg (h0.2.1 i).le (sq_nonneg _)) hA0.le
    have hpiT_pos : 0 < mT.capitalShare i := by
      unfold RealMarket.capitalShare
      exact div_pos (mul_pos (hT.2.1 i) (sq_pos_of_pos (hT.2.2.2.1 i))) hAT
    rw [hrho_eq i, mul_pow, Real.sq_sqrt (div_nonneg hpi0_nn hpiT_pos.le)]
    field_simp [hpiT_pos.ne']
  simp_rw [hterm, ← Finset.mul_sum, capitalShare_sum_eq_one_local h0, mul_one]

/-- Exact L2-vs-L1 covariance identity:
    `∑ π_i v_i - ∑ P_UI_i v_i = (∑_i ∑_j s_i s_j (s_i - s_j)(v_i - v_j)) / (2 (∑ s_i^2)(∑ s_i))`. -/
theorem l2_vs_l1_covariance_identity
    {n : ℕ} (m : RealMarket n) (hm : m.Valid) (hu : m.Uniform) (v : Fin n → ℝ) :
    (∑ i : Fin n, m.capitalShare i * v i) - (∑ i : Fin n, uiProb m i * v i) =
    (∑ i : Fin n, ∑ j : Fin n, m.s i * m.s j * (m.s i - m.s j) * (v i - v j)) /
      (2 * (∑ i : Fin n, (m.s i) ^ 2) * (∑ i : Fin n, m.s i)) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by have := hm.1; positivity
  have hA : 0 < m.A := A_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hS1 : 0 < ∑ i : Fin n, m.s i :=
    Finset.sum_pos (fun i _ => hm.2.2.2.1 i) ⟨⟨0, by have := hm.1; omega⟩, Finset.mem_univ _⟩
  have hS2 : 0 < ∑ i : Fin n, (m.s i) ^ 2 := by
    rw [← uniform_A_mul_n hm hu]; positivity
  have hpi : ∀ i : Fin n, m.capitalShare i = (m.s i) ^ 2 / (∑ j : Fin n, (m.s j) ^ 2) := by
    intro i; unfold RealMarket.capitalShare
    rw [hu i, ← uniform_A_mul_n hm hu]; field_simp [hn_pos.ne', hA.ne']
  have hui : ∀ i : Fin n, uiProb m i = m.s i / (∑ j : Fin n, m.s j) := by
    intro i; unfold uiProb RealMarket.marginalPrice
    have hsum : ∑ j : Fin n, m.R * m.w j * m.s j / m.A =
        (m.R / ((n : ℝ) * m.A)) * ∑ j : Fin n, m.s j := by
      rw [Finset.mul_sum]
      refine Finset.sum_congr rfl fun j _ => ?_
      rw [hu j]; field_simp [hn_pos.ne', hA.ne']
    rw [hsum, hu i]
    field_simp [hn_pos.ne', hA.ne', hR.ne', hS1.ne']
  have hnum :
      ∑ i : Fin n, ∑ j : Fin n, m.s i * m.s j * (m.s i - m.s j) * (v i - v j) =
        2 * (∑ j : Fin n, m.s j) * (∑ i : Fin n, (m.s i) ^ 2 * v i) -
          2 * (∑ i : Fin n, (m.s i) ^ 2) * (∑ j : Fin n, m.s j * v j) := by
    have hinner : ∀ i ∈ (Finset.univ : Finset (Fin n)),
        ∑ j : Fin n, m.s i * m.s j * (m.s i - m.s j) * (v i - v j) =
          (m.s i) ^ 2 * v i * (∑ j : Fin n, m.s j) -
            (m.s i) ^ 2 * (∑ j : Fin n, m.s j * v j) -
            (m.s i * v i) * (∑ j : Fin n, (m.s j) ^ 2) +
            m.s i * (∑ j : Fin n, (m.s j) ^ 2 * v j) := by
      intro i _
      have h1 : ∀ j ∈ (Finset.univ : Finset (Fin n)),
          m.s i * m.s j * (m.s i - m.s j) * (v i - v j) =
            (m.s i) ^ 2 * v i * m.s j - (m.s i) ^ 2 * (m.s j * v j) -
              (m.s i * v i) * (m.s j) ^ 2 + m.s i * ((m.s j) ^ 2 * v j) := by
        intro j _; ring
      rw [Finset.sum_congr rfl h1, Finset.sum_add_distrib, Finset.sum_sub_distrib,
          Finset.sum_sub_distrib, ← Finset.mul_sum, ← Finset.mul_sum, ← Finset.mul_sum,
          ← Finset.mul_sum]
    rw [Finset.sum_congr rfl hinner, Finset.sum_add_distrib, Finset.sum_sub_distrib,
        Finset.sum_sub_distrib, ← Finset.sum_mul, ← Finset.sum_mul, ← Finset.sum_mul,
        ← Finset.sum_mul]
    ring
  rw [hnum]
  have hl1 : ∑ i : Fin n, m.capitalShare i * v i =
      (∑ i : Fin n, (m.s i) ^ 2 * v i) / (∑ j : Fin n, (m.s j) ^ 2) := by
    simp_rw [hpi, div_mul_eq_mul_div, ← Finset.sum_div]
  have hl2 : ∑ i : Fin n, uiProb m i * v i =
      (∑ i : Fin n, m.s i * v i) / (∑ j : Fin n, m.s j) := by
    simp_rw [hui, div_mul_eq_mul_div, ← Finset.sum_div]
  rw [hl1, hl2]
  field_simp [hS1.ne', hS2.ne']

/-- Tail variance underpricing theorem: any payoff profile `v` anti-comonotonic with supply `s`
    (high payoffs on low-supply tail outcomes) is strictly or weakly cheaper under Kash L2 `π`
    than under L1 UI probabilities `P_UI`. -/
theorem tail_variance_underpricing
    {n : ℕ} (m : RealMarket n) (hm : m.Valid) (hu : m.Uniform) (v : Fin n → ℝ)
    (hanti : ∀ i j, (m.s i - m.s j) * (v i - v j) ≤ 0) :
    ∑ i : Fin n, m.capitalShare i * v i ≤ ∑ i : Fin n, uiProb m i * v i := by
  have hS1 : 0 < ∑ i : Fin n, m.s i :=
    Finset.sum_pos (fun i _ => hm.2.2.2.1 i) ⟨⟨0, by have := hm.1; omega⟩, Finset.mem_univ _⟩
  have hS2 : 0 < ∑ i : Fin n, (m.s i) ^ 2 := by
    rw [← uniform_A_mul_n hm hu]; have := hm.1; have := A_pos hm; positivity
  have hdiff := l2_vs_l1_covariance_identity m hm hu v
  have hnum_le : ∑ i : Fin n, ∑ j : Fin n, m.s i * m.s j * (m.s i - m.s j) * (v i - v j) ≤ 0 := by
    refine Finset.sum_nonpos fun i _ => Finset.sum_nonpos fun j _ => ?_
    have hprod : 0 ≤ m.s i * m.s j := mul_nonneg (hm.2.2.2.1 i).le (hm.2.2.2.1 j).le
    have hrew : m.s i * m.s j * (m.s i - m.s j) * (v i - v j) =
        (m.s i * m.s j) * ((m.s i - m.s j) * (v i - v j)) := by ring
    rw [hrew]
    exact mul_nonpos_of_nonneg_of_nonpos hprod (hanti i j)
  have hdiv_le :
      (∑ i : Fin n, ∑ j : Fin n, m.s i * m.s j * (m.s i - m.s j) * (v i - v j)) /
        (2 * (∑ i : Fin n, (m.s i) ^ 2) * (∑ i : Fin n, m.s i)) ≤ 0 :=
    div_nonpos_of_nonpos_of_nonneg hnum_le (by positivity)
  linarith

/-! ## E6-E8 (W1): Binary Infinite-Dilution Impossibility, Dilution Floor/Accretion & Locked Basis -/

/-- Binary infinite-dilution impossibility: `P_UI(1) < √(π_1)` strictly on every valid uniform
    binary market (since `(s_0 + s_1)^2 > s_0^2 + s_1^2`). -/
theorem binary_sqrt_pi_gt_ui_prob
    (m : RealMarket 2) (hm : m.Valid) (hu : m.Uniform) :
    uiProb m 1 < Real.sqrt (m.capitalShare 1) := by
  have hA : 0 < m.A := A_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hs0 : 0 < m.s 0 := hm.2.2.2.1 0
  have hs1 : 0 < m.s 1 := hm.2.2.2.1 1
  have hA_eq : m.A = ((m.s 0) ^ 2 + (m.s 1) ^ 2) / 2 := by
    unfold RealMarket.A aggregateR
    rw [Fin.sum_univ_two, hu 0, hu 1]; norm_num; ring
  have hui : uiProb m 1 = m.s 1 / (m.s 0 + m.s 1) := by
    unfold uiProb RealMarket.marginalPrice
    rw [Fin.sum_univ_two, hu 0, hu 1]
    have hsum_pos : 0 < m.s 0 + m.s 1 := by linarith
    field_simp [hA.ne', hR.ne', hsum_pos.ne']
  have hpi : m.capitalShare 1 = (m.s 1) ^ 2 / ((m.s 0) ^ 2 + (m.s 1) ^ 2) := by
    unfold RealMarket.capitalShare
    rw [hu 1, hA_eq]
    have hden : 0 < (m.s 0) ^ 2 + (m.s 1) ^ 2 := by positivity
    field_simp [hden.ne']
    norm_num
  rw [hui, hpi]
  have hden2 : 0 < (m.s 0) ^ 2 + (m.s 1) ^ 2 := by positivity
  rw [Real.sqrt_div (sq_nonneg _), Real.sqrt_sq hs1.le]
  have hsqrt_lt : Real.sqrt ((m.s 0) ^ 2 + (m.s 1) ^ 2) < m.s 0 + m.s 1 := by
    have hsq : (m.s 0) ^ 2 + (m.s 1) ^ 2 < (m.s 0 + m.s 1) ^ 2 := by nlinarith
    have := Real.sqrt_lt_sqrt hden2.le hsq
    rwa [Real.sqrt_sq (by linarith)] at this
  exact div_lt_div_of_pos_left hs1 (Real.sqrt_pos.mpr hden2) hsqrt_lt

/-- Same-side buy dilutes `V_u = R / s_u` monotonically while preserving strict floor `> λ / √n`,
    whereas opposing-side buy (`j ≠ u`) strictly accretes `V_u` by exact factor `1 + dR / R`. -/
theorem same_side_dilution_floor_and_accretion
    {n : ℕ} (m : RealMarket n) (hm : m.Valid) (hu : m.Uniform)
    (u j : Fin n) (huj : j ≠ u) (dR : ℝ) (hdR : 0 ≤ dR) :
    (m.lambda / Real.sqrt (n : ℝ) < (m.afterBuy u dR).winningPayoutPerShare u) ∧
    ((m.afterBuy u dR).winningPayoutPerShare u ≤ m.winningPayoutPerShare u) ∧
    ((m.afterBuy j dR).winningPayoutPerShare u = m.winningPayoutPerShare u * (1 + dR / m.R)) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by have := hm.1; positivity
  have hA : 0 < m.A := A_pos hm
  have hnorm : 0 < m.norm := norm_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hR' : 0 < m.R + dR := by linarith
  have hwu : 0 < m.w u := hm.2.1 u
  have hsu : 0 < m.s u := hm.2.2.2.1 u
  have hrat_ge1 : 1 ≤ (m.R + dR) / m.R := by rw [one_le_div hR]; linarith
  have hA'_ge : m.A ≤ m.A * ((m.R + dR) / m.R) ^ 2 := by
    have hsq1 : (1 : ℝ) ≤ ((m.R + dR) / m.R) ^ 2 := by nlinarith
    nlinarith
  have hdisc_pos : 0 < (m.s u) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w u := by
    have : 0 ≤ (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w u := div_nonneg (by linarith) hwu.le
    positivity
  have hsu'_eq : (m.afterBuy u dR).s u =
      Real.sqrt ((m.s u) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w u) := by
    unfold RealMarket.afterBuy; dsimp only; rw [Function.update_self]
  have hsu'_pos : 0 < (m.afterBuy u dR).s u := by rw [hsu'_eq]; exact Real.sqrt_pos.mpr hdisc_pos
  -- Strict inequality (m.s u)^2 < n * m.A (since n ≥ 2 and all s_k > 0)
  have hsu_sq_lt : (m.s u) ^ 2 < (n : ℝ) * m.A := by
    rw [uniform_A_mul_n hm hu, ← Finset.add_sum_erase _ _ (Finset.mem_univ u)]
    have hrest : 0 < ∑ k ∈ Finset.univ.erase u, (m.s k) ^ 2 :=
      Finset.sum_pos (fun k _ => sq_pos_of_pos (hm.2.2.2.1 k))
        ⟨j, Finset.mem_erase.mpr ⟨huj, Finset.mem_univ j⟩⟩
    linarith
  refine ⟨?_, ?_, ?_⟩
  · -- Floor: λ / √n < (R + dR) / s_u'
    have hsq_lt : ((m.afterBuy u dR).s u) ^ 2 < (n : ℝ) * (m.A * ((m.R + dR) / m.R) ^ 2) := by
      rw [hsu'_eq, Real.sq_sqrt hdisc_pos.le, hu u]
      have hrew : (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / (1 / (n : ℝ)) =
          (n : ℝ) * (m.A * ((m.R + dR) / m.R) ^ 2) - (n : ℝ) * m.A := by
        field_simp [hn_pos.ne']
      rw [hrew]; linarith
    have hlt_s : (m.afterBuy u dR).s u < Real.sqrt (n : ℝ) * m.norm * ((m.R + dR) / m.R) := by
      have hrad : Real.sqrt ((n : ℝ) * (m.A * ((m.R + dR) / m.R) ^ 2)) =
          Real.sqrt (n : ℝ) * m.norm * ((m.R + dR) / m.R) := by
        unfold RealMarket.norm
        rw [Real.sqrt_mul hn_pos.le, Real.sqrt_mul hA.le, Real.sqrt_sq (by positivity), mul_assoc]
      rw [← hrad]
      have hsq1 := Real.sqrt_lt_sqrt (sq_nonneg _) hsq_lt
      rwa [Real.sqrt_sq hsu'_pos.le] at hsq1
    unfold RealMarket.lambda RealMarket.winningPayoutPerShare
    change m.R / m.norm / Real.sqrt (n : ℝ) < (m.R + dR) / (m.afterBuy u dR).s u
    have hrew : m.R / m.norm / Real.sqrt (n : ℝ) =
        (m.R + dR) / (Real.sqrt (n : ℝ) * m.norm * ((m.R + dR) / m.R)) := by
      field_simp [hnorm.ne', (Real.sqrt_pos.mpr hn_pos).ne', hR.ne', hR'.ne']
    rw [hrew]
    exact div_lt_div_of_pos_left hR' hsu'_pos hlt_s
  · -- Dilution: (R + dR) / s_u' ≤ R / s_u
    unfold RealMarket.winningPayoutPerShare
    change (m.R + dR) / (m.afterBuy u dR).s u ≤ m.R / m.s u
    rw [div_le_div_iff₀ hsu'_pos hsu]
    have hsq_le : ((m.R + dR) * m.s u) ^ 2 ≤ (m.R * (m.afterBuy u dR).s u) ^ 2 := by
      rw [mul_pow, mul_pow, hsu'_eq, Real.sq_sqrt hdisc_pos.le]
      have hAw : (m.s u) ^ 2 < m.A / m.w u := by
        rw [lt_div_iff₀ hwu, hu u]
        have : (m.s u) ^ 2 / (n : ℝ) < m.A := by
          rw [div_lt_iff₀ hn_pos]; linarith
        linarith [show (m.s u) ^ 2 * (1 / (n : ℝ)) = (m.s u) ^ 2 / (n : ℝ) by ring]
      have hrew :
          m.R ^ 2 * ((m.s u) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w u) -
            (m.R + dR) ^ 2 * (m.s u) ^ 2 =
          (m.A / m.w u - (m.s u) ^ 2) * ((m.R + dR) ^ 2 - m.R ^ 2) := by
        field_simp [hR.ne', hwu.ne']; ring
      have hdR_sq : 0 ≤ (m.R + dR) ^ 2 - m.R ^ 2 := by nlinarith
      nlinarith
    have hsqrt := Real.sqrt_le_sqrt hsq_le
    rwa [Real.sqrt_sq (by positivity), Real.sqrt_sq (by positivity)] at hsqrt
  · -- Accretion on opposing buy (j ≠ u)
    unfold RealMarket.winningPayoutPerShare RealMarket.afterBuy
    dsimp only
    rw [Function.update_of_ne huj.symm]
    field_simp [hR.ne', hsu.ne']

/-- Pre-freeze locked cross-venue basis profit iff: `H_f - (C_kash + H_f * P_ext) > 0 ↔ C_kash / H_f + P_ext < 1`. -/
theorem locked_cross_venue_basis_profit
    {n : ℕ} (mPost : RealMarket n) (hm : mPost.Valid) (u : Fin n)
    (q_u C_kash P_ext_eff : ℝ) (hq : 0 < q_u) (_hP : 0 < P_ext_eff) :
    let H_f := mPost.resolvedPayout u q_u
    let totalCost := C_kash + H_f * P_ext_eff
    (H_f - totalCost > 0 ↔ C_kash / H_f + P_ext_eff < 1) := by
  have hHf : 0 < mPost.resolvedPayout u q_u := by
    unfold RealMarket.resolvedPayout RealMarket.winningPayoutPerShare
    exact mul_pos hq (div_pos hm.2.2.2.2.1 (hm.2.2.2.1 u))
  intro H_f totalCost
  have hHf_ne : H_f ≠ 0 := hHf.ne'
  dsimp [totalCost]
  have h1 : C_kash / H_f + P_ext_eff < 1 ↔ C_kash + H_f * P_ext_eff < H_f := by
    constructor
    · intro h
      have hmul := mul_lt_mul_of_pos_left h hHf
      have hsimp : H_f * (C_kash / H_f + P_ext_eff) = C_kash + H_f * P_ext_eff := by
        field_simp [hHf_ne]
      linarith
    · intro h
      have hdiv := div_lt_div_of_pos_right h hHf
      have hsimp : (C_kash + H_f * P_ext_eff) / H_f = C_kash / H_f + P_ext_eff := by
        field_simp [hHf_ne]
      have hdiv_self : H_f / H_f = 1 := div_self hHf_ne
      change (C_kash + H_f * P_ext_eff) / H_f < H_f / H_f at hdiv
      linarith
  rw [h1]
  constructor <;> intro h <;> linarith

/-! ## E9-E10 (W4/W7): Levered kSET Equity Dominance & Anti-Dilution Trigger -/

/-- Exact threshold where levered kSET uses strictly less equity than buying underdogs directly. -/
theorem kset_equity_beats_direct_underdogs_iff
    {n : ℕ} (hn : 2 ≤ n) {r ltv fee : ℝ}
    (hr : 0 < r) (hltv : 0 < ltv) (_hfee : 0 ≤ fee) (hfee1 : fee < 1) :
    let norm := Real.sqrt (1 + ((n : ℝ) - 1) * r ^ 2)
    let eKset := ((1 + ((n : ℝ) - 1) * r) / norm) / (1 - fee) - ltv
    let eDir := (((n : ℝ) - 1) * r / norm) / (1 - fee)
    eKset < eDir ↔ 1 / ((1 - fee) * ltv) ^ 2 - 1 < ((n : ℝ) - 1) * r ^ 2 := by
  intro norm eKset eDir
  have hn1 : (0 : ℝ) < (n : ℝ) - 1 := by
    have : (2 : ℝ) ≤ (n : ℝ) := by exact_mod_cast hn
    linarith
  have h1mf : 0 < 1 - fee := by linarith
  have hrad : 0 < 1 + ((n : ℝ) - 1) * r ^ 2 := by positivity
  have hnorm : 0 < norm := Real.sqrt_pos.mpr hrad
  have hfl : 0 < (1 - fee) * ltv := mul_pos h1mf hltv
  have hdiff : eKset - eDir = 1 / (norm * (1 - fee)) - ltv := by
    dsimp [eKset, eDir]
    field_simp [hnorm.ne', h1mf.ne']
    ring
  have hstep1 : eKset < eDir ↔ 1 / (norm * (1 - fee)) < ltv := by
    constructor <;> intro h <;> linarith
  rw [hstep1, div_lt_iff₀ (mul_pos hnorm h1mf)]
  have hstep2 : 1 < ltv * (norm * (1 - fee)) ↔ 1 / ((1 - fee) * ltv) < norm := by
    rw [div_lt_iff₀ hfl]
    constructor <;> intro h <;> linarith
  rw [hstep2]
  have hstep3 : 1 / ((1 - fee) * ltv) < norm ↔ (1 / ((1 - fee) * ltv)) ^ 2 < 1 + ((n : ℝ) - 1) * r ^ 2 := by
    constructor
    · intro h
      have hpos_lhs : 0 < 1 / ((1 - fee) * ltv) := by positivity
      have hsq : (1 / ((1 - fee) * ltv)) ^ 2 < norm ^ 2 := by nlinarith
      rwa [Real.sq_sqrt hrad.le] at hsq
    · intro h
      have hsq := Real.sqrt_lt_sqrt (sq_nonneg _) h
      rwa [Real.sqrt_sq (by positivity)] at hsq
  rw [hstep3, div_pow, one_pow]
  constructor <;> intro h <;> linarith

/-- Anti-dilution take-profit trigger: selling into a same-side retail pump beats holding
    for resolution iff `q_true / netSellMult < π_i`. -/
theorem antidilution_sell_beats_hold_iff
    {n : ℕ} {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {qTrue netSellMult : ℝ} (hmult : 0 < netSellMult) :
    qTrue * m.winningPayoutPerShare i < netSellMult * m.marginalPrice i ↔
      qTrue / netSellMult < m.capitalShare i := by
  have hA : 0 < m.A := A_pos hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hsi : 0 < m.s i := hm.2.2.2.1 i
  have hV : 0 < m.winningPayoutPerShare i := div_pos hR hsi
  have hratio : m.marginalPrice i = m.capitalShare i * m.winningPayoutPerShare i := by
    unfold RealMarket.marginalPrice RealMarket.capitalShare RealMarket.winningPayoutPerShare
    field_simp [hA.ne', hsi.ne']
  rw [hratio, div_lt_iff₀ hmult]
  constructor
  · intro h
    have : qTrue * m.winningPayoutPerShare i < (m.capitalShare i * netSellMult) * m.winningPayoutPerShare i := by
      linarith
    exact lt_of_mul_lt_mul_right this hV.le
  · intro h
    have := mul_lt_mul_of_pos_right h hV
    linarith

/-! ## E11 (W9): Exact Rational Telescoping Identity for Resolved Dust Sweeps -/

/-- Single step of sequential resolved redemption tracking rational floor truncation `e_j / S'_j`. -/
def resolvedDustStep (avail S q : ℕ) : ℕ × ℕ × ℚ :=
  if q = S then (0, 0, 0)
  else
    let pay := (avail * q) / S
    let ej : ℚ := ((avail * q : ℚ) / (S : ℚ)) - (pay : ℚ)
    (avail - pay, S - q, ej / ((S - q : ℕ) : ℚ))

/-- Fold of `resolvedDustStep` over a non-empty list of sequential claims `qs`. -/
def resolvedDustFold (avail S : ℕ) : List ℕ → ℕ × ℚ
  | [] => (0, 0)
  | [_] => (avail, 0)
  | q :: q2 :: rest =>
      let (avail', S', term) := resolvedDustStep avail S q
      let (finalPay, restSum) := resolvedDustFold avail' S' (q2 :: rest)
      (finalPay, term + restSum)

/-- **Exact Rational Telescoping Theorem for Resolved Floor-Dust Sweeps:**
    Across ANY sequence of positive claims `qs` summing to `S0`, the final redeemer's excess
    above exact pro-rata share `avail0 * qLast / S0` equals `qLast * ∑_j (e_j / S'_j)` identically. -/
theorem resolved_dust_sweep_telescoping
    (avail0 S0 : ℕ) (qs : List ℕ) (hS0 : 0 < S0)
    (hpos : ∀ q ∈ qs, 0 < q) (hsum : qs.sum = S0) (hne : qs ≠ []) :
    let (finalPay, sumTerm) := resolvedDustFold avail0 S0 qs
    let qLast := qs.getLast hne
    (finalPay : ℚ) - ((avail0 : ℚ) * (qLast : ℚ)) / (S0 : ℚ) =
      (qLast : ℚ) * sumTerm := by
  induction qs generalizing avail0 S0 with
  | nil => exact absurd rfl hne
  | cons q rest ih =>
      cases rest with
      | nil =>
          simp only [List.sum_cons, List.sum_nil, add_zero] at hsum
          subst hsum
          simp only [resolvedDustFold, List.getLast_singleton]
          have hq0 : (q : ℚ) ≠ 0 := by exact_mod_cast hS0.ne'
          field_simp [hq0]
          ring
      | cons q2 tail =>
          have hq_pos : 0 < q := hpos q (List.mem_cons_self ..)
          have hq2_pos : 0 < q2 := hpos q2 (List.mem_cons_of_mem _ (List.mem_cons_self ..))
          have hrest_pos : ∀ x ∈ (q2 :: tail), 0 < x := fun x hx =>
            hpos x (List.mem_cons_of_mem _ hx)
          have hrest_sum_pos : 0 < (q2 :: tail).sum := by
            simp only [List.sum_cons]; omega
          have hq_lt_S0 : q < S0 := by
            simp only [List.sum_cons] at hsum; omega
          have hS'_eq : S0 - q = (q2 :: tail).sum := by
            simp only [List.sum_cons] at hsum ⊢; omega
          have hpay_le : (avail0 * q) / S0 ≤ avail0 := by
            calc (avail0 * q) / S0 ≤ (avail0 * S0) / S0 :=
                  Nat.div_le_div_right (Nat.mul_le_mul_left avail0 hq_lt_S0.le)
              _ = avail0 := Nat.mul_div_cancel avail0 hS0
          have hstep : resolvedDustStep avail0 S0 q =
              (avail0 - (avail0 * q) / S0, S0 - q,
                (((avail0 * q : ℚ) / (S0 : ℚ)) - (((avail0 * q) / S0 : ℕ) : ℚ)) /
                  ((S0 - q : ℕ) : ℚ)) := by
            unfold resolvedDustStep
            rw [ite_eq_right_iff.mpr (fun heq => absurd heq hq_lt_S0.ne)]
          have hih := ih (avail0 - (avail0 * q) / S0) (S0 - q) (by omega)
            hrest_pos hS'_eq.symm (List.cons_ne_nil q2 tail)
          simp only [resolvedDustFold, hstep]
          have hlast_eq : (q :: q2 :: tail).getLast hne =
              (q2 :: tail).getLast (List.cons_ne_nil q2 tail) := rfl
          rw [hlast_eq]
          set p := resolvedDustFold (avail0 - (avail0 * q) / S0) (S0 - q) (q2 :: tail)
          set qL := (q2 :: tail).getLast (List.cons_ne_nil q2 tail)
          have hS0_ne : (S0 : ℚ) ≠ 0 := by exact_mod_cast hS0.ne'
          have hS'_ne : ((S0 - q : ℕ) : ℚ) ≠ 0 := by
            have : 0 < S0 - q := by omega
            exact_mod_cast this.ne'
          have hcast_a : ((avail0 - (avail0 * q) / S0 : ℕ) : ℚ) =
              (avail0 : ℚ) - (((avail0 * q) / S0 : ℕ) : ℚ) :=
            Nat.cast_sub hpay_le
          have hcast_S : ((S0 - q : ℕ) : ℚ) = (S0 : ℚ) - (q : ℚ) :=
            Nat.cast_sub hq_lt_S0.le
          have hih' : (p.1 : ℚ) - (((avail0 - (avail0 * q) / S0 : ℕ) : ℚ) * (qL : ℚ)) /
              ((S0 - q : ℕ) : ℚ) = (qL : ℚ) * p.2 := hih
          rw [hcast_a] at hih'
          have htele :
              ((avail0 : ℚ) - (((avail0 * q) / S0 : ℕ) : ℚ)) * (qL : ℚ) / ((S0 - q : ℕ) : ℚ) -
                (avail0 : ℚ) * (qL : ℚ) / (S0 : ℚ) =
              (qL : ℚ) * ((((avail0 * q : ℚ) / (S0 : ℚ)) - (((avail0 * q) / S0 : ℕ) : ℚ)) /
                ((S0 - q : ℕ) : ℚ)) := by
            field_simp [hS0_ne, hS'_ne]
            rw [hcast_S]
            ring
          change (p.1 : ℚ) - (avail0 : ℚ) * (qL : ℚ) / (S0 : ℚ) =
            (qL : ℚ) * ((((avail0 * q : ℚ) / (S0 : ℚ)) - (((avail0 * q) / S0 : ℕ) : ℚ)) /
              ((S0 - q : ℕ) : ℚ) + p.2)
          linarith

end KashLongtail.ExtensionsV2

