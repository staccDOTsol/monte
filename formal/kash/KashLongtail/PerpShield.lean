import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import KashCore.Defs

/-!
# Capital-Share Perpetual Oracle Manipulation Shield & Bounded-PnL Conservation

Machine-checked Lean 4.36.0 proofs for Kash capital-share perpetuals (`I = π_i ∈ [0, 1]`):

1. **Capital-Share Index Bounds (`capitalShare_mem_Icc`, `capitalShare_sum_eq_one`)**:
   For any valid `KashCore.RealMarket n`, `0 < m.capitalShare i < 1` (hence `∈ [0, 1]`)
   and `∑ i, m.capitalShare i = 1`.
2. **Bounded-PnL Conservation & Full-Collateralization Solvency (`perp_bounded_pnl_conservation`)**:
   For any `I0, I1 ∈ [0, 1]` and notionals `L, S ≥ 0`:
   - Matched OI conservation: `L * (I1 - I0) + L * (I0 - I1) = 0`.
   - Bounded net LP exposure: `|L * (I1 - I0) + S * (I0 - I1)| ≤ |L - S|`.
   - Full-collateralization solvency: if `M_long ≥ L * I0` and `M_short ≥ S * (1 - I0)`, then
     `M_long + L * (I1 - I0) ≥ 0` and `M_short + S * (I0 - I1) ≥ 0`.
3. **Exact Kash L2 Curve Minimum Manipulation Capital (`min_reserve_delta_exact`,
   `realMarket_afterBuy_reserve_delta_exact`)**:
   Holding opposing aggregate `B = (1 - π_0) * A_0` and `λ = R_0 / √A_0` fixed while moving
   `π_0 → π_1` (`0 < π_0 < π_1 < 1`) via buying outcome `i` requires exact
   `R_1 = R_0 * √((1 - π_0) / (1 - π_1))`, i.e.,
   `ΔR = R_0 * (√((1 - π_0) / (1 - π_1)) - 1)`.
4. **Sharp Linear Lower Bounds (`min_reserve_delta_linear_lower_bound`,
   `attacker_round_trip_cost_lower_bound`)**:
   - `ΔR > R_0 * (π_1 - π_0) / (2 * (1 - π_0)) > R_0 * (π_1 - π_0) / 2`.
   - With buy protocol fee `f_p ∈ (0, 1)` and sell fee `f_s ∈ [0, 1)`, round-trip fee burn
     `C_rt = ΔR * (1 / (1 - f_p) - (1 - f_p) * (1 - f_s)) > (f_p + f_s) * R_0 * (π_1 - π_0) / 2`.
5. **TWAP + Per-Slot Clamp + Reserve-Depth Shield (`twap_capped_edge_unprofitable`)**:
   With TWAP window `W > 0`, attack duration `k ∈ (0, W]`, per-slot clamp `Δ_max > 0`, and
   max perp OI `Q_max ≥ 0`, whenever
   `Q_max * (k / W) ≤ (R_0 / 2) * (1 / (1 - f_p) - (1 - f_p) * (1 - f_s))`,
   every possible pump `π_1 ∈ (π_0, 1)` satisfies `E_perp - C_rt < 0` strictly.
6. **Concrete Numerical Witness (`thin_pool_vs_deep_pool_witness`)**:
   At Kash live fees (`f_p = 1%`, `f_s = 0.5%`), `$20` seed reserve (`R_0 = 20`, exact
   `RealMarket 2` genesis state) allows a strictly profitable 1-slot attack on `$1,000` OI
   (both under unguarded 1-slot spot AND under a 50-slot TWAP!), whereas `$100,000` reserve
   makes `$50,000` OI strictly unprofitable against ALL pumps `π_1 ∈ (π_0, 1)`.
-/

namespace KashLongtail.PerpShield

open scoped BigOperators
open KashCore KashCore.RealMarket

/-! ## 1. Capital-Share Index Bounds on `KashCore.RealMarket` -/

private lemma valid_otherSum_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    0 < ∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2 := by
  rcases hm with ⟨hn, hw, _, hs, _, _, _⟩
  have hex : ∃ j : Fin n, j ≠ i := by
    by_cases hi : i.val = 0
    · refine ⟨⟨1, by omega⟩, ?_⟩
      intro h
      have := congrArg Fin.val h
      dsimp at this
      omega
    · refine ⟨⟨0, by omega⟩, ?_⟩
      intro h
      have := congrArg Fin.val h
      dsimp at this
      omega
  rcases hex with ⟨j, hji⟩
  refine Finset.sum_pos (fun k _ => mul_pos (hw k) (sq_pos_of_pos (hs k)))
    ⟨j, Finset.mem_erase.mpr ⟨hji, Finset.mem_univ j⟩⟩

private lemma valid_A_decomp {n : ℕ} (m : RealMarket n) (i : Fin n) :
    m.A = m.w i * (m.s i) ^ 2 + ∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2 := by
  unfold RealMarket.A aggregateR
  exact (Finset.add_sum_erase Finset.univ
    (fun j => m.w j * (m.s j) ^ 2) (Finset.mem_univ i)).symm

private lemma valid_A_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.A := by
  have hn : 0 < n := by have := hm.1; omega
  let i0 : Fin n := ⟨0, hn⟩
  rw [valid_A_decomp m i0]
  exact add_pos (mul_pos (hm.2.1 i0) (sq_pos_of_pos (hm.2.2.2.1 i0))) (valid_otherSum_pos hm i0)

private lemma aggregateR_update {n : ℕ} (w s : Fin n → ℝ) (i : Fin n) (x : ℝ) :
    aggregateR w (Function.update s i x) =
      aggregateR w s - w i * (s i) ^ 2 + w i * x ^ 2 := by
  unfold aggregateR
  have h1 := (Finset.add_sum_erase Finset.univ
    (fun j => w j * (Function.update s i x j) ^ 2) (Finset.mem_univ i)).symm
  have h2 := (Finset.add_sum_erase Finset.univ
    (fun j => w j * (s j) ^ 2) (Finset.mem_univ i)).symm
  rw [h1, h2, Function.update_self]
  have hsum :
      ∑ j ∈ Finset.univ.erase i, w j * (Function.update s i x j) ^ 2 =
        ∑ j ∈ Finset.univ.erase i, w j * (s j) ^ 2 := by
    refine Finset.sum_congr rfl (fun j hj => ?_)
    rw [Function.update_of_ne (Finset.mem_erase.mp hj).1]
  rw [hsum]
  ring

/-- For any valid `KashCore.RealMarket n`, every outcome's capital share `π_i = w_i s_i^2 / A`
    lies strictly inside `(0, 1)` (and hence in `[0, 1]`). -/
