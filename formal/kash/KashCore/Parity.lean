import KashCore.VaultSolvency

/-!
# Bit-Exact Kernel Parity Theorems (`@kashdao/protocol-sdk@0.4.2` & `formal/math-vectors.json`)

Machine-checks exact integer equality (0 wei discrepancy) between `KashCore` `Nat`
definitions (`genesis`, `weight`, `aggregate`, `buyQuote`, `buyMarket`, `sellQuote`,
`sellMarket`, `marginalPrice`, `capitalShares`, `liquidityCoefficient`, `resolveMarket`,
`resolvedPayout`, `cancelMarket`, `snapshotRefundWad`, `cancelledPayout`, `WrapVault`)
and the canonical vectors from `@kashdao/protocol-sdk@0.4.2` (`pythag-math/kash-curve.ts`)
and `formal/math-vectors.json`.

Uses ONLY kernel arithmetic (`norm_num` + `isqrt_eq_of_bounds`), with ZERO `native_decide`
and ZERO non-standard axioms.
-/

namespace KashCore

/-- Fast kernel-sound characterization of floor `isqrt v = k` from `k^2 ≤ v < (k+1)^2`. -/
lemma isqrt_eq_of_bounds {v k : ℕ} (h1 : k * k ≤ v) (h2 : v < (k + 1) * (k + 1)) :
    isqrt v = k := by
  have hle : k ≤ isqrt v := Nat.le_sqrt.mpr h1
  have hlt : isqrt v < k + 1 := by
    by_contra h
    have hk : k + 1 ≤ isqrt v := by omega
    have hsq : (k + 1) * (k + 1) ≤ isqrt v * isqrt v := Nat.mul_le_mul hk hk
    have hle_v : isqrt v * isqrt v ≤ v := isqrt_sq_le v
    omega
  omega

/-- Bit-exact parity: 3-outcome odd weight remainder absorbed by final outcome (`weight(3, 2)`). -/
theorem parity_weight_3_odd :
    weight 3 0 = 333333333333333333 ∧
    weight 3 1 = 333333333333333333 ∧
    weight 3 2 = 333333333333333334 ∧
    weight 3 0 + weight 3 1 + weight 3 2 = WAD := by
  norm_num [weight, WAD]

/-- Bit-exact parity: 2-outcome minimum seed genesis (`gen_2_min_seed`, 20 USDC). -/
theorem parity_genesis_2_min_seed :
    let m := genesis 2 20000000 100 50
    m.reserve = 20000000000000000000 ∧
    m.aggregate = 400000000000000000000000000000000000000 ∧
    m.supplies = [20000000000000000000, 20000000000000000000] ∧
    capitalShares m.supplies = [500000000000000000, 500000000000000000] ∧
    marginalPrice m.reserve m.aggregate (weight 2 0) 20000000000000000000 = 500000000000000000 := by
  decide

/-- Bit-exact parity: step 1 of `binary_100_mixed_sequence` (buy 50 USDC on outcome 0). -/
theorem parity_buy_binary_100_step1 :
    let m0 := genesis 2 100000000 100 50
    let fee := protocolFee 50000000 100
    let incoming := (50000000 - fee) * USDC_TO_WAD
    let q := buyQuote m0.aggregate m0.reserve (weight 2 0) 100000000000000000000 incoming
    fee = 500000 ∧
    incoming = 49500000000000000000 ∧
    q.quoteAggregate = 22350250000000000000000000000000000000000 ∧
    q.discriminant = 34700500000000000000000000000000000000000 ∧
    q.tokensWad = 86280702167454801549 := by
  have hagg : (genesis 2 100000000 100 50).aggregate = 10000000000000000000000000000000000000000 := by
    decide
  have hres : (genesis 2 100000000 100 50).reserve = 100000000000000000000 := by
    unfold genesis seedWad USDC_TO_WAD
    norm_num
  have hfee : protocolFee 50000000 100 = 500000 := by
    unfold protocolFee mulDiv BPS
    norm_num
  have hinc : (50000000 - protocolFee 50000000 100) * USDC_TO_WAD = 49500000000000000000 := by
    rw [hfee]
    unfold USDC_TO_WAD
    norm_num
  have hw0 : weight 2 0 = 500000000000000000 := by
    unfold weight WAD
    norm_num
  have hroot : isqrt 34700500000000000000000000000000000000000 = 186280702167454801549 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  refine ⟨hfee, hinc, ?_, ?_, ?_⟩
  · unfold buyQuote
    rw [hagg, hres, hinc]
    unfold mulDiv
    norm_num
  · unfold buyQuote
    rw [hagg, hres, hinc, hw0]
    unfold mulDiv WAD
    norm_num
  · unfold buyQuote
    rw [hagg, hres, hinc, hw0]
    have hdisc :
        100000000000000000000 * 100000000000000000000 +
          mulDiv (mulDiv (mulDiv 10000000000000000000000000000000000000000
              (100000000000000000000 + 49500000000000000000) 100000000000000000000)
            (100000000000000000000 + 49500000000000000000) 100000000000000000000 -
            10000000000000000000000000000000000000000) WAD 500000000000000000 =
          34700500000000000000000000000000000000000 := by
      unfold mulDiv WAD
      norm_num
    dsimp only
    rw [hdisc, hroot]

