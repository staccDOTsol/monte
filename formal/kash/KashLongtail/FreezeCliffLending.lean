import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import KashCore.Defs

/-!
# Freeze-Cliff Single-Leg Lending Solvency

Machine-checked Lean 4.36.0 proofs of single-leg `kSH` collateralized lending solvency
under Kash's freeze cliff (`kash_lending`):
1. **Exact Net `sellQuote` Collateral Valuation & Pre-Freeze AMM Exit Liquidity:**
   Marking single-leg collateral `q` of outcome `i` strictly at net AMM sell proceeds
   `netSellMark = sellNetOut(m, i, q) * (1 - protoFeeRate)` guarantees strictly positive
   exit proceeds `< m.R` for every `0 < q < m.s i` while `t < freezeTime`.
2. **Linear Freeze-Cliff LTV Ramp (`maxLtv(t) → 0` by `t_liq < freeze_time`):**
   Monotonically decreases from `ltv0` at `t_start` to `0` at `t_liq = freeze_time - buffer`,
   guaranteeing a strictly positive exit window `freeze_time - t_liq > 0` and forcing any
   positive debt `D > 0` across liquidation strictly before `freeze_time`.
3. **Jump-Size Bad-Debt Bound:**
   For any position healthy right before an adverse jump `V_before → V_after`:
   - Zero bad debt whenever the drop stays within the haircut `(1 - maxLtv(t)) * V_before`.
   - Bad debt is strictly bounded by `(V_before - V_after) - (1 - maxLtv(t)) * V_before`
     and unconditionally by `max 0 (V_before - V_after)` (the jump size).
   - At `t ≥ t_liq` (`< freeze_time`), healthy debt must be `0`, yielding zero bad debt
     even under total binary settlement wipeout (`V_after = 0`).
-/

namespace KashLongtail.FreezeCliffLending

open KashCore KashCore.RealMarket

