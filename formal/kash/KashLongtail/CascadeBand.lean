import Mathlib.Tactic
import KashCore.Defs

/-!
# Kash Outer No-Arb Band & `toro-kSH` Cascade Feasible Fee Band

Connects Kash's primary Pythagorean L2 AMM round-trip spread directly with the
`cascades-lean` tax-choke and consolidated net-P&L theorems (without adding an
external Lake dependency).

## Isomorphism to `cascades-lean`

Every secondary-market quantity below matches `cascades-lean` theorem-for-theorem:
* `triTax w kr f = (w : ℝ) * ((kr : ℝ) + 1) * f` matches `c_tri` in
  `Cascades.tax_choke_threshold` (`Cascades/FullDynamics.lean`).
* `supTax kr f taum = ((kr : ℝ) + 1) * f + taum` matches `c_sup` in
  `Cascades.tax_choke_threshold` (`Cascades/FullDynamics.lean`).
* `breakEvenShock f phi alpha beta n` matches `Cascades.breakEvenShock`
  (`Cascades/NetLedger.lean`).
* `cascadeBreakEven f phi n` instantiates `Cascades.breakEvenShock` at the
  4-stage complete-graph cascade parameters `α = 4`, `β = 5 (n + 1)^2 - 4`
  (`Cascades/NetLedger.lean`).
* `singleShockNetPnL D f phi alpha beta n S Q` matches `Cascades.singleShockNetPnL`
  (`Cascades/NetLedger.lean`) with `S = totalShock u` and `Q = totalQuadShock u`.
* `grossBurn D f alpha n S` matches gross burn revenue `B(α)` in
  `Cascades/NetLedger.lean`.

## Main Results

1. `kash_outer_band_exact_values` and `kash_roundTrip_lt_linear`: exact live
   Kash round-trip spread (`49601 / 2000000`) vs linear outer no-arb band
   (`250 / 10000 = 1 / 40`) at `f_p = 1/100`, `f_s = 1/200`.
2. `tax_choke_threshold_bridge`: exact bridge of `Cascades.tax_choke_threshold`.
3. `singleShockNetPnL_pos_iff_bridge`: exact bridge of `Cascades.singleShockNetPnL_pos_iff`.
4. `toro_ksh_feasible_fee_band`: exact open wrapper transfer-fee interval
   `feasibleFeeLowerBound < f < feasibleFeeUpperBound` where simultaneously:
   (a) secondary triangle cost lies strictly inside Kash's outer no-arb band,
   (b) `f` lies strictly below the `tax_choke_threshold` so strictly positive
       triangle clearing profit exists, and
   (c) 4-stage complete-graph `toro-kSH` pools earn strictly positive gross burn
       and strictly positive consolidated net P&L against LVR.
5. `toro_ksh_band_nonempty_witness`, `toro_ksh_choke_counterwitness`, and
   `toro_ksh_band_breach_counterwitness`: concrete calibration witness at live
   Kash parameters (`f = 25 bps` inside `(5 bps, 75 bps)`) and sharp counter-witnesses.
-/

namespace KashLongtail.CascadeBand

open KashCore

/-! ## 1. Kash Primary AMM Round-Trip Spread & Linear Outer No-Arb Band -/

/-- Exact multiplicative round-trip friction on Kash's primary AMM for protocol fee
`f_p` (charged on both entry and exit) and AMM sell fee `f_s` (retained in reserve):
`1 - (1 - f_p)^2 * (1 - f_s)`. -/
def kashRoundTripSpread (f_p f_s : ℝ) : ℝ :=
  1 - (1 - f_p) ^ 2 * (1 - f_s)

/-- First-order linear outer no-arbitrage band on Kash's primary AMM: `2 * f_p + f_s`. -/
def kashLinearOuterBand (f_p f_s : ℝ) : ℝ :=
  2 * f_p + f_s

/-- Exact difference identity `kashLinearOuterBand - kashRoundTripSpread`. -/
theorem kash_outer_band_gap_eq (f_p f_s : ℝ) :
    kashLinearOuterBand f_p f_s - kashRoundTripSpread f_p f_s =
      f_p ^ 2 * (1 - f_s) + 2 * f_p * f_s := by
  unfold kashLinearOuterBand kashRoundTripSpread
  ring