/-- Bit-exact parity: step 3 of `binary_100_mixed_sequence` (sell 10 WAD of outcome 0 with 50 bps
    sell fee retained in reserve, proving exact `lambda_wad` strictly increases from `10^18` to
    `1000156298727076491`). -/
theorem parity_sell_binary_100_step3 :
    let agg := 30363062499999999999674695541600825614984
    let res := 174250000000000000000
    let sup0 := 186280702167454801549
    let q := sellQuote agg res (weight 2 0) sup0 10000000000000000000 50
    let grossUsdc := toUsdc q.netWad
    let protoFee := protocolFee grossUsdc 100
    let netUsdc := grossUsdc - protoFee
    let resAfter := res - grossUsdc * USDC_TO_WAD
    let lamAfter := liquidityCoefficient resAfter q.quoteAggregate
    q.quoteAggregate = 28550255478325451984184695541600825614984 ∧
    q.releaseWad = 5281791515902459740 ∧
    q.netWad = 5255382558322947442 ∧
    grossUsdc = 5255382 ∧
    protoFee = 52553 ∧
    netUsdc = 5202829 ∧
    resAfter = 168994618000000000000 ∧
    lamAfter = 1000156298727076491 := by
  have hw0 : weight 2 0 = 500000000000000000 := by
    unfold weight WAD
    norm_num
  have hnorm0 : isqrt 30363062499999999999674695541600825614984 = 174249999999999999999 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  have hnorm1 : isqrt 28550255478325451984184695541600825614984 = 168968208484097540259 :=
    isqrt_eq_of_bounds (by norm_num) (by norm_num)
  have hqagg :
      30363062499999999999674695541600825614984 -
        mulDiv 500000000000000000
          (10000000000000000000 * (2 * 186280702167454801549 - 10000000000000000000)) WAD =
        28550255478325451984184695541600825614984 := by
    unfold mulDiv WAD
    norm_num
  have hq_eq :
      sellQuote 30363062499999999999674695541600825614984 174250000000000000000
        (weight 2 0) 186280702167454801549 10000000000000000000 50 =
      { quoteAggregate := 28550255478325451984184695541600825614984
        releaseWad := 5281791515902459740
        netWad := 5255382558322947442 } := by
    unfold sellQuote
    rw [hw0]
    dsimp only
    rw [hqagg, hnorm0, hnorm1]
    unfold mulDiv BPS
    norm_num
  dsimp only
  rw [hq_eq]
  refine ⟨rfl, rfl, rfl, ?_, ?_, ?_, ?_, ?_⟩
  · unfold toUsdc USDC_TO_WAD; norm_num
  · unfold toUsdc protocolFee mulDiv USDC_TO_WAD BPS; norm_num
  · unfold toUsdc protocolFee mulDiv USDC_TO_WAD BPS; norm_num
  · unfold toUsdc USDC_TO_WAD; norm_num
  · unfold liquidityCoefficient toUsdc USDC_TO_WAD mulDiv WAD
    rw [hnorm1]
    norm_num

/-- Bit-exact parity: 3-outcome skewed cancellation refunds (`cancel_3_outcome_skewed_crossover`)
    matching `@kashdao/protocol-sdk@0.4.2` to the exact atomic USDC unit. -/