theorem capitalShare_mem_Icc {n : ℕ} {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    0 < m.capitalShare i ∧ m.capitalShare i < 1 ∧ m.capitalShare i ∈ Set.Icc (0 : ℝ) 1 := by
  have hA : 0 < m.A := valid_A_pos hm
  have hterm : 0 < m.w i * (m.s i) ^ 2 :=
    mul_pos (hm.2.1 i) (sq_pos_of_pos (hm.2.2.2.1 i))
  have hother : 0 < ∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2 := valid_otherSum_pos hm i
  have hltA : m.w i * (m.s i) ^ 2 < m.A := by
    rw [valid_A_decomp m i]
    linarith
  have hpos : 0 < m.capitalShare i := div_pos hterm hA
  have hlt1 : m.capitalShare i < 1 := by
    unfold RealMarket.capitalShare
    rw [div_lt_one hA]
    exact hltA
  exact ⟨hpos, hlt1, ⟨hpos.le, hlt1.le⟩⟩

/-- Capital shares across all outcomes sum to `1`. -/
theorem capitalShare_sum_eq_one {n : ℕ} {m : RealMarket n} (hm : m.Valid) :
    ∑ i : Fin n, m.capitalShare i = 1 := by
  have hA : m.A ≠ 0 := (valid_A_pos hm).ne'
  unfold RealMarket.capitalShare
  rw [← Finset.sum_div]
  exact div_self hA

/-! ## 2. Bounded-PnL Conservation & Full-Collateralization Solvency -/

/-- **Capital-Share Perpetual Bounded-PnL Conservation & Full-Collateralization Solvency:**
    For any index levels `I0, I1 ∈ [0, 1]`, long/short notionals `L, S ≥ 0`, and collateral
    margins `M_long ≥ L * I0`, `M_short ≥ S * (1 - I0)`:
    1. Matched OI conservation: `L * (I1 - I0) + L * (I0 - I1) = 0`.
    2. Bounded net LP exposure: `|L * (I1 - I0) + S * (I0 - I1)| ≤ |L - S|`.
    3. Full-collateralization solvency: `M_long + L * (I1 - I0) ≥ 0` and
       `M_short + S * (I0 - I1) ≥ 0`. -/
theorem perp_bounded_pnl_conservation {I0 I1 L S M_long M_short : ℝ}
    (hI0 : I0 ∈ Set.Icc (0 : ℝ) 1) (hI1 : I1 ∈ Set.Icc (0 : ℝ) 1)
    (hL : 0 ≤ L) (hS : 0 ≤ S)
    (hM_long : L * I0 ≤ M_long) (hM_short : S * (1 - I0) ≤ M_short) :
    L * (I1 - I0) + L * (I0 - I1) = 0 ∧
    |L * (I1 - I0) + S * (I0 - I1)| ≤ |L - S| ∧
    0 ≤ M_long + L * (I1 - I0) ∧
    0 ≤ M_short + S * (I0 - I1) := by
  rcases hI0 with ⟨hI0_0, hI0_1⟩
  rcases hI1 with ⟨hI1_0, hI1_1⟩
  refine ⟨by ring, ?_, ?_, ?_⟩
  · have hfac : L * (I1 - I0) + S * (I0 - I1) = (L - S) * (I1 - I0) := by ring
    rw [hfac, abs_mul]
    have hdiff_le : |I1 - I0| ≤ 1 := abs_le.mpr ⟨by linarith, by linarith⟩
    calc
      |L - S| * |I1 - I0| ≤ |L - S| * 1 := mul_le_mul_of_nonneg_left hdiff_le (abs_nonneg _)
      _ = |L - S| := mul_one _
  · have hLI1 : 0 ≤ L * I1 := mul_nonneg hL hI1_0
    linarith
  · have hS1I1 : 0 ≤ S * (1 - I1) := mul_nonneg hS (by linarith)
    linarith

/-! ## 3. Exact Kash L2 Curve Manipulation Cost & Linear Lower Bounds -/

/-- Exact reserve delta required along constant `λ` to move capital share `π_0 → π_1`:
    `ΔR = R_0 * (√((1 - π_0) / (1 - π_1)) - 1)`. -/
noncomputable def minReserveDelta (R_0 π_0 π_1 : ℝ) : ℝ :=
  R_0 * (Real.sqrt ((1 - π_0) / (1 - π_1)) - 1)

/-- Round-trip protocol + AMM sell fee burn factor per unit of pumped reserve `ΔR`:
    buy protocol fee `f_p` requires gross input `ΔR / (1 - f_p)`; selling releases `ΔR` gross
    and returns `(1 - f_p) * (1 - f_s) * ΔR` net after AMM sell fee `f_s` and sell protocol fee
    `f_p`. -/
noncomputable def roundTripFeeFactor (f_p f_s : ℝ) : ℝ :=
  1 / (1 - f_p) - (1 - f_p) * (1 - f_s)

/-- Exact round-trip fee burn incurred by pumping `π_0 → π_1` and immediately unwinding:
    `C_rt = ΔR * (1 / (1 - f_p) - (1 - f_p) * (1 - f_s))`. -/
noncomputable def attackerRoundTripCost (R_0 π_0 π_1 f_p f_s : ℝ) : ℝ :=
  minReserveDelta R_0 π_0 π_1 * roundTripFeeFactor f_p f_s

/-- Maximum perpetual extraction under TWAP window `W`, attack duration `k`, per-slot clamp
    `Δ_max`, and maximum open interest `Q_max`. -/
noncomputable def maxPerpExtraction (Q_max W k Δ_max π_0 π_1 : ℝ) : ℝ :=
  Q_max * min ((k / W) * (π_1 - π_0)) (k * Δ_max)

/-- **Exact Minimum Manipulation Reserve Delta (`min_reserve_delta_exact`):**
    Holding opposing aggregate `B = (1 - π_0) * A_0 = (1 - π_1) * A_1` and liquidity coefficient
    `λ = R_0 / √A_0 = R_1 / √A_1` fixed, moving capital share `π_0 → π_1` (`0 < π_0 < π_1 < 1`)
    requires exact `R_1 = R_0 * √((1 - π_0) / (1 - π_1))`, and therefore
    `R_1 - R_0 = R_0 * (√((1 - π_0) / (1 - π_1)) - 1)`. -/
theorem min_reserve_delta_exact {R_0 A_0 R_1 A_1 π_0 π_1 : ℝ}
    (_hR0 : 0 < R_0) (hA0 : 0 < A_0) (hA1 : 0 < A_1)
    (_hπ0 : 0 < π_0) (_hπ_lt : π_0 < π_1) (hπ1 : π_1 < 1)
    (hB : (1 - π_1) * A_1 = (1 - π_0) * A_0)
    (hlam : R_1 / Real.sqrt A_1 = R_0 / Real.sqrt A_0) :
    R_1 = R_0 * Real.sqrt ((1 - π_0) / (1 - π_1)) ∧
    R_1 - R_0 = minReserveDelta R_0 π_0 π_1 := by
  have h1m1 : 0 < 1 - π_1 := by linarith
  have h1m0 : 0 < 1 - π_0 := by linarith
  have hsqrtA0 : 0 < Real.sqrt A_0 := Real.sqrt_pos.mpr hA0
  have hsqrtA1 : 0 < Real.sqrt A_1 := Real.sqrt_pos.mpr hA1
  have hA_ratio : A_1 / A_0 = (1 - π_0) / (1 - π_1) := by
    rw [div_eq_div_iff hA0.ne' h1m1.ne']
    linarith
  have hR1 : R_1 = R_0 * Real.sqrt ((1 - π_0) / (1 - π_1)) := by
    have h1 : R_1 = R_0 * (Real.sqrt A_1 / Real.sqrt A_0) := by
      have hmul : R_1 = (R_0 / Real.sqrt A_0) * Real.sqrt A_1 := by
        rw [← hlam, div_mul_cancel₀ R_1 hsqrtA1.ne']
      rw [hmul]
      ring
    rw [h1, ← Real.sqrt_div hA1.le, hA_ratio]
  refine ⟨hR1, ?_⟩
  unfold minReserveDelta
  rw [hR1]
  ring

/-- Direct `KashCore.RealMarket.afterBuy` bridge: buying outcome `i` with reserve inflow `dR > 0`
    preserves `Valid`, keeps opposing aggregate and `λ` invariant, strictly raises `capitalShare i`,
    and satisfies `dR = minReserveDelta m.R (m.capitalShare i) ((m.afterBuy i dR).capitalShare i)`. -/
theorem realMarket_afterBuy_reserve_delta_exact {n : ℕ} {m : RealMarket n} (hm : m.Valid)
    (i : Fin n) {dR : ℝ} (hdR : 0 < dR) :
    let m' := m.afterBuy i dR
    let π_0 := m.capitalShare i
    let π_1 := m'.capitalShare i
    m'.Valid ∧
    π_0 < π_1 ∧ π_1 < 1 ∧
    (1 - π_1) * m'.A = (1 - π_0) * m.A ∧
    m'.lambda = m.lambda ∧
    m'.R = m.R * Real.sqrt ((1 - π_0) / (1 - π_1)) ∧
    dR = minReserveDelta m.R π_0 π_1 := by
  intro m' π_0 π_1
  have hR0 : 0 < m.R := hm.2.2.2.2.1
  have hA0 : 0 < m.A := valid_A_pos hm
  have hwi : 0 < m.w i := hm.2.1 i
  have hsi : 0 < m.s i := hm.2.2.2.1 i
  have hR1 : 0 < m.R + dR := by linarith
  have hratio_gt1 : 1 < (m.R + dR) / m.R := by
    rw [one_lt_div hR0]
    linarith
  have hA'_gt : m.A < m.A * ((m.R + dR) / m.R) ^ 2 := by
    have hsq_gt1 : 1 < ((m.R + dR) / m.R) ^ 2 := by nlinarith
    nlinarith
  have hdisc_pos : 0 < (m.s i) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i := by
    have h1 : 0 < (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i := div_pos (by linarith) hwi
    positivity
  have hm'_valid : m'.Valid := by
    refine ⟨hm.1, hm.2.1, hm.2.2.1, ?_, hR1, hm.2.2.2.2.2.1, hm.2.2.2.2.2.2⟩
    intro k
    by_cases hki : k = i
    · subst hki
      dsimp only [m', RealMarket.afterBuy]
      rw [Function.update_self]
      exact Real.sqrt_pos.mpr hdisc_pos
    · dsimp only [m', RealMarket.afterBuy]
      rw [Function.update_of_ne hki]
      exact hm.2.2.2.1 k
  have hm'_A : m'.A = m.A * ((m.R + dR) / m.R) ^ 2 := by
    dsimp only [m', RealMarket.afterBuy, RealMarket.A]
    rw [aggregateR_update]
    change m.A - m.w i * (m.s i) ^ 2 +
        m.w i * (Real.sqrt ((m.s i) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i)) ^ 2 =
      m.A * ((m.R + dR) / m.R) ^ 2
    rw [Real.sq_sqrt hdisc_pos.le]
    field_simp [hwi.ne']
    ring
  have hA1 : 0 < m'.A := valid_A_pos hm'_valid
  have hother_eq :
      ∑ j ∈ Finset.univ.erase i, m'.w j * (m'.s j) ^ 2 =
        ∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2 := by
    refine Finset.sum_congr rfl (fun j hj => ?_)
    dsimp only [m', RealMarket.afterBuy]
    rw [Function.update_of_ne (Finset.mem_erase.mp hj).1]
  have hB0 : (1 - π_0) * m.A = ∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2 := by
    dsimp only [π_0, RealMarket.capitalShare]
    have hdec := valid_A_decomp m i
    field_simp [hA0.ne']
    linarith
  have hB1 : (1 - π_1) * m'.A = ∑ j ∈ Finset.univ.erase i, m'.w j * (m'.s j) ^ 2 := by
    dsimp only [π_1, RealMarket.capitalShare]
    have hdec := valid_A_decomp m' i
    field_simp [hA1.ne']
    linarith
  have hB : (1 - π_1) * m'.A = (1 - π_0) * m.A := by rw [hB1, hother_eq, ← hB0]
  have hπ0_icc := capitalShare_mem_Icc hm i
  have hπ1_icc := capitalShare_mem_Icc hm'_valid i
  have hπ_lt : π_0 < π_1 := by
    have h1m0_pos : 0 < 1 - π_0 := by linarith [hπ0_icc.2.1]
    have hprod : (1 - π_1) * m'.A < (1 - π_0) * m'.A := by
      rw [hB]
      exact mul_lt_mul_of_pos_left (by rw [hm'_A]; exact hA'_gt) h1m0_pos
    have h1m_lt : 1 - π_1 < 1 - π_0 := lt_of_mul_lt_mul_right hprod hA1.le
    linarith
  have hlam : m'.lambda = m.lambda := by
    unfold RealMarket.lambda RealMarket.norm
    rw [hm'_A, Real.sqrt_mul hA0.le, Real.sqrt_sq (div_nonneg hR1.le hR0.le)]
    have hsqrtA0 : Real.sqrt m.A ≠ 0 := (Real.sqrt_pos.mpr hA0).ne'
    dsimp only [m', RealMarket.afterBuy]
    field_simp [hR0.ne', hsqrtA0]
  have hexact := min_reserve_delta_exact hR0 hA0 hA1 hπ0_icc.1 hπ_lt hπ1_icc.2.1 hB hlam
  have hdR_eq : m'.R - m.R = dR := by
    dsimp only [m', RealMarket.afterBuy]
    ring
  refine ⟨hm'_valid, hπ_lt, hπ1_icc.2.1, hB, hlam, hexact.1, ?_⟩
  rw [← hdR_eq]
  exact hexact.2

/-- **Linear Lower Bound on Minimum Manipulation Reserve (`min_reserve_delta_linear_lower_bound`):**
    For `R_0 > 0` and `0 < π_0 < π_1 < 1`:
    `ΔR > R_0 * (π_1 - π_0) / (2 * (1 - π_0))` and therefore `ΔR > R_0 * (π_1 - π_0) / 2`. -/
theorem min_reserve_delta_linear_lower_bound {R_0 π_0 π_1 : ℝ}
    (hR0 : 0 < R_0) (hπ0 : 0 < π_0) (hπ_lt : π_0 < π_1) (hπ1 : π_1 < 1) :
    R_0 * (π_1 - π_0) / (2 * (1 - π_0)) < minReserveDelta R_0 π_0 π_1 ∧
    R_0 * (π_1 - π_0) / 2 < minReserveDelta R_0 π_0 π_1 := by
  have h1m0 : 0 < 1 - π_0 := by linarith
  have h1m1 : 0 < 1 - π_1 := by linarith
  have hdiff : 0 < π_1 - π_0 := by linarith
  set u : ℝ := (π_1 - π_0) / (1 - π_0)
  have hu_pos : 0 < u := div_pos hdiff h1m0
  have h1mu_eq : 1 - u = (1 - π_1) / (1 - π_0) := by
    dsimp only [u]
    field_simp [h1m0.ne']
    ring
  have h1mu_pos : 0 < 1 - u := by
    rw [h1mu_eq]
    exact div_pos h1m1 h1m0
  have hratio_eq : (1 - π_0) / (1 - π_1) = 1 / (1 - u) := by
    rw [h1mu_eq]
    field_simp [h1m0.ne', h1m1.ne']
  have hpoly : (1 + u / 2) ^ 2 * (1 - u) < 1 := by
    have hident : 1 - (1 + u / 2) ^ 2 * (1 - u) = (3 / 4) * u ^ 2 + (1 / 4) * u ^ 3 := by ring
    have hpos_rhs : 0 < (3 / 4) * u ^ 2 + (1 / 4) * u ^ 3 := by positivity
    linarith
  have hsq_lt : (1 + u / 2) ^ 2 < (1 - π_0) / (1 - π_1) := by
    rw [hratio_eq, lt_div_iff₀ h1mu_pos]
    exact hpoly
  have hsqrt_gt : 1 + u / 2 < Real.sqrt ((1 - π_0) / (1 - π_1)) := by
    have h := Real.sqrt_lt_sqrt (by positivity) hsq_lt
    rwa [Real.sqrt_sq (by positivity)] at h
  have hfirst : R_0 * (π_1 - π_0) / (2 * (1 - π_0)) < minReserveDelta R_0 π_0 π_1 := by
    unfold minReserveDelta
    have hlhs : R_0 * (π_1 - π_0) / (2 * (1 - π_0)) = R_0 * (u / 2) := by
      dsimp only [u]
      field_simp [h1m0.ne']
    rw [hlhs]
    exact mul_lt_mul_of_pos_left (by linarith) hR0
  have hsecond : R_0 * (π_1 - π_0) / 2 < R_0 * (π_1 - π_0) / (2 * (1 - π_0)) := by
    have hnum_pos : 0 < R_0 * (π_1 - π_0) := mul_pos hR0 hdiff
    have hden_lt : 2 * (1 - π_0) < 2 := by linarith
    have hden_pos : 0 < 2 * (1 - π_0) := by linarith
    exact div_lt_div_of_pos_left hnum_pos hden_pos hden_lt
  exact ⟨hfirst, lt_trans hsecond hfirst⟩

/-- Round-trip fee factor strictly exceeds the linear fee sum `f_p + f_s` for all
    `f_p ∈ (0, 1)` and `f_s ∈ [0, 1)`. -/
theorem roundTripFeeFactor_gt_sum {f_p f_s : ℝ}
    (hfp0 : 0 < f_p) (hfp1 : f_p < 1) (hfs0 : 0 ≤ f_s) (hfs1 : f_s < 1) :
    f_p + f_s < roundTripFeeFactor f_p f_s := by
  unfold roundTripFeeFactor
  have h1mfp : 0 < 1 - f_p := by linarith
  have h1mfs : 0 < 1 - f_s := by linarith
  have hdiff :
      1 / (1 - f_p) - (1 - f_p) * (1 - f_s) - (f_p + f_s) =
        f_p * ((1 - f_s) + f_p * f_s) / (1 - f_p) := by
    field_simp [h1mfp.ne']
    ring
  have hpos : 0 < f_p * ((1 - f_s) + f_p * f_s) / (1 - f_p) := by positivity
  linarith

/-- Round-trip fee factor is strictly positive for `f_p ∈ (0, 1)` and `f_s ∈ [0, 1)`. -/
theorem roundTripFeeFactor_pos {f_p f_s : ℝ}
    (hfp0 : 0 < f_p) (hfp1 : f_p < 1) (hfs0 : 0 ≤ f_s) (hfs1 : f_s < 1) :
    0 < roundTripFeeFactor f_p f_s := by
  have h := roundTripFeeFactor_gt_sum hfp0 hfp1 hfs0 hfs1
  linarith

/-- **Attacker Round-Trip Cost Lower Bound (`attacker_round_trip_cost_lower_bound`):**
    With buy protocol fee `f_p ∈ (0, 1)` and sell fee `f_s ∈ [0, 1)`, the exact round-trip fee
    burn `C_rt = ΔR * (1 / (1 - f_p) - (1 - f_p) * (1 - f_s))` strictly exceeds both
    `roundTripFeeFactor f_p f_s * (R_0 * (π_1 - π_0) / 2)` and
    `(f_p + f_s) * R_0 * (π_1 - π_0) / 2`. -/
theorem attacker_round_trip_cost_lower_bound {R_0 π_0 π_1 f_p f_s : ℝ}
    (hR0 : 0 < R_0) (hπ0 : 0 < π_0) (hπ_lt : π_0 < π_1) (hπ1 : π_1 < 1)
    (hfp0 : 0 < f_p) (hfp1 : f_p < 1) (hfs0 : 0 ≤ f_s) (hfs1 : f_s < 1) :
    roundTripFeeFactor f_p f_s * (R_0 * (π_1 - π_0) / 2) <
      attackerRoundTripCost R_0 π_0 π_1 f_p f_s ∧
    (f_p + f_s) * R_0 * (π_1 - π_0) / 2 < attackerRoundTripCost R_0 π_0 π_1 f_p f_s := by
  have hΔR := (min_reserve_delta_linear_lower_bound hR0 hπ0 hπ_lt hπ1).2
  have hfac_gt := roundTripFeeFactor_gt_sum hfp0 hfp1 hfs0 hfs1
  have hfac_pos : 0 < roundTripFeeFactor f_p f_s := by linarith
  have hlin_pos : 0 < R_0 * (π_1 - π_0) / 2 := by
    have : 0 < π_1 - π_0 := by linarith
    positivity
  have hsharp :
      roundTripFeeFactor f_p f_s * (R_0 * (π_1 - π_0) / 2) <
        attackerRoundTripCost R_0 π_0 π_1 f_p f_s := by
    unfold attackerRoundTripCost
    have hmul := mul_lt_mul_of_pos_right hΔR hfac_pos
    linarith
  have hcoarse :
      (f_p + f_s) * R_0 * (π_1 - π_0) / 2 <
        roundTripFeeFactor f_p f_s * (R_0 * (π_1 - π_0) / 2) := by
    have hlhs : (f_p + f_s) * R_0 * (π_1 - π_0) / 2 =
        (f_p + f_s) * (R_0 * (π_1 - π_0) / 2) := by ring
    rw [hlhs]
    exact mul_lt_mul_of_pos_right hfac_gt hlin_pos
  exact ⟨hsharp, lt_trans hcoarse hsharp⟩

/-! ## 4. TWAP + Per-Slot Clamp Manipulation Unprofitability Shield -/

/-- **TWAP-Capped Edge Unprofitability Shield (`twap_capped_edge_unprofitable`):**
    With TWAP window `W > 0` slots, attack duration `k > 0` slots (`k ≤ W`), per-slot clamp
    `Δ_max > 0`, and max perp OI `Q_max ≥ 0`, whenever
    `Q_max * (k / W) ≤ (R_0 / 2) * (1 / (1 - f_p) - (1 - f_p) * (1 - f_s))`,
    any perp extraction `E_perp ≤ Q_max * min ((k / W) * (π_1 - π_0)) (k * Δ_max)` yields
    strictly negative net attacker profit `E_perp - C_rt < 0` for EVERY pump `π_1 ∈ (π_0, 1)`. -/
theorem twap_capped_edge_unprofitable {R_0 π_0 f_p f_s W k Δ_max Q_max : ℝ}
    (hR0 : 0 < R_0) (hπ0 : 0 < π_0) (_hπ0_lt1 : π_0 < 1)
    (hfp0 : 0 < f_p) (hfp1 : f_p < 1) (hfs0 : 0 ≤ f_s) (hfs1 : f_s < 1)
    (_hW : 0 < W) (_hk : 0 < k) (_hkW : k ≤ W) (_hΔmax : 0 < Δ_max) (hQ : 0 ≤ Q_max)
    (hcap : Q_max * (k / W) ≤ (R_0 / 2) * roundTripFeeFactor f_p f_s) :
    ∀ π_1 : ℝ, π_0 < π_1 → π_1 < 1 →
      ∀ E_perp : ℝ, E_perp ≤ maxPerpExtraction Q_max W k Δ_max π_0 π_1 →
        E_perp - attackerRoundTripCost R_0 π_0 π_1 f_p f_s < 0 := by
  intro π_1 hπ_lt hπ1 E_perp hE
  have hdiff : 0 < π_1 - π_0 := by linarith
  have hE_le : E_perp ≤ Q_max * ((k / W) * (π_1 - π_0)) := by
    calc
      E_perp ≤ Q_max * min ((k / W) * (π_1 - π_0)) (k * Δ_max) := hE
      _ ≤ Q_max * ((k / W) * (π_1 - π_0)) :=
          mul_le_mul_of_nonneg_left (min_le_left _ _) hQ
  have hcap_mul :
      Q_max * ((k / W) * (π_1 - π_0)) ≤
        roundTripFeeFactor f_p f_s * (R_0 * (π_1 - π_0) / 2) := by
    have h1 : Q_max * ((k / W) * (π_1 - π_0)) = (Q_max * (k / W)) * (π_1 - π_0) := by ring
    have h2 : roundTripFeeFactor f_p f_s * (R_0 * (π_1 - π_0) / 2) =
        ((R_0 / 2) * roundTripFeeFactor f_p f_s) * (π_1 - π_0) := by ring
    rw [h1, h2]
    exact mul_le_mul_of_nonneg_right hcap hdiff.le
  have hC_gt := (attacker_round_trip_cost_lower_bound hR0 hπ0 hπ_lt hπ1 hfp0 hfp1 hfs0 hfs1).1
  linarith

/-- **Clamp-Binding Large-Jump Protection (`perp_clamp_binding_unprofitable`):**
    Explicitly activates the per-slot clamp `k * Δ_max` (`min_le_right` in `maxPerpExtraction`):
    even if TWAP alone would be slack (`k / W` large) or the spot pump `π_1 - π_0` is huge,
    whenever `Q_max * (k * Δ_max) ≤ roundTripFeeFactor f_p f_s * (R_0 * (π_1 - π_0) / 2)`
    (equivalently `Q_max * (k * Δ_max) < C_rt`), net attacker profit `E_perp - C_rt` is
    strictly negative. -/
theorem perp_clamp_binding_unprofitable {R_0 π_0 π_1 f_p f_s W k Δ_max Q_max : ℝ}
    (hR0 : 0 < R_0) (hπ0 : 0 < π_0) (hπ_lt : π_0 < π_1) (hπ1 : π_1 < 1)
    (hfp0 : 0 < f_p) (hfp1 : f_p < 1) (hfs0 : 0 ≤ f_s) (hfs1 : f_s < 1)
    (_hW : 0 < W) (_hk : 0 < k) (_hΔmax : 0 < Δ_max) (hQ : 0 ≤ Q_max)
    (hclamp : Q_max * (k * Δ_max) ≤ roundTripFeeFactor f_p f_s * (R_0 * (π_1 - π_0) / 2)) :
    ∀ E_perp : ℝ, E_perp ≤ maxPerpExtraction Q_max W k Δ_max π_0 π_1 →
      E_perp - attackerRoundTripCost R_0 π_0 π_1 f_p f_s < 0 := by
  intro E_perp hE
  have hE_le : E_perp ≤ Q_max * (k * Δ_max) := by
    calc E_perp ≤ Q_max * min ((k / W) * (π_1 - π_0)) (k * Δ_max) := hE
      _ ≤ Q_max * (k * Δ_max) := mul_le_mul_of_nonneg_left (min_le_right _ _) hQ
  have hC_gt := (attacker_round_trip_cost_lower_bound hR0 hπ0 hπ_lt hπ1 hfp0 hfp1 hfs0 hfs1).1
  linarith

/-! ## 4b. Symmetric Downward-Dump (Short-Perp) Manipulation Floor & RealMarket Unwind Link -/

/-- Exact net reserve inflow required to push outcome `i`'s capital share DOWN from `π_0`
    to `π_1 < π_0` by buying opposing outcome(s) `j ≠ i` along constant `λ`:
    `ΔR_down = R_0 * (√(π_0 / π_1) - 1)`. -/
noncomputable def minReserveDeltaDown (R_0 π_0 π_1 : ℝ) : ℝ :=
  R_0 * (Real.sqrt (π_0 / π_1) - 1)

/-- Attacker round-trip fee burn for a downward dump `π_0 → π_1 < π_0` on opposing leg(s). -/
noncomputable def attackerRoundTripCostDown (R_0 π_0 π_1 f_p f_s : ℝ) : ℝ :=
  minReserveDeltaDown R_0 π_0 π_1 * roundTripFeeFactor f_p f_s

/-- Exact algebraic reserve delta for pushing `π_0 → π_1` (`0 < π_1 < π_0 < 1`) while holding
    outcome `i`'s quadratic weight `π_0 * A_0 = π_1 * A_1` and `λ = R / √A` fixed. -/
theorem min_reserve_delta_down_exact {R_0 A_0 R_1 A_1 π_0 π_1 : ℝ}
    (_hR0 : 0 < R_0) (hA0 : 0 < A_0) (_hR1 : 0 < R_1) (hA1 : 0 < A_1)
    (hπ1 : 0 < π_1)
    (hfixed : π_1 * A_1 = π_0 * A_0)
    (hlam : R_1 / Real.sqrt A_1 = R_0 / Real.sqrt A_0) :
    R_1 = R_0 * Real.sqrt (π_0 / π_1) ∧
    R_1 - R_0 = minReserveDeltaDown R_0 π_0 π_1 := by
  have hπ0_pos : 0 < π_0 := by
    have hpos : 0 < π_1 * A_1 := mul_pos hπ1 hA1
    nlinarith
  have hratio : A_1 / A_0 = π_0 / π_1 := by
    rw [div_eq_div_iff hA0.ne' hπ1.ne']; linarith
  have hsqrtA0 : 0 < Real.sqrt A_0 := Real.sqrt_pos.mpr hA0
  have hR1_eq : R_1 = R_0 * Real.sqrt (π_0 / π_1) := by
    have h1 : R_1 = R_0 * (Real.sqrt A_1 / Real.sqrt A_0) := by
      have := (div_eq_iff (Real.sqrt_pos.mpr hA1).ne').mp hlam
      rw [this]; ring
    rw [h1, ← Real.sqrt_div hA1.le, hratio]
  refine ⟨hR1_eq, ?_⟩
  unfold minReserveDeltaDown
  rw [hR1_eq]
  ring

/-- Exact `RealMarket` downward dump link: buying `dR > 0` on opposing outcome `j ≠ i`
    strictly lowers `π_i` to `π_1 < π_0` and satisfies exact `dR = minReserveDeltaDown`. -/
theorem realMarket_afterBuy_opposing_reserve_delta_down {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) {i j : Fin n} (hji : j ≠ i) {dR : ℝ} (hdR : 0 < dR) :
    let m1 := m.afterBuy j dR
    0 < m1.capitalShare i ∧
    m1.capitalShare i < m.capitalShare i ∧
    dR = minReserveDeltaDown m.R (m.capitalShare i) (m1.capitalShare i) := by
  intro m1
  have hbuy := realMarket_afterBuy_reserve_delta_exact hm j hdR
  rcases hbuy with ⟨hm1_valid, _, _, _, _, _, _⟩
  have hA0 : 0 < m.A := by
    rcases hm with ⟨hn, hw, _, hs, _, _, _⟩
    exact Finset.sum_pos (fun k _ => mul_pos (hw k) (sq_pos_of_pos (hs k)))
      ⟨⟨0, by omega⟩, Finset.mem_univ _⟩
  have hR0 : 0 < m.R := hm.2.2.2.2.1
  have hR1 : m1.R = m.R + dR := rfl
  have hA1 : m1.A = m.A * ((m.R + dR) / m.R) ^ 2 := by
    have hwi : 0 < m.w j := hm.2.1 j
    have hA'_gt : m.A < m.A * ((m.R + dR) / m.R) ^ 2 := by
      have h1 : 1 < (m.R + dR) / m.R := by rw [one_lt_div hR0]; linarith
      have hsq : (1 : ℝ) < ((m.R + dR) / m.R) ^ 2 := by nlinarith
      nlinarith
    have hdisc : 0 < (m.s j) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w j := by
      have : 0 < (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w j := div_pos (by linarith) hwi
      positivity
    unfold RealMarket.A aggregateR m1 RealMarket.afterBuy
    dsimp only
    rw [← Finset.add_sum_erase _ _ (Finset.mem_univ j)]
    have hupd : ∀ k ∈ Finset.univ.erase j,
        m.w k * (Function.update m.s j
          (Real.sqrt ((m.s j) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w j)) k) ^ 2 =
        m.w k * (m.s k) ^ 2 := by
      intro k hk; rw [Function.update_of_ne (Finset.ne_of_mem_erase hk)]
    rw [Finset.sum_congr rfl hupd, Function.update_self, Real.sq_sqrt hdisc.le]
    have hrest : ∑ k ∈ Finset.univ.erase j, m.w k * (m.s k) ^ 2 = m.A - m.w j * (m.s j) ^ 2 := by
      have hsum : m.w j * (m.s j) ^ 2 + ∑ k ∈ Finset.univ.erase j, m.w k * (m.s k) ^ 2 = m.A := by
        unfold RealMarket.A aggregateR; exact Finset.add_sum_erase _ _ (Finset.mem_univ j)
      linarith
    rw [hrest]
    have hA_def : ∑ x : Fin n, m.w x * m.s x ^ 2 = m.A := rfl
    field_simp [hwi.ne']; rw [hA_def]; ring
  have hA1_pos : 0 < m1.A := by rw [hA1]; positivity
  have hs1_i : m1.s i = m.s i := by
    unfold m1 RealMarket.afterBuy; dsimp only; rw [Function.update_of_ne hji.symm]
  have hpi1_pos : 0 < m1.capitalShare i := (capitalShare_mem_Icc hm1_valid i).1
  have hfixed : m1.capitalShare i * m1.A = m.capitalShare i * m.A := by
    unfold RealMarket.capitalShare
    rw [div_mul_cancel₀ _ hA1_pos.ne', div_mul_cancel₀ _ hA0.ne', hs1_i]
    rfl
  have hA0_lt_A1 : m.A < m1.A := by
    rw [hA1]
    have h1 : 1 < (m.R + dR) / m.R := by rw [one_lt_div hR0]; linarith
    have hsq : (1 : ℝ) < ((m.R + dR) / m.R) ^ 2 := by nlinarith
    nlinarith
  have hpi1_lt : m1.capitalShare i < m.capitalShare i := by
    have hpi0_pos : 0 < m.capitalShare i := (capitalShare_mem_Icc hm i).1
    nlinarith
  have hlam : m1.R / Real.sqrt m1.A = m.R / Real.sqrt m.A := by
    rw [hR1, hA1, Real.sqrt_mul hA0.le, Real.sqrt_sq (by positivity)]
    have hsA0 : Real.sqrt m.A ≠ 0 := (Real.sqrt_pos.mpr hA0).ne'
    have hR1p : m.R + dR ≠ 0 := by linarith
    field_simp [hR0.ne', hR1p, hsA0]
  have hex := min_reserve_delta_down_exact hR0 hA0 (by rw [hR1]; linarith) hA1_pos hpi1_pos hfixed hlam
  refine ⟨hpi1_pos, hpi1_lt, ?_⟩
  rw [← hex.2, hR1]; ring

/-- Linear lower bound on downward-dump reserve delta:
    for `0 < π_1 < π_0 < 1`, `R_0 * (π_0 - π_1) / (2 * π_0) < minReserveDeltaDown`
    and hence `R_0 * (π_0 - π_1) / 2 < minReserveDeltaDown`. -/
theorem min_reserve_delta_down_linear_lower_bound {R_0 π_0 π_1 : ℝ}
    (hR0 : 0 < R_0) (hπ1 : 0 < π_1) (hπ_lt : π_1 < π_0) (hπ0 : π_0 < 1) :
    R_0 * (π_0 - π_1) / (2 * π_0) < minReserveDeltaDown R_0 π_0 π_1 ∧
    R_0 * (π_0 - π_1) / 2 < minReserveDeltaDown R_0 π_0 π_1 := by
  have hπ0_pos : 0 < π_0 := lt_trans hπ1 hπ_lt
  have hdiff : 0 < π_0 - π_1 := by linarith
  have hs0 : 0 < Real.sqrt π_0 := Real.sqrt_pos.mpr hπ0_pos
  have hs1 : 0 < Real.sqrt π_1 := Real.sqrt_pos.mpr hπ1
  have hs_lt : Real.sqrt π_1 < Real.sqrt π_0 := Real.sqrt_lt_sqrt hπ1.le hπ_lt
  have hsqrt_div : Real.sqrt (π_0 / π_1) = Real.sqrt π_0 / Real.sqrt π_1 :=
    Real.sqrt_div hπ0_pos.le π_1
  have hconj :
      Real.sqrt π_0 / Real.sqrt π_1 - 1 =
        (π_0 - π_1) / (Real.sqrt π_1 * (Real.sqrt π_0 + Real.sqrt π_1)) := by
    have hsum_pos : 0 < Real.sqrt π_0 + Real.sqrt π_1 := by linarith
    field_simp [hs1.ne', hsum_pos.ne']
    have hsq0 : Real.sqrt π_0 ^ 2 = π_0 := Real.sq_sqrt hπ0_pos.le
    have hsq1 : Real.sqrt π_1 ^ 2 = π_1 := Real.sq_sqrt hπ1.le
    nlinarith [hsq0, hsq1]
  have hden_lt : Real.sqrt π_1 * (Real.sqrt π_0 + Real.sqrt π_1) < 2 * π_0 := by
    have hsq0 : Real.sqrt π_0 * Real.sqrt π_0 = π_0 := Real.mul_self_sqrt hπ0_pos.le
    nlinarith
  have hgt_sharp : (π_0 - π_1) / (2 * π_0) < Real.sqrt (π_0 / π_1) - 1 := by
    rw [hsqrt_div, hconj]
    exact div_lt_div_of_pos_left hdiff (by positivity) hden_lt
  have h1 : R_0 * (π_0 - π_1) / (2 * π_0) < minReserveDeltaDown R_0 π_0 π_1 := by
    unfold minReserveDeltaDown
    have := mul_lt_mul_of_pos_left hgt_sharp hR0
    linarith [show R_0 * ((π_0 - π_1) / (2 * π_0)) = R_0 * (π_0 - π_1) / (2 * π_0) by ring]
  have h2 : R_0 * (π_0 - π_1) / 2 < R_0 * (π_0 - π_1) / (2 * π_0) := by
    exact div_lt_div_of_pos_left (mul_pos hR0 hdiff) (by positivity) (by linarith)
  exact ⟨h1, lt_trans h2 h1⟩

/-- **Symmetric Downward-Dump (Short-Perp) TWAP Unprofitability Shield:**
    Under the EXACT same OI cap `Q_max * (k / W) ≤ (R_0 / 2) * roundTripFeeFactor f_p f_s`,
    EVERY downward dump `0 < π_1 < π_0` on opposing leg(s) yields strictly negative net
    attacker profit `E_perp - attackerRoundTripCostDown < 0`. -/
theorem twap_downward_dump_unprofitable {R_0 π_0 f_p f_s W k Δ_max Q_max : ℝ}
    (hR0 : 0 < R_0) (_hπ0 : 0 < π_0) (hπ0_lt1 : π_0 < 1)
    (hfp0 : 0 < f_p) (hfp1 : f_p < 1) (hfs0 : 0 ≤ f_s) (hfs1 : f_s < 1)
    (_hW : 0 < W) (_hk : 0 < k) (_hΔmax : 0 < Δ_max) (hQ : 0 ≤ Q_max)
    (hcap : Q_max * (k / W) ≤ (R_0 / 2) * roundTripFeeFactor f_p f_s) :
    ∀ π_1 : ℝ, 0 < π_1 → π_1 < π_0 →
      ∀ E_perp : ℝ, E_perp ≤ Q_max * min ((k / W) * (π_0 - π_1)) (k * Δ_max) →
        E_perp - attackerRoundTripCostDown R_0 π_0 π_1 f_p f_s < 0 := by
  intro π_1 hπ1 hπ_lt E_perp hE
  have hdiff : 0 < π_0 - π_1 := by linarith
  have hE_le : E_perp ≤ Q_max * ((k / W) * (π_0 - π_1)) :=
    le_trans hE (mul_le_mul_of_nonneg_left (min_le_left _ _) hQ)
  have hfac_pos : 0 < roundTripFeeFactor f_p f_s := roundTripFeeFactor_pos hfp0 hfp1 hfs0 hfs1
  have hΔR := (min_reserve_delta_down_linear_lower_bound hR0 hπ1 hπ_lt hπ0_lt1).2
  have hC_gt : roundTripFeeFactor f_p f_s * (R_0 * (π_0 - π_1) / 2) <
      attackerRoundTripCostDown R_0 π_0 π_1 f_p f_s := by
    unfold attackerRoundTripCostDown
    have := mul_lt_mul_of_pos_right hΔR hfac_pos
    linarith
  have hcap_mul :
      Q_max * ((k / W) * (π_0 - π_1)) ≤
        roundTripFeeFactor f_p f_s * (R_0 * (π_0 - π_1) / 2) := by
    have h1 : Q_max * ((k / W) * (π_0 - π_1)) = (Q_max * (k / W)) * (π_0 - π_1) := by ring
    have h2 : roundTripFeeFactor f_p f_s * (R_0 * (π_0 - π_1) / 2) =
        ((R_0 / 2) * roundTripFeeFactor f_p f_s) * (π_0 - π_1) := by ring
    rw [h1, h2]
    exact mul_le_mul_of_nonneg_right hcap hdiff.le
  linarith

/-- **Exact `RealMarket` Round-Trip Unwind Link:**
    Buying `dR > 0` on outcome `i` (`m1 = m.afterBuy i dR`, paying gross `dR / (1 - f_p)`)
    and immediately selling back the minted shares `ds = m1.s i - m.s i` via `RealMarket.sellNetOut`
    releases gross `dR`, returns exact net proceeds `dR * (1 - m.sellFeeRate) * (1 - f_p)`,
    and incurs exact net round-trip burn `dR * roundTripFeeFactor f_p m.sellFeeRate`. -/
theorem realMarket_roundTrip_unwind_exact {n : ℕ} {m : RealMarket n} (hm : m.Valid)
    (i : Fin n) {dR f_p : ℝ} (hdR : 0 < dR) (hfp1 : f_p < 1) :
    let m1 := m.afterBuy i dR
    let ds := m1.s i - m.s i
    m1.sellRelease i ds = dR ∧
    m1.sellNetOut i ds * (1 - f_p) = dR * (1 - m.sellFeeRate) * (1 - f_p) ∧
    dR / (1 - f_p) - m1.sellNetOut i ds * (1 - f_p) =
      dR * roundTripFeeFactor f_p m.sellFeeRate := by
  intro m1 ds
  have hA0 : 0 < m.A := by
    rcases hm with ⟨hn, hw, _, hs, _, _, _⟩
    exact Finset.sum_pos (fun k _ => mul_pos (hw k) (sq_pos_of_pos (hs k)))
      ⟨⟨0, by omega⟩, Finset.mem_univ _⟩
  have hR0 : 0 < m.R := hm.2.2.2.2.1
  have hR1 : m1.R = m.R + dR := rfl
  have hR1_pos : 0 < m.R + dR := by linarith
  have hA1 : m1.A = m.A * ((m.R + dR) / m.R) ^ 2 := by
    have hwi : 0 < m.w i := hm.2.1 i
    have h1 : 1 < (m.R + dR) / m.R := by rw [one_lt_div hR0]; linarith
    have hA'_gt : m.A < m.A * ((m.R + dR) / m.R) ^ 2 := by
      have : (1 : ℝ) < ((m.R + dR) / m.R) ^ 2 := by nlinarith
      nlinarith
    have hdisc : 0 < (m.s i) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i := by
      have : 0 < (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i := div_pos (by linarith) hwi
      positivity
    unfold RealMarket.A aggregateR m1 RealMarket.afterBuy
    dsimp only
    rw [← Finset.add_sum_erase _ _ (Finset.mem_univ i)]
    have hupd : ∀ k ∈ Finset.univ.erase i,
        m.w k * (Function.update m.s i
          (Real.sqrt ((m.s i) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i)) k) ^ 2 =
        m.w k * (m.s k) ^ 2 := by
      intro k hk; rw [Function.update_of_ne (Finset.ne_of_mem_erase hk)]
    rw [Finset.sum_congr rfl hupd, Function.update_self, Real.sq_sqrt hdisc.le]
    have hrest : ∑ k ∈ Finset.univ.erase i, m.w k * (m.s k) ^ 2 = m.A - m.w i * (m.s i) ^ 2 := by
      have hsum : m.w i * (m.s i) ^ 2 + ∑ k ∈ Finset.univ.erase i, m.w k * (m.s k) ^ 2 = m.A := by
        unfold RealMarket.A aggregateR; exact Finset.add_sum_erase _ _ (Finset.mem_univ i)
      linarith
    rw [hrest]
    have hA_def : ∑ x : Fin n, m.w x * m.s x ^ 2 = m.A := rfl
    field_simp [hwi.ne']; rw [hA_def]; ring
  have hnorm1 : m1.norm = m.norm * ((m.R + dR) / m.R) := by
    unfold RealMarket.norm
    rw [hA1, Real.sqrt_mul hA0.le, Real.sqrt_sq (by positivity)]
  have hback_s : Function.update m1.s i (m1.s i - ds) = m.s := by
    funext k
    by_cases hk : k = i
    · subst hk; rw [Function.update_self]; dsimp [ds]; ring
    · rw [Function.update_of_ne hk]
      unfold m1 RealMarket.afterBuy; dsimp only; rw [Function.update_of_ne hk]
  have hrel : m1.sellRelease i ds = dR := by
    unfold RealMarket.sellRelease
    rw [hback_s, hnorm1, hR1]
    change (m.R + dR) * (m.norm * ((m.R + dR) / m.R) - m.norm) /
        (m.norm * ((m.R + dR) / m.R)) = dR
    have hnorm0 : 0 < m.norm := Real.sqrt_pos.mpr hA0
    field_simp [hnorm0.ne', hR0.ne', hR1_pos.ne']
    ring
  have hnet : m1.sellNetOut i ds * (1 - f_p) = dR * (1 - m.sellFeeRate) * (1 - f_p) := by
    unfold RealMarket.sellNetOut
    rw [hrel]
    rfl
  refine ⟨hrel, hnet, ?_⟩
  rw [hnet]
  unfold roundTripFeeFactor
  have h1mfp : 1 - f_p ≠ 0 := by linarith
  field_simp [h1mfp]

/-! ## 5. Concrete Numerical Witness: Thin `$20` Seed vs Deep `$100,000` Pool -/

/-- Concrete `$20` balanced 2-outcome Kash genesis market (`R = 20`, `s = (20, 20)`, `w = (1/2, 1/2)`). -/
noncomputable def thinGenesisMarket : RealMarket 2 :=
  { w := fun _ => (1 / 2 : ℝ)
    s := fun _ => (20 : ℝ)
    R := 20
    sellFeeRate := 1 / 200 }

theorem thinGenesisMarket_valid : thinGenesisMarket.Valid := by
  refine ⟨by norm_num, ?_, ?_, ?_, by norm_num [thinGenesisMarket],
    by norm_num [thinGenesisMarket], by norm_num [thinGenesisMarket]⟩
  · intro i; dsimp [thinGenesisMarket]; norm_num
  · simp [thinGenesisMarket]
  · intro i; dsimp [thinGenesisMarket]; norm_num

/-- **Thin `$20` Seed Pool vs Deep `$100,000` Pool Witness (`thin_pool_vs_deep_pool_witness`):**
    Under Kash live fee parameters (`f_p = 1/100` = 100 bps, `f_s = 1/200` = 50 bps),
    TWAP window `W = 50` slots, 1-slot attack `k = 1`, per-slot clamp `Δ_max = 1/50`, and
    genesis capital share `π_0 = 1/2`:
    1. **Thin `$20` pool + `$1,000` OI (real Kash genesis market)**:
       Buying `dR = 20` on outcome `0` moves `π_0 = 1/2 → π_1 = 7/8`, burning only
       `C_rt = 49601 / 99000 ≈ $0.501` in round-trip fees while extracting:
       - `$375` under an unguarded 1-slot spot oracle (`W = 1, Δ_max = 1`), net profit `> $374 > 0`;
       - `$7.50` even under a 50-slot TWAP (`W = 50, Δ_max = 1/50`), net profit `> $6.99 > 0`.
    2. **Deep `$100,000` pool + `$50,000` OI**:
       Under the exact same 50-slot TWAP (`W = 50, k = 1, Δ_max = 1/50`), EVERY pump
       `π_1 ∈ (π_0, 1)` (for ANY starting `π_0 ∈ (0, 1)`) yields strictly negative net profit
       `E_perp - C_rt < 0`! -/
theorem thin_pool_vs_deep_pool_witness :
    let f_p : ℝ := 1 / 100
    let f_s : ℝ := 1 / 200
    let m0 := thinGenesisMarket
    let m1 := m0.afterBuy 0 20
    m0.Valid ∧
    m0.capitalShare 0 = 1 / 2 ∧
    m1.capitalShare 0 = 7 / 8 ∧
    minReserveDelta 20 (1 / 2) (7 / 8) = 20 ∧
    attackerRoundTripCost 20 (1 / 2) (7 / 8) f_p f_s = 49601 / 99000 ∧
    0 < maxPerpExtraction 1000 1 1 1 (1 / 2) (7 / 8) -
        attackerRoundTripCost 20 (1 / 2) (7 / 8) f_p f_s ∧
    0 < maxPerpExtraction 1000 50 1 (1 / 50) (1 / 2) (7 / 8) -
        attackerRoundTripCost 20 (1 / 2) (7 / 8) f_p f_s ∧
    (∀ π_0 π_1 : ℝ, 0 < π_0 → π_0 < π_1 → π_1 < 1 →
      maxPerpExtraction 50000 50 1 (1 / 50) π_0 π_1 -
        attackerRoundTripCost 100000 π_0 π_1 f_p f_s < 0) := by
  intro f_p f_s m0 m1
  have hval : m0.Valid := thinGenesisMarket_valid
  have hπ0 : m0.capitalShare 0 = 1 / 2 := by
    dsimp only [m0, thinGenesisMarket, RealMarket.capitalShare, RealMarket.A, aggregateR]
    simp
  have hΔR_20 : minReserveDelta 20 (1 / 2) (7 / 8) = 20 := by
    unfold minReserveDelta
    have h4 : ((1 : ℝ) - 1 / 2) / (1 - 7 / 8) = 4 := by norm_num
    rw [h4]
    have hsqrt4 : Real.sqrt 4 = 2 := by
      have : (4 : ℝ) = 2 ^ 2 := by norm_num
      rw [this, Real.sqrt_sq (by norm_num)]
    rw [hsqrt4]
    norm_num
  have hπ1 : m1.capitalShare 0 = 7 / 8 := by
    have hbuy := realMarket_afterBuy_reserve_delta_exact hval 0 (dR := 20) (by norm_num)
    have hR1 : m1.R = 40 := by
      dsimp only [m1, m0, thinGenesisMarket, RealMarket.afterBuy]
      norm_num
    have hEq := hbuy.2.2.2.2.2.1
    rw [hπ0, hR1] at hEq
    have hR0_eq : m0.R = 20 := rfl
    rw [hR0_eq] at hEq
    have hsqrt_eq : Real.sqrt ((1 - 1 / 2) / (1 - m1.capitalShare 0)) = 2 := by linarith
    have h1m_pos : 0 < 1 - m1.capitalShare 0 := by linarith [hbuy.2.2.1]
    have hsq := congrArg (fun x => x ^ 2) hsqrt_eq
    rw [Real.sq_sqrt (div_nonneg (by norm_num) h1m_pos.le)] at hsq
    have hlin : (1 - 1 / 2 : ℝ) = 4 * (1 - m1.capitalShare 0) := by
      have := (div_eq_iff h1m_pos.ne').mp (by linarith : (1 - 1 / 2) / (1 - m1.capitalShare 0) = 4)
      linarith
    linarith
  have hCrt : attackerRoundTripCost 20 (1 / 2) (7 / 8) f_p f_s = 49601 / 99000 := by
    unfold attackerRoundTripCost roundTripFeeFactor
    rw [hΔR_20]
    dsimp only [f_p, f_s]
    norm_num
  have hthin_spot :
      0 < maxPerpExtraction 1000 1 1 1 (1 / 2) (7 / 8) -
          attackerRoundTripCost 20 (1 / 2) (7 / 8) f_p f_s := by
    rw [hCrt]
    unfold maxPerpExtraction
    norm_num
  have hthin_twap :
      0 < maxPerpExtraction 1000 50 1 (1 / 50) (1 / 2) (7 / 8) -
          attackerRoundTripCost 20 (1 / 2) (7 / 8) f_p f_s := by
    rw [hCrt]
    unfold maxPerpExtraction
    norm_num
  have hdeep :
      ∀ π_0 π_1 : ℝ, 0 < π_0 → π_0 < π_1 → π_1 < 1 →
        maxPerpExtraction 50000 50 1 (1 / 50) π_0 π_1 -
          attackerRoundTripCost 100000 π_0 π_1 f_p f_s < 0 := by
    intro π_0 π_1 h0 hlt h1
    have hcap : (50000 : ℝ) * (1 / 50) ≤ (100000 / 2) * roundTripFeeFactor f_p f_s := by
      unfold roundTripFeeFactor
      dsimp only [f_p, f_s]
      norm_num
    exact twap_capped_edge_unprofitable
      (R_0 := 100000) (π_0 := π_0) (f_p := f_p) (f_s := f_s)
      (W := 50) (k := 1) (Δ_max := 1 / 50) (Q_max := 50000)
      (by norm_num) h0 (lt_trans hlt h1)
      (by norm_num [f_p]) (by norm_num [f_p]) (by norm_num [f_s]) (by norm_num [f_s])
      (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)
      hcap π_1 hlt h1 _ le_rfl
  exact ⟨hval, hπ0, hπ1, hΔR_20, hCrt, hthin_spot, hthin_twap, hdeep⟩

end KashLongtail.PerpShield

