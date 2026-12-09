import Mathlib.Tactic
import KashCore.Defs
import KashLongtail.FreezeCliffLending
import KashLongtail.CascadeBand

/-!
# Machine-Checked Integer Parity Vectors (`formal/math-vectors.json`)

Machine-checks deterministic `Nat` integer test vectors from `formal/math-vectors.json`
directly against `KashCore.Defs`, `FreezeCliffLending`, and `CascadeBand` using strictly
kernel-verified arithmetic (`norm_num` / `decide` / `isqrt_eq_of_bounds`, zero `native_decide`,
zero custom axioms):
1. Genesis (`gen_2_min_seed`, `gen_3_100_odd_weight`, `max_outcomes_100` weights).
2. Exact buy quote (`buyQuote`) & protocol fee (`protocolFee`).
3. Sell-fee `λ` accretion drift (`lambda_drift_sellfee_50bps` Round 1: `1.0 → 1.002475`).
4. Multi-winner `winning_mask` (`k = 2, 5` out of `n = 5`) kSET floor (`ksetFloorExactLower`)
   and payout (`redemptionWad`) strict dominance.
5. Cancellation-vs-resolution multi-winner crossover computed directly via
   `KashCore.snapshotRefundWad` and `KashCore.redemptionWad`.
6. Senior/Junior tranche pro-rata floor conservation & dust safety (`sum_claims ≤ total_redeemed`).
7. Freeze-cliff collateral `KashCore.sellQuote` + `FreezeCliffSchedule.maxLtv` + `CascadeBand`
   definitions (`secondaryTriCost`, `triTax`, `supTax`, `cascadeBreakEven`).
8. Perp manipulation floor (`$20` thin-pool vulnerability vs `$100k` deep-pool shield via `isqrt`).
-/

namespace KashLongtail.Vectors

open KashCore KashLongtail.FreezeCliffLending KashLongtail.CascadeBand