/-- Exact values at live Kash protocol parameters (`f_p = 100 bps = 1/100`,
`f_s = 50 bps = 1/200`): linear outer band is `250 / 10000 = 1 / 40` and exact
round-trip spread is `49601 / 2000000`. -/
theorem kash_outer_band_exact_values :
    kashLinearOuterBand (1 / 100) (1 / 200) = 250 / 10000 ∧
    kashLinearOuterBand (1 / 100) (1 / 200) = 1 / 40 ∧
    kashRoundTripSpread (1 / 100) (1 / 200) = 49601 / 2000000 ∧
    kashLinearOuterBand ((PROTOCOL_FEE_BPS : ℝ) / (BPS : ℝ))
      ((SELL_FEE_BPS : ℝ) / (BPS : ℝ)) = 250 / 10000 ∧
    kashRoundTripSpread ((PROTOCOL_FEE_BPS : ℝ) / (BPS : ℝ))
      ((SELL_FEE_BPS : ℝ) / (BPS : ℝ)) = 49601 / 2000000 := by
  unfold kashLinearOuterBand kashRoundTripSpread PROTOCOL_FEE_BPS SELL_FEE_BPS BPS
  norm_num

/-- For any positive protocol fee `f_p > 0` and sell fee `f_s ∈ [0, 1]`, the exact
multiplicative round-trip spread is strictly smaller than the linear outer band. -/
theorem kash_roundTrip_lt_linear {f_p f_s : ℝ}
    (hf_p : 0 < f_p) (hf_s0 : 0 ≤ f_s) (hf_s1 : f_s ≤ 1) :
    kashRoundTripSpread f_p f_s < kashLinearOuterBand f_p f_s := by
  have hgap := kash_outer_band_gap_eq f_p f_s
  have hpos : 0 < f_p ^ 2 * (1 - f_s) + 2 * f_p * f_s := by
    by_cases hs : f_s = 1
    · subst hs
      nlinarith
    · have hs_lt : f_s < 1 := lt_of_le_of_ne hf_s1 hs
      have h1 : 0 < f_p ^ 2 * (1 - f_s) := mul_pos (sq_pos_of_pos hf_p) (sub_pos.mpr hs_lt)
      have h2 : 0 ≤ 2 * f_p * f_s := by positivity
      linarith
  linarith

/-! ## 2. `cascades-lean` Isomorphic Definitions & Bridge Theorems -/

/-- Per-unit non-exempt triangle tax `c_tri = w * (k_r + 1) * f`.
Exact isomorphic counterpart of `c_tri` in `Cascades.tax_choke_threshold`
(`Cascades/FullDynamics.lean`). -/
def triTax (w kr : ℕ) (f : ℝ) : ℝ :=
  (w : ℝ) * ((kr : ℝ) + 1) * f

/-- Per-unit non-exempt support-restoration tax `c_sup = (k_r + 1) * f + τ_m`.
Exact isomorphic counterpart of `c_sup` in `Cascades.tax_choke_threshold`
(`Cascades/FullDynamics.lean`). -/
def supTax (kr : ℕ) (f taum : ℝ) : ℝ :=
  ((kr : ℝ) + 1) * f + taum

/-- Total per-unit secondary-market triangle execution cost combining wrapper transfer
taxes and three pool-swap fee legs (`3 * φ`). -/
def secondaryTriCost (w kr : ℕ) (f phi : ℝ) : ℝ :=
  triTax w kr f + 3 * phi

/-- Consolidated single-shock LVR break-even shock threshold
`2 * (α * n / (n + 1) * f + β / (n + 1)^2 * φ)`.
Exact isomorphic counterpart of `Cascades.breakEvenShock` (`Cascades/NetLedger.lean`). -/
noncomputable def breakEvenShock (f phi alpha beta : ℝ) (n : ℕ) : ℝ :=
  2 * (alpha * (n : ℝ) / ((n : ℝ) + 1) * f + beta / ((n : ℝ) + 1) ^ 2 * phi)