theorem parity_cancel_3_outcome_skewed :
    let snap : Snapshot :=
      { reserve := 1288000000000000000000
        aggregate := 1658943999999999999998894157435267807094642
        supplies := [1710626493422804440261, 1428491862069924429861, 100000000000000000000] }
    (cancelledPayout snap 0 1710626493422804440261 snap.reserve).usdc = 757309265 ∧
    (cancelledPayout snap 1 1428491862069924429861 snap.reserve).usdc = 528102743 ∧
    (cancelledPayout snap 2 100000000000000000000 snap.reserve).usdc = 2587991 ∧
    757309265 + 528102743 + 2587991 = 1287999999 := by
  unfold cancelledPayout snapshotRefundWad marginalPrice toUsdc weight mulDiv WAD USDC_TO_WAD
  norm_num

/-- Bit-exact parity: `WrapVault` sequential redemption across 3 unequal users with prime-divisor
    rounding dust (total supply 10, `posBalance = usdcBalance = 101`, claims `[3, 3, 4]`),
    proving zero 1-wei insolvency and exact dust sweep by final redeemer (`30 + 30 + 41 = 101`). -/
theorem parity_wrapVault_dust_sweep :
    let v : WrapVault := { posBalance := 101, totalSupply := 10, usdcBalance := 101 }
    (v.redeemSeq [3, 3, 4]).2 = 101 ∧
    (v.redeemSeq [3, 3, 4]).1.posBalance = 0 ∧
    (v.claimUsdcSeq [3, 3, 4]).2 = 101 ∧
    (v.claimUsdcSeq [3, 3, 4]).1.usdcBalance = 0 := by
  decide

/-- Bit-exact parity: full `buyMarket` state transition on step 1 of `binary_100_mixed_sequence`
    (buy 50 USDC on outcome 0 from 100 USDC 2-outcome genesis). -/
theorem parity_buyMarket_binary_100_step1 :
    let res := buyMarket (genesis 2 100000000 100 50) 0 50000000
    res.2.tokensWad = 86280702167454801549 ∧
    res.1.reserve = 149500000000000000000 ∧
    res.1.aggregate = 22350249999999999999838962678907486399700 ∧
    res.1.supplies = [186280702167454801549, 100000000000000000000] ∧
    res.1.balanceUsdc = 150000000 ∧
    res.1.feesUsdc = 500000 := by
  have hstep1 := parity_buy_binary_100_step1
  have hagg : (genesis 2 100000000 100 50).aggregate = 10000000000000000000000000000000000000000 := by
    decide
  have hres : (genesis 2 100000000 100 50).reserve = 100000000000000000000 := by
    decide
  have hsups : (genesis 2 100000000 100 50).supplies = [100000000000000000000, 100000000000000000000] := by
    decide
  have hq :
      (buyQuote (genesis 2 100000000 100 50).aggregate (genesis 2 100000000 100 50).reserve
        (weight 2 0) 100000000000000000000
        ((50000000 - protocolFee 50000000 100) * USDC_TO_WAD)).tokensWad =
        86280702167454801549 := hstep1.2.2.2.2
  have hfee : protocolFee 50000000 100 = 500000 := hstep1.1
  have hinc : (50000000 - protocolFee 50000000 100) * USDC_TO_WAD = 49500000000000000000 := hstep1.2.1
  have hfeeBps : (genesis 2 100000000 100 50).feeBps = 100 := rfl
  have hbal : (genesis 2 100000000 100 50).balanceUsdc = 100000000 := rfl
  have hfees0 : (genesis 2 100000000 100 50).feesUsdc = 0 := rfl
  dsimp only [buyMarket]
  simp only [hsups, hfeeBps, hbal, hfees0, List.length_cons, List.length_nil, Nat.zero_add,
    List.getD_cons_zero]
  rw [hq]
  refine ⟨rfl, ?_, ?_, ?_, ?_, ?_⟩
  · rw [hres, hinc]
  · rw [hagg]; unfold replaceTerm term weight mulDiv WAD; norm_num
  · decide
  · decide
  · rw [hfee]

/-- Bit-exact parity: full `sellMarket` state transition on step 3 of `binary_100_mixed_sequence`
    (sell 10 WAD of outcome 0 with 50 bps AMM sell fee and 100 bps protocol fee). -/
