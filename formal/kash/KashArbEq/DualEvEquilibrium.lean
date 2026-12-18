import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import KashCore.Defs
import KashLongtail.CascadeBand

/-!
# Dual-+EV Arbitrage Incentive Equilibrium & Sovereign-Share POL Optimization

Machine-checked Lean 4.36.0 proofs characterizing the exact Dual-+EV equilibrium across
Kash's primary Pythagorean L2 AMM and `toro-kSH` secondary cascade fee surfaces, bridging
`KashCore.Defs`, `KashLongtail.CascadeBand`, and `cascades-lean`
(`FullDynamics.lean`, `NetLedger.lean`, `CompoundingAndLimits.lean`).

## Main Results

1. **Capped-Edge + Cascade Dual-+EV Equilibrium (`arber_tri_profit_pos_iff`,
   `cappedEdgeNetPnL_pos_iff`, `capped_edge_dual_ev_delta_iff`,
   `capped_edge_cascade_dual_ev_fee_band`):**
   - Exact necessary and sufficient characterization of strictly positive arber net profit
     after secondary triangle tax `c_tri = w * (k_r + 1) * f`, three pool swap fees `3 * phi`,
     quadratic slippage `3 * q^2 / (2 * D)`, capped-edge tip `delta_edge`, and fixed tx/Jito
     cost `G > 0`.
   - Exact necessary and sufficient characterization of strictly positive consolidated
     Protocol/LP/Burn net PnL after LVR and capped-edge tip subsidy.
   - Joint Dual-+EV necessary and sufficient conditions in BOTH `delta_edge` and `f`,
     respecting BOTH `cascades-lean` choke hurdles (`c_tri < r` and `3 * c_sup < r`) AND
     Kash's exact `248.005 bps` (`49601 / 2000000`) multiplicative outer no-arb band.
   - Capped-edge shield theorem (`capped_edge_shield_dual_ev`): capping toxic extraction per
     unit at `E_cap` strictly reduces LVR while preserving positive arber profit whenever
     `secondaryTriCost + sqrt(6 * G / D) < min r E_cap`.
   - Concrete live Kash / `toro-kSH` witnesses (`witness_capped_edge_dual_ev_live`,
     `witness_bait_unlocks_dead_arb`, `witness_capped_edge_counterwitnesses`).

2. **Sovereign-Share POL Optimization Bridge (`sovereign_share_effectiveDepth_bridge`,
   `sovereign_share_max_at_half_bridge`, `sovereign_tenth_vs_half_bridge`,
   `pol_optimal_allocation_dual_ev`, `pol_oversaturation_strict_penalty`):**
   - Exact bridge of `Cascades.sovereign_share_effectiveDepth`,
     `Cascades.sovereign_share_max_at_half`, and `Cascades.sovereign_tenth_vs_half`.
   - Proves that `s = 1 / 2` uniquely and simultaneously maximizes arber executable trade size
     `q*(s) = s * (1 - s) * W * m`, arber net profit, and total protocol burn `B(s)`, while
     pushing `s > 1 / 2` strictly degrades ALL FOUR metrics (size, arber profit, total burn,
     and yield retention `1 - s`), and `s = 1 / 10` retains exact `90%` yield efficiency.
   - Concrete witness (`witness_sovereign_pol_allocation`).
-/

namespace KashArbEq.DualEvEquilibrium

open KashCore KashLongtail.CascadeBand

/-! ## 1. Capped-Edge + Cascade Dual-+EV Model & Exact Equivalences -/

/-- Exact Kash live multiplicative outer no-arb band (`49601 / 2000000 = 248.005 bps`)
at live protocol fee `PROTOCOL_FEE_BPS = 100` (`1%`) and sell fee `SELL_FEE_BPS = 50` (`0.5%`). -/
noncomputable def kashLiveOuterBand : ℝ :=
  kashRoundTripSpread ((PROTOCOL_FEE_BPS : ℝ) / (BPS : ℝ)) ((SELL_FEE_BPS : ℝ) / (BPS : ℝ))

/-- Exact rational evaluation of `kashLiveOuterBand = 49601 / 2000000` (`248.005 bps`). -/
theorem kashLiveOuterBand_eq :
    kashLiveOuterBand = 49601 / 2000000 := by
  unfold kashLiveOuterBand
  exact kash_outer_band_exact_values.2.2.2.2

/-- Arber net profit on a 3-leg secondary triangle with shock `r`, per-unit execution cost
`c_sec = secondaryTriCost w kr f phi`, capped-edge tip `delta_edge`, local depth `D`,
fixed tx/Jito execution cost `G`, and trade size `q`:
`(r + delta_edge - c_sec) * q - 3 * q^2 / (2 * D) - G`. -/
noncomputable def arberTriNetProfit (D r c_sec delta_edge G q : ℝ) : ℝ :=
  (r + delta_edge - c_sec) * q - 3 * q ^ 2 / (2 * D) - G

/-- Optimal arber trade size on the 3-leg triangle:
`q* = D * (r + delta_edge - c_sec) / 3`. -/
noncomputable def arberTriOptSize (D r c_sec delta_edge : ℝ) : ℝ :=
  D * (r + delta_edge - c_sec) / 3

/-- Maximum achievable arber net profit on the 3-leg triangle (attained uniquely at `q*`):
`D * (r + delta_edge - c_sec)^2 / 6 - G`. -/
noncomputable def arberTriMaxProfit (D r c_sec delta_edge G : ℝ) : ℝ :=
  D * (r + delta_edge - c_sec) ^ 2 / 6 - G

/-- Fixed-cost spread hurdle imposed by tx/Jito cost `G` on a 3-leg triangle of depth `D`:
`sqrt(6 * G / D)`. -/
noncomputable def triGasSpreadHurdle (D G : ℝ) : ℝ :=
  Real.sqrt (6 * G / D)