/-- 4-stage complete-graph cascade break-even shock threshold (`α = 4`,
`β = 5 * (n + 1)^2 - 4`), matching `Cascades/NetLedger.lean`. -/
noncomputable def cascadeBreakEven (f phi : ℝ) (n : ℕ) : ℝ :=
  breakEvenShock f phi 4 (5 * ((n : ℝ) + 1) ^ 2 - 4) n

/-- Consolidated single-shock net P&L (gross burn + LP swap fees minus total LVR).
Exact isomorphic counterpart of `Cascades.singleShockNetPnL` (`Cascades/NetLedger.lean`)
with `S = totalShock u` and `Q = totalQuadShock u`. -/
noncomputable def singleShockNetPnL (D f phi alpha beta : ℝ) (n : ℕ) (S Q : ℝ) : ℝ :=
  (alpha * f * (n : ℝ) * ((n : ℝ) + 1) + phi * beta) * D * S -
    (D / 2) * ((n : ℝ) + 1) ^ 2 * Q

/-- Single-shock gross wrapper burn revenue `B(α) = α * f * n * (n + 1) * D * S`,
matching `Cascades/NetLedger.lean`. -/
def grossBurn (D f alpha : ℝ) (n : ℕ) (S : ℝ) : ℝ :=
  alpha * f * (n : ℝ) * ((n : ℝ) + 1) * D * S