theorem parity_sellMarket_binary_100_step3 :
    let m2 : CurveMarket :=
      { supplies := [186280702167454801549, 161324595149034854163]
        reserve := 174250000000000000000
        aggregate := 30363062499999999999674695541600825614984
        genesisLegWad := 100000000000000000000
        genesisUnharvested := 3
        balanceUsdc := 175000000
        feesUsdc := 750000
        volumeWad := 75000000000000000000
        feeBps := 100
        sellFeeBps := 50
        status := .active
        snapshot := none
        winningOutcome := none
        winningSupply := 0 }
    let res := sellMarket m2 0 10000000000000000000
    res.2.2 = 5202829 ∧
    res.1.reserve = 168994618000000000000 ∧
    res.1.aggregate = 28550255478325451984184695541600825614984 ∧
    res.1.supplies = [176280702167454801549, 161324595149034854163] ∧
    res.1.balanceUsdc = 169797171 ∧
    res.1.feesUsdc = 802553 := by
  have hstep3 := parity_sell_binary_100_step3
  have hnet :
      (sellQuote 30363062499999999999674695541600825614984 174250000000000000000
        (weight 2 0) 186280702167454801549 10000000000000000000 50).netWad =
        5255382558322947442 := hstep3.2.2.1
  dsimp only [sellMarket]
  simp only [List.length_cons, List.length_nil, Nat.zero_add, List.getD_cons_zero]
  rw [hnet]
  refine ⟨by decide, by decide, ?_, by decide, by decide, by decide⟩
  unfold replaceTerm term weight mulDiv WAD
  norm_num

/-- Bit-exact parity: `resolveMarket` and `resolvedPayout` covering BOTH non-final pro-rata
    floor redemption and final-claim full collateral sweep (`reserveAfter = 0`). -/
theorem parity_resolveMarket_and_resolvedPayout :
    let m1 : CurveMarket :=
      { supplies := [186280702167454801549, 100000000000000000000]
        reserve := 149500000000000000000
        aggregate := 22350249999999999999838962678907486399700
        genesisLegWad := 100000000000000000000
        genesisUnharvested := 3
        balanceUsdc := 150000000
        feesUsdc := 500000
        volumeWad := 50000000000000000000
        feeBps := 100
        sellFeeBps := 50
        status := .active
        snapshot := none
        winningOutcome := none
        winningSupply := 0 }
    let mRes := resolveMarket m1 0
    let pPartial := resolvedPayout mRes.reserve 86280702167454801549 mRes.winningSupply
      mRes.balanceUsdc mRes.feesUsdc
    let pFinal := resolvedPayout pPartial.reserveAfter 100000000000000000000
      (mRes.winningSupply - 86280702167454801549)
      (mRes.balanceUsdc - pPartial.usdc) mRes.feesUsdc
    mRes.status = .resolved ∧
    mRes.winningOutcome = some 0 ∧
    mRes.winningSupply = 186280702167454801549 ∧
    pPartial.usdc = 69244773 ∧
    pPartial.reserveAfter = 80255227000000000000 ∧
    pFinal.usdc = 80255227 ∧
    pFinal.reserveAfter = 0 ∧
    pPartial.usdc + pFinal.usdc = mRes.balanceUsdc - mRes.feesUsdc := by
  decide

/-- Bit-exact parity: `cancelMarket` captures the exact frozen cancellation snapshot and
    matches `cancelledPayout` across all 3 outcomes of `cancel_3_outcome_skewed_crossover`. -/
theorem parity_cancelMarket_and_cancelledPayout :
    let mActive : CurveMarket :=
      { supplies := [1710626493422804440261, 1428491862069924429861, 100000000000000000000]
        reserve := 1288000000000000000000
        aggregate := 1658943999999999999998894157435267807094642
        genesisLegWad := 100000000000000000000
        genesisUnharvested := 7
        balanceUsdc := 1300000000
        feesUsdc := 12000000
        volumeWad := 1200000000000000000000
        feeBps := 100
        sellFeeBps := 50
        status := .active
        snapshot := none
        winningOutcome := none
        winningSupply := 0 }
    let mCan := cancelMarket mActive
    mCan.status = .cancelled ∧
    (match mCan.snapshot with
      | some snap =>
          (cancelledPayout snap 0 1710626493422804440261 mCan.reserve).usdc = 757309265 ∧
          (cancelledPayout snap 1 1428491862069924429861 mCan.reserve).usdc = 528102743 ∧
          (cancelledPayout snap 2 100000000000000000000 mCan.reserve).usdc = 2587991
      | none => False) := by
  unfold cancelMarket cancelledPayout snapshotRefundWad marginalPrice toUsdc weight mulDiv WAD
    USDC_TO_WAD
  norm_num

end KashCore

