import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import Mathlib.Analysis.Convex.Function
import KashCore.Defs

/-!
# Zero-Liquidation Senior/Junior Tranche Waterfall & Opposing-Inflow Convexity

Machine-checked Lean 4.36.0 proofs for structured Senior/Junior tranches backed by
Kash Pythagorean L2 AMM positions (continuous real waterfall + exact `Nat` dust-safe
pro-rata vault accounting):

1. **Real Waterfall Conservation & Bounds (`tranche_conservation`, `senior_le_cap_and_total`)**:
   For `seniorPayout T C = min T C` and `juniorPayout T C = max 0 (T - C)` (`T ≥ 0, C ≥ 0`),
   `seniorPayout T C + juniorPayout T C = T`, `0 ≤ seniorPayout T C ≤ min T C`, and
   `0 ≤ juniorPayout T C ≤ T`.
2. **Zero-Liquidation Solvency across ALL Kash Settlement States
   (`tranche_zero_liquidation_solvency`)**:
   For ANY valid `KashCore.RealMarket n`, ANY nonnegative position portfolio `q`, and
   ANY terminal settlement state (single-winner resolution, multi-winner `W`, or
   cancelled snapshot), `0 ≤ senior`, `0 ≤ junior`, `senior + junior = total_redeemed`,
   with zero liquidation and zero insolvency (and total payouts `≤ m.R` whenever `q ≤ m.s`).
3. **Junior Tranche Convexity & Opposing-Inflow Strict Convexity
   (`junior_convex_in_total`, `junior_strictly_convex_opposing_inflow`)**:
   - `juniorPayout · C` is globally convex in total redemption `T`.
   - Under opposing-outcome inflow `s_j ≥ 0` (holding `s_i > 0, λ > 0, w_j > 0` and
     opposing-excluded aggregate `c = ∑_{k ≠ j} w_k s_k^2 > 0` fixed),
     `R(s_j) = λ * √(c + w_j * s_j^2)` is strictly convex and strictly increasing on `[0, ∞)`.
   - Consequently, the junior payout `(q / s_i) * R(s_j) - C` (floored at `0`) is convex
     on `[0, ∞)` and strictly convex + strictly increasing on the in-the-money region
     `{s_j ≥ 0 | (q / s_i) * R(s_j) ≥ C}`.
4. **Levered `λ`-Drift Monotonicity & Elasticity (`junior_strict_mono_lambda`)**:
   Whenever the junior tranche is in-the-money (`T > C > 0`), junior payout is strictly
   increasing in `λ` with levered elasticity `T / (T - C) > 1`, magnifying any positive
   percentage `λ` accretion by the exact factor `T / (T - C)`.
5. **Exact `Nat` Dust-Safe Pro-Rata Vault Conservation (`nat_tranche_waterfall_solvency`)**:
   Using `KashCore.mulDiv` floor rounding across arbitrary finite senior and junior holder
   sets summing to `U > 0`, `∑ seniorClaims ≤ seniorPool`, `∑ juniorClaims ≤ juniorPool`,
   and `∑ seniorClaims + ∑ juniorClaims ≤ totalRedeemed`.
6. **Concrete Non-Vacuous Witnesses**:
   Explicit verified real and integer witnesses confirming non-vacuity of all hypotheses.
-/

namespace KashLongtail.Tranches

open scoped BigOperators
open KashCore KashCore.RealMarket

/-! ## 1. Basic RealMarket Positivity & Euler Conservation Helpers -/

private lemma valid_A_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.A := by
  rcases hm with ⟨hn, hw, _, hs, _, _, _⟩
  unfold RealMarket.A aggregateR
  refine Finset.sum_pos (fun i _ => ?_) ⟨⟨0, by omega⟩, Finset.mem_univ _⟩
  exact mul_pos (hw i) (sq_pos_of_pos (hs i))

private lemma valid_norm_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.norm :=
  Real.sqrt_pos.mpr (valid_A_pos hm)

private lemma valid_lambda_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.lambda :=
  div_pos hm.2.2.2.2.1 (valid_norm_pos hm)

private lemma valid_marginalPrice_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    0 < m.marginalPrice i := by
  unfold RealMarket.marginalPrice
  exact div_pos (mul_pos (mul_pos hm.2.2.2.2.1 (hm.2.1 i)) (hm.2.2.2.1 i)) (valid_A_pos hm)

private lemma valid_euler_sum {n : ℕ} {m : RealMarket n} (hm : m.Valid) :
    ∑ i : Fin n, m.s i * m.marginalPrice i = m.R := by
  have hA : m.A ≠ 0 := ne_of_gt (valid_A_pos hm)
  have hterm : ∀ i : Fin n, m.s i * m.marginalPrice i = (m.R / m.A) * (m.w i * (m.s i) ^ 2) := by
    intro i
    unfold RealMarket.marginalPrice
    ring
  simp_rw [hterm]
  rw [← Finset.mul_sum]
  change (m.R / m.A) * m.A = m.R
  exact div_mul_cancel₀ m.R hA

private lemma valid_otherAgg_pos {n : ℕ} {m : RealMarket n} (hm : m.Valid) (j : Fin n) :
    0 < ∑ k ∈ Finset.univ.erase j, m.w k * (m.s k) ^ 2 := by
  rcases hm with ⟨hn, hw, _, hs, _, _, _⟩
  have hex : ∃ k : Fin n, k ≠ j := by
    by_cases hj : j.val = 0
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
  rcases hex with ⟨k, hkj⟩
  refine Finset.sum_pos (fun idx _ => mul_pos (hw idx) (sq_pos_of_pos (hs idx)))
    ⟨k, Finset.mem_erase.mpr ⟨hkj, Finset.mem_univ k⟩⟩

/-! ## 2. Real-Valued Senior / Junior Waterfall -/

/-- Senior tranche waterfall payout: capped at `C`, receiving `min T C`. -/
def seniorPayout (T C : ℝ) : ℝ := min T C