/-- **Bridge of `Cascades.tax_choke_threshold` (`Cascades/FullDynamics.lean`):**
1. Strictly positive quadratic triangle clearing profit exists iff `triTax w kr f < r`.
2. External support restoration is strictly profitable iff `3 * supTax kr f taum < r`. -/
theorem tax_choke_threshold_bridge {D r : ℝ} (hD : 0 < D) (w kr : ℕ) (f taum : ℝ) :
    ((∃ q > 0, (r - triTax w kr f) * q - 3 * q ^ 2 / (2 * D) > 0) ↔ triTax w kr f < r) ∧
    (0 < r / 3 - supTax kr f taum ↔ 3 * supTax kr f taum < r) := by
  constructor
  · constructor
    · rintro ⟨q, hq, hprof⟩
      have hsq : 0 < 3 * q ^ 2 / (2 * D) := by positivity
      have hmul : 0 < (r - triTax w kr f) * q := by linarith
      have hpos : 0 < r - triTax w kr f := (mul_pos_iff_of_pos_right hq).mp hmul
      linarith
    · intro hr
      refine ⟨D * (r - triTax w kr f) / 3, by positivity, ?_⟩
      have hval :
          (r - triTax w kr f) * (D * (r - triTax w kr f) / 3) -
            3 * (D * (r - triTax w kr f) / 3) ^ 2 / (2 * D) =
          D * (r - triTax w kr f) ^ 2 / 6 := by
        field_simp [hD.ne']
        ring
      rw [hval]
      have hsub : 0 < r - triTax w kr f := by linarith
      positivity
  · constructor <;> intro h <;> linarith

/-- **Bridge of `Cascades.singleShockNetPnL_pos_iff` (`Cascades/NetLedger.lean`):**
For `D > 0` and `S > 0`, consolidated single-shock net P&L is strictly positive
iff the effective shock size `Q / S` lies strictly below `breakEvenShock`. -/
theorem singleShockNetPnL_pos_iff_bridge {n : ℕ} {D f phi alpha beta S Q : ℝ}
    (hD : 0 < D) (hS : 0 < S) :
    0 < singleShockNetPnL D f phi alpha beta n S Q ↔
      Q / S < breakEvenShock f phi alpha beta n := by
  unfold singleShockNetPnL breakEvenShock
  have hm : (0 : ℝ) < (n : ℝ) + 1 := by positivity
  rw [div_lt_iff₀ hS]
  have hfac :
      (alpha * f * (n : ℝ) * ((n : ℝ) + 1) + phi * beta) * D * S -
        D / 2 * ((n : ℝ) + 1) ^ 2 * Q =
      (D / 2 * ((n : ℝ) + 1) ^ 2) *
        (2 * (alpha * (n : ℝ) / ((n : ℝ) + 1) * f +
          beta / ((n : ℝ) + 1) ^ 2 * phi) * S - Q) := by
    field_simp [hm.ne']
  rw [hfac]
  have hpos : 0 < D / 2 * ((n : ℝ) + 1) ^ 2 := by positivity
  constructor
  · intro h
    have hsub :
        0 < 2 * (alpha * (n : ℝ) / ((n : ℝ) + 1) * f +
          beta / ((n : ℝ) + 1) ^ 2 * phi) * S - Q :=
      (mul_pos_iff_of_pos_left hpos).mp h
    linarith
  · intro h
    exact mul_pos hpos (by linarith)

/-- Specialized single-shock LVR break-even equivalence for the 4-stage complete-graph
cascade (`α = 4`, `β = 5 * (n + 1)^2 - 4`), expressed directly via `cascadeBreakEven`. -/
theorem cascade_netPnL_pos_iff {n : ℕ} {D f phi S Q : ℝ} (hD : 0 < D) (hS : 0 < S) :
    0 < singleShockNetPnL D f phi 4 (5 * ((n : ℝ) + 1) ^ 2 - 4) n S Q ↔
      Q / S < cascadeBreakEven f phi n :=
  singleShockNetPnL_pos_iff_bridge hD hS

/-! ## 3. Exact Open Feasible Transfer-Fee Band for `toro-kSH` -/

/-- Exact lower wrapper transfer-fee bound ensuring BOTH strictly positive 4-stage
gross burn (`f > 0`) and strictly positive consolidated net P&L against LVR
(`Q / S < cascadeBreakEven f phi n`). -/
noncomputable def feasibleFeeLowerBound (phi : ℝ) (n : ℕ) (S Q : ℝ) : ℝ :=
  max 0 (((n : ℝ) + 1) / (8 * (n : ℝ)) *
    (Q / S - 2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi))

/-- Exact upper wrapper transfer-fee bound ensuring ALL THREE upper constraints simultaneously:
1. Secondary triangle cost lies strictly inside Kash's outer no-arb band (`secondaryTriCost < B_kash`),
2. Secondary triangle cost stays strictly below the residual shock (`secondaryTriCost < r`, implying
   `triTax < r` when `0 ≤ phi` and positive triangle clearing profit via `Cascades.tax_choke_threshold.1`),
3. External support restoration stays strictly unchoked (`3 * supTax kr f taum < r`, equivalently
   `0 < r / 3 - supTax kr f taum` via `Cascades.tax_choke_threshold.2`). -/
noncomputable def feasibleFeeUpperBound (w kr : ℕ) (phi taum B_kash r : ℝ) : ℝ :=
  min ((min B_kash r - 3 * phi) / ((w : ℝ) * ((kr : ℝ) + 1)))
    ((r - 3 * taum) / (3 * ((kr : ℝ) + 1)))

/-- **Exact Open Feasible Transfer-Fee Band for `toro-kSH`:**
For `w > 0`, `n > 0`, `D > 0`, `S > 0`, and `0 ≤ phi`, a wrapper transfer fee `f` satisfies all
four joint economic requirements simultaneously:
  (a) Secondary triangle cost lies strictly inside Kash's outer no-arb band AND below shock `r`
      (`secondaryTriCost w kr f phi < B_kash ∧ secondaryTriCost w kr f phi < r`),
  (b) Both `Cascades.tax_choke_threshold` hurdles are strictly unchoked:
      triangle clearing (`triTax w kr f < r` / `∃ q > 0`, positive triangle profit) AND
      support restoration (`3 * supTax kr f taum < r` / `0 < r / 3 - supTax kr f taum`), AND
  (c) 4-stage complete-graph `toro-kSH` pools achieve strictly positive gross burn
      and strictly positive consolidated net P&L against LVR on effective shock `Q / S`
**if and only if** `f` lies strictly in the open interval
`(feasibleFeeLowerBound phi n S Q, feasibleFeeUpperBound w kr phi taum B_kash r)`. -/
theorem toro_ksh_feasible_fee_band
    {w kr n : ℕ} (hw : 0 < w) (hn : 0 < n)
    {D f phi taum B_kash r S Q : ℝ} (hD : 0 < D) (hS : 0 < S) (hphi : 0 ≤ phi) :
    (secondaryTriCost w kr f phi < B_kash ∧
      secondaryTriCost w kr f phi < r ∧
      triTax w kr f < r ∧
      (∃ q > 0, (r - triTax w kr f) * q - 3 * q ^ 2 / (2 * D) > 0) ∧
      3 * supTax kr f taum < r ∧
      0 < r / 3 - supTax kr f taum ∧
      0 < grossBurn D f 4 n S ∧
      0 < singleShockNetPnL D f phi 4 (5 * ((n : ℝ) + 1) ^ 2 - 4) n S Q) ↔
    (feasibleFeeLowerBound phi n S Q < f ∧ f < feasibleFeeUpperBound w kr phi taum B_kash r) := by
  have hw_pos : (0 : ℝ) < (w : ℝ) := by exact_mod_cast hw
  have hkr_pos : (0 : ℝ) < (kr : ℝ) + 1 := by positivity
  have hwk_pos : (0 : ℝ) < (w : ℝ) * ((kr : ℝ) + 1) := mul_pos hw_pos hkr_pos
  have h3k_pos : (0 : ℝ) < 3 * ((kr : ℝ) + 1) := by positivity
  have hn_pos : (0 : ℝ) < (n : ℝ) := by exact_mod_cast hn
  have hn1_pos : (0 : ℝ) < (n : ℝ) + 1 := by positivity
  have hchoke := tax_choke_threshold_bridge (r := r) hD w kr f taum
  have hpnl := singleShockNetPnL_pos_iff_bridge (n := n) (D := D) (f := f) (phi := phi)
    (alpha := 4) (beta := 5 * ((n : ℝ) + 1) ^ 2 - 4) (S := S) (Q := Q) hD hS
  -- (a) secondaryTriCost < min B_kash r ↔ f < (min B_kash r - 3 * phi) / (w * (kr + 1))
  have ha :
      (secondaryTriCost w kr f phi < B_kash ∧ secondaryTriCost w kr f phi < r) ↔
        f < (min B_kash r - 3 * phi) / ((w : ℝ) * ((kr : ℝ) + 1)) := by
    rw [← lt_min_iff]
    unfold secondaryTriCost triTax
    rw [lt_div_iff₀ hwk_pos]
    constructor <;> intro h <;> linarith
  -- (b2) 3 * supTax kr f taum < r ↔ f < (r - 3 * taum) / (3 * (kr + 1))
  have hb2 :
      3 * supTax kr f taum < r ↔ f < (r - 3 * taum) / (3 * ((kr : ℝ) + 1)) := by
    unfold supTax
    rw [lt_div_iff₀ h3k_pos]
    constructor <;> intro h <;> linarith
  -- (c1) 0 < grossBurn D f 4 n S ↔ 0 < f
  have hc1 : 0 < grossBurn D f 4 n S ↔ 0 < f := by
    unfold grossBurn
    have hcoeff : 0 < 4 * (n : ℝ) * ((n : ℝ) + 1) * D * S := by positivity
    have hrew : 4 * f * (n : ℝ) * ((n : ℝ) + 1) * D * S =
        f * (4 * (n : ℝ) * ((n : ℝ) + 1) * D * S) := by ring
    rw [hrew, mul_pos_iff_of_pos_right hcoeff]
  -- (c2) Q / S < cascadeBreakEven f phi n ↔ lower_lvr < f
  have hc2 :
      Q / S < breakEvenShock f phi 4 (5 * ((n : ℝ) + 1) ^ 2 - 4) n ↔
        ((n : ℝ) + 1) / (8 * (n : ℝ)) *
          (Q / S - 2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi) < f := by
    unfold breakEvenShock
    have h8n_pos : (0 : ℝ) < 8 * (n : ℝ) := by positivity
    have hslope_pos : (0 : ℝ) < 8 * (n : ℝ) / ((n : ℝ) + 1) := div_pos h8n_pos hn1_pos
    have hrew :
        2 * (4 * (n : ℝ) / ((n : ℝ) + 1) * f +
          (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi) =
        (8 * (n : ℝ) / ((n : ℝ) + 1)) * f +
          2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi := by
      ring
    rw [hrew]
    constructor
    · intro h
      have hdiff :
          Q / S - 2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi <
            (8 * (n : ℝ) / ((n : ℝ) + 1)) * f := by linarith
      have hinv : (0 : ℝ) < ((n : ℝ) + 1) / (8 * (n : ℝ)) := div_pos hn1_pos h8n_pos
      have hmul := mul_lt_mul_of_pos_left hdiff hinv
      have hcancel :
          ((n : ℝ) + 1) / (8 * (n : ℝ)) * ((8 * (n : ℝ) / ((n : ℝ) + 1)) * f) = f := by
        field_simp [hn_pos.ne', hn1_pos.ne']
      rwa [hcancel] at hmul
    · intro h
      have hmul := mul_lt_mul_of_pos_left h hslope_pos
      have hcancel :
          (8 * (n : ℝ) / ((n : ℝ) + 1)) *
            (((n : ℝ) + 1) / (8 * (n : ℝ)) *
              (Q / S - 2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi)) =
          Q / S - 2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi := by
        field_simp [hn_pos.ne', hn1_pos.ne']
      rw [hcancel] at hmul
      linarith
  -- Assemble equivalence
  unfold feasibleFeeLowerBound feasibleFeeUpperBound
  rw [max_lt_iff, lt_min_iff]
  constructor
  · rintro ⟨h_a1, h_a2, _, _, h_sup, _, h_c1, h_c2⟩
    exact ⟨⟨hc1.mp h_c1, hc2.mp (hpnl.mp h_c2)⟩, ⟨ha.mp ⟨h_a1, h_a2⟩, hb2.mp h_sup⟩⟩
  · rintro ⟨⟨h_f0, h_flvr⟩, ⟨h_a, h_sup⟩⟩
    rcases ha.mpr h_a with ⟨h_a1, h_a2⟩
    have htri : triTax w kr f < r := by
      unfold secondaryTriCost at h_a2; linarith
    have hsup : 3 * supTax kr f taum < r := hb2.mpr h_sup
    exact ⟨h_a1, h_a2, htri, hchoke.1.mpr htri, hsup, hchoke.2.mpr hsup,
      hc1.mpr h_f0, hpnl.mpr (hc2.mpr h_flvr)⟩

/-- Exact necessary and sufficient condition for the existence of a feasible
`toro-kSH` wrapper transfer fee `f` satisfying BOTH choke hurdles (`triTax`, `3 * supTax`),
Kash's outer no-arb band, and positive consolidated 4-stage cascade net burn. -/
theorem toro_ksh_feasible_fee_band_nonempty_iff
    {w kr n : ℕ} (hw : 0 < w) (hn : 0 < n)
    {D phi taum B_kash r S Q : ℝ} (hD : 0 < D) (hS : 0 < S) (hphi : 0 ≤ phi) :
    (∃ f : ℝ,
      secondaryTriCost w kr f phi < B_kash ∧
      secondaryTriCost w kr f phi < r ∧
      triTax w kr f < r ∧
      (∃ q > 0, (r - triTax w kr f) * q - 3 * q ^ 2 / (2 * D) > 0) ∧
      3 * supTax kr f taum < r ∧
      0 < r / 3 - supTax kr f taum ∧
      0 < grossBurn D f 4 n S ∧
      0 < singleShockNetPnL D f phi 4 (5 * ((n : ℝ) + 1) ^ 2 - 4) n S Q) ↔
    feasibleFeeLowerBound phi n S Q < feasibleFeeUpperBound w kr phi taum B_kash r := by
  constructor
  · rintro ⟨f, hf⟩
    have hband := (toro_ksh_feasible_fee_band hw hn hD hS hphi).mp hf
    exact lt_trans hband.1 hband.2
  · intro hlt
    rcases exists_between hlt with ⟨f, hfl, hfu⟩
    exact ⟨f, (toro_ksh_feasible_fee_band hw hn hD hS hphi).mpr ⟨hfl, hfu⟩⟩

/-! ## 4. Concrete Calibration Witnesses & Counter-Witnesses at Live Kash Parameters -/

/-- Counter-witness 1: at `f = 100 bps` with `w = 2, kr = 0, r = 150 bps, D = 1000`,
the triangle clearing leg is choked (`triTax = 200 bps > 150 bps = r`), so NO
positive clearing trade `q > 0` yields positive profit, even though secondary triangle
cost (`230 bps`) still lies strictly inside Kash's `250 bps` band. -/
theorem toro_ksh_choke_counterwitness :
    triTax 2 0 (100 / 10000) = 200 / 10000 ∧
    ¬ (triTax 2 0 (100 / 10000) < 150 / 10000) ∧
    ¬ (∃ q > 0,
        (150 / 10000 - triTax 2 0 (100 / 10000)) * q - 3 * q ^ 2 / (2 * 1000) > 0) ∧
    secondaryTriCost 2 0 (100 / 10000) (10 / 10000) < 250 / 10000 := by
  have htri : triTax 2 0 (100 / 10000) = 200 / 10000 := by
    unfold triTax
    norm_num
  have hnotlt : ¬ (triTax 2 0 (100 / 10000) < 150 / 10000) := by
    rw [htri]
    norm_num
  have hnochoke :
      ¬ (∃ q > 0,
        (150 / 10000 - triTax 2 0 (100 / 10000)) * q - 3 * q ^ 2 / (2 * 1000) > 0) := by
    intro hex
    have hD : (0 : ℝ) < 1000 := by norm_num
    exact hnotlt ((tax_choke_threshold_bridge hD 2 0 (100 / 10000) 0).1.mp hex)
  have hsec : secondaryTriCost 2 0 (100 / 10000) (10 / 10000) < 250 / 10000 := by
    unfold secondaryTriCost triTax
    norm_num
  exact ⟨htri, hnotlt, hnochoke, hsec⟩

/-- Counter-witness 2: at `f = 120 bps`, `phi = 20 bps`, `w = 2`, `kr = 0`,
secondary triangle cost reaches `300 bps`, breaching Kash's `250 bps` outer
no-arbitrage band (`secondaryTriCost = 300 / 10000 > 250 / 10000`). -/
theorem toro_ksh_band_breach_counterwitness :
    secondaryTriCost 2 0 (120 / 10000) (20 / 10000) = 300 / 10000 ∧
    250 / 10000 < secondaryTriCost 2 0 (120 / 10000) (20 / 10000) ∧
    ¬ (secondaryTriCost 2 0 (120 / 10000) (20 / 10000) < 250 / 10000) := by
  unfold secondaryTriCost triTax
  norm_num

/-- Counter-witness 3 (Support-Restoration Choke & Non-Exempt `tau_m` Necessity):
At `w = 2, kr = 0, r = 150 bps`:
1. `f = 60 bps, taum = 0` clears `triTax = 120 < 150`, YET chokes support restoration
   (`3 * supTax = 180 > 150`), demonstrating why `3 * supTax < r` (`f < 50 bps`) is strictly binding.
2. `f = 25 bps` with non-exempt mint/redemption tax `taum = 50 bps` chokes support restoration
   (`3 * supTax = 225 > 150`), proving exempt wrap/unwrap (`taum = 0`) is required for `toro-kSH`. -/
theorem toro_ksh_support_choke_counterwitness :
    triTax 2 0 (60 / 10000) < 150 / 10000 ∧
    ¬ (3 * supTax 0 (60 / 10000) 0 < 150 / 10000) ∧
    ¬ (0 < (150 / 10000 : ℝ) / 3 - supTax 0 (60 / 10000) 0) ∧
    ¬ (3 * supTax 0 (25 / 10000) (50 / 10000) < 150 / 10000) := by
  unfold triTax supTax
  norm_num

/-- **Verified Live Calibration Witness & Counter-Witness Suite:**
At Kash live parameters (`B_kash = 250 / 10000`, `f = 25 / 10000`, `phi = 10 / 10000`, `taum = 0`,
`w = 2`, `kr = 0`, `n = 1`, `r = 150 / 10000`, `S = 1`, `Q = 100 / 10000`, `D = 1000`):
1. The exact open feasible fee band (honoring BOTH triangle and support-restoration choke hurdles)
   is `(5 / 10000, 50 / 10000)` (`(5 bps, 50 bps)`).
2. `f = 25 / 10000` satisfies all joint conditions strictly (staying strictly below `r = 150 bps`,
   strictly inside both `250 bps` linear and `248.005 bps` multiplicative Kash outer bands,
   with unchoked triangle AND support restoration, positive burn, and positive net P&L).
3. Counter-witnesses verify triangle choke (`f = 100 bps`), support choke (`f = 60 bps, taum = 0`),
   and Kash 250 bps outer-band breach (`f = 120 bps, phi = 20 bps`). -/
theorem toro_ksh_band_nonempty_witness :
    let B_kash : ℝ := 250 / 10000
    let f : ℝ := 25 / 10000
    let phi : ℝ := 10 / 10000
    let taum : ℝ := 0
    let r : ℝ := 150 / 10000
    let S : ℝ := 1
    let Q : ℝ := 100 / 10000
    let D : ℝ := 1000
    feasibleFeeLowerBound phi 1 S Q = 5 / 10000 ∧
    feasibleFeeUpperBound 2 0 phi taum B_kash r = 50 / 10000 ∧
    secondaryTriCost 2 0 f phi < B_kash ∧
    secondaryTriCost 2 0 f phi < kashRoundTripSpread (1 / 100) (1 / 200) ∧
    secondaryTriCost 2 0 f phi < r ∧
    triTax 2 0 f < r ∧
    (∃ q > 0, (r - triTax 2 0 f) * q - 3 * q ^ 2 / (2 * D) > 0) ∧
    3 * supTax 0 f taum < r ∧
    0 < r / 3 - supTax 0 f taum ∧
    0 < grossBurn D f 4 1 S ∧
    0 < singleShockNetPnL D f phi 4 (5 * ((1 : ℕ) + 1 : ℝ) ^ 2 - 4) 1 S Q ∧
    ¬ (∃ q > 0,
        (r - triTax 2 0 (100 / 10000)) * q - 3 * q ^ 2 / (2 * D) > 0) ∧
    ¬ (3 * supTax 0 (60 / 10000) 0 < r) ∧
    ¬ (secondaryTriCost 2 0 (120 / 10000) (20 / 10000) < B_kash) := by
  dsimp only
  have hlow : feasibleFeeLowerBound (10 / 10000) 1 1 (100 / 10000) = 5 / 10000 := by
    unfold feasibleFeeLowerBound
    norm_num
  have hhigh :
      feasibleFeeUpperBound 2 0 (10 / 10000) 0 (250 / 10000) (150 / 10000) = 50 / 10000 := by
    unfold feasibleFeeUpperBound
    norm_num
  have hD : (0 : ℝ) < 1000 := by norm_num
  have hS : (0 : ℝ) < 1 := by norm_num
  have hphi : (0 : ℝ) ≤ 10 / 10000 := by norm_num
  have hmain :=
    (toro_ksh_feasible_fee_band (w := 2) (kr := 0) (n := 1) (by omega) (by omega)
      (D := 1000) (f := 25 / 10000) (phi := 10 / 10000) (taum := 0) (B_kash := 250 / 10000)
      (r := 150 / 10000) (S := 1) (Q := 100 / 10000) hD hS hphi).mpr
      (by rw [hlow, hhigh]; constructor <;> norm_num)
  have hrt :
      secondaryTriCost 2 0 (25 / 10000) (10 / 10000) <
        kashRoundTripSpread (1 / 100) (1 / 200) := by
    unfold secondaryTriCost triTax kashRoundTripSpread
    norm_num
  have hcw1 := toro_ksh_choke_counterwitness
  have hcw2 := toro_ksh_band_breach_counterwitness
  have hcw3 := toro_ksh_support_choke_counterwitness
  exact ⟨hlow, hhigh, hmain.1, hrt, hmain.2.1, hmain.2.2.1, hmain.2.2.2.1,
    hmain.2.2.2.2.1, hmain.2.2.2.2.2.1, hmain.2.2.2.2.2.2.1, hmain.2.2.2.2.2.2.2,
    hcw1.2.2.1, hcw3.2.1, hcw2.2.2⟩

end KashLongtail.CascadeBand