/-- Completed-square decomposition of `arberTriNetProfit` around `arberTriOptSize`. -/
theorem arberTriNetProfit_eq_max_sub_sq {D : ℝ} (hD : 0 < D) (r c_sec delta_edge G q : ℝ) :
    arberTriNetProfit D r c_sec delta_edge G q =
      arberTriMaxProfit D r c_sec delta_edge G -
        3 * (q - arberTriOptSize D r c_sec delta_edge) ^ 2 / (2 * D) := by
  unfold arberTriNetProfit arberTriMaxProfit arberTriOptSize
  field_simp [hD.ne']
  ring

/-- `arberTriOptSize` is the unique global maximizer of `arberTriNetProfit` for `D > 0`. -/
theorem arberTriNetProfit_le_max {D : ℝ} (hD : 0 < D) (r c_sec delta_edge G q : ℝ) :
    arberTriNetProfit D r c_sec delta_edge G q ≤ arberTriMaxProfit D r c_sec delta_edge G ∧
    (arberTriNetProfit D r c_sec delta_edge G q = arberTriMaxProfit D r c_sec delta_edge G ↔
      q = arberTriOptSize D r c_sec delta_edge) := by
  rw [arberTriNetProfit_eq_max_sub_sq hD]
  have hnn : 0 ≤ 3 * (q - arberTriOptSize D r c_sec delta_edge) ^ 2 / (2 * D) := by positivity
  constructor
  · linarith
  · constructor
    · intro h
      have hz : 3 * (q - arberTriOptSize D r c_sec delta_edge) ^ 2 / (2 * D) = 0 := by linarith
      have hnum : 3 * (q - arberTriOptSize D r c_sec delta_edge) ^ 2 = 0 := by
        have h2D : (2 * D) ≠ 0 := by positivity
        exact (div_eq_zero_iff.mp hz).resolve_right h2D
      have hsq : (q - arberTriOptSize D r c_sec delta_edge) ^ 2 = 0 := by linarith
      linarith [sq_eq_zero_iff.mp hsq]
    · intro h
      rw [h]
      ring

/-- Exact necessary and sufficient condition for strictly positive arber net profit after
secondary triangle tax, pool fees, quadratic slippage, capped-edge tip, and fixed Jito/tx
cost `G > 0`:
`(∃ q > 0, arberTriNetProfit D r c_sec delta_edge G q > 0) ↔ c_sec + sqrt(6 * G / D) < r + delta_edge`. -/
theorem arber_tri_profit_pos_iff {D G : ℝ} (hD : 0 < D) (hG : 0 < G)
    (r c_sec delta_edge : ℝ) :
    (∃ q > 0, 0 < arberTriNetProfit D r c_sec delta_edge G q) ↔
      c_sec + triGasSpreadHurdle D G < r + delta_edge := by
  set m := r + delta_edge - c_sec
  have h6G : 0 < 6 * G / D := by positivity
  have hhurdle_pos : 0 < triGasSpreadHurdle D G := Real.sqrt_pos.mpr h6G
  have hhurdle_sq : (triGasSpreadHurdle D G) ^ 2 = 6 * G / D := Real.sq_sqrt h6G.le
  constructor
  · rintro ⟨q, hq, hprof⟩
    have hm_pos : 0 < m := by
      unfold arberTriNetProfit at hprof
      have hsq : 0 < 3 * q ^ 2 / (2 * D) := by positivity
      have hmul : 0 < m * q := by dsimp [m]; linarith
      exact (mul_pos_iff_of_pos_right hq).mp hmul
    have hmax : 0 < arberTriMaxProfit D r c_sec delta_edge G :=
      lt_of_lt_of_le hprof (arberTriNetProfit_le_max hD r c_sec delta_edge G q).1
    unfold arberTriMaxProfit at hmax
    have hsq_gt : (triGasSpreadHurdle D G) ^ 2 < m ^ 2 := by
      rw [hhurdle_sq, div_lt_iff₀ hD]
      have : 6 * G < D * m ^ 2 := by dsimp [m]; linarith
      linarith
    have hm_gt : triGasSpreadHurdle D G < m := by nlinarith
    dsimp [m] at hm_gt
    linarith
  · intro hlt
    have hm_gt : triGasSpreadHurdle D G < m := by dsimp [m]; linarith
    have hm_pos : 0 < m := lt_trans hhurdle_pos hm_gt
    refine ⟨arberTriOptSize D r c_sec delta_edge, ?_, ?_⟩
    · unfold arberTriOptSize
      change 0 < D * m / 3
      positivity
    · rw [(arberTriNetProfit_le_max hD r c_sec delta_edge G _).2.mpr rfl]
      unfold arberTriMaxProfit
      have hsq_lt : (triGasSpreadHurdle D G) ^ 2 < m ^ 2 := by nlinarith
      rw [hhurdle_sq, div_lt_iff₀ hD] at hsq_lt
      change 0 < D * m ^ 2 / 6 - G
      linarith

/-- Consolidated single-shock Protocol/LP/Burn net PnL after paying capped-edge tip
`delta_edge` per unit of cross-family shock volume `(n + 1)^2 * D * S`. -/
noncomputable def cappedEdgeNetPnL (D f phi delta_edge alpha beta : ℝ) (n : ℕ) (S Q : ℝ) : ℝ :=
  singleShockNetPnL D f phi alpha beta n S Q - delta_edge * ((n : ℝ) + 1) ^ 2 * D * S

/-- Effective break-even shock threshold after deducting capped-edge tip `delta_edge`:
`breakEvenShock f phi alpha beta n - 2 * delta_edge`. -/
noncomputable def cappedEdgeBreakEven (f phi delta_edge alpha beta : ℝ) (n : ℕ) : ℝ :=
  breakEvenShock f phi alpha beta n - 2 * delta_edge

/-- Exact necessary and sufficient condition for strictly positive consolidated Protocol/LP/Burn
net PnL under capped-edge tip `delta_edge`:
`0 < cappedEdgeNetPnL D f phi delta_edge alpha beta n S Q ↔ Q / S < breakEvenShock - 2 * delta_edge`. -/
theorem cappedEdgeNetPnL_pos_iff {n : ℕ} {D f phi delta_edge alpha beta S Q : ℝ}
    (hD : 0 < D) (hS : 0 < S) :
    0 < cappedEdgeNetPnL D f phi delta_edge alpha beta n S Q ↔
      Q / S < cappedEdgeBreakEven f phi delta_edge alpha beta n := by
  unfold cappedEdgeNetPnL singleShockNetPnL cappedEdgeBreakEven breakEvenShock
  have hm : (0 : ℝ) < (n : ℝ) + 1 := by positivity
  rw [div_lt_iff₀ hS]
  have hfac :
      (alpha * f * (n : ℝ) * ((n : ℝ) + 1) + phi * beta) * D * S -
          D / 2 * ((n : ℝ) + 1) ^ 2 * Q - delta_edge * ((n : ℝ) + 1) ^ 2 * D * S =
        (D / 2 * ((n : ℝ) + 1) ^ 2) *
          ((2 * (alpha * (n : ℝ) / ((n : ℝ) + 1) * f +
            beta / ((n : ℝ) + 1) ^ 2 * phi) - 2 * delta_edge) * S - Q) := by
    field_simp [hm.ne']
    ring
  rw [hfac]
  have hpos : 0 < D / 2 * ((n : ℝ) + 1) ^ 2 := by positivity
  constructor
  · intro h
    have hsub := (mul_pos_iff_of_pos_left hpos).mp h
    linarith
  · intro h
    exact mul_pos hpos (by linarith)

/-- Exact lower bound on capped-edge tip `delta_edge > 0` needed for strictly positive
arber net profit above secondary costs and fixed Jito/tx cost `G`. -/
noncomputable def dualEvDeltaLower (w kr : ℕ) (D f phi r G : ℝ) : ℝ :=
  max 0 (secondaryTriCost w kr f phi + triGasSpreadHurdle D G - r)

/-- Exact upper bound on capped-edge tip `delta_edge` preserving strictly positive
consolidated 4-stage cascade Protocol/LP/Burn net PnL. -/
noncomputable def dualEvDeltaUpper (f phi : ℝ) (n : ℕ) (S Q : ℝ) : ℝ :=
  (cascadeBreakEven f phi n - Q / S) / 2

/-- **Capped-Edge + Cascade Dual-+EV Theorem (Exact Characterization in `delta_edge`):**
Given `r > 0`, `f > 0`, `phi > 0`, `G > 0`, `D > 0`, `S > 0`, `w > 0`, `n > 0`, `taum ≥ 0`:
BOTH strictly positive Arber Net Profit (`∃ q > 0, arberTriNetProfit > 0`) AND strictly positive
Consolidated Protocol/LP/Burn Net PnL (`0 < cappedEdgeNetPnL` at 4-stage cascade parameters)
with `0 < delta_edge`, while respecting BOTH `cascades-lean` choke hurdles (`triTax < r` and
`3 * supTax < r`) AND Kash's exact `248.005 bps` multiplicative outer band (`kashLiveOuterBand`),
hold **if and only if**:
1. The fee surface itself satisfies the structural cascade constraints (`secondaryTriCost < kashLiveOuterBand`,
   `triTax < r`, `3 * supTax < r`), AND
2. `delta_edge` lies strictly in `(dualEvDeltaLower w kr D f phi r G, dualEvDeltaUpper f phi n S Q)`. -/
theorem capped_edge_dual_ev_delta_iff
    {w kr n : ℕ} (hw : 0 < w) (hn : 0 < n)
    {D r f phi delta_edge G taum S Q : ℝ}
    (hD : 0 < D) (hr : 0 < r) (hf : 0 < f) (hphi : 0 < phi)
    (hG : 0 < G) (hS : 0 < S) :
    (0 < delta_edge ∧
      (∃ q > 0, 0 < arberTriNetProfit D r (secondaryTriCost w kr f phi) delta_edge G q) ∧
      0 < cappedEdgeNetPnL D f phi delta_edge 4 (5 * ((n : ℝ) + 1) ^ 2 - 4) n S Q ∧
      0 < grossBurn D f 4 n S ∧
      triTax w kr f < r ∧
      3 * supTax kr f taum < r ∧
      secondaryTriCost w kr f phi < kashLiveOuterBand) ↔
    (triTax w kr f < r ∧
      3 * supTax kr f taum < r ∧
      secondaryTriCost w kr f phi < kashLiveOuterBand ∧
      dualEvDeltaLower w kr D f phi r G < delta_edge ∧
      delta_edge < dualEvDeltaUpper f phi n S Q) := by
  have hburn : 0 < grossBurn D f 4 n S := by
    unfold grossBurn
    have hn_pos : (0 : ℝ) < (n : ℝ) := by exact_mod_cast hn
    positivity
  have harb := arber_tri_profit_pos_iff hD hG r (secondaryTriCost w kr f phi) delta_edge
  have hpnl := cappedEdgeNetPnL_pos_iff (n := n) (D := D) (f := f) (phi := phi)
    (delta_edge := delta_edge) (alpha := 4) (beta := 5 * ((n : ℝ) + 1) ^ 2 - 4)
    (S := S) (Q := Q) hD hS
  have _hw := hw
  have _hr := hr
  have _hphi := hphi
  unfold dualEvDeltaLower dualEvDeltaUpper cappedEdgeBreakEven cascadeBreakEven at *
  rw [max_lt_iff]
  constructor
  · rintro ⟨hd0, h_arb, h_pnl, _, h_tri, h_sup, h_band⟩
    have h1 := harb.mp h_arb
    have h2 := hpnl.mp h_pnl
    exact ⟨h_tri, h_sup, h_band, ⟨hd0, by linarith⟩, by linarith⟩
  · rintro ⟨h_tri, h_sup, h_band, ⟨hd0, hd_low⟩, hd_high⟩
    refine ⟨hd0, harb.mpr (by linarith), hpnl.mpr (by linarith), hburn, h_tri, h_sup, h_band⟩

/-- Exact lower wrapper transfer-fee bound under capped-edge tip `delta_edge`:
ensures `f > 0` (positive burn) and `0 < cappedEdgeNetPnL` at 4-stage cascade parameters. -/
noncomputable def dualEvFeeLower (phi delta_edge : ℝ) (n : ℕ) (S Q : ℝ) : ℝ :=
  max 0 (((n : ℝ) + 1) / (8 * (n : ℝ)) *
    (Q / S + 2 * delta_edge - 2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi))

/-- Exact upper wrapper transfer-fee bound under capped-edge tip `delta_edge`, fixed tx/Jito
cost `G`, and outer band `B_kash`: enforces ALL FOUR upper hurdles simultaneously:
1. `secondaryTriCost < B_kash` (Kash outer band),
2. `triTax < r` (`cascades-lean` triangle choke hurdle),
3. `3 * supTax < r` (`cascades-lean` support-restoration choke hurdle),
4. `secondaryTriCost + sqrt(6 * G / D) < r + delta_edge` (strictly positive arber profit above gas). -/
noncomputable def dualEvFeeUpper (w kr : ℕ) (D phi taum B_kash r delta_edge G : ℝ) : ℝ :=
  min
    (min ((B_kash - 3 * phi) / ((w : ℝ) * ((kr : ℝ) + 1)))
      (r / ((w : ℝ) * ((kr : ℝ) + 1))))
    (min ((r - 3 * taum) / (3 * ((kr : ℝ) + 1)))
      ((r + delta_edge - 3 * phi - triGasSpreadHurdle D G) / ((w : ℝ) * ((kr : ℝ) + 1))))

/-- **Capped-Edge + Cascade Dual-+EV Theorem (Exact Necessary & Sufficient Fee Band):**
For `w > 0`, `n > 0`, `D > 0`, `G > 0`, `S > 0`, `0 < phi`, `0 < delta_edge`:
ALL SIX Dual-+EV + Cascade + Kash-band requirements hold simultaneously **if and only if**
the wrapper transfer burn rate `f` lies strictly inside the open interval
`(dualEvFeeLower phi delta_edge n S Q, dualEvFeeUpper w kr D phi taum B_kash r delta_edge G)`. -/
theorem capped_edge_cascade_dual_ev_fee_band
    {w kr n : ℕ} (hw : 0 < w) (hn : 0 < n)
    {D f phi taum B_kash r delta_edge G S Q : ℝ}
    (hD : 0 < D) (hG : 0 < G) (hS : 0 < S) :
    (0 < f ∧
      (∃ q > 0, 0 < arberTriNetProfit D r (secondaryTriCost w kr f phi) delta_edge G q) ∧
      0 < cappedEdgeNetPnL D f phi delta_edge 4 (5 * ((n : ℝ) + 1) ^ 2 - 4) n S Q ∧
      0 < grossBurn D f 4 n S ∧
      triTax w kr f < r ∧
      3 * supTax kr f taum < r ∧
      secondaryTriCost w kr f phi < B_kash) ↔
    (dualEvFeeLower phi delta_edge n S Q < f ∧
      f < dualEvFeeUpper w kr D phi taum B_kash r delta_edge G) := by
  have hw_pos : (0 : ℝ) < (w : ℝ) := by exact_mod_cast hw
  have hkr_pos : (0 : ℝ) < (kr : ℝ) + 1 := by positivity
  have hwk_pos : (0 : ℝ) < (w : ℝ) * ((kr : ℝ) + 1) := mul_pos hw_pos hkr_pos
  have h3k_pos : (0 : ℝ) < 3 * ((kr : ℝ) + 1) := by positivity
  have hn_pos : (0 : ℝ) < (n : ℝ) := by exact_mod_cast hn
  have hn1_pos : (0 : ℝ) < (n : ℝ) + 1 := by positivity
  have harb := arber_tri_profit_pos_iff hD hG r (secondaryTriCost w kr f phi) delta_edge
  have hpnl := cappedEdgeNetPnL_pos_iff (n := n) (D := D) (f := f) (phi := phi)
    (delta_edge := delta_edge) (alpha := 4) (beta := 5 * ((n : ℝ) + 1) ^ 2 - 4)
    (S := S) (Q := Q) hD hS
  have hburn_iff : 0 < grossBurn D f 4 n S ↔ 0 < f := by
    unfold grossBurn
    have hcoeff : 0 < 4 * (n : ℝ) * ((n : ℝ) + 1) * D * S := by positivity
    have hrew : 4 * f * (n : ℝ) * ((n : ℝ) + 1) * D * S =
        f * (4 * (n : ℝ) * ((n : ℝ) + 1) * D * S) := by ring
    rw [hrew, mul_pos_iff_of_pos_right hcoeff]
  have h_band : secondaryTriCost w kr f phi < B_kash ↔
      f < (B_kash - 3 * phi) / ((w : ℝ) * ((kr : ℝ) + 1)) := by
    unfold secondaryTriCost triTax
    rw [lt_div_iff₀ hwk_pos]
    constructor <;> intro h <;> linarith
  have h_tri : triTax w kr f < r ↔ f < r / ((w : ℝ) * ((kr : ℝ) + 1)) := by
    unfold triTax
    rw [lt_div_iff₀ hwk_pos]
    constructor <;> intro h <;> linarith
  have h_sup : 3 * supTax kr f taum < r ↔ f < (r - 3 * taum) / (3 * ((kr : ℝ) + 1)) := by
    unfold supTax
    rw [lt_div_iff₀ h3k_pos]
    constructor <;> intro h <;> linarith
  have h_arb_f : secondaryTriCost w kr f phi + triGasSpreadHurdle D G < r + delta_edge ↔
      f < (r + delta_edge - 3 * phi - triGasSpreadHurdle D G) / ((w : ℝ) * ((kr : ℝ) + 1)) := by
    unfold secondaryTriCost triTax
    rw [lt_div_iff₀ hwk_pos]
    constructor <;> intro h <;> linarith
  have h_pnl_f : Q / S < cappedEdgeBreakEven f phi delta_edge 4 (5 * ((n : ℝ) + 1) ^ 2 - 4) n ↔
      ((n : ℝ) + 1) / (8 * (n : ℝ)) *
        (Q / S + 2 * delta_edge - 2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi) < f := by
    unfold cappedEdgeBreakEven breakEvenShock
    have h8n_pos : (0 : ℝ) < 8 * (n : ℝ) := by positivity
    have hslope_pos : (0 : ℝ) < 8 * (n : ℝ) / ((n : ℝ) + 1) := div_pos h8n_pos hn1_pos
    have hrew :
        2 * (4 * (n : ℝ) / ((n : ℝ) + 1) * f +
          (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi) - 2 * delta_edge =
        (8 * (n : ℝ) / ((n : ℝ) + 1)) * f +
          2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi - 2 * delta_edge := by
      ring
    rw [hrew]
    constructor
    · intro h
      have hdiff :
          Q / S + 2 * delta_edge - 2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi <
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
              (Q / S + 2 * delta_edge -
                2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi)) =
          Q / S + 2 * delta_edge -
            2 * (5 * ((n : ℝ) + 1) ^ 2 - 4) / ((n : ℝ) + 1) ^ 2 * phi := by
        field_simp [hn_pos.ne', hn1_pos.ne']
      rw [hcancel] at hmul
      linarith
  unfold dualEvFeeLower dualEvFeeUpper
  rw [max_lt_iff, lt_min_iff, lt_min_iff, lt_min_iff]
  constructor
  · rintro ⟨hf0, h_arb, h_pnl, _, htri, hsup, hband⟩
    exact ⟨⟨hf0, h_pnl_f.mp (hpnl.mp h_pnl)⟩,
      ⟨⟨h_band.mp hband, h_tri.mp htri⟩, ⟨h_sup.mp hsup, h_arb_f.mp (harb.mp h_arb)⟩⟩⟩
  · rintro ⟨⟨hf0, hpnl_low⟩, ⟨⟨hband, htri⟩, ⟨hsup, harb_up⟩⟩⟩
    exact ⟨hf0, harb.mpr (h_arb_f.mpr harb_up), hpnl.mpr (h_pnl_f.mpr hpnl_low),
      hburn_iff.mpr hf0, h_tri.mpr htri, h_sup.mpr hsup, h_band.mpr hband⟩

/-- **Capped-Edge Shield Dual-+EV Theorem (`stacc-ladder` Extraction Cap):**
When a protocol caps toxic per-unit extraction at `E_cap > 0` (`r_eff = min r E_cap` on an
arbitrage with shock `r > 0`), the arber still earns strictly positive net profit above
`c_sec` and fixed cost `G > 0` iff `c_sec + sqrt(6 * G / D) < min r E_cap`, AND whenever
`E_cap < r` the cap strictly reduces toxic per-trade extraction `D * r_eff^2 / 6 < D * r^2 / 6`. -/
theorem capped_edge_shield_dual_ev {D G r c_sec E_cap : ℝ}
    (hD : 0 < D) (hG : 0 < G) (hE : 0 < E_cap) :
    ((∃ q > 0, 0 < arberTriNetProfit D (min r E_cap) c_sec 0 G q) ↔
      c_sec + triGasSpreadHurdle D G < min r E_cap) ∧
    (E_cap < r → D * E_cap ^ 2 / 6 < D * r ^ 2 / 6) := by
  constructor
  · have h := arber_tri_profit_pos_iff hD hG (min r E_cap) c_sec 0
    simpa only [add_zero] using h
  · intro hlt
    have hsq : E_cap ^ 2 < r ^ 2 := by nlinarith
    have hmul : D * E_cap ^ 2 < D * r ^ 2 := mul_lt_mul_of_pos_left hsq hD
    linarith

/-! ## 2. Concrete Live Kash / `toro-kSH` Dual-+EV Witnesses -/

/-- **Live Kash / `toro-kSH` Non-Empty Dual-+EV Witness:**
Instantiates BOTH `capped_edge_dual_ev_delta_iff` AND `capped_edge_cascade_dual_ev_fee_band`
at concrete live Kash + `toro-kSH` parameters:
* Outer band `kashLiveOuterBand = 49601 / 2000000` (`248.005 bps`)
* `w = 2`, `kr = 0`, `n = 1`, `taum = 0` (exempt wrap/unwrap)
* `f = 25 bps`, `phi = 10 bps`, `delta_edge = 10 bps`, `r = 150 bps`
* `D = 60000`, `G = 1 / 25` (`$0.04` Jito/tx cost -> exact `triGasSpreadHurdle = 20 bps`)
* `S = 1`, `Q = 100 / 10000` (`Q / S = 100 bps`).
Verifies exact feasible windows (`delta_edge ∈ (0, 40 bps)`, `f ∈ (10 bps, 50 bps)`),
strictly positive arber profit (`+$0.60 > 0` at `q* = 160`), strictly positive consolidated
Protocol/LP/Burn net PnL (`+$720 > 0`), and strict adherence to Kash's `248.005 bps` band
and both `cascades-lean` choke hurdles. -/
theorem witness_capped_edge_dual_ev_live :
    let D : ℝ := 60000
    let r : ℝ := 150 / 10000
    let f : ℝ := 25 / 10000
    let phi : ℝ := 10 / 10000
    let delta_edge : ℝ := 10 / 10000
    let G : ℝ := 1 / 25
    let taum : ℝ := 0
    let S : ℝ := 1
    let Q : ℝ := 100 / 10000
    triGasSpreadHurdle D G = 20 / 10000 ∧
    dualEvDeltaLower 2 0 D f phi r G = 0 ∧
    dualEvDeltaUpper f phi 1 S Q = 40 / 10000 ∧
    dualEvFeeLower phi delta_edge 1 S Q = 10 / 10000 ∧
    dualEvFeeUpper 2 0 D phi taum kashLiveOuterBand r delta_edge G = 50 / 10000 ∧
    arberTriOptSize D r (secondaryTriCost 2 0 f phi) delta_edge = 160 ∧
    arberTriNetProfit D r (secondaryTriCost 2 0 f phi) delta_edge G 160 = 3 / 5 ∧
    cappedEdgeNetPnL D f phi delta_edge 4 (5 * ((1 : ℕ) + 1 : ℝ) ^ 2 - 4) 1 S Q = 720 ∧
    (0 < delta_edge ∧
      (∃ q > 0, 0 < arberTriNetProfit D r (secondaryTriCost 2 0 f phi) delta_edge G q) ∧
      0 < cappedEdgeNetPnL D f phi delta_edge 4 (5 * ((1 : ℕ) + 1 : ℝ) ^ 2 - 4) 1 S Q ∧
      0 < grossBurn D f 4 1 S ∧
      triTax 2 0 f < r ∧
      3 * supTax 0 f taum < r ∧
      secondaryTriCost 2 0 f phi < kashLiveOuterBand) := by
  dsimp only
  have hhurdle : triGasSpreadHurdle 60000 (1 / 25) = 20 / 10000 := by
    unfold triGasSpreadHurdle
    have hrat : (6 : ℝ) * (1 / 25) / 60000 = (20 / 10000 : ℝ) ^ 2 := by norm_num
    rw [hrat, Real.sqrt_sq (by norm_num)]
  have hd_low : dualEvDeltaLower 2 0 60000 (25 / 10000) (10 / 10000) (150 / 10000) (1 / 25) = 0 := by
    unfold dualEvDeltaLower secondaryTriCost triTax
    rw [hhurdle]
    norm_num
  have hd_high : dualEvDeltaUpper (25 / 10000) (10 / 10000) 1 1 (100 / 10000) = 40 / 10000 := by
    unfold dualEvDeltaUpper cascadeBreakEven breakEvenShock
    norm_num
  have hf_low : dualEvFeeLower (10 / 10000) (10 / 10000) 1 1 (100 / 10000) = 10 / 10000 := by
    unfold dualEvFeeLower
    norm_num
  have hf_high :
      dualEvFeeUpper 2 0 60000 (10 / 10000) 0 kashLiveOuterBand (150 / 10000) (10 / 10000) (1 / 25) =
        50 / 10000 := by
    unfold dualEvFeeUpper
    rw [kashLiveOuterBand_eq, hhurdle]
    norm_num
  have hq : arberTriOptSize 60000 (150 / 10000)
      (secondaryTriCost 2 0 (25 / 10000) (10 / 10000)) (10 / 10000) = 160 := by
    unfold arberTriOptSize secondaryTriCost triTax
    norm_num
  have hprof : arberTriNetProfit 60000 (150 / 10000)
      (secondaryTriCost 2 0 (25 / 10000) (10 / 10000)) (10 / 10000) (1 / 25) 160 = 3 / 5 := by
    unfold arberTriNetProfit secondaryTriCost triTax
    norm_num
  have hpnl : cappedEdgeNetPnL 60000 (25 / 10000) (10 / 10000) (10 / 10000)
      4 (5 * ((1 : ℕ) + 1 : ℝ) ^ 2 - 4) 1 1 (100 / 10000) = 720 := by
    unfold cappedEdgeNetPnL singleShockNetPnL
    norm_num
  have hjoint :=
    (capped_edge_dual_ev_delta_iff (w := 2) (kr := 0) (n := 1) (by omega) (by omega)
      (D := 60000) (r := 150 / 10000) (f := 25 / 10000) (phi := 10 / 10000)
      (delta_edge := 10 / 10000) (G := 1 / 25) (taum := 0) (S := 1) (Q := 100 / 10000)
      (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)).mpr
      (by
        rw [hd_low, hd_high, kashLiveOuterBand_eq]
        unfold secondaryTriCost triTax supTax
        norm_num)
  exact ⟨hhurdle, hd_low, hd_high, hf_low, hf_high, hq, hprof, hpnl, hjoint⟩

/-- **Bait-Unlocks-Dead-Arb Witness (Sharp Necessity of `delta_edge > 0`):**
At shock `r = 95 bps` with `f = 25 bps`, `phi = 10 bps` (`secondaryTriCost = 80 bps`),
`D = 60000`, `G = 1 / 25` (`triGasSpreadHurdle = 20 bps`):
1. At `delta_edge = 0`, NO trade `q > 0` earns positive arber profit (`15 bps < 20 bps`).
2. Adding bounded capped-edge bait `delta_edge = 10 bps` unlocks strictly positive arber profit
   (`+$0.0225 > 0`), preserves BOTH choke hurdles (`50 < 95`, `75 < 95`), stays inside Kash's
   `248.005 bps` band, AND keeps consolidated Protocol/LP/Burn net PnL strictly positive (`+$720`). -/
theorem witness_bait_unlocks_dead_arb :
    let D : ℝ := 60000
    let r : ℝ := 95 / 10000
    let f : ℝ := 25 / 10000
    let phi : ℝ := 10 / 10000
    let G : ℝ := 1 / 25
    let c_sec := secondaryTriCost 2 0 f phi
    ¬ (∃ q > 0, 0 < arberTriNetProfit D r c_sec 0 G q) ∧
    (∃ q > 0, 0 < arberTriNetProfit D r c_sec (10 / 10000) G q) ∧
    0 < cappedEdgeNetPnL D f phi (10 / 10000) 4 (5 * ((1 : ℕ) + 1 : ℝ) ^ 2 - 4) 1 1 (100 / 10000) ∧
    triTax 2 0 f < r ∧
    3 * supTax 0 f 0 < r ∧
    c_sec < kashLiveOuterBand := by
  dsimp only
  have hhurdle : triGasSpreadHurdle 60000 (1 / 25) = 20 / 10000 := by
    unfold triGasSpreadHurdle
    have hrat : (6 : ℝ) * (1 / 25) / 60000 = (20 / 10000 : ℝ) ^ 2 := by norm_num
    rw [hrat, Real.sqrt_sq (by norm_num)]
  have hdead : ¬ (∃ q > 0,
      0 < arberTriNetProfit 60000 (95 / 10000) (secondaryTriCost 2 0 (25 / 10000) (10 / 10000)) 0 (1 / 25) q) := by
    rw [arber_tri_profit_pos_iff (by norm_num) (by norm_num)]
    rw [hhurdle]
    unfold secondaryTriCost triTax
    norm_num
  have hjoint :=
    (capped_edge_dual_ev_delta_iff (w := 2) (kr := 0) (n := 1) (by omega) (by omega)
      (D := 60000) (r := 95 / 10000) (f := 25 / 10000) (phi := 10 / 10000)
      (delta_edge := 10 / 10000) (G := 1 / 25) (taum := 0) (S := 1) (Q := 100 / 10000)
      (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)).mpr
      (by
        unfold dualEvDeltaLower dualEvDeltaUpper cascadeBreakEven breakEvenShock secondaryTriCost triTax supTax
        rw [hhurdle, kashLiveOuterBand_eq]
        norm_num)
  exact ⟨hdead, hjoint.2.1, hjoint.2.2.1, hjoint.2.2.2.2.1, hjoint.2.2.2.2.2.1, hjoint.2.2.2.2.2.2⟩

/-- **Sharp Counter-Witnesses (Excessive Bait Breaks Protocol PnL + Capped-Edge Shield Witness):**
1. Oversized capped-edge bait `delta_edge = 50 bps > 40 bps` turns consolidated Protocol/LP/Burn
   net PnL strictly negative (`-$240 < 0`).
2. `stacc-ladder` capped-edge shield `E_cap = 120 bps < 150 bps = r` strictly reduces toxic
   extraction (`D * E_cap^2 / 6 < D * r^2 / 6`) while preserving strictly positive arber net profit. -/
theorem witness_capped_edge_counterwitnesses :
    cappedEdgeNetPnL 60000 (25 / 10000) (10 / 10000) (50 / 10000)
      4 (5 * ((1 : ℕ) + 1 : ℝ) ^ 2 - 4) 1 1 (100 / 10000) = -240 ∧
    ¬ (0 < cappedEdgeNetPnL 60000 (25 / 10000) (10 / 10000) (50 / 10000)
      4 (5 * ((1 : ℕ) + 1 : ℝ) ^ 2 - 4) 1 1 (100 / 10000)) ∧
    (∃ q > 0, 0 < arberTriNetProfit 60000 (min (150 / 10000) (120 / 10000))
      (secondaryTriCost 2 0 (25 / 10000) (10 / 10000)) 0 (1 / 25) q) ∧
    (60000 : ℝ) * (120 / 10000) ^ 2 / 6 < (60000 : ℝ) * (150 / 10000) ^ 2 / 6 := by
  have hneg : cappedEdgeNetPnL 60000 (25 / 10000) (10 / 10000) (50 / 10000)
      4 (5 * ((1 : ℕ) + 1 : ℝ) ^ 2 - 4) 1 1 (100 / 10000) = -240 := by
    unfold cappedEdgeNetPnL singleShockNetPnL
    norm_num
  have hhurdle : triGasSpreadHurdle 60000 (1 / 25) = 20 / 10000 := by
    unfold triGasSpreadHurdle
    have hrat : (6 : ℝ) * (1 / 25) / 60000 = (20 / 10000 : ℝ) ^ 2 := by norm_num
    rw [hrat, Real.sqrt_sq (by norm_num)]
  have hshield := capped_edge_shield_dual_ev (D := 60000) (G := 1 / 25)
    (r := 150 / 10000) (c_sec := secondaryTriCost 2 0 (25 / 10000) (10 / 10000))
    (E_cap := 120 / 10000) (by norm_num) (by norm_num) (by norm_num)
  refine ⟨hneg, by linarith, hshield.1.mpr ?_, hshield.2 (by norm_num)⟩
  rw [hhurdle]
  unfold secondaryTriCost triTax
  norm_num

/-- **Cross-Verification Witness Matching `research/arb-incentives/sim/sim_dual_ev.py` (`n = 2`):**
At `n = 2`, `w = 2`, `kr = 0`, `taum = 0`, `f = 20 bps`, `phi = 25 bps`, `delta_edge = 5 bps`,
`D = 200000`, `G = 1 / 20`, `r = 150 bps`, `S = 1`, `Q = 150 / 10000`:
* Both `cascades-lean` choke hurdles pass (`c_tri = 40 bps < 150 bps`, `3 * c_sup = 60 bps < 150 bps`).
* `secondaryTriCost = 115 bps < 248.005 bps = kashLiveOuterBand`.
* Maximum arber net profit equals exact `29 / 60` (`+0.4833... > 0`).
* Effective 4-stage cascade break-even equals exact `73 / 2250` (`324.444... bps > 150 bps`),
  giving strictly positive consolidated Protocol/LP/Burn net PnL.
* Non-exempt mint/redeem tax `taum = 100 bps` chokes support restoration (`3 * c_sup = 360 bps > 150 bps`). -/
theorem witness_sim_dual_ev_parity :
    let D : ℝ := 200000
    let r : ℝ := 150 / 10000
    let f : ℝ := 20 / 10000
    let phi : ℝ := 25 / 10000
    let delta_edge : ℝ := 5 / 10000
    let G : ℝ := 1 / 20
    let c_sec := secondaryTriCost 2 0 f phi
    c_sec = 115 / 10000 ∧
    c_sec < kashLiveOuterBand ∧
    triTax 2 0 f < r ∧
    3 * supTax 0 f 0 < r ∧
    arberTriMaxProfit D r c_sec delta_edge G = 29 / 60 ∧
    (∃ q > 0, 0 < arberTriNetProfit D r c_sec delta_edge G q) ∧
    cappedEdgeBreakEven f phi delta_edge 4 (5 * ((2 : ℕ) + 1 : ℝ) ^ 2 - 4) 2 = 73 / 2250 ∧
    0 < cappedEdgeNetPnL D f phi delta_edge 4 (5 * ((2 : ℕ) + 1 : ℝ) ^ 2 - 4) 2 1 (150 / 10000) ∧
    ¬ (3 * supTax 0 f (100 / 10000) < r) := by
  dsimp only
  have hc : secondaryTriCost 2 0 (20 / 10000) (25 / 10000) = 115 / 10000 := by
    unfold secondaryTriCost triTax; norm_num
  have hmax : arberTriMaxProfit 200000 (150 / 10000)
      (secondaryTriCost 2 0 (20 / 10000) (25 / 10000)) (5 / 10000) (1 / 20) = 29 / 60 := by
    rw [hc]; unfold arberTriMaxProfit; norm_num
  have harb : ∃ q > 0, 0 < arberTriNetProfit 200000 (150 / 10000)
      (secondaryTriCost 2 0 (20 / 10000) (25 / 10000)) (5 / 10000) (1 / 20) q := by
    refine ⟨arberTriOptSize 200000 (150 / 10000)
      (secondaryTriCost 2 0 (20 / 10000) (25 / 10000)) (5 / 10000), ?_, ?_⟩
    · rw [hc]; unfold arberTriOptSize; norm_num
    · rw [(arberTriNetProfit_le_max (by norm_num) _ _ _ _ _).2.mpr rfl, hmax]; norm_num
  have hbe : cappedEdgeBreakEven (20 / 10000) (25 / 10000) (5 / 10000)
      4 (5 * ((2 : ℕ) + 1 : ℝ) ^ 2 - 4) 2 = 73 / 2250 := by
    unfold cappedEdgeBreakEven breakEvenShock; norm_num
  have hpnl := (cappedEdgeNetPnL_pos_iff (n := 2) (D := 200000) (f := 20 / 10000)
    (phi := 25 / 10000) (delta_edge := 5 / 10000) (alpha := 4)
    (beta := 5 * ((2 : ℕ) + 1 : ℝ) ^ 2 - 4) (S := 1) (Q := 150 / 10000)
    (by norm_num) (by norm_num)).mpr (by rw [hbe]; norm_num)
  refine ⟨hc, ?_, ?_, ?_, hmax, harb, hbe, hpnl, ?_⟩
  · rw [hc, kashLiveOuterBand_eq]; norm_num
  · unfold triTax; norm_num
  · unfold supTax; norm_num
  · unfold supTax; norm_num

/-! ## 3. Sovereign-Share POL Optimization Bridge (`cascades-lean`) -/

/-- Harmonic effective depth combining internal POL depth `D` and external venue depth `D_ext`:
`D_eff = D * D_ext / (D + D_ext)`. Exact isomorphic counterpart of `Cascades.effectiveDepth`
(`CompoundingAndLimits.lean`). -/
noncomputable def effectiveDepth (D D_ext : ℝ) : ℝ :=
  D * D_ext / (D + D_ext)

/-- **Bridge of `Cascades.sovereign_share_effectiveDepth` (`CompoundingAndLimits.lean`):**
Splitting world liquidity `W ≠ 0` into internal POL `D = s * W` (`s ≠ 0`) and external markets
`D_ext = (1 - s) * W` gives:
1. Effective harmonic depth `D_eff = s * (1 - s) * W`.
2. Yield retention relative to small-pool idealized yield `D_eff / (s * W) = 1 - s`. -/
theorem sovereign_share_effectiveDepth_bridge {W s : ℝ} (hW : W ≠ 0) (hs : s ≠ 0) :
    effectiveDepth (s * W) ((1 - s) * W) = s * (1 - s) * W ∧
    effectiveDepth (s * W) ((1 - s) * W) / (s * W) = 1 - s := by
  unfold effectiveDepth
  have hsum : s * W + (1 - s) * W = W := by ring
  rw [hsum]
  constructor
  · field_simp [hW]
  · field_simp [hW, hs]

/-- **Bridge of `Cascades.sovereign_share_max_at_half` (`CompoundingAndLimits.lean`):**
For `W > 0`, `s * (1 - s) * W ≤ W / 4` with unique global maximum at `s = 1 / 2`. -/
theorem sovereign_share_max_at_half_bridge {W : ℝ} (hW : 0 < W) (s : ℝ) :
    s * (1 - s) * W ≤ W / 4 ∧
    (s * (1 - s) * W = W / 4 ↔ s = 1 / 2) := by
  have hsq : s * (1 - s) * W = W / 4 - W * (s - 1 / 2) ^ 2 := by ring
  rw [hsq]
  constructor
  · have hnn : 0 ≤ W * (s - 1 / 2) ^ 2 := by positivity
    linarith
  · constructor
    · intro h
      have hz : W * (s - 1 / 2) ^ 2 = 0 := by linarith
      have hsq0 : (s - 1 / 2) ^ 2 = 0 := (mul_eq_zero.mp hz).resolve_left hW.ne'
      linarith [sq_eq_zero_iff.mp hsq0]
    · intro h
      rw [h]
      ring

/-- **Bridge of `Cascades.sovereign_tenth_vs_half` (`CompoundingAndLimits.lean`):**
`s = 1 / 10` gives `D_eff = (9 / 100) * W` and exact `90%` (`9 / 10`) yield retention;
`s = 1 / 2` achieves global maximum `D_eff = (1 / 4) * W = (25 / 9) * D_eff(1 / 10)`
at `50%` (`1 / 2`) yield retention. -/
theorem sovereign_tenth_vs_half_bridge {W : ℝ} (hW : W ≠ 0) :
    effectiveDepth ((1 / 10 : ℝ) * W) ((1 - 1 / 10 : ℝ) * W) = (9 / 100 : ℝ) * W ∧
    effectiveDepth ((1 / 10 : ℝ) * W) ((1 - 1 / 10 : ℝ) * W) / ((1 / 10 : ℝ) * W) = 9 / 10 ∧
    effectiveDepth ((1 / 2 : ℝ) * W) ((1 - 1 / 2 : ℝ) * W) = (1 / 4 : ℝ) * W ∧
    effectiveDepth ((1 / 2 : ℝ) * W) ((1 - 1 / 2 : ℝ) * W) / ((1 / 2 : ℝ) * W) = 1 / 2 ∧
    effectiveDepth ((1 / 2 : ℝ) * W) ((1 - 1 / 2 : ℝ) * W) =
      (25 / 9 : ℝ) * effectiveDepth ((1 / 10 : ℝ) * W) ((1 - 1 / 10 : ℝ) * W) := by
  have h10 := sovereign_share_effectiveDepth_bridge (s := (1 / 10 : ℝ)) hW (by norm_num)
  have h2 := sovereign_share_effectiveDepth_bridge (s := (1 / 2 : ℝ)) hW (by norm_num)
  rw [h10.2, h10.1, h2.2, h2.1]
  refine ⟨by ring, by norm_num, by ring, by norm_num, by ring⟩

/-- Two-venue arber net profit routing between internal POL depth `D` and external market
depth `D_ext` with net per-unit spread `m` and fixed tx cost `G`:
`m * q - (1 / (2 * D) + 1 / (2 * D_ext)) * q^2 - G`. -/
noncomputable def polTwoVenueArbProfit (D D_ext m G q : ℝ) : ℝ :=
  m * q - (1 / (2 * D) + 1 / (2 * D_ext)) * q ^ 2 - G

/-- Optimal arber executable trade size as a function of POL share `s`:
`q*(s) = effectiveDepth (s * W) ((1 - s) * W) * m = s * (1 - s) * W * m`. -/
noncomputable def polOptExecSize (W m s : ℝ) : ℝ :=
  effectiveDepth (s * W) ((1 - s) * W) * m

/-- Optimal arber net profit as a function of POL share `s`:
`Π*(s) = effectiveDepth (s * W) ((1 - s) * W) * m^2 / 2 - G`. -/
noncomputable def polOptArbProfit (W m G s : ℝ) : ℝ :=
  effectiveDepth (s * W) ((1 - s) * W) * m ^ 2 / 2 - G

/-- Total protocol burn generated across the effective harmonic depth at POL share `s`:
`B(s) = grossBurn (effectiveDepth (s * W) ((1 - s) * W)) f alpha n S`. -/
noncomputable def polTotalBurn (W f alpha : ℝ) (n : ℕ) (S s : ℝ) : ℝ :=
  grossBurn (effectiveDepth (s * W) ((1 - s) * W)) f alpha n S

/-- **Two-Venue Harmonic Optimality Lemma:**
For `D > 0`, `D_ext > 0`, the unique global maximizer of `polTwoVenueArbProfit D D_ext m G q`
is `q* = effectiveDepth D D_ext * m`, attaining `effectiveDepth D D_ext * m^2 / 2 - G`. -/
theorem polTwoVenueArbProfit_max {D D_ext : ℝ} (hD : 0 < D) (hExt : 0 < D_ext)
    (m G q : ℝ) :
    polTwoVenueArbProfit D D_ext m G q ≤ effectiveDepth D D_ext * m ^ 2 / 2 - G ∧
    (polTwoVenueArbProfit D D_ext m G q = effectiveDepth D D_ext * m ^ 2 / 2 - G ↔
      q = effectiveDepth D D_ext * m) := by
  have hsum : 0 < D + D_ext := by linarith
  have heff : 0 < effectiveDepth D D_ext := by unfold effectiveDepth; positivity
  have hcoeff : 1 / (2 * D) + 1 / (2 * D_ext) = 1 / (2 * effectiveDepth D D_ext) := by
    unfold effectiveDepth
    field_simp [hD.ne', hExt.ne', hsum.ne']
    ring
  have hsq :
      polTwoVenueArbProfit D D_ext m G q =
        (effectiveDepth D D_ext * m ^ 2 / 2 - G) -
          (q - effectiveDepth D D_ext * m) ^ 2 / (2 * effectiveDepth D D_ext) := by
    unfold polTwoVenueArbProfit
    rw [hcoeff]
    field_simp [heff.ne']
    ring
  rw [hsq]
  have hnn : 0 ≤ (q - effectiveDepth D D_ext * m) ^ 2 / (2 * effectiveDepth D D_ext) := by positivity
  constructor
  · linarith
  · constructor
    · intro h
      have hz : (q - effectiveDepth D D_ext * m) ^ 2 / (2 * effectiveDepth D D_ext) = 0 := by linarith
      have hnum : (q - effectiveDepth D D_ext * m) ^ 2 = 0 :=
        (div_eq_zero_iff.mp hz).resolve_right (by positivity)
      linarith [sq_eq_zero_iff.mp hnum]
    · intro h
      rw [h]
      ring

/-- **Sovereign-Share POL Dual-Optimum Theorem (`s = 1 / 2`):**
For world liquidity `W > 0`, positive arber net spread `m > 0`, burn rate `f > 0`,
cascade multiplier `alpha > 0`, `n > 0`, shock `S > 0`, and any POL share `s ∈ (0, 1)`:
`s = 1 / 2` **uniquely and simultaneously maximizes**:
1. Arber executable size `polOptExecSize W m s ≤ W * m / 4` (equality iff `s = 1 / 2`),
2. Arber net profit `polOptArbProfit W m G s ≤ W * m^2 / 8 - G` (equality iff `s = 1 / 2`), AND
3. Total protocol burn `polTotalBurn W f alpha n S s ≤ grossBurn (W / 4) f alpha n S`
   (equality iff `s = 1 / 2`). -/
theorem pol_optimal_allocation_dual_ev {W m G f alpha S s : ℝ} {n : ℕ}
    (hW : 0 < W) (hm : 0 < m) (hf : 0 < f) (halpha : 0 < alpha) (hn : 0 < n) (hS : 0 < S)
    (hs0 : 0 < s) :
    (polOptExecSize W m s ≤ W * m / 4 ∧ (polOptExecSize W m s = W * m / 4 ↔ s = 1 / 2)) ∧
    (polOptArbProfit W m G s ≤ W * m ^ 2 / 8 - G ∧
      (polOptArbProfit W m G s = W * m ^ 2 / 8 - G ↔ s = 1 / 2)) ∧
    (polTotalBurn W f alpha n S s ≤ grossBurn (W / 4) f alpha n S ∧
      (polTotalBurn W f alpha n S s = grossBurn (W / 4) f alpha n S ↔ s = 1 / 2)) := by
  have heff := (sovereign_share_effectiveDepth_bridge hW.ne' hs0.ne').1
  have hmax := sovereign_share_max_at_half_bridge hW s
  have hbn_coeff : 0 < alpha * f * (n : ℝ) * ((n : ℝ) + 1) * S := by
    have hn_pos : (0 : ℝ) < (n : ℝ) := by exact_mod_cast hn
    positivity
  refine ⟨⟨?_, ?_⟩, ⟨?_, ?_⟩, ⟨?_, ?_⟩⟩
  · unfold polOptExecSize
    rw [heff]
    have := mul_le_mul_of_nonneg_right hmax.1 hm.le
    linarith
  · unfold polOptExecSize
    rw [heff, ← hmax.2]
    constructor
    · intro h
      have : (s * (1 - s) * W - W / 4) * m = 0 := by linarith
      linarith [(mul_eq_zero.mp this).resolve_right hm.ne']
    · intro h
      rw [h]
      ring
  · unfold polOptArbProfit
    rw [heff]
    have hm2 : 0 < m ^ 2 / 2 := by positivity
    have := mul_le_mul_of_nonneg_right hmax.1 hm2.le
    linarith
  · unfold polOptArbProfit
    rw [heff, ← hmax.2]
    constructor
    · intro h
      have hm2 : m ^ 2 / 2 ≠ 0 := by positivity
      have : (s * (1 - s) * W - W / 4) * (m ^ 2 / 2) = 0 := by linarith
      linarith [(mul_eq_zero.mp this).resolve_right hm2]
    · intro h
      rw [h]
      ring
  · unfold polTotalBurn grossBurn
    rw [heff]
    have h1 : alpha * f * (n : ℝ) * ((n : ℝ) + 1) * (s * (1 - s) * W) * S =
        (s * (1 - s) * W) * (alpha * f * (n : ℝ) * ((n : ℝ) + 1) * S) := by ring
    have h2 : alpha * f * (n : ℝ) * ((n : ℝ) + 1) * (W / 4) * S =
        (W / 4) * (alpha * f * (n : ℝ) * ((n : ℝ) + 1) * S) := by ring
    rw [h1, h2]
    exact mul_le_mul_of_nonneg_right hmax.1 hbn_coeff.le
  · unfold polTotalBurn grossBurn
    rw [heff, ← hmax.2]
    have h1 : alpha * f * (n : ℝ) * ((n : ℝ) + 1) * (s * (1 - s) * W) * S =
        (s * (1 - s) * W) * (alpha * f * (n : ℝ) * ((n : ℝ) + 1) * S) := by ring
    have h2 : alpha * f * (n : ℝ) * ((n : ℝ) + 1) * (W / 4) * S =
        (W / 4) * (alpha * f * (n : ℝ) * ((n : ℝ) + 1) * S) := by ring
    rw [h1, h2]
    constructor
    · intro h
      have : (s * (1 - s) * W - W / 4) * (alpha * f * (n : ℝ) * ((n : ℝ) + 1) * S) = 0 := by linarith
      linarith [(mul_eq_zero.mp this).resolve_right hbn_coeff.ne']
    · intro h
      rw [h]

/-- **POL Oversaturation Strict Penalty (`s > 1 / 2`):**
Pushing POL share past `1 / 2` (`1 / 2 < s < 1`) strictly reduces ALL FOUR objectives
simultaneously: executable size, arber profit, total protocol burn, AND yield retention `1 - s`. -/
theorem pol_oversaturation_strict_penalty {W m G f alpha S s : ℝ} {n : ℕ}
    (hW : 0 < W) (hm : 0 < m) (hf : 0 < f) (halpha : 0 < alpha) (hn : 0 < n) (hS : 0 < S)
    (hs_gt : 1 / 2 < s) :
    polOptExecSize W m s < polOptExecSize W m (1 / 2) ∧
    polOptArbProfit W m G s < polOptArbProfit W m G (1 / 2) ∧
    polTotalBurn W f alpha n S s < polTotalBurn W f alpha n S (1 / 2) ∧
    effectiveDepth (s * W) ((1 - s) * W) / (s * W) <
      effectiveDepth ((1 / 2 : ℝ) * W) ((1 - 1 / 2 : ℝ) * W) / ((1 / 2 : ℝ) * W) := by
  have hs0 : 0 < s := by linarith
  have hopt_s := pol_optimal_allocation_dual_ev (G := G) hW hm hf halpha hn hS hs0
  have hopt_half := pol_optimal_allocation_dual_ev (G := G) hW hm hf halpha hn hS (by norm_num : (0 : ℝ) < 1 / 2)
  have hne : s ≠ 1 / 2 := ne_of_gt hs_gt
  have hret_s := (sovereign_share_effectiveDepth_bridge hW.ne' hs0.ne').2
  have hret_half := (sovereign_share_effectiveDepth_bridge hW.ne' (by norm_num : (1 / 2 : ℝ) ≠ 0)).2
  refine ⟨?_, ?_, ?_, ?_⟩
  · rw [hopt_half.1.2.mpr rfl]
    exact lt_of_le_of_ne hopt_s.1.1 (fun h => hne (hopt_s.1.2.mp h))
  · rw [hopt_half.2.1.2.mpr rfl]
    exact lt_of_le_of_ne hopt_s.2.1.1 (fun h => hne (hopt_s.2.1.2.mp h))
  · rw [hopt_half.2.2.2.mpr rfl]
    exact lt_of_le_of_ne hopt_s.2.2.1 (fun h => hne (hopt_s.2.2.2.mp h))
  · rw [hret_s, hret_half]
    linarith

/-- **Concrete POL Allocation Witness (`W = 100000`, `s = 1/10` vs `s = 1/2` vs `s = 4/5`):**
Instantiates `sovereign_tenth_vs_half_bridge`, `pol_optimal_allocation_dual_ev`, and
`pol_oversaturation_strict_penalty` at `$100,000` market depth, `m = 100 bps`, `G = $0.04`,
`f = 25 bps`, `alpha = 4`, `n = 1`, `S = 1`:
* `s = 1 / 10` (`$10k` POL): `D_eff = $9,000`, `90%` yield retention, `q* = 90`, `burn = 180`.
* `s = 1 / 2` (`$50k` POL, unique global optimum): `D_eff = $25,000` (`25/9 x` higher),
  `50%` yield retention, `q* = 250`, `burn = 500`, arber net profit `$1.21 > 0`.
* `s = 4 / 5` (`$80k` POL, oversaturated): `D_eff = $16,000 < $25,000`, `20%` yield retention,
  strictly worse on all four objectives than `s = 1 / 2`! -/
theorem witness_sovereign_pol_allocation :
    let W : ℝ := 100000
    let m : ℝ := 100 / 10000
    let G : ℝ := 1 / 25
    let f : ℝ := 25 / 10000
    effectiveDepth ((1 / 10 : ℝ) * W) ((1 - 1 / 10 : ℝ) * W) = 9000 ∧
    effectiveDepth ((1 / 10 : ℝ) * W) ((1 - 1 / 10 : ℝ) * W) / ((1 / 10 : ℝ) * W) = 9 / 10 ∧
    effectiveDepth ((1 / 2 : ℝ) * W) ((1 - 1 / 2 : ℝ) * W) = 25000 ∧
    polOptExecSize W m (1 / 2) = 250 ∧
    polOptArbProfit W m G (1 / 2) = 121 / 100 ∧
    polTotalBurn W f 4 1 1 (1 / 2) = 500 ∧
    polOptExecSize W m (4 / 5) < polOptExecSize W m (1 / 2) ∧
    polOptArbProfit W m G (4 / 5) < polOptArbProfit W m G (1 / 2) ∧
    polTotalBurn W f 4 1 1 (4 / 5) < polTotalBurn W f 4 1 1 (1 / 2) := by
  dsimp only
  have hbridge := sovereign_tenth_vs_half_bridge (W := (100000 : ℝ)) (by norm_num)
  have hopt := pol_optimal_allocation_dual_ev (W := 100000) (m := 100 / 10000) (G := 1 / 25)
    (f := 25 / 10000) (alpha := 4) (S := 1) (s := 1 / 2) (n := 1)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by omega) (by norm_num) (by norm_num)
  have hover := pol_oversaturation_strict_penalty (W := 100000) (m := 100 / 10000) (G := 1 / 25)
    (f := 25 / 10000) (alpha := 4) (S := 1) (s := 4 / 5) (n := 1)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by omega) (by norm_num) (by norm_num)
  refine ⟨?_, hbridge.2.1, ?_, ?_, ?_, ?_, hover.1, hover.2.1, hover.2.2.1⟩
  · rw [hbridge.1]; norm_num
  · rw [hbridge.2.2.1]; norm_num
  · rw [hopt.1.2.mpr rfl]; norm_num
  · rw [hopt.2.1.2.mpr rfl]; norm_num
  · rw [hopt.2.2.2.mpr rfl]; unfold grossBurn; norm_num

/-! ## 4. Fee-Lever Control & Custom vs Canonical Orca Whirlpool Fee Retention -/

/-- Protocol/LP retained fee per unit on a Whirlpool pool with LP fee rate `phi_lp`,
Token-2022 transfer burn `f`, and external Orca DAO protocol cut `p_dao ∈ [0, 1)` on LP fees:
`(1 - p_dao) * phi_lp + f`.
* On a canonical Orca `WhirlpoolsConfig`: `p_dao ≈ 13 / 100` (fixed DAO cut).
* On a grandfathered custom `WhirlpoolsConfig` (owned `fee_authority` +
  `collect_protocol_fees_authority`; note Orca now gates new `initialize_config`, making
  pre-existing grandfathered configs a non-replicable mainnet moat, while external builders
  use canonical `1 bps` Orca + `20 bps` T22 burn or monolith venues): `p_dao = 0` (`100%` of
  both `fee_rate` and `protocol_fee_rate` stay inside the protocol/burn loop, with 1-slot
  real-time `set_fee_rate`). -/
def orcaRetainedFee (phi_lp f p_dao : ℝ) : ℝ :=
  (1 - p_dao) * phi_lp + f

/-- Fraction of total per-unit swap friction `phi_lp + f` retained by the protocol/LP loop:
`orcaRetainedFee phi_lp f p_dao / (phi_lp + f)`. -/
noncomputable def orcaRetentionRatio (phi_lp f p_dao : ℝ) : ℝ :=
  orcaRetainedFee phi_lp f p_dao / (phi_lp + f)

/-- **Custom vs Canonical Orca `WhirlpoolsConfig` Fee-Retention Dominance Theorem:**
For LP fee `phi_lp > 0`, Token-2022 transfer burn `f >= 0`, and canonical Orca DAO cut
`p_dao ∈ (0, 1)`:
1. A grandfathered custom `WhirlpoolsConfig` (`p_dao = 0`) retains 100% of total fees:
   `orcaRetainedFee phi_lp f 0 = phi_lp + f` and `orcaRetentionRatio phi_lp f 0 = 1`.
2. A canonical Orca `WhirlpoolsConfig` (`p_dao > 0`) leaks exact `p_dao * phi_lp > 0` to
   Orca DAO, giving strictly lower retained fee (`orcaRetainedFee phi_lp f p_dao < phi_lp + f`)
   and strictly lower retention ratio (`orcaRetentionRatio phi_lp f p_dao < 1`).
3. On a canonical config holding total swap cost `T = phi_lp + f` fixed, shifting fee weight
   from Orca LP tier `phi_high` down to a lower tier `phi_low` (`0 < phi_low < phi_high <= T`)
   and placing the remainder into Token-2022 transfer burn strictly increases retained revenue
   by exact `p_dao * (phi_high - phi_low) > 0`! -/
theorem custom_whirlpool_config_retention_dominance
    {phi_lp f p_dao phi_low phi_high T : ℝ}
    (hphi : 0 < phi_lp) (hf : 0 ≤ f) (hp0 : 0 < p_dao) (hp1 : p_dao < 1)
    (hlow_lt : phi_low < phi_high) :
    orcaRetainedFee phi_lp f 0 = phi_lp + f ∧
    orcaRetentionRatio phi_lp f 0 = 1 ∧
    orcaRetainedFee phi_lp f 0 - orcaRetainedFee phi_lp f p_dao = p_dao * phi_lp ∧
    orcaRetainedFee phi_lp f p_dao < orcaRetainedFee phi_lp f 0 ∧
    orcaRetentionRatio phi_lp f p_dao < 1 ∧
    orcaRetainedFee phi_low (T - phi_low) p_dao - orcaRetainedFee phi_high (T - phi_high) p_dao =
      p_dao * (phi_high - phi_low) ∧
    orcaRetainedFee phi_high (T - phi_high) p_dao < orcaRetainedFee phi_low (T - phi_low) p_dao := by
  have htot : 0 < phi_lp + f := by linarith
  have hleak : 0 < p_dao * phi_lp := mul_pos hp0 hphi
  have hshift : 0 < p_dao * (phi_high - phi_low) := mul_pos hp0 (by linarith)
  have _hp1 := hp1
  have hret0 : orcaRetainedFee phi_lp f 0 = phi_lp + f := by unfold orcaRetainedFee; ring
  have hrat0 : orcaRetentionRatio phi_lp f 0 = 1 := by
    unfold orcaRetentionRatio; rw [hret0]; exact div_self htot.ne'
  have hdiff : orcaRetainedFee phi_lp f 0 - orcaRetainedFee phi_lp f p_dao = p_dao * phi_lp := by
    unfold orcaRetainedFee; ring
  have hrat_lt : orcaRetentionRatio phi_lp f p_dao < 1 := by
    unfold orcaRetentionRatio
    rw [div_lt_one htot]
    linarith
  have hshift_eq :
      orcaRetainedFee phi_low (T - phi_low) p_dao - orcaRetainedFee phi_high (T - phi_high) p_dao =
        p_dao * (phi_high - phi_low) := by
    unfold orcaRetainedFee; ring
  exact ⟨hret0, hrat0, hdiff, by linarith, hrat_lt, hshift_eq, by linarith⟩

/-- **Concrete Witness (`1 bps` Orca + `20 bps` T22 `99.38%` Steering vs Custom Config `100%`):**
1. Canonical Orca `1 bps` tier + `20 bps` T22 burn (`p_dao = 13 / 100`):
   * Retained fee is exact `2087 / 1000000` (`20.87 bps`), leakage is only `0.13 bps`.
   * Retention ratio is exact `2087 / 2100 > 993 / 1000` (`99.38%`, beating a `21 bps` pure
     Orca pool which retains only `18.27 bps` / `87%`).
   * 2-hop hub route `A -> C -> B` (`2 * 1 + 20 = 22 bps`, and even double-taxed `42 bps`)
     strictly beats direct `100 bps` Orca AND Kash `248.005 bps` `kashLiveOuterBand`.
2. Grandfathered custom `WhirlpoolsConfig` (`p_dao = 0`, 1-slot real-time `set_fee_rate`): retains exact
   `21 / 10000` (`100.00%`), strictly beating canonical `2087 / 1000000`. -/
theorem witness_whirlpool_fee_retention_and_steering :
    orcaRetainedFee (1 / 10000) (20 / 10000) (13 / 100) = 2087 / 1000000 ∧
    orcaRetentionRatio (1 / 10000) (20 / 10000) (13 / 100) = 2087 / 2100 ∧
    (993 / 1000 : ℝ) < orcaRetentionRatio (1 / 10000) (20 / 10000) (13 / 100) ∧
    orcaRetainedFee (1 / 10000) (20 / 10000) 0 = 21 / 10000 ∧
    orcaRetentionRatio (1 / 10000) (20 / 10000) 0 = 1 ∧
    orcaRetainedFee (1 / 10000) (20 / 10000) (13 / 100) <
      orcaRetainedFee (1 / 10000) (20 / 10000) 0 ∧
    orcaRetainedFee (21 / 10000) 0 (13 / 100) <
      orcaRetainedFee (1 / 10000) (20 / 10000) (13 / 100) ∧
    (2 * (1 / 10000 : ℝ) + 20 / 10000) < 100 / 10000 ∧
    (2 * (1 / 10000 + 20 / 10000 : ℝ)) < kashLiveOuterBand := by
  have hdom := custom_whirlpool_config_retention_dominance
    (phi_lp := 1 / 10000) (f := 20 / 10000) (p_dao := 13 / 100)
    (phi_low := 1 / 10000) (phi_high := 21 / 10000) (T := 21 / 10000)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)
  have hret_c : orcaRetainedFee (1 / 10000) (20 / 10000) (13 / 100) = 2087 / 1000000 := by
    unfold orcaRetainedFee; norm_num
  have hrat_c : orcaRetentionRatio (1 / 10000) (20 / 10000) (13 / 100) = 2087 / 2100 := by
    unfold orcaRetentionRatio orcaRetainedFee; norm_num
  have hshift := hdom.2.2.2.2.2.2
  have hsub1 : (21 / 10000 : ℝ) - 1 / 10000 = 20 / 10000 := by norm_num
  have hsub2 : (21 / 10000 : ℝ) - 21 / 10000 = 0 := by norm_num
  rw [hsub1, hsub2] at hshift
  refine ⟨hret_c, hrat_c, by rw [hrat_c]; norm_num, by rw [hdom.1]; norm_num, hdom.2.1,
    hdom.2.2.2.1, hshift, by norm_num, ?_⟩
  rw [kashLiveOuterBand_eq]; norm_num

end KashArbEq.DualEvEquilibrium