/-- Junior tranche waterfall payout: residual upside `max 0 (T - C)`. -/
def juniorPayout (T C : ℝ) : ℝ := max 0 (T - C)

/-- Exact waterfall conservation across all real `T, C` (in particular `0 ≤ T, 0 ≤ C`):
    `seniorPayout T C + juniorPayout T C = T`. -/
theorem tranche_conservation {T C : ℝ} (_hT : 0 ≤ T) (_hC : 0 ≤ C) :
    seniorPayout T C + juniorPayout T C = T := by
  unfold seniorPayout juniorPayout
  rcases le_total T C with h | h
  · rw [min_eq_left h, max_eq_left (by linarith)]
    ring
  · rw [min_eq_right h, max_eq_right (by linarith)]
    ring

/-- Senior payout is bounded below by `0` and above by both the cap `C` and total redeemed `T`. -/
theorem senior_le_cap_and_total {T C : ℝ} (hT : 0 ≤ T) (hC : 0 ≤ C) :
    0 ≤ seniorPayout T C ∧ seniorPayout T C ≤ C ∧ seniorPayout T C ≤ T := by
  unfold seniorPayout
  exact ⟨le_min hT hC, min_le_right T C, min_le_left T C⟩

/-- Junior payout is always nonnegative and bounded above by `T` when `0 ≤ T, 0 ≤ C`. -/
theorem junior_nonneg_and_le_total {T C : ℝ} (hT : 0 ≤ T) (hC : 0 ≤ C) :
    0 ≤ juniorPayout T C ∧ juniorPayout T C ≤ T := by
  unfold juniorPayout
  exact ⟨le_max_left 0 (T - C), max_le hT (by linarith)⟩

/-! ## 3. Zero-Liquidation Solvency Across ALL Kash Settlement States -/

/-- Terminal settlement state of an `n`-outcome Kash market:
    single-winner resolution, multi-winner resolution over a nonempty mask `W`,
    or frozen cancellation snapshot. -/
inductive SettlementState (n : ℕ) where
  | singleWinner (i : Fin n)
  | multiWinner (W : Finset (Fin n)) (hW : W.Nonempty)
  | cancelled

/-- Total USDC redeemed by a tranche vault holding outcome share vector `q : Fin n → ℝ`
    under any terminal `SettlementState`. -/
noncomputable def settlementTotalRedeemed {n : ℕ} (m : RealMarket n) (q : Fin n → ℝ) :
    SettlementState n → ℝ
  | .singleWinner i => m.resolvedPayout i (q i)
  | .multiWinner W _ => m.multiWinnerPayout W q
  | .cancelled => ∑ i : Fin n, m.cancelledRefund i (q i)

/-- Total redeemed USDC is always nonnegative for any valid market, any nonnegative
    portfolio `q`, and any terminal settlement state. -/
theorem settlementTotalRedeemed_nonneg {n : ℕ} {m : RealMarket n} (hm : m.Valid)
    {q : Fin n → ℝ} (hq : ∀ i, 0 ≤ q i) (st : SettlementState n) :
    0 ≤ settlementTotalRedeemed m q st := by
  cases st with
  | singleWinner i =>
    unfold settlementTotalRedeemed RealMarket.resolvedPayout RealMarket.winningPayoutPerShare
    exact mul_nonneg (hq i) (div_nonneg hm.2.2.2.2.1.le (hm.2.2.2.1 i).le)
  | multiWinner W hW =>
    unfold settlementTotalRedeemed RealMarket.multiWinnerPayout
    have hnum : 0 ≤ ∑ i ∈ W, q i := Finset.sum_nonneg (fun i _ => hq i)
    have hden : 0 < ∑ i ∈ W, m.s i := Finset.sum_pos (fun i _ => hm.2.2.2.1 i) hW
    exact div_nonneg (mul_nonneg hm.2.2.2.2.1.le hnum) hden.le
  | cancelled =>
    unfold settlementTotalRedeemed
    refine Finset.sum_nonneg (fun i _ => ?_)
    unfold RealMarket.cancelledRefund
    exact mul_nonneg (hq i) (valid_marginalPrice_pos hm i).le

/-- **Zero-Liquidation Tranche Solvency Across All Kash Settlement States:**
    For ANY valid `KashCore.RealMarket n`, ANY nonnegative portfolio `q`, ANY senior cap
    `C ≥ 0`, and ANY terminal settlement state (single-winner, multi-winner `W`, or
    cancelled snapshot), both tranches are nonnegative, senior never exceeds its cap or
    total redemption, and `senior + junior = total_redeemed` (zero insolvency). -/
theorem tranche_zero_liquidation_solvency {n : ℕ} {m : RealMarket n} (hm : m.Valid)
    {q : Fin n → ℝ} (hq : ∀ i, 0 ≤ q i) {C : ℝ} (hC : 0 ≤ C) (st : SettlementState n) :
    let T := settlementTotalRedeemed m q st
    0 ≤ T ∧
    0 ≤ seniorPayout T C ∧
    seniorPayout T C ≤ C ∧
    0 ≤ juniorPayout T C ∧
    seniorPayout T C + juniorPayout T C = T := by
  intro T
  have hT : 0 ≤ T := settlementTotalRedeemed_nonneg hm hq st
  have hsen := senior_le_cap_and_total hT hC
  have hjun := junior_nonneg_and_le_total hT hC
  have hcons := tranche_conservation hT hC
  exact ⟨hT, hsen.1, hsen.2.1, hjun.1, hcons⟩

/-- Whenever vault holdings do not exceed total market supply (`∀ i, q i ≤ m.s i`),
    total tranche payouts never exceed the market reserve `m.R` in any settlement state. -/