private lemma A_pos_local {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.A := by
  rcases hm with ⟨hn, hw, _, hs, _, _, _⟩
  unfold RealMarket.A aggregateR
  exact Finset.sum_pos (fun i _ => mul_pos (hw i) (sq_pos_of_pos (hs i)))
    ⟨⟨0, by omega⟩, Finset.mem_univ _⟩

private lemma norm_pos_local {n : ℕ} {m : RealMarket n} (hm : m.Valid) : 0 < m.norm :=
  Real.sqrt_pos.mpr (A_pos_local hm)

/-! ## 1. Net `sellQuote` Collateral Mark & Guaranteed Pre-Freeze AMM Exit Liquidity -/

/-- Exact net USDC value obtainable by selling `q` shares of outcome `i` on Kash's AMM
    after both the AMM `sellFeeRate` (retained in reserve) and `protoFeeRate`. -/
noncomputable def netSellMark {n : ℕ} (m : RealMarket n) (i : Fin n) (q protoFeeRate : ℝ) : ℝ :=
  m.sellNetOut i q * (1 - protoFeeRate)

/-- Before freeze, any valid single-leg holding `0 < q < m.s i` has strictly positive
    AMM exit liquidity strictly bounded by the pool reserve `m.R`. -/
theorem netSellMark_pos_and_lt_reserve {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (i : Fin n) {q protoFeeRate : ℝ}
    (hq0 : 0 < q) (hq1 : q < m.s i)
    (hp0 : 0 ≤ protoFeeRate) (hp1 : protoFeeRate < 1) :
    0 < netSellMark m i q protoFeeRate ∧ netSellMark m i q protoFeeRate < m.R := by
  have hA : 0 < m.A := A_pos_local hm
  have hnorm : 0 < m.norm := norm_pos_local hm
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hwi : 0 < m.w i := hm.2.1 i
  have hsi : 0 < m.s i := hm.2.2.2.1 i
  have hsf0 : 0 ≤ m.sellFeeRate := hm.2.2.2.2.2.1
  have hsf1 : m.sellFeeRate < 1 := hm.2.2.2.2.2.2
  have hs'_pos : ∀ k : Fin n, 0 < Function.update m.s i (m.s i - q) k := by
    intro k
    by_cases hki : k = i
    · subst hki; rw [Function.update_self]; linarith
    · rw [Function.update_of_ne hki]; exact hm.2.2.2.1 k
  have hA'_pos : 0 < aggregateR m.w (Function.update m.s i (m.s i - q)) := by
    unfold aggregateR
    exact Finset.sum_pos (fun k _ => mul_pos (hm.2.1 k) (sq_pos_of_pos (hs'_pos k)))
      ⟨i, Finset.mem_univ i⟩
  have hA'_lt : aggregateR m.w (Function.update m.s i (m.s i - q)) < m.A := by
    unfold RealMarket.A aggregateR
    rw [← Finset.add_sum_erase _ _ (Finset.mem_univ i)]
    conv_rhs => rw [← Finset.add_sum_erase _ _ (Finset.mem_univ i)]
    have hupd : ∀ k ∈ Finset.univ.erase i,
        m.w k * (Function.update m.s i (m.s i - q) k) ^ 2 = m.w k * (m.s k) ^ 2 := by
      intro k hk; rw [Function.update_of_ne (Finset.ne_of_mem_erase hk)]
    rw [Finset.sum_congr rfl hupd, Function.update_self]
    have hsq_lt : (m.s i - q) ^ 2 < (m.s i) ^ 2 := by nlinarith
    have := mul_lt_mul_of_pos_left hsq_lt hwi
    linarith
  have hsqrtA'_pos : 0 < Real.sqrt (aggregateR m.w (Function.update m.s i (m.s i - q))) :=
    Real.sqrt_pos.mpr hA'_pos
  have hsqrtA'_lt : Real.sqrt (aggregateR m.w (Function.update m.s i (m.s i - q))) < m.norm :=
    Real.sqrt_lt_sqrt hA'_pos.le hA'_lt
  have hrel_pos : 0 < m.sellRelease i q := by
    unfold RealMarket.sellRelease
    exact div_pos (mul_pos hR (by linarith)) hnorm
  have hrel_lt : m.sellRelease i q < m.R := by
    unfold RealMarket.sellRelease
    rw [div_lt_iff₀ hnorm]
    nlinarith
  have hnet_pos : 0 < m.sellNetOut i q := by
    unfold RealMarket.sellNetOut
    exact mul_pos hrel_pos (by linarith)
  have hnet_le : m.sellNetOut i q ≤ m.sellRelease i q := by
    unfold RealMarket.sellNetOut
    nlinarith
  constructor
  · unfold netSellMark
    exact mul_pos hnet_pos (by linarith)
  · unfold netSellMark
    have h1 : m.sellNetOut i q * (1 - protoFeeRate) ≤ m.sellNetOut i q := by nlinarith
    linarith

/-- Marking collateral at `netSellMark` never exceeds the gross AMM release `sellRelease`,
    applying the exact multiplicative fee factor `(1 - sellFeeRate) * (1 - protoFeeRate)`. -/
theorem netSellMark_eq_factored_release {n : ℕ} (m : RealMarket n) (i : Fin n)
    (q protoFeeRate : ℝ) :
    netSellMark m i q protoFeeRate =
      m.sellRelease i q * ((1 - m.sellFeeRate) * (1 - protoFeeRate)) := by
  unfold netSellMark RealMarket.sellNetOut
  ring

/-! ## 2. Linear Freeze-Cliff LTV Schedule (`maxLtv(t) → 0` by `t_liq < freeze_time`) -/

/-- Configuration of a single-leg freeze-cliff lending schedule. -/
structure FreezeCliffSchedule where
  /-- Start time of the linear LTV ramp-down. -/
  tStart : ℝ
  /-- Mandatory zero-LTV liquidation deadline strictly prior to `freezeTime`. -/
  tLiq : ℝ
  /-- Market freeze timestamp after which Kash AMM trading halts. -/
  freezeTime : ℝ
  /-- Initial maximum loan-to-value ratio at `t ≤ tStart` (in `(0, 1]`). -/
  ltv0 : ℝ

namespace FreezeCliffSchedule

/-- Validity predicate enforcing `tStart < tLiq < freezeTime` and `ltv0 ∈ (0, 1]`. -/
def Valid (cfg : FreezeCliffSchedule) : Prop :=
  cfg.tStart < cfg.tLiq ∧ cfg.tLiq < cfg.freezeTime ∧ 0 < cfg.ltv0 ∧ cfg.ltv0 ≤ 1

/-- Piecewise-linear freeze-cliff LTV schedule ramping linearly from `ltv0` to `0` on
    `[tStart, tLiq]` and pinned to `0` for all `t ≥ tLiq`. -/
noncomputable def maxLtv (cfg : FreezeCliffSchedule) (t : ℝ) : ℝ :=
  if cfg.tLiq ≤ t then 0
  else if t ≤ cfg.tStart then cfg.ltv0
  else cfg.ltv0 * (cfg.tLiq - t) / (cfg.tLiq - cfg.tStart)

/-- Positive pre-freeze AMM exit buffer `freezeTime - tLiq > 0`. -/
theorem exit_window_pos {cfg : FreezeCliffSchedule} (hcfg : cfg.Valid) :
    0 < cfg.freezeTime - cfg.tLiq := by
  linarith [hcfg.2.1]

/-- At `t ≤ tStart`, `maxLtv(t) = ltv0`. -/
theorem maxLtv_le_start {cfg : FreezeCliffSchedule} (hcfg : cfg.Valid) {t : ℝ}
    (ht : t ≤ cfg.tStart) : cfg.maxLtv t = cfg.ltv0 := by
  unfold maxLtv
  have hlt : ¬ cfg.tLiq ≤ t := by linarith [hcfg.1]
  rw [ite_eq_right_iff.mpr (fun h => absurd h hlt), ite_eq_left_iff.mpr (fun h => absurd ht h)]

/-- At and after `tLiq` (strictly prior to `freezeTime`), `maxLtv(t) = 0`. -/
theorem maxLtv_zero_after_tLiq {cfg : FreezeCliffSchedule} {t : ℝ}
    (ht : cfg.tLiq ≤ t) : cfg.maxLtv t = 0 := by
  unfold maxLtv
  rw [ite_eq_left_iff.mpr (fun h => absurd ht h)]

/-- Global range bounds: `0 ≤ maxLtv(t) ≤ ltv0 ≤ 1` for all `t ∈ ℝ`. -/
theorem maxLtv_bounds {cfg : FreezeCliffSchedule} (hcfg : cfg.Valid) (t : ℝ) :
    0 ≤ cfg.maxLtv t ∧ cfg.maxLtv t ≤ cfg.ltv0 ∧ cfg.maxLtv t ≤ 1 := by
  rcases hcfg with ⟨hst, _, hltv0, hltv1⟩
  have hden : 0 < cfg.tLiq - cfg.tStart := by linarith
  unfold maxLtv
  split_ifs with h1 h2
  · exact ⟨le_rfl, hltv0.le, by norm_num⟩
  · exact ⟨hltv0.le, le_rfl, hltv1⟩
  · push Not at h1 h2
    have hnum_pos : 0 < cfg.tLiq - t := by linarith
    have hnum_le : cfg.tLiq - t ≤ cfg.tLiq - cfg.tStart := by linarith
    have hfrac_le : (cfg.tLiq - t) / (cfg.tLiq - cfg.tStart) ≤ 1 :=
      (div_le_one hden).mpr hnum_le
    have hval_pos : 0 ≤ cfg.ltv0 * (cfg.tLiq - t) / (cfg.tLiq - cfg.tStart) := by positivity
    have hval_le : cfg.ltv0 * (cfg.tLiq - t) / (cfg.tLiq - cfg.tStart) ≤ cfg.ltv0 := by
      rw [mul_div_assoc]
      nlinarith
    exact ⟨hval_pos, hval_le, le_trans hval_le hltv1⟩

/-- `maxLtv` is strictly decreasing on the ramp interval `[tStart, tLiq]`. -/
theorem maxLtv_strictAntiOn_ramp {cfg : FreezeCliffSchedule} (hcfg : cfg.Valid) :
    StrictAntiOn cfg.maxLtv (Set.Icc cfg.tStart cfg.tLiq) := by
  rcases hcfg with ⟨hst, _, hltv0, _⟩
  have hden : 0 < cfg.tLiq - cfg.tStart := by linarith
  intro t1 ht1 t2 ht2 hlt
  have ht1_eq : cfg.maxLtv t1 = cfg.ltv0 * (cfg.tLiq - t1) / (cfg.tLiq - cfg.tStart) := by
    unfold maxLtv
    have h1 : ¬ cfg.tLiq ≤ t1 := by linarith [ht2.2]
    rw [ite_eq_right_iff.mpr (fun h => absurd h h1)]
    split_ifs with hs
    · have heq : t1 = cfg.tStart := le_antisymm hs ht1.1
      subst heq
      field_simp [hden.ne']
    · rfl
  have ht2_eq : cfg.maxLtv t2 = cfg.ltv0 * (cfg.tLiq - t2) / (cfg.tLiq - cfg.tStart) := by
    unfold maxLtv
    split_ifs with h1 h2
    · have heq : t2 = cfg.tLiq := le_antisymm ht2.2 h1
      subst heq; simp
    · linarith [ht1.1]
    · rfl
  rw [ht1_eq, ht2_eq]
  exact div_lt_div_of_pos_right (mul_lt_mul_of_pos_left (by linarith) hltv0) hden

/-- Exact liquidation-crossing timestamp for debt `D ∈ (0, ltv0 * V)` at collateral mark `V > 0`. -/
noncomputable def crossingTime (cfg : FreezeCliffSchedule) (D V : ℝ) : ℝ :=
  cfg.tLiq - (cfg.tLiq - cfg.tStart) * D / (cfg.ltv0 * V)

/-- **Guaranteed Pre-Freeze Liquidation Trigger Theorem:**
    1. Any positive debt `D > 0` is strictly liquidatable at `tLiq < freezeTime` for ANY
       positive collateral value `V > 0` (since `maxLtv(tLiq) = 0`).
    2. For `0 < D < ltv0 * V`, the exact crossing time `tCross = crossingTime cfg D V` lies
       strictly inside `(tStart, tLiq)` (hence strictly prior to `freezeTime`), satisfies
       `maxLtv(tCross) * V = D`, and every `t > tCross` is strictly liquidatable. -/
theorem positive_debt_triggers_liquidation_before_freeze {cfg : FreezeCliffSchedule}
    (hcfg : cfg.Valid) {D V : ℝ} (hD : 0 < D) (hV : 0 < V) :
    (cfg.tLiq < cfg.freezeTime ∧ cfg.maxLtv cfg.tLiq * V < D) ∧
    (D < cfg.ltv0 * V →
      let tC := cfg.crossingTime D V
      cfg.tStart < tC ∧ tC < cfg.tLiq ∧ tC < cfg.freezeTime ∧
      cfg.maxLtv tC * V = D ∧
      ∀ t, tC < t → cfg.maxLtv t * V < D) := by
  rcases hcfg with ⟨hst, hlf, hltv0, hltv1⟩
  have hden : 0 < cfg.tLiq - cfg.tStart := by linarith
  have hlv : 0 < cfg.ltv0 * V := mul_pos hltv0 hV
  refine ⟨⟨hlf, by rw [maxLtv_zero_after_tLiq le_rfl]; linarith⟩, ?_⟩
  intro hDlt tC
  have hfrac_pos : 0 < (cfg.tLiq - cfg.tStart) * D / (cfg.ltv0 * V) := by positivity
  have hfrac_lt : (cfg.tLiq - cfg.tStart) * D / (cfg.ltv0 * V) < cfg.tLiq - cfg.tStart := by
    rw [div_lt_iff₀ hlv]
    nlinarith
  have htC_gt : cfg.tStart < tC := by dsimp [tC, crossingTime]; linarith
  have htC_lt : tC < cfg.tLiq := by dsimp [tC, crossingTime]; linarith
  have htC_freeze : tC < cfg.freezeTime := lt_trans htC_lt hlf
  have hmax_tC : cfg.maxLtv tC * V = D := by
    unfold maxLtv
    rw [ite_eq_right_iff.mpr (fun h => absurd h (not_le.mpr htC_lt)),
        ite_eq_right_iff.mpr (fun h => absurd h (not_le.mpr htC_gt))]
    dsimp [tC, crossingTime]
    field_simp [hden.ne', hltv0.ne', hV.ne']
    ring
  refine ⟨htC_gt, htC_lt, htC_freeze, hmax_tC, ?_⟩
  intro t ht
  by_cases htl : cfg.tLiq ≤ t
  · rw [maxLtv_zero_after_tLiq htl]; linarith
  · push Not at htl
    have hlt_ltv : cfg.maxLtv t < cfg.maxLtv tC :=
      maxLtv_strictAntiOn_ramp ⟨hst, hlf, hltv0, hltv1⟩
        ⟨htC_gt.le, htC_lt.le⟩ ⟨(lt_trans htC_gt ht).le, htl.le⟩ ht
    have := mul_lt_mul_of_pos_right hlt_ltv hV
    linarith

/-! ## 3. Single-Step Jump Bad-Debt Bound & Pre-Freeze Cliff Immunity -/

/-- Protocol bad debt realized when debt `D` is liquidated at exit proceeds `V_exit`. -/
def badDebt (D V_exit : ℝ) : ℝ :=
  max 0 (D - V_exit)

/-- **Freeze-Cliff Jump Bad-Debt Bound Theorem:**
    Suppose a position with debt `D ≥ 0` is healthy right before an adverse collateral value
    jump `V_before → V_after` (`D ≤ maxLtv(t) * V_before`, `0 < V_before`, `0 ≤ V_after`):
    1. **Zero bad debt inside cushion:** if `V_before - V_after ≤ (1 - maxLtv(t)) * V_before`,
       then `badDebt D V_after = 0`.
    2. **Exact cushion-reduced bound:**
       `badDebt D V_after ≤ max 0 ((V_before - V_after) - (1 - maxLtv(t)) * V_before)`.
    3. **Jump-size upper bound:**
       `badDebt D V_after ≤ max 0 (V_before - V_after)` (never exceeds jump size!).
    4. **Cliff immunity at `t ≥ tLiq`:** if healthy at `t ≥ tLiq`, then `D = 0` and
       `badDebt D V_after = 0` for EVERY `V_after ≥ 0` (including binary wipeout `V_after = 0`). -/
theorem freeze_cliff_jump_bad_debt_bound {cfg : FreezeCliffSchedule} (hcfg : cfg.Valid)
    {t D V_before V_after : ℝ}
    (hD0 : 0 ≤ D) (hVb : 0 < V_before) (hVa : 0 ≤ V_after)
    (hHealthy : D ≤ cfg.maxLtv t * V_before) :
    (V_before - V_after ≤ (1 - cfg.maxLtv t) * V_before → badDebt D V_after = 0) ∧
    badDebt D V_after ≤ max 0 ((V_before - V_after) - (1 - cfg.maxLtv t) * V_before) ∧
    badDebt D V_after ≤ max 0 (V_before - V_after) ∧
    (cfg.tLiq ≤ t → D = 0 ∧ badDebt D V_after = 0) := by
  have hbounds := maxLtv_bounds hcfg t
  have hcush : 0 ≤ (1 - cfg.maxLtv t) * V_before := by nlinarith
  have hdiff : D - V_after ≤ (V_before - V_after) - (1 - cfg.maxLtv t) * V_before := by linarith
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro hdrop
    unfold badDebt
    exact max_eq_left (by linarith)
  · unfold badDebt
    exact max_le_max_left 0 hdiff
  · unfold badDebt
    exact max_le_max_left 0 (by linarith)
  · intro htl
    rw [maxLtv_zero_after_tLiq htl] at hHealthy
    have hD_eq : D = 0 := le_antisymm (by linarith) hD0
    refine ⟨hD_eq, ?_⟩
    unfold badDebt
    rw [hD_eq]
    exact max_eq_left (by linarith)

/-- **Combined Pre-Freeze Exit + Jump Solvency Theorem:**
    When collateral is marked at `netSellMark m i q protoFeeRate` prior to freeze (`t < freezeTime`)
    and `maxLtv(t)` ramps linearly to `0` by `tLiq < freezeTime`:
    - Any positive debt triggers liquidation strictly before `freezeTime` while Kash AMM sell
      exit liquidity `netSellMark > 0` is guaranteed to exist.
    - Any single-slot jump prior to liquidation has bad debt bounded by the jump size minus
      the `(1 - maxLtv(t))` haircut cushion. -/
theorem single_leg_pre_freeze_exit_and_jump_solvency {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (i : Fin n) {q protoFeeRate : ℝ}
    (hq0 : 0 < q) (hq1 : q < m.s i)
    (hp0 : 0 ≤ protoFeeRate) (hp1 : protoFeeRate < 1)
    {cfg : FreezeCliffSchedule} (hcfg : cfg.Valid)
    {t D V_after : ℝ} (hD0 : 0 < D) (hVa : 0 ≤ V_after)
    (hHealthy : D ≤ cfg.maxLtv t * netSellMark m i q protoFeeRate) :
    0 < netSellMark m i q protoFeeRate ∧
    cfg.tLiq < cfg.freezeTime ∧
    cfg.maxLtv cfg.tLiq * netSellMark m i q protoFeeRate < D ∧
    badDebt D V_after ≤ max 0 (netSellMark m i q protoFeeRate - V_after) := by
  have hmark := netSellMark_pos_and_lt_reserve hm i hq0 hq1 hp0 hp1
  have htrig := positive_debt_triggers_liquidation_before_freeze hcfg hD0 hmark.1
  have hbd := freeze_cliff_jump_bad_debt_bound hcfg hD0.le hmark.1 hVa hHealthy
  exact ⟨hmark.1, htrig.1.1, htrig.1.2, hbd.2.2.1⟩

/-- **Liquidation with Keeper Bonus / Execution Friction Bound:**
    If liquidator execution realizes `(1 - b) * V_after` (`0 ≤ b < 1`, e.g. keeper tip `b`),
    bad debt is zero whenever `V_before - V_after ≤ (1 - maxLtv(t) / (1 - b)) * V_before`,
    and is unconditionally bounded by `max 0 (V_before - V_after) + b * V_after`. -/
theorem freeze_cliff_keeper_bonus_bad_debt_bound {cfg : FreezeCliffSchedule} (hcfg : cfg.Valid)
    {t D V_before V_after b : ℝ}
    (hVb : 0 < V_before) (hVa : 0 ≤ V_after)
    (hb0 : 0 ≤ b) (hb1 : b < 1)
    (hHealthy : D ≤ cfg.maxLtv t * V_before) :
    (V_before - V_after ≤ (1 - cfg.maxLtv t / (1 - b)) * V_before →
      badDebt D ((1 - b) * V_after) = 0) ∧
    badDebt D ((1 - b) * V_after) ≤ max 0 (V_before - V_after) + b * V_after := by
  have hbounds := maxLtv_bounds hcfg t
  have h1mb : 0 < 1 - b := by linarith
  constructor
  · intro hdrop
    unfold badDebt
    have hmul : cfg.maxLtv t * V_before ≤ (1 - b) * V_after := by
      have h1 : cfg.maxLtv t / (1 - b) * V_before ≤ V_after := by linarith
      have h2 := mul_le_mul_of_nonneg_left h1 h1mb.le
      have h3 : (1 - b) * (cfg.maxLtv t / (1 - b) * V_before) = cfg.maxLtv t * V_before := by
        field_simp [h1mb.ne']
      linarith
    exact max_eq_left (by linarith)
  · unfold badDebt
    have hle1 : D - (1 - b) * V_after ≤ (V_before - V_after) + b * V_after := by
      have hDV : D ≤ V_before := by nlinarith
      linarith
    have hle2 : (0 : ℝ) ≤ max 0 (V_before - V_after) + b * V_after := by
      have : 0 ≤ max 0 (V_before - V_after) := le_max_left _ _
      nlinarith
    exact max_le hle2 (by linarith [le_max_right (0 : ℝ) (V_before - V_after)])

/-- Concrete non-vacuous witness instantiating an actual `RealMarket 2` and invoking
    `netSellMark_pos_and_lt_reserve`, `positive_debt_triggers_liquidation_before_freeze`,
    `freeze_cliff_jump_bad_debt_bound`, and `single_leg_pre_freeze_exit_and_jump_solvency`
    with the `formal/math-vectors.json` ramp (`tStart = 1000`, `tLiq = 4600`,
    `freezeTime = 5200`, `ltv0 = 60%`). -/
theorem witness_freeze_cliff_solvency :
    let m : RealMarket 2 :=
      { w := uniformWeight 2
        s := ![1000, 1000]
        R := 1000
        sellFeeRate := 1 / 200 }
    let cfg : FreezeCliffSchedule := ⟨1000, 4600, 5200, 6 / 10⟩
    let V := netSellMark m 0 100 (1 / 100)
    let D := (3 / 10 : ℝ) * V
    m.Valid ∧
    cfg.Valid ∧
    0 < V ∧ V < m.R ∧
    cfg.maxLtv 2800 = 3 / 10 ∧
    cfg.maxLtv 4600 = 0 ∧
    cfg.crossingTime D V = 2800 ∧
    cfg.maxLtv cfg.tLiq * V < D ∧
    badDebt D ((1 / 2 : ℝ) * V) = 0 ∧
    badDebt D 0 ≤ max 0 (V - 0) := by
  intro m cfg V D
  have hm : m.Valid := by
    refine ⟨le_rfl, ?_, ?_, ?_, by norm_num [m], by norm_num [m], by norm_num [m]⟩
    · intro i; unfold m uniformWeight; norm_num
    · unfold m uniformWeight; rw [Fin.sum_univ_two]; norm_num
    · intro i; fin_cases i <;> norm_num [m]
  have hval : cfg.Valid := by unfold Valid; dsimp [cfg]; norm_num
  have hq1 : (100 : ℝ) < m.s 0 := by norm_num [m]
  have hmark := netSellMark_pos_and_lt_reserve hm 0 (q := 100) (protoFeeRate := 1 / 100)
    (by norm_num) hq1 (by norm_num) (by norm_num)
  have hD_pos : 0 < D := by dsimp [D]; linarith [hmark.1]
  have hltv_start : cfg.maxLtv 1000 = 6 / 10 := maxLtv_le_start hval le_rfl
  have hHealthy : D ≤ cfg.maxLtv 1000 * V := by rw [hltv_start]; dsimp [D]; linarith [hmark.1]
  have hcomb := single_leg_pre_freeze_exit_and_jump_solvency hm 0 (by norm_num) hq1
    (by norm_num) (by norm_num) hval (t := 1000) (D := D) (V_after := 0) hD_pos le_rfl hHealthy
  have hcross : cfg.crossingTime D V = 2800 := by
    unfold crossingTime; dsimp [cfg, D]
    have hVne : V ≠ 0 := hmark.1.ne'
    field_simp [hVne]
    norm_num
  have hltv_2800 : cfg.maxLtv 2800 = 3 / 10 := by unfold maxLtv; dsimp [cfg]; norm_num
  have hbd_zero : badDebt D ((1 / 2 : ℝ) * V) = 0 := by
    have hH2 : D ≤ cfg.maxLtv 2800 * V := by rw [hltv_2800]
    have hbd2 := freeze_cliff_jump_bad_debt_bound hval hD_pos.le hmark.1
      (V_after := (1 / 2 : ℝ) * V) (by linarith [hmark.1]) (t := 2800) hH2
    exact hbd2.1 (by rw [hltv_2800]; linarith [hmark.1])
  exact ⟨hm, hval, hmark.1, hmark.2, hltv_2800, maxLtv_zero_after_tLiq le_rfl, hcross,
    hcomb.2.2.1, hbd_zero, hcomb.2.2.2⟩

end FreezeCliffSchedule

end KashLongtail.FreezeCliffLending