/-- Fast zero-axiom bracket proof for exact integer floor square root `KashCore.isqrt n = r`. -/
theorem isqrt_eq_of_bounds {n r : ℕ} (h1 : r * r ≤ n) (h2 : n < (r + 1) * (r + 1)) :
    isqrt n = r := by
  unfold isqrt
  exact le_antisymm (Nat.lt_succ_iff.mp (Nat.sqrt_lt'.mpr (by rw [sq]; exact h2))) (Nat.le_sqrt.mpr h1)

/-- Exact integer ceiling square root `⌈√x⌉`. -/
def ceilIsqrt (x : ℕ) : ℕ :=
  let r := isqrt x
  if r * r = x then r else r + 1

/-- Exact conservative integer kSET floor for `k` winners out of `n`:
    `⌊k * q * R / ceilIsqrt(k * n * A)⌋`. -/
def ksetFloorExactLower (reserve aggregate n q k : ℕ) : ℕ :=
  (k * q * reserve) / ceilIsqrt (k * n * aggregate)

theorem ceilIsqrt_eq_of_perfect {x r : ℕ} (h : r * r = x) : ceilIsqrt x = r := by
  unfold ceilIsqrt
  have hsq : isqrt x = r := isqrt_eq_of_bounds (le_of_eq h) (by nlinarith)
  rw [hsq, ite_eq_left_iff.mpr (fun hn => absurd h hn)]

theorem ceilIsqrt_eq_of_strict {x r : ℕ} (h1 : r * r < x) (h2 : x < (r + 1) * (r + 1)) :
    ceilIsqrt x = r + 1 := by
  unfold ceilIsqrt
  have hsq : isqrt x = r := isqrt_eq_of_bounds (le_of_lt h1) h2
  rw [hsq, ite_eq_right_iff.mpr (fun heq => absurd heq (ne_of_lt h1))]

/-! ## 1. Genesis Vectors (`gen_2_min_seed`, `gen_3_100_odd_weight`, `max_outcomes_100`) -/

theorem vec_genesis_2_min_seed :
    weight 2 0 = 500000000000000000 ∧
    weight 2 1 = 500000000000000000 ∧
    seedWad 20000000 = 20000000000000000000 ∧
    aggregate [20000000000000000000, 20000000000000000000] =
      400000000000000000000000000000000000000 ∧
    isqrt 400000000000000000000000000000000000000 = 20000000000000000000 ∧
    liquidityCoefficient 20000000000000000000 400000000000000000000000000000000000000 = WAD ∧
    ksetFloorExactLower 20000000000000000000 400000000000000000000000000000000000000 2 WAD 1 =
      707106781186547524 := by
  have hroot : isqrt 400000000000000000000000000000000000000 = 20000000000000000000 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  have hceil : ceilIsqrt (1 * 2 * 400000000000000000000000000000000000000) =
      28284271247461900977 :=
    ceilIsqrt_eq_of_strict (r := 28284271247461900976) (by norm_num) (by norm_num)
  refine ⟨?_, ?_, ?_, ?_, hroot, ?_, ?_⟩
  · unfold weight WAD; norm_num
  · unfold weight WAD; norm_num
  · unfold seedWad USDC_TO_WAD; norm_num
  · decide
  · unfold liquidityCoefficient mulDiv WAD; rw [hroot]; norm_num
  · unfold ksetFloorExactLower WAD; rw [hceil]; norm_num

theorem vec_genesis_3_odd_weight :
    weight 3 0 = 333333333333333333 ∧
    weight 3 1 = 333333333333333333 ∧
    weight 3 2 = 333333333333333334 ∧
    weight 3 0 + weight 3 1 + weight 3 2 = WAD ∧
    weight 100 0 = 10000000000000000 ∧
    weight 100 99 = 10000000000000000 ∧
    ksetFloorExactLower 100000000000000000000 10000000000000000000000000000000000000000 3 WAD 1 =
      577350269189625764 := by
  have hceil3 : ceilIsqrt (1 * 3 * 10000000000000000000000000000000000000000) =
      173205080756887729353 :=
    ceilIsqrt_eq_of_strict (r := 173205080756887729352) (by norm_num) (by norm_num)
  refine ⟨?_, ?_, ?_, ?_, ?_, ?_, ?_⟩
  · unfold weight WAD; norm_num
  · unfold weight WAD; norm_num
  · unfold weight WAD; norm_num
  · unfold weight WAD; norm_num
  · unfold weight WAD; norm_num
  · unfold weight WAD; norm_num
  · unfold ksetFloorExactLower WAD; rw [hceil3]; norm_num

/-! ## 2. Exact Buy Quote Vector (`binary_100_mixed_sequence`) -/

theorem vec_buy_step_0 :
    protocolFee 50000000 100 = 500000 ∧
    buyQuote 10000000000000000000000000000000000000000
      100000000000000000000 500000000000000000 100000000000000000000
      49500000000000000000 =
      { quoteAggregate := 22350250000000000000000000000000000000000
        discriminant := 34700500000000000000000000000000000000000
        tokensWad := 86280702167454801549 } := by
  have hroot : isqrt 34700500000000000000000000000000000000000 = 186280702167454801549 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  constructor
  · unfold protocolFee mulDiv BPS; norm_num
  · unfold buyQuote mulDiv WAD
    have hfirst :
        10000000000000000000000000000000000000000 *
          (100000000000000000000 + 49500000000000000000) /
          100000000000000000000 = 14950000000000000000000000000000000000000 := by norm_num
    have hq :
        14950000000000000000000000000000000000000 *
          (100000000000000000000 + 49500000000000000000) /
          100000000000000000000 = 22350250000000000000000000000000000000000 := by norm_num
    have hd :
        100000000000000000000 * 100000000000000000000 +
          (22350250000000000000000000000000000000000 -
            10000000000000000000000000000000000000000) * 10 ^ 18 / 500000000000000000 =
          34700500000000000000000000000000000000000 := by norm_num
    simp only [hfirst, hq, hd, hroot]

/-! ## 3. Sell-Fee Lambda Drift Vector (`lambda_drift_sellfee_50bps` Round 1) -/

theorem vec_lambda_drift_round_1 :
    let A0 := 1000000000000000000000000000000000000000000
    let R0 := 1000000000000000000000
    let bq := buyQuote A0 R0 500000000000000000 R0 495000000000000000000
    let s1 := R0 + bq.tokensWad
    let A1 := replaceTerm A0 500000000000000000 R0 s1
    let R1 := R0 + 495000000000000000000
    let sq := sellQuote A1 R1 500000000000000000 s1 bq.tokensWad 50
    let grossUsdc := toUsdc sq.netWad
    let R2 := R1 - grossUsdc * USDC_TO_WAD
    let A2 := replaceTerm A1 500000000000000000 s1 R0
    bq.tokensWad = 862807021674548015498 ∧
    sq.releaseWad = 494999999999999999999 ∧
    sq.netWad = 492525000000000000000 ∧
    grossUsdc = 492525000 ∧
    liquidityCoefficient R2 A2 = 1002475000000000000 ∧
    WAD < liquidityCoefficient R2 A2 := by
  have hb_root : isqrt 3470050000000000000000000000000000000000000 = 1862807021674548015498 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  have hA1_root : isqrt 2235024999999999999998798724064145024094002 = 1494999999999999999999 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  have hA0_root : isqrt 1000000000000000000000000000000000000000000 = 1000000000000000000000 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  have hbq :
      (buyQuote 1000000000000000000000000000000000000000000
        1000000000000000000000 500000000000000000 1000000000000000000000
        495000000000000000000).tokensWad = 862807021674548015498 := by
    unfold buyQuote mulDiv WAD
    have h1 :
        1000000000000000000000000000000000000000000 *
          (1000000000000000000000 + 495000000000000000000) /
          1000000000000000000000 = 1495000000000000000000000000000000000000000 := by norm_num
    have h2 :
        1495000000000000000000000000000000000000000 *
          (1000000000000000000000 + 495000000000000000000) /
          1000000000000000000000 = 2235025000000000000000000000000000000000000 := by norm_num
    have h3 :
        1000000000000000000000 * 1000000000000000000000 +
          (2235025000000000000000000000000000000000000 -
            1000000000000000000000000000000000000000000) * 10 ^ 18 / 500000000000000000 =
          3470050000000000000000000000000000000000000 := by norm_num
    simp only [h1, h2, h3, hb_root]
  have hA1 :
      replaceTerm 1000000000000000000000000000000000000000000 500000000000000000
        1000000000000000000000 (1000000000000000000000 + 862807021674548015498) =
      2235024999999999999998798724064145024094002 := by
    unfold replaceTerm term mulDiv WAD; norm_num
  have hsq :
      sellQuote 2235024999999999999998798724064145024094002
        (1000000000000000000000 + 495000000000000000000)
        500000000000000000
        (1000000000000000000000 + 862807021674548015498)
        862807021674548015498 50 =
      { quoteAggregate := 1000000000000000000000000000000000000000000
        releaseWad := 494999999999999999999
        netWad := 492525000000000000000 } := by
    unfold sellQuote mulDiv WAD BPS
    have hrem :
        500000000000000000 *
          (862807021674548015498 *
            (2 * (1000000000000000000000 + 862807021674548015498) -
              862807021674548015498)) / 10 ^ 18 =
        1235024999999999999998798724064145024094002 := by norm_num
    have hqA :
        2235024999999999999998798724064145024094002 -
          1235024999999999999998798724064145024094002 =
        1000000000000000000000000000000000000000000 := by norm_num
    simp only [hrem, hqA, hA1_root, hA0_root]
  have hA2 :
      replaceTerm 2235024999999999999998798724064145024094002 500000000000000000
        (1000000000000000000000 + 862807021674548015498) 1000000000000000000000 =
      1000000000000000000000000000000000000000000 := by
    unfold replaceTerm term mulDiv WAD; norm_num
  dsimp only
  rw [hbq, hA1, hsq, hA2]
  have hgross : toUsdc 492525000000000000000 = 492525000 := by unfold toUsdc USDC_TO_WAD; norm_num
  have hlam :
      liquidityCoefficient
        (1000000000000000000000 + 495000000000000000000 - 492525000 * USDC_TO_WAD)
        1000000000000000000000000000000000000000000 = 1002475000000000000 := by
    unfold liquidityCoefficient mulDiv WAD USDC_TO_WAD
    rw [hA0_root]
    norm_num
  refine ⟨rfl, rfl, rfl, hgross, ?_, ?_⟩
  · rw [hgross]; exact hlam
  · rw [hgross, hlam]; unfold WAD; norm_num

/-! ## 4. Multi-Winner `winning_mask` Vectors (`mw_k2_top2`, `mw_k5_all`) -/

theorem vec_multi_winner_k2_k5 :
    let R := 1487000000000000000000
    let A := 2211168999999999999998362621079971302618794
    let sumWin2 := 4361815757574410772913
    let sumWin5 := 5971412797914705256389
    ksetFloorExactLower R A 5 WAD 2 = 632455532033675866 ∧
    redemptionWad R (2 * WAD) sumWin2 = 681826139684045283 ∧
    ksetFloorExactLower R A 5 WAD 2 < redemptionWad R (2 * WAD) sumWin2 ∧
    ksetFloorExactLower R A 5 WAD 5 = 1000000000000000000 ∧
    redemptionWad R (5 * WAD) sumWin5 = 1245098982705800939 ∧
    ksetFloorExactLower R A 5 WAD 5 < redemptionWad R (5 * WAD) sumWin5 := by
  have hc2 : ceilIsqrt (2 * 5 * 2211168999999999999998362621079971302618794) =
      4702306880670380066681 :=
    ceilIsqrt_eq_of_strict (r := 4702306880670380066680) (by norm_num) (by norm_num)
  have hc5 : ceilIsqrt (5 * 5 * 2211168999999999999998362621079971302618794) =
      7434999999999999999998 :=
    ceilIsqrt_eq_of_strict (r := 7434999999999999999997) (by norm_num) (by norm_num)
  have hf2 : ksetFloorExactLower 1487000000000000000000
      2211168999999999999998362621079971302618794 5 WAD 2 = 632455532033675866 := by
    unfold ksetFloorExactLower WAD; rw [hc2]; norm_num
  have hf5 : ksetFloorExactLower 1487000000000000000000
      2211168999999999999998362621079971302618794 5 WAD 5 = 1000000000000000000 := by
    unfold ksetFloorExactLower WAD; rw [hc5]; norm_num
  have hp2 : redemptionWad 1487000000000000000000 (2 * WAD) 4361815757574410772913 =
      681826139684045283 := by
    unfold redemptionWad mulDiv WAD; norm_num
  have hp5 : redemptionWad 1487000000000000000000 (5 * WAD) 5971412797914705256389 =
      1245098982705800939 := by
    unfold redemptionWad mulDiv WAD; norm_num
  dsimp only
  rw [hf2, hf5, hp2, hp5]
  norm_num

/-! ## 5. Cancellation-vs-Resolution Crossover via `KashCore.snapshotRefundWad` -/

theorem vec_cancel_beats_multi_winner_01 :
    let snap : Snapshot :=
      { reserve := 1288000000000000000000
        aggregate := 1658943999999999999998894157435267807094642
        supplies := [1710626493422804440261, 1428491862069924429861, 100000000000000000000] }
    let sumWin01 := 1710626493422804440261 + 1428491862069924429861
    snapshotRefundWad snap 0 WAD = 442708719829918332 ∧
    redemptionWad snap.reserve WAD sumWin01 = 410306287988886690 ∧
    redemptionWad snap.reserve WAD sumWin01 < snapshotRefundWad snap 0 WAD := by
  have href :
      snapshotRefundWad
        { reserve := 1288000000000000000000
          aggregate := 1658943999999999999998894157435267807094642
          supplies := [1710626493422804440261, 1428491862069924429861, 100000000000000000000] }
        0 WAD = 442708719829918332 := by
    decide
  have hred :
      redemptionWad 1288000000000000000000 WAD
        (1710626493422804440261 + 1428491862069924429861) = 410306287988886690 := by
    unfold redemptionWad mulDiv WAD; norm_num
  dsimp only
  rw [href, hred]
  norm_num

/-! ## 6. Tranche Waterfall Dust Safety Vectors -/

theorem vec_tranches_conservation_and_dust :
    let U := 100000000000000000000
    let cap0 := mulDiv U WAD (WAD * USDC_TO_WAD)
    let T0 := 145000000
    let S0 := min T0 cap0
    let J0 := T0 - S0
    let sc0 := [33333333333333333333, 33333333333333333333, 33333333333333333334].map (fun h => mulDiv h S0 U)
    let jc0 := [70000000000000000000, 30000000000000000000].map (fun h => mulDiv h J0 U)
    let T1 := 73456789
    let S1 := min T1 cap0
    let J1 := T1 - S1
    let sc1 := [11111111111111111111, 22222222222222222222, 66666666666666666667].map (fun h => mulDiv h S1 U)
    S0 = 100000000 ∧ J0 = 45000000 ∧ sc0.sum = 99999999 ∧ jc0.sum = 45000000 ∧
    sc0.sum + jc0.sum ≤ T0 ∧
    S1 = 73456789 ∧ J1 = 0 ∧ sc1.sum = 73456787 ∧ sc1.sum ≤ T1 := by
  unfold mulDiv WAD USDC_TO_WAD
  norm_num [List.map, List.sum]

/-! ## 7. Freeze-Cliff `sellQuote` + `FreezeCliffSchedule.maxLtv` + `CascadeBand` Vectors -/

theorem vec_freeze_cliff_and_cascade_band :
    let sq := sellQuote 8880399999999999999997343366536649344679244
      2980000000000000000000 500000000000000000 4093995603319573668933
      500000000000000000000 50
    let grossUsdc := toUsdc sq.netWad
    let netUsdc := grossUsdc - protocolFee grossUsdc 100
    let cfg : FreezeCliffSchedule := ⟨1000, 4600, 5200, 6 / 10⟩
    sq.releaseWad = 342121648305173803284 ∧
    sq.netWad = 340411040063647934268 ∧
    netUsdc = 337006930 ∧
    cfg.maxLtv 1000 = 6 / 10 ∧
    cfg.maxLtv 2800 = 3 / 10 ∧
    cfg.maxLtv 4600 = 0 ∧
    secondaryTriCost 2 0 (25 / 10000) (10 / 10000) < 250 / 10000 ∧
    triTax 2 0 (25 / 10000) < 150 / 10000 ∧
    3 * supTax 0 (25 / 10000) 0 < 150 / 10000 ∧
    (100 / 10000 : ℝ) < cascadeBreakEven (25 / 10000) (10 / 10000) 1 ∧
    ¬ (triTax 2 0 (100 / 10000) < 150 / 10000) ∧
    ¬ (secondaryTriCost 2 0 (120 / 10000) (20 / 10000) < 250 / 10000) := by
  have hrA : isqrt 8880399999999999999997343366536649344679244 = 2979999999999999999999 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  have hrqA : isqrt 6958402198340213165530843366536649344679244 = 2637878351694826196715 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  have hsq :
      sellQuote 8880399999999999999997343366536649344679244
        2980000000000000000000 500000000000000000 4093995603319573668933
        500000000000000000000 50 =
      { quoteAggregate := 6958402198340213165530843366536649344679244
        releaseWad := 342121648305173803284
        netWad := 340411040063647934268 } := by
    unfold sellQuote mulDiv WAD BPS
    have hrem :
        500000000000000000 *
          (500000000000000000000 *
            (2 * 4093995603319573668933 - 500000000000000000000)) / 10 ^ 18 =
        1921997801659786834466500000000000000000000 := by norm_num
    have hqA :
        8880399999999999999997343366536649344679244 -
          1921997801659786834466500000000000000000000 =
        6958402198340213165530843366536649344679244 := by norm_num
    simp only [hrem, hqA, hrA, hrqA]
  dsimp only
  rw [hsq]
  refine ⟨rfl, rfl, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_⟩
  · unfold toUsdc protocolFee mulDiv USDC_TO_WAD BPS; norm_num
  · unfold FreezeCliffSchedule.maxLtv; norm_num
  · unfold FreezeCliffSchedule.maxLtv; norm_num
  · unfold FreezeCliffSchedule.maxLtv; norm_num
  · unfold secondaryTriCost triTax; norm_num
  · unfold triTax; norm_num
  · unfold supTax; norm_num
  · unfold cascadeBreakEven breakEvenShock; norm_num
  · unfold triTax; norm_num
  · unfold secondaryTriCost triTax; norm_num

/-! ## 8. Perp Manipulation Floor Vectors (`thin_20_seed_pump_50_to_80` vs `deep_100k_pump_50_to_80`) -/

theorem vec_perp_manipulation_floor :
    let R_thin := 20000000000000000000
    let R1_thin := isqrt (R_thin * R_thin * 5000 / 2000)
    let dR_thin := R1_thin - R_thin
    let buy_thin := (dR_thin * BPS + (BPS - 100 - 1)) / (BPS - 100)
    let sell_thin := (dR_thin * (BPS - 50) / BPS) * (BPS - 100) / BPS
    let rt_thin := buy_thin - sell_thin
    let ext_thin := 1000000000 * USDC_TO_WAD * 3000 / (BPS * 60)
    let R_deep := 100000000000000000000000
    let R1_deep := isqrt (R_deep * R_deep * 5000 / 2000)
    let dR_deep := R1_deep - R_deep
    let buy_deep := (dR_deep * BPS + (BPS - 100 - 1)) / (BPS - 100)
    let sell_deep := (dR_deep * (BPS - 50) / BPS) * (BPS - 100) / BPS
    let rt_deep := buy_deep - sell_deep
    let ext_deep := 50000000000 * USDC_TO_WAD * 3000 / (BPS * 60)
    R1_thin = 31622776601683793319 ∧
    dR_thin = 11622776601683793319 ∧
    rt_thin = 291162294050564563 ∧
    ext_thin = 5000000000000000000 ∧
    rt_thin < ext_thin ∧
    R1_deep = 158113883008418966599944 ∧
    dR_deep = 58113883008418966599944 ∧
    rt_deep = 1455811470252822809256 ∧
    ext_deep = 250000000000000000000 ∧
    ext_deep < rt_deep := by
  have hr_thin :
      isqrt (20000000000000000000 * 20000000000000000000 * 5000 / 2000) =
        31622776601683793319 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  have hr_deep :
      isqrt (100000000000000000000000 * 100000000000000000000000 * 5000 / 2000) =
        158113883008418966599944 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  dsimp only
  rw [hr_thin, hr_deep]
  unfold BPS USDC_TO_WAD
  norm_num

end KashLongtail.Vectors