theorem tranche_solvency_le_market_reserve {n : ℕ} {m : RealMarket n} (hm : m.Valid)
    {q : Fin n → ℝ} (hq : ∀ i, 0 ≤ q i) (hle : ∀ i, q i ≤ m.s i)
    {C : ℝ} (hC : 0 ≤ C) (st : SettlementState n) :
    let T := settlementTotalRedeemed m q st
    seniorPayout T C + juniorPayout T C ≤ m.R := by
  intro T
  have hT : 0 ≤ T := settlementTotalRedeemed_nonneg hm hq st
  rw [tranche_conservation hT hC]
  dsimp only [T]
  cases st with
  | singleWinner i =>
    unfold settlementTotalRedeemed RealMarket.resolvedPayout RealMarket.winningPayoutPerShare
    have hs : 0 < m.s i := hm.2.2.2.1 i
    have hR : 0 < m.R := hm.2.2.2.2.1
    have h1 : q i * (m.R / m.s i) ≤ m.s i * (m.R / m.s i) :=
      mul_le_mul_of_nonneg_right (hle i) (div_nonneg hR.le hs.le)
    rwa [mul_div_cancel₀ m.R hs.ne'] at h1
  | multiWinner W hW =>
    unfold settlementTotalRedeemed RealMarket.multiWinnerPayout
    have hden : 0 < ∑ i ∈ W, m.s i := Finset.sum_pos (fun i _ => hm.2.2.2.1 i) hW
    have hsum_le : ∑ i ∈ W, q i ≤ ∑ i ∈ W, m.s i :=
      Finset.sum_le_sum (fun i _ => hle i)
    rw [div_le_iff₀ hden]
    exact mul_le_mul_of_nonneg_left hsum_le hm.2.2.2.2.1.le
  | cancelled =>
    unfold settlementTotalRedeemed
    calc
      ∑ i : Fin n, m.cancelledRefund i (q i)
          = ∑ i : Fin n, q i * m.marginalPrice i := rfl
      _ ≤ ∑ i : Fin n, m.s i * m.marginalPrice i := by
          refine Finset.sum_le_sum (fun i _ => ?_)
          exact mul_le_mul_of_nonneg_right (hle i) (valid_marginalPrice_pos hm i).le
      _ = m.R := valid_euler_sum hm

/-! ## 4. Global Convexity of Junior Payout & Opposing-Inflow Strict Convexity -/

/-- The junior tranche payoff `T ↦ max 0 (T - C)` is globally convex in total redemption `T`. -/
theorem junior_convex_in_total (C : ℝ) :
    ConvexOn ℝ Set.univ (fun T => juniorPayout T C) := by
  refine ⟨convex_univ, ?_⟩
  intro x _ y _ a b ha hb hab
  simp only [smul_eq_mul, juniorPayout]
  have hlin : a * x + b * y - C = a * (x - C) + b * (y - C) := by
    calc
      a * x + b * y - C = a * x + b * y - (a + b) * C := by rw [hab, one_mul]
      _ = a * (x - C) + b * (y - C) := by ring
  rw [hlin]
  refine max_le ?_ ?_
  · exact add_nonneg (mul_nonneg ha (le_max_left 0 (x - C)))
      (mul_nonneg hb (le_max_left 0 (y - C)))
  · exact add_le_add (mul_le_mul_of_nonneg_left (le_max_right 0 (x - C)) ha)
      (mul_le_mul_of_nonneg_left (le_max_right 0 (y - C)) hb)

/-- Constant-`λ` market reserve as a function of opposing outcome supply `s_j`,
    holding opposing-excluded aggregate `c = ∑_{k ≠ j} w_k s_k^2 > 0` fixed:
    `R(s_j) = λ * √(c + w_j * s_j^2)`. -/
noncomputable def reserveOfOpposing (lam c w_j s_j : ℝ) : ℝ :=
  lam * Real.sqrt (c + w_j * s_j ^ 2)

/-- Exact bridge from `KashCore.RealMarket` to `reserveOfOpposing`:
    for any valid market `m` and any outcome `j`, `m.R = reserveOfOpposing m.lambda c (m.w j) (m.s j)`
    where `c = ∑_{k ≠ j} m.w k * (m.s k)^2 > 0`. -/
theorem realMarket_R_eq_reserveOfOpposing {n : ℕ} {m : RealMarket n} (hm : m.Valid) (j : Fin n) :
    let c := ∑ k ∈ Finset.univ.erase j, m.w k * (m.s k) ^ 2
    0 < c ∧ m.R = reserveOfOpposing m.lambda c (m.w j) (m.s j) := by
  intro c
  refine ⟨valid_otherAgg_pos hm j, ?_⟩
  have hA_eq : m.A = c + m.w j * (m.s j) ^ 2 := by
    have hsplit := (Finset.add_sum_erase Finset.univ
      (fun k => m.w k * (m.s k) ^ 2) (Finset.mem_univ j)).symm
    change m.A = m.w j * (m.s j) ^ 2 + c at hsplit
    linarith
  unfold reserveOfOpposing RealMarket.lambda RealMarket.norm
  rw [← hA_eq]
  exact (div_mul_cancel₀ m.R (valid_norm_pos hm).ne').symm

/-- Junior tranche winning payout for holding `q` shares of outcome `i` (with supply `s_i > 0`)
    as a function of opposing supply `s_j`: `juniorPayout ((q / s_i) * R(s_j)) C`. -/
noncomputable def juniorOfOpposing (lam c w_j s_i q C s_j : ℝ) : ℝ :=
  juniorPayout ((q / s_i) * reserveOfOpposing lam c w_j s_j) C

/-- In-the-money opposing-supply region `{s_j ≥ 0 | (q / s_i) * R(s_j) ≥ C}`. -/
def itmOpposingRegion (lam c w_j s_i q C : ℝ) : Set ℝ :=
  {s_j : ℝ | 0 ≤ s_j ∧ C ≤ (q / s_i) * reserveOfOpposing lam c w_j s_j}

/-- Algebraic strict Cauchy-Schwarz lemma for `√(c + w_j * x^2)` (`c > 0, w_j > 0`). -/
private lemma sqrt_quad_strict_convex_ineq {c w_j x y a b : ℝ}
    (hc : 0 < c) (hw_j : 0 < w_j) (hxy : x ≠ y) (ha : 0 < a) (hb : 0 < b) (hab : a + b = 1) :
    Real.sqrt (c + w_j * (a * x + b * y) ^ 2) <
      a * Real.sqrt (c + w_j * x ^ 2) + b * Real.sqrt (c + w_j * y ^ 2) := by
  set u : ℝ := Real.sqrt (c + w_j * x ^ 2)
  set v : ℝ := Real.sqrt (c + w_j * y ^ 2)
  have hcx : 0 < c + w_j * x ^ 2 := by positivity
  have hcy : 0 < c + w_j * y ^ 2 := by positivity
  have hu_pos : 0 < u := Real.sqrt_pos.mpr hcx
  have hv_pos : 0 < v := Real.sqrt_pos.mpr hcy
  have hu_sq : u ^ 2 = c + w_j * x ^ 2 := Real.sq_sqrt hcx.le
  have hv_sq : v ^ 2 = c + w_j * y ^ 2 := Real.sq_sqrt hcy.le
  have hcs : c + w_j * x * y < u * v := by
    by_cases hsign : c + w_j * x * y ≤ 0
    · linarith [mul_pos hu_pos hv_pos]
    · push Not at hsign
      have hdiff : (u * v) ^ 2 - (c + w_j * x * y) ^ 2 = c * w_j * (x - y) ^ 2 := by
        calc
          (u * v) ^ 2 - (c + w_j * x * y) ^ 2
              = u ^ 2 * v ^ 2 - (c + w_j * x * y) ^ 2 := by ring
          _ = (c + w_j * x ^ 2) * (c + w_j * y ^ 2) - (c + w_j * x * y) ^ 2 := by
                rw [hu_sq, hv_sq]
          _ = c * w_j * (x - y) ^ 2 := by ring
      have hsq_pos : 0 < c * w_j * (x - y) ^ 2 := by
        have hne : x - y ≠ 0 := sub_ne_zero.mpr hxy
        exact mul_pos (mul_pos hc hw_j) (sq_pos_of_ne_zero hne)
      have hsq_lt : (c + w_j * x * y) ^ 2 < (u * v) ^ 2 := by linarith
      nlinarith [mul_pos hu_pos hv_pos]
  have hsq : c + w_j * (a * x + b * y) ^ 2 < (a * u + b * v) ^ 2 := by
    have hlhs : c + w_j * (a * x + b * y) ^ 2 =
        a ^ 2 * (c + w_j * x ^ 2) + b ^ 2 * (c + w_j * y ^ 2) +
          2 * a * b * (c + w_j * x * y) := by
      have h1 : (a + b) ^ 2 = 1 := by rw [hab]; norm_num
      calc
        c + w_j * (a * x + b * y) ^ 2
            = (a + b) ^ 2 * c + w_j * (a * x + b * y) ^ 2 := by rw [h1, one_mul]
        _ = a ^ 2 * (c + w_j * x ^ 2) + b ^ 2 * (c + w_j * y ^ 2) +
              2 * a * b * (c + w_j * x * y) := by ring
    have hrhs : (a * u + b * v) ^ 2 =
        a ^ 2 * (c + w_j * x ^ 2) + b ^ 2 * (c + w_j * y ^ 2) + 2 * a * b * (u * v) := by
      calc
        (a * u + b * v) ^ 2 = a ^ 2 * u ^ 2 + b ^ 2 * v ^ 2 + 2 * a * b * (u * v) := by ring
        _ = a ^ 2 * (c + w_j * x ^ 2) + b ^ 2 * (c + w_j * y ^ 2) + 2 * a * b * (u * v) := by
              rw [hu_sq, hv_sq]
    rw [hlhs, hrhs]
    have h2ab : 0 < 2 * a * b := by positivity
    nlinarith
  have hrhs_pos : 0 ≤ a * u + b * v := by positivity
  have hsqrt := Real.sqrt_lt_sqrt (by positivity) hsq
  rwa [Real.sqrt_sq hrhs_pos] at hsqrt

/-- `reserveOfOpposing` is strictly increasing on `[0, ∞)` when `lam > 0, c > 0, w_j > 0`. -/
theorem reserveOfOpposing_strictMonoOn {lam c w_j : ℝ}
    (hlam : 0 < lam) (hc : 0 < c) (hw_j : 0 < w_j) :
    StrictMonoOn (fun s_j => reserveOfOpposing lam c w_j s_j) (Set.Ici (0 : ℝ)) := by
  intro x hx y hy hxy
  simp only [Set.mem_Ici] at hx hy
  unfold reserveOfOpposing
  refine mul_lt_mul_of_pos_left ?_ hlam
  refine Real.sqrt_lt_sqrt (by positivity) ?_
  have hsq : x ^ 2 < y ^ 2 := by nlinarith
  nlinarith

/-- `reserveOfOpposing` is strictly convex on `[0, ∞)` when `lam > 0, c > 0, w_j > 0`. -/
theorem reserveOfOpposing_strictConvexOn {lam c w_j : ℝ}
    (hlam : 0 < lam) (hc : 0 < c) (hw_j : 0 < w_j) :
    StrictConvexOn ℝ (Set.Ici (0 : ℝ)) (fun s_j => reserveOfOpposing lam c w_j s_j) := by
  refine ⟨convex_Ici (0 : ℝ), ?_⟩
  intro x _ y _ hxy a b ha hb hab
  simp only [smul_eq_mul, reserveOfOpposing]
  have hlt := sqrt_quad_strict_convex_ineq hc hw_j hxy ha hb hab
  have hmul := mul_lt_mul_of_pos_left hlt hlam
  linarith

/-- The in-the-money opposing-supply region `{s_j ≥ 0 | (q / s_i) * R(s_j) ≥ C}` is convex. -/
theorem convex_itmOpposingRegion {lam c w_j s_i q C : ℝ}
    (hlam : 0 < lam) (hc : 0 < c) (hw_j : 0 < w_j) (hs_i : 0 < s_i) (hq : 0 < q) :
    Convex ℝ (itmOpposingRegion lam c w_j s_i q C) := by
  have hmono : MonotoneOn (fun s_j => reserveOfOpposing lam c w_j s_j) (Set.Ici (0 : ℝ)) :=
    (reserveOfOpposing_strictMonoOn hlam hc hw_j).monotoneOn
  intro x hx y hy a b ha hb hab
  simp only [itmOpposingRegion, Set.mem_ofPred_eq, smul_eq_mul] at hx hy ⊢
  have hz_nonneg : 0 ≤ a * x + b * y := add_nonneg (mul_nonneg ha hx.1) (mul_nonneg hb hy.1)
  refine ⟨hz_nonneg, ?_⟩
  have hm_nonneg : 0 ≤ min x y := le_min hx.1 hy.1
  have hm_le_z : min x y ≤ a * x + b * y := by
    calc
      min x y = a * min x y + b * min x y := by rw [← add_mul, hab, one_mul]
      _ ≤ a * x + b * y := add_le_add (mul_le_mul_of_nonneg_left (min_le_left x y) ha)
            (mul_le_mul_of_nonneg_left (min_le_right x y) hb)
  have hR_le : reserveOfOpposing lam c w_j (min x y) ≤
      reserveOfOpposing lam c w_j (a * x + b * y) :=
    hmono hm_nonneg hz_nonneg hm_le_z
  have hqs : 0 < q / s_i := div_pos hq hs_i
  have hC_le_m : C ≤ (q / s_i) * reserveOfOpposing lam c w_j (min x y) := by
    rcases le_total x y with hxy | hyx
    · rw [min_eq_left hxy]; exact hx.2
    · rw [min_eq_right hyx]; exact hy.2
  exact le_trans hC_le_m (mul_le_mul_of_nonneg_left hR_le hqs.le)

/-- **Opposing-Inflow Strict Convexity & Monotonicity Theorem:**
    For fixed `s_i > 0, lam > 0, w_j > 0, q > 0`, and opposing-excluded aggregate `c > 0`:
    1. `R(s_j) = lam * √(c + w_j * s_j^2)` is strictly convex on `[0, ∞)`.
    2. `R(s_j)` is strictly increasing on `[0, ∞)`.
    3. `juniorPayout ((q / s_i) * R(s_j)) C` is convex on `[0, ∞)`.
    4. `juniorPayout ((q / s_i) * R(s_j)) C` is strictly convex on the in-the-money region
       `{s_j ≥ 0 | (q / s_i) * R(s_j) ≥ C}`.
    5. `juniorPayout ((q / s_i) * R(s_j)) C` is strictly increasing on the in-the-money region. -/
theorem junior_strictly_convex_opposing_inflow {lam c w_j s_i q C : ℝ}
    (hlam : 0 < lam) (hc : 0 < c) (hw_j : 0 < w_j) (hs_i : 0 < s_i) (hq : 0 < q) :
    StrictConvexOn ℝ (Set.Ici (0 : ℝ)) (fun s_j => reserveOfOpposing lam c w_j s_j) ∧
    StrictMonoOn (fun s_j => reserveOfOpposing lam c w_j s_j) (Set.Ici (0 : ℝ)) ∧
    ConvexOn ℝ (Set.Ici (0 : ℝ)) (fun s_j => juniorOfOpposing lam c w_j s_i q C s_j) ∧
    StrictConvexOn ℝ (itmOpposingRegion lam c w_j s_i q C)
      (fun s_j => juniorOfOpposing lam c w_j s_i q C s_j) ∧
    StrictMonoOn (fun s_j => juniorOfOpposing lam c w_j s_i q C s_j)
      (itmOpposingRegion lam c w_j s_i q C) := by
  have hR_sc := reserveOfOpposing_strictConvexOn hlam hc hw_j
  have hR_sm := reserveOfOpposing_strictMonoOn hlam hc hw_j
  have hqs : 0 < q / s_i := div_pos hq hs_i
  have hitm_conv := convex_itmOpposingRegion (C := C) hlam hc hw_j hs_i hq
  refine ⟨hR_sc, hR_sm, ?_, ?_, ?_⟩
  · -- Global convexity of `juniorOfOpposing` on `[0, ∞)`
    refine ⟨convex_Ici (0 : ℝ), ?_⟩
    intro x hx y hy a b ha hb hab
    have hR_le : reserveOfOpposing lam c w_j (a • x + b • y) ≤
        a • reserveOfOpposing lam c w_j x + b • reserveOfOpposing lam c w_j y :=
      hR_sc.convexOn.2 hx hy ha hb hab
    simp only [smul_eq_mul, juniorOfOpposing, juniorPayout] at hR_le ⊢
    have hT_le : (q / s_i) * reserveOfOpposing lam c w_j (a * x + b * y) ≤
        a * ((q / s_i) * reserveOfOpposing lam c w_j x) +
          b * ((q / s_i) * reserveOfOpposing lam c w_j y) := by
      have hmul := mul_le_mul_of_nonneg_left hR_le hqs.le
      linarith
    have hC_split : a * ((q / s_i) * reserveOfOpposing lam c w_j x) +
          b * ((q / s_i) * reserveOfOpposing lam c w_j y) - C =
        a * ((q / s_i) * reserveOfOpposing lam c w_j x - C) +
          b * ((q / s_i) * reserveOfOpposing lam c w_j y - C) := by
      calc
        a * ((q / s_i) * reserveOfOpposing lam c w_j x) +
            b * ((q / s_i) * reserveOfOpposing lam c w_j y) - C
            = a * ((q / s_i) * reserveOfOpposing lam c w_j x) +
                b * ((q / s_i) * reserveOfOpposing lam c w_j y) - (a + b) * C := by
              rw [hab, one_mul]
        _ = a * ((q / s_i) * reserveOfOpposing lam c w_j x - C) +
              b * ((q / s_i) * reserveOfOpposing lam c w_j y - C) := by ring
    refine max_le ?_ ?_
    · exact add_nonneg (mul_nonneg ha (le_max_left 0 _)) (mul_nonneg hb (le_max_left 0 _))
    · calc
        (q / s_i) * reserveOfOpposing lam c w_j (a * x + b * y) - C
            ≤ a * ((q / s_i) * reserveOfOpposing lam c w_j x - C) +
                b * ((q / s_i) * reserveOfOpposing lam c w_j y - C) := by linarith
        _ ≤ a * max 0 ((q / s_i) * reserveOfOpposing lam c w_j x - C) +
              b * max 0 ((q / s_i) * reserveOfOpposing lam c w_j y - C) :=
            add_le_add (mul_le_mul_of_nonneg_left (le_max_right 0 _) ha)
              (mul_le_mul_of_nonneg_left (le_max_right 0 _) hb)
  · -- Strict convexity on the in-the-money region
    refine ⟨hitm_conv, ?_⟩
    intro x hx y hy hxy a b ha hb hab
    have hz : a • x + b • y ∈ itmOpposingRegion lam c w_j s_i q C :=
      hitm_conv hx hy ha.le hb.le hab
    have hR_lt : reserveOfOpposing lam c w_j (a • x + b • y) <
        a • reserveOfOpposing lam c w_j x + b • reserveOfOpposing lam c w_j y :=
      hR_sc.2 hx.1 hy.1 hxy ha hb hab
    simp only [itmOpposingRegion, Set.mem_ofPred_eq, smul_eq_mul] at hx hy hz hR_lt
    simp only [smul_eq_mul, juniorOfOpposing, juniorPayout]
    rw [max_eq_right (by linarith [hz.2]), max_eq_right (by linarith [hx.2]),
      max_eq_right (by linarith [hy.2])]
    have hmul := mul_lt_mul_of_pos_left hR_lt hqs
    have hC_eq : (a + b) * C = C := by rw [hab, one_mul]
    nlinarith
  · -- Strict monotonicity on the in-the-money region
    intro x hx y hy hxy
    simp only [itmOpposingRegion, Set.mem_ofPred_eq] at hx hy
    simp only [juniorOfOpposing, juniorPayout]
    rw [max_eq_right (by linarith [hx.2]), max_eq_right (by linarith [hy.2])]
    have hR_lt : reserveOfOpposing lam c w_j x < reserveOfOpposing lam c w_j y :=
      hR_sm hx.1 hy.1 hxy
    have hmul := mul_lt_mul_of_pos_left hR_lt hqs
    linarith

/-! ## 5. Levered `λ`-Drift Monotonicity & Elasticity -/

/-- **Junior Tranche `λ`-Drift Monotonicity & Levered Elasticity:**
    Fix positive scale factor `k = (q / s_i) * √A > 0` so total redemption is `T(λ) = k * λ`.
    Whenever the junior tranche is in-the-money at `λ_1 > 0` (`0 < C < T_1 = k * λ_1`) and
    `λ_1 < λ_2`:
    1. Junior payout strictly increases: `juniorPayout T_1 C < juniorPayout T_2 C`.
    2. Instantaneous levered elasticity exceeds `1`: `1 < T_1 / (T_1 - C)`.
    3. Exact discrete percentage growth amplification:
       `(J_2 - J_1) / J_1 = (T_1 / (T_1 - C)) * ((λ_2 - λ_1) / λ_1) > (λ_2 - λ_1) / λ_1`. -/
theorem junior_strict_mono_lambda {q s_i normA C lam1 lam2 : ℝ}
    (hq : 0 < q) (hs_i : 0 < s_i) (hnorm : 0 < normA)
    (hC : 0 < C) (hlam1 : 0 < lam1) (hlam_lt : lam1 < lam2)
    (hitm : C < (q / s_i) * (lam1 * normA)) :
    let T1 := (q / s_i) * (lam1 * normA)
    let T2 := (q / s_i) * (lam2 * normA)
    let J1 := juniorPayout T1 C
    let J2 := juniorPayout T2 C
    J1 < J2 ∧
    1 < T1 / (T1 - C) ∧
    (J2 - J1) / J1 = (T1 / (T1 - C)) * ((lam2 - lam1) / lam1) ∧
    (lam2 - lam1) / lam1 < (J2 - J1) / J1 := by
  intro T1 T2 J1 J2
  have hk_pos : 0 < (q / s_i) * normA := mul_pos (div_pos hq hs_i) hnorm
  have hT1_lt_T2 : T1 < T2 := by
    have : (q / s_i) * (lam1 * normA) = ((q / s_i) * normA) * lam1 := by ring
    have : (q / s_i) * (lam2 * normA) = ((q / s_i) * normA) * lam2 := by ring
    nlinarith
  have hJ1_eq : J1 = T1 - C := max_eq_right (by linarith)
  have hJ2_eq : J2 = T2 - C := max_eq_right (by linarith)
  have hJ1_pos : 0 < T1 - C := by linarith
  have helast : 1 < T1 / (T1 - C) := by
    rw [one_lt_div hJ1_pos]
    linarith
  have hgain_eq : (J2 - J1) / J1 = (T1 / (T1 - C)) * ((lam2 - lam1) / lam1) := by
    rw [hJ1_eq, hJ2_eq]
    have hlam1_ne : lam1 ≠ 0 := hlam1.ne'
    have hJ1_ne : T1 - C ≠ 0 := hJ1_pos.ne'
    have hdiff : T2 - C - (T1 - C) = T1 * ((lam2 - lam1) / lam1) := by
      dsimp only [T1, T2]
      field_simp [hlam1_ne, hs_i.ne']
      ring
    rw [hdiff]
    ring
  have hdrift_pos : 0 < (lam2 - lam1) / lam1 := div_pos (by linarith) hlam1
  have hamp : (lam2 - lam1) / lam1 < (J2 - J1) / J1 := by
    rw [hgain_eq]
    nlinarith
  exact ⟨by rw [hJ1_eq, hJ2_eq]; linarith, helast, hgain_eq, hamp⟩

/-! ## 6. Integer (`Nat`) Dust-Safe Pro-Rata Tranche Vault Conservation -/

/-- Exact `Nat` senior tranche pool: `min totalRedeemed seniorCap`. -/
def natSeniorPool (totalRedeemed seniorCap : ℕ) : ℕ :=
  min totalRedeemed seniorCap

/-- Exact `Nat` junior tranche pool: `totalRedeemed - natSeniorPool totalRedeemed seniorCap`. -/
def natJuniorPool (totalRedeemed seniorCap : ℕ) : ℕ :=
  totalRedeemed - natSeniorPool totalRedeemed seniorCap

/-- Floor-rounded pro-rata claim via `KashCore.mulDiv`: `⌊balance * pool / totalUnits⌋`. -/
def natProRataClaim (balance pool totalUnits : ℕ) : ℕ :=
  KashCore.mulDiv balance pool totalUnits

/-- Exact `Nat` pool split conservation: `natSeniorPool T C + natJuniorPool T C = T`. -/
theorem nat_pool_conservation (totalRedeemed seniorCap : ℕ) :
    natSeniorPool totalRedeemed seniorCap + natJuniorPool totalRedeemed seniorCap = totalRedeemed := by
  unfold natJuniorPool natSeniorPool
  omega

/-- Floor-rounded pro-rata claims over any finite set of holders whose balances sum to `U > 0`
    never exceed the backing pool (dust always stays safely in the vault). -/
theorem nat_proRata_sum_le_pool {ι : Type*} (holders : Finset ι) (bal : ι → ℕ)
    {pool U : ℕ} (hU : 0 < U) (hsum : ∑ k ∈ holders, bal k = U) :
    ∑ k ∈ holders, natProRataClaim (bal k) pool U ≤ pool := by
  refine Nat.le_of_mul_le_mul_right ?_ hU
  calc
    (∑ k ∈ holders, natProRataClaim (bal k) pool U) * U
        = ∑ k ∈ holders, (natProRataClaim (bal k) pool U * U) := Finset.sum_mul ..
    _ ≤ ∑ k ∈ holders, (bal k * pool) := by
        refine Finset.sum_le_sum (fun k _ => ?_)
        unfold natProRataClaim KashCore.mulDiv
        exact Nat.div_mul_le_self (bal k * pool) U
    _ = (∑ k ∈ holders, bal k) * pool := (Finset.sum_mul ..).symm
    _ = U * pool := by rw [hsum]
    _ = pool * U := Nat.mul_comm U pool

/-- **Exact `Nat` Dust-Safe Pro-Rata Tranche Vault Solvency:**
    Given `totalRedeemed : ℕ`, `seniorCap : ℕ`, `U > 0`, finite senior holder balances
    summing to `U`, and finite junior holder balances summing to `U`:
    1. `∑ seniorClaims ≤ seniorPool`
    2. `∑ juniorClaims ≤ juniorPool`
    3. `seniorPool + juniorPool = totalRedeemed`
    4. `∑ seniorClaims + ∑ juniorClaims ≤ totalRedeemed` (zero insolvency under floor rounding). -/
theorem nat_tranche_waterfall_solvency {α β : Type*}
    (totalRedeemed seniorCap U : ℕ) (hU : 0 < U)
    (senHolders : Finset α) (senBal : α → ℕ) (hSenSum : ∑ a ∈ senHolders, senBal a = U)
    (junHolders : Finset β) (junBal : β → ℕ) (hJunSum : ∑ b ∈ junHolders, junBal b = U) :
    let seniorPool := natSeniorPool totalRedeemed seniorCap
    let juniorPool := natJuniorPool totalRedeemed seniorCap
    let sumSen := ∑ a ∈ senHolders, natProRataClaim (senBal a) seniorPool U
    let sumJun := ∑ b ∈ junHolders, natProRataClaim (junBal b) juniorPool U
    sumSen ≤ seniorPool ∧
    sumJun ≤ juniorPool ∧
    seniorPool + juniorPool = totalRedeemed ∧
    sumSen + sumJun ≤ totalRedeemed := by
  intro seniorPool juniorPool sumSen sumJun
  have h1 : sumSen ≤ seniorPool := nat_proRata_sum_le_pool senHolders senBal hU hSenSum
  have h2 : sumJun ≤ juniorPool := nat_proRata_sum_le_pool junHolders junBal hU hJunSum
  have h3 : seniorPool + juniorPool = totalRedeemed := nat_pool_conservation totalRedeemed seniorCap
  exact ⟨h1, h2, h3, by omega⟩

/-! ## 7. Concrete Non-Vacuous Witnesses -/

/-- Concrete 2-outcome uniform genesis market (`R = 100`, `s = (100, 100)`, `w = (1/2, 1/2)`). -/
noncomputable def witnessMarket : RealMarket 2 :=
  { w := fun _ => (1 / 2 : ℝ)
    s := fun _ => (100 : ℝ)
    R := 100
    sellFeeRate := 1 / 200 }

theorem witnessMarket_valid : witnessMarket.Valid := by
  refine ⟨by norm_num, ?_, ?_, ?_, by norm_num [witnessMarket], by norm_num [witnessMarket],
    by norm_num [witnessMarket]⟩
  · intro i; dsimp [witnessMarket]; norm_num
  · simp [witnessMarket]
  · intro i; dsimp [witnessMarket]; norm_num

/-- Non-vacuous real witness: single-winner (`T = 50, C = 30 -> senior = 30, junior = 20`),
    cancelled snapshot (`T = 25, C = 30 -> senior = 25, junior = 0`), non-empty in-the-money
    opposing-inflow strict convexity (`junior_strictly_convex_opposing_inflow`), and
    `λ`-drift strict monotonicity + levered elasticity `50 / 20 = 5 / 2 > 1`
    (`junior_strict_mono_lambda`). -/
theorem witness_real_tranche_solvency_and_elasticity :
    let m := witnessMarket
    let q : Fin 2 → ℝ := ![50, 0]
    let T_win := settlementTotalRedeemed m q (.singleWinner 0)
    let T_can := settlementTotalRedeemed m q .cancelled
    m.Valid ∧
    T_win = 50 ∧
    seniorPayout T_win 30 = 30 ∧
    juniorPayout T_win 30 = 20 ∧
    seniorPayout T_win 30 + juniorPayout T_win 30 = T_win ∧
    T_can = 25 ∧
    seniorPayout T_can 30 = 25 ∧
    juniorPayout T_can 30 = 0 ∧
    (100 : ℝ) ∈ itmOpposingRegion 1 5000 (1 / 2) 100 50 30 ∧
    StrictConvexOn ℝ (itmOpposingRegion 1 5000 (1 / 2) 100 50 30)
      (fun s_j => juniorPayout ((50 / 100) * reserveOfOpposing 1 5000 (1 / 2) s_j) 30) ∧
    juniorPayout (50 / 100 * (1 * 100)) 30 < juniorPayout (50 / 100 * (11 / 10 * 100)) 30 ∧
    T_win / (T_win - 30) = 5 / 2 ∧
    1 < T_win / (T_win - 30) := by
  intro m q T_win T_can
  have hval : m.Valid := witnessMarket_valid
  have hTwin : T_win = 50 := by
    dsimp only [T_win, settlementTotalRedeemed, RealMarket.resolvedPayout,
      RealMarket.winningPayoutPerShare, m, q, witnessMarket]
    norm_num
  have hTcan : T_can = 25 := by
    dsimp only [T_can, settlementTotalRedeemed, RealMarket.cancelledRefund,
      RealMarket.marginalPrice, RealMarket.A, aggregateR, m, q, witnessMarket]
    simp [Fin.sum_univ_two]
    norm_num
  have hitm : (100 : ℝ) ∈ itmOpposingRegion 1 5000 (1 / 2) 100 50 30 := by
    unfold itmOpposingRegion reserveOfOpposing
    refine ⟨by norm_num, ?_⟩
    have hsqrt : Real.sqrt (5000 + 1 / 2 * (100 : ℝ) ^ 2) = 100 := by
      have : (5000 : ℝ) + 1 / 2 * (100 : ℝ) ^ 2 = 100 ^ 2 := by norm_num
      rw [this, Real.sqrt_sq (by norm_num)]
    rw [hsqrt]; norm_num
  have hconv := (junior_strictly_convex_opposing_inflow
    (lam := 1) (c := 5000) (w_j := 1 / 2) (s_i := 100) (q := 50) (C := 30)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)).2.2.2.1
  have hlam := (junior_strict_mono_lambda (q := 50) (s_i := 100) (normA := 100) (C := 30)
    (lam1 := 1) (lam2 := 11 / 10) (by norm_num) (by norm_num) (by norm_num) (by norm_num)
    (by norm_num) (by norm_num) (by norm_num)).1
  refine ⟨hval, hTwin, ?_, ?_, ?_, hTcan, ?_, ?_, hitm, hconv, hlam, ?_, ?_⟩
  · rw [hTwin]; norm_num [seniorPayout]
  · rw [hTwin]; norm_num [juniorPayout]
  · exact (tranche_zero_liquidation_solvency hval (fun i => by fin_cases i <;> norm_num [q])
      (by norm_num) (.singleWinner 0)).2.2.2.2
  · rw [hTcan]; norm_num [seniorPayout]
  · rw [hTcan]; norm_num [juniorPayout]
  · rw [hTwin]; norm_num
  · rw [hTwin]; norm_num

/-- Non-vacuous `Nat` dust-safe witness: `totalRedeemed = 100`, `seniorCap = 60`,
    3 equal holders (`U = 3`) in each tranche yield `seniorClaims = 60 ≤ 60`,
    `juniorClaims = 39 ≤ 40` (1 unit of floor dust safely retained), and `99 ≤ 100`. -/
theorem witness_nat_tranche_dust_safe :
    let holders : Finset (Fin 3) := Finset.univ
    let bal : Fin 3 → ℕ := fun _ => 1
    let senPool := natSeniorPool 100 60
    let junPool := natJuniorPool 100 60
    let sumSen := ∑ a ∈ holders, natProRataClaim (bal a) senPool 3
    let sumJun := ∑ b ∈ holders, natProRataClaim (bal b) junPool 3
    senPool = 60 ∧ junPool = 40 ∧
    sumSen = 60 ∧ sumJun = 39 ∧
    sumSen ≤ senPool ∧ sumJun ≤ junPool ∧ sumSen + sumJun ≤ 100 := by
  intro holders bal senPool junPool sumSen sumJun
  have hsum : ∑ a ∈ holders, bal a = 3 := by decide
  have hsol := nat_tranche_waterfall_solvency 100 60 3 (by decide)
    holders bal hsum holders bal hsum
  have h1 : senPool = 60 := by decide
  have h2 : junPool = 40 := by decide
  have h3 : sumSen = 60 := by decide
  have h4 : sumJun = 39 := by decide
  exact ⟨h1, h2, h3, h4, hsol.1, hsol.2.1, hsol.2.2.2⟩

end KashLongtail.Tranches

