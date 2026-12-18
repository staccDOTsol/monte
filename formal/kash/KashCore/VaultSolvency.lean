import KashCore.IntMath

/-!
# Integer Rounding Solvency Theorems for Pooled `kash_wrap` Vaults

Proves strict zero-insolvency and zero-dilution invariants for pooled `kash_wrap`
SPL Token-2022 wrapper vaults (`WrapVault`) under floor division on mint, redeem,
transfer-fee burn (`toro-kSH` appreciating-floor mode), and post-settlement USDC claims:
1. Simultaneous partition solvency (`sum_mulDiv_le`, `partition_redeem_solvency`,
   `partition_usdc_claim_solvency`): `∑_{u ∈ U} claim(bal u) ≤ vaultBalance`,
   guaranteeing zero 1-wei insolvency across arbitrary user splits.
2. Mint (`deposit`) safety: floor division preserves exchange rate
   `B * S' ≤ B' * S` (zero 1-wei dilution of existing holders) and preserves
   1:1 backing `totalSupply ≤ posBalance`.
3. Redeem (`redeem`) safety: floor division satisfies `out ≤ posBalance` (zero underflow),
   preserves exchange rate `B * S' ≤ B' * S` (early redeemers cannot steal 1 wei from
   remaining holders), preserves `totalSupply ≤ posBalance`, and exhausts cleanly on full burn.
4. Transfer-fee burn (`burnFee`): preserves backing and strictly appreciates backing per share.
5. Arbitrary-length sequential redemption (`redeemSeq`) and post-settlement USDC waterfall
   (`claimUsdcSeq`) induction: exact balance conservation, zero 1-wei insolvency across ANY
   sequence of claims, non-decreasing backing per share (per-user fairness guarantee), and
   zero stuck dust when all shares are burned.
-/

namespace KashCore

open scoped BigOperators

namespace WrapVault

/-! ## 1. Simultaneous Partition Floor Solvency (Zero 1-Wei Insolvency) -/

/-- Fundamental floor-division partition bound:
    if `∑ u ∈ U, bal u ≤ S`, then `∑ u ∈ U, ⌊bal u * B / S⌋ ≤ B`. -/
theorem sum_mulDiv_le {ι : Type*} (U : Finset ι) (bal : ι → ℕ) (B S : ℕ)
    (hsum : ∑ u ∈ U, bal u ≤ S) :
    ∑ u ∈ U, mulDiv (bal u) B S ≤ B := by
  by_cases hS : S = 0
  · subst hS
    simp [mulDiv]
  · have hS_pos : 0 < S := Nat.pos_of_ne_zero hS
    have hmul : (∑ u ∈ U, mulDiv (bal u) B S) * S ≤ B * S := by
      rw [Finset.sum_mul]
      calc
        ∑ u ∈ U, mulDiv (bal u) B S * S ≤ ∑ u ∈ U, bal u * B :=
          Finset.sum_le_sum (fun u _ => mulDiv_mul_le (bal u) B S)
        _ = (∑ u ∈ U, bal u) * B := (Finset.sum_mul U bal B).symm
        _ ≤ S * B := Nat.mul_le_mul_right B hsum
        _ = B * S := Nat.mul_comm S B
    exact Nat.le_of_mul_le_mul_right hmul hS_pos

/-- Simultaneous Position claim solvency across all holders:
    sum of floor-rounded `redeemAmount` claims NEVER exceeds `v.posBalance`. -/
theorem partition_redeem_solvency {ι : Type*} (v : WrapVault) (U : Finset ι) (bal : ι → ℕ)
    (hsum : ∑ u ∈ U, bal u ≤ v.totalSupply) :
    ∑ u ∈ U, v.redeemAmount (bal u) ≤ v.posBalance := by
  by_cases hS : v.totalSupply = 0
  · simp [redeemAmount, hS]
  · simp only [redeemAmount, hS, ↓reduceIte]
    exact sum_mulDiv_le U bal v.posBalance v.totalSupply hsum

/-- Simultaneous post-settlement USDC claim solvency across all holders:
    sum of floor-rounded `claimUsdcAmount` claims NEVER exceeds `v.usdcBalance`. -/
theorem partition_usdc_claim_solvency {ι : Type*} (v : WrapVault) (U : Finset ι) (bal : ι → ℕ)
    (hsum : ∑ u ∈ U, bal u ≤ v.totalSupply) :
    ∑ u ∈ U, v.claimUsdcAmount (bal u) ≤ v.usdcBalance := by
  by_cases hS : v.totalSupply = 0
  · simp [claimUsdcAmount, hS]
  · simp only [claimUsdcAmount, hS, ↓reduceIte]
    exact sum_mulDiv_le U bal v.usdcBalance v.totalSupply hsum

/-! ## 2. Single-Step Mint (`deposit`), Redeem (`redeem`), and Burn (`burnFee`) Invariants -/

/-- Floor-rounded `deposit` NEVER dilutes existing holders' backing per share:
    `B * S' ≤ B' * S` (i.e. `B / S ≤ B' / S'`). -/
theorem deposit_exchange_rate_nondecreasing (v : WrapVault) (deltaPos : ℕ)
    (hS : 0 < v.totalSupply) (hB : 0 < v.posBalance) :
    let v' := (v.deposit deltaPos).1
    v.posBalance * v'.totalSupply ≤ v'.posBalance * v.totalSupply := by
  intro v'
  have hneS : v.totalSupply ≠ 0 := ne_of_gt hS
  have hneB : v.posBalance ≠ 0 := ne_of_gt hB
  have hmint : v.mintShares deltaPos = mulDiv deltaPos v.totalSupply v.posBalance := by
    simp [mintShares, hneS, hneB]
  have hle : v.mintShares deltaPos * v.posBalance ≤ deltaPos * v.totalSupply := by
    rw [hmint]
    exact mulDiv_mul_le deltaPos v.totalSupply v.posBalance
  change v.posBalance * (v.totalSupply + v.mintShares deltaPos) ≤
    (v.posBalance + deltaPos) * v.totalSupply
  have h1 : v.posBalance * (v.totalSupply + v.mintShares deltaPos) =
      v.posBalance * v.totalSupply + v.mintShares deltaPos * v.posBalance := by ring
  have h2 : (v.posBalance + deltaPos) * v.totalSupply =
      v.posBalance * v.totalSupply + deltaPos * v.totalSupply := by ring
  omega

/-- Floor-rounded `deposit` preserves the 1:1 solvency backing invariant `totalSupply ≤ posBalance`. -/
theorem deposit_preserves_backing (v : WrapVault) (deltaPos : ℕ)
    (hback : v.totalSupply ≤ v.posBalance) :
    let r := v.deposit deltaPos
    r.2 ≤ deltaPos ∧ r.1.totalSupply ≤ r.1.posBalance := by
  intro r
  have hmint_le : v.mintShares deltaPos ≤ deltaPos := by
    unfold mintShares
    split_ifs
    · exact le_rfl
    · exact mulDiv_le_left hback
  refine ⟨hmint_le, ?_⟩
  change v.totalSupply + v.mintShares deltaPos ≤ v.posBalance + deltaPos
  omega

/-- Single-step `redeem` NEVER exceeds `v.posBalance` (zero underflow, zero 1-wei insolvency). -/
theorem redeemAmount_le_posBalance (v : WrapVault) {q : ℕ} (hq : q ≤ v.totalSupply) :
    v.redeemAmount q ≤ v.posBalance := by
  unfold redeemAmount
  split_ifs
  · exact Nat.zero_le _
  · exact mulDiv_le_right hq

/-- Floor-rounded `redeem` NEVER lowers remaining holders' backing per share:
    `B * S' ≤ B' * S` (early redeemers cannot drain 1 wei from late redeemers). -/
theorem redeem_exchange_rate_nondecreasing (v : WrapVault) {q : ℕ} (hq : q ≤ v.totalSupply) :
    let v' := (v.redeem q).1
    v.posBalance * v'.totalSupply ≤ v'.posBalance * v.totalSupply := by
  intro v'
  by_cases hS : v.totalSupply = 0
  · have hq0 : q = 0 := by omega
    simp [v', redeem, redeemAmount, hS, hq0]
  · have hout_le : v.redeemAmount q ≤ v.posBalance := redeemAmount_le_posBalance v hq
    have hmul : v.redeemAmount q * v.totalSupply ≤ q * v.posBalance := by
      simp only [redeemAmount, hS, ↓reduceIte]
      exact mulDiv_mul_le q v.posBalance v.totalSupply
    change v.posBalance * (v.totalSupply - q) ≤ (v.posBalance - v.redeemAmount q) * v.totalSupply
    have h1 : v.posBalance * (v.totalSupply - q) + q * v.posBalance = v.posBalance * v.totalSupply := by
      calc
        v.posBalance * (v.totalSupply - q) + q * v.posBalance
            = v.posBalance * (v.totalSupply - q) + v.posBalance * q := by rw [Nat.mul_comm q]
        _ = v.posBalance * (v.totalSupply - q + q) := (Nat.mul_add _ _ _).symm
        _ = v.posBalance * v.totalSupply := by rw [Nat.sub_add_cancel hq]
    have h2 : (v.posBalance - v.redeemAmount q) * v.totalSupply + v.redeemAmount q * v.totalSupply =
        v.posBalance * v.totalSupply := by
      rw [← Nat.add_mul, Nat.sub_add_cancel hout_le]
    omega

/-- Floor-rounded `redeem` preserves the 1:1 backing invariant `totalSupply ≤ posBalance`. -/
theorem redeem_preserves_backing (v : WrapVault) {q : ℕ}
    (hback : v.totalSupply ≤ v.posBalance) (hq : q ≤ v.totalSupply) :
    (v.redeem q).1.totalSupply ≤ (v.redeem q).1.posBalance := by
  by_cases hS : v.totalSupply = 0
  · simp [redeem, hS]
  · have hS_pos : 0 < v.totalSupply := Nat.pos_of_ne_zero hS
    have hrate := redeem_exchange_rate_nondecreasing v hq
    have h1 : (v.redeem q).1.totalSupply * v.totalSupply ≤ (v.redeem q).1.posBalance * v.totalSupply :=
      calc
        (v.redeem q).1.totalSupply * v.totalSupply
            = v.totalSupply * (v.redeem q).1.totalSupply := Nat.mul_comm _ _
        _ ≤ v.posBalance * (v.redeem q).1.totalSupply := Nat.mul_le_mul_right _ hback
        _ ≤ (v.redeem q).1.posBalance * v.totalSupply := hrate
    exact Nat.le_of_mul_le_mul_right h1 hS_pos

/-- Full burn (`q = v.totalSupply > 0`) cleanly exhausts `v.posBalance` with zero stuck dust. -/
theorem redeem_full_exhausts (v : WrapVault) (hS : 0 < v.totalSupply) :
    let r := v.redeem v.totalSupply
    r.2 = v.posBalance ∧ r.1.posBalance = 0 ∧ r.1.totalSupply = 0 := by
  have hne : v.totalSupply ≠ 0 := ne_of_gt hS
  have hout : v.redeemAmount v.totalSupply = v.posBalance := by
    simp only [redeemAmount, hne, ↓reduceIte, mulDiv]
    exact Nat.mul_div_cancel_left v.posBalance hS
  simp [redeem, hout]

/-- Token-2022 transfer-fee burn (`toro-kSH`) preserves 1:1 backing and monotonically
    appreciates backing per share (strictly whenever `posBalance > 0` and `0 < feeShares ≤ totalSupply`). -/
theorem burnFee_invariants (v : WrapVault) (feeShares : ℕ) :
    (v.totalSupply ≤ v.posBalance → (v.burnFee feeShares).totalSupply ≤ (v.burnFee feeShares).posBalance) ∧
    v.posBalance * (v.burnFee feeShares).totalSupply ≤ (v.burnFee feeShares).posBalance * v.totalSupply := by
  refine ⟨fun h => le_trans (Nat.sub_le _ _) h, ?_⟩
  change v.posBalance * (v.totalSupply - feeShares) ≤ v.posBalance * v.totalSupply
  exact Nat.mul_le_mul_left v.posBalance (Nat.sub_le _ _)

theorem burnFee_strictly_appreciates (v : WrapVault) {feeShares : ℕ}
    (hB : 0 < v.posBalance) (hf_pos : 0 < feeShares) (hf_le : feeShares ≤ v.totalSupply) :
    v.posBalance * (v.burnFee feeShares).totalSupply < (v.burnFee feeShares).posBalance * v.totalSupply := by
  change v.posBalance * (v.totalSupply - feeShares) < v.posBalance * v.totalSupply
  exact Nat.mul_lt_mul_of_pos_left (by omega) hB

/-! ## 3. Arbitrary-Length Sequential Redemption Induction (`redeemSeq`) -/

/-- Exact conservation & zero-insolvency theorem across ANY sequence of user redemptions:
    for any `qs : List ℕ` with `qs.sum ≤ v.totalSupply`,
    - `vFinal.posBalance + totalOut = v.posBalance` (hence `totalOut ≤ v.posBalance`, zero 1-wei insolvency),
    - `vFinal.totalSupply + qs.sum = v.totalSupply`,
    - `v.posBalance * vFinal.totalSupply ≤ vFinal.posBalance * v.totalSupply` (monotone backing/share). -/
theorem redeemSeq_solvency (v : WrapVault) (qs : List ℕ) (hsum : qs.sum ≤ v.totalSupply) :
    let res := v.redeemSeq qs
    res.1.posBalance + res.2 = v.posBalance ∧
    res.1.totalSupply + qs.sum = v.totalSupply ∧
    v.posBalance * res.1.totalSupply ≤ res.1.posBalance * v.totalSupply := by
  induction qs generalizing v with
  | nil =>
    simp [redeemSeq]
  | cons q rest ih =>
    simp only [List.sum_cons] at hsum ⊢
    have hq_le : q ≤ v.totalSupply := by omega
    have hout1_le : v.redeemAmount q ≤ v.posBalance := redeemAmount_le_posBalance v hq_le
    set v1 := (v.redeem q).1
    have hsum_rest : rest.sum ≤ v1.totalSupply := by
      change rest.sum ≤ v.totalSupply - q
      omega
    obtain ⟨hconsB, hconsS, hrateRest⟩ := ih v1 hsum_rest
    have hrate1 : v.posBalance * v1.totalSupply ≤ v1.posBalance * v.totalSupply :=
      redeem_exchange_rate_nondecreasing v hq_le
    have hB1 : v1.posBalance = v.posBalance - v.redeemAmount q := rfl
    have hS1 : v1.totalSupply = v.totalSupply - q := rfl
    have hstep : v.redeemSeq (q :: rest) = ((v1.redeemSeq rest).1, v.redeemAmount q + (v1.redeemSeq rest).2) := rfl
    rw [hstep]
    dsimp only
    refine ⟨by omega, by omega, ?_⟩
    · by_cases hS1 : v1.totalSupply = 0
      · have hFinalS : (v1.redeemSeq rest).1.totalSupply = 0 := by omega
        rw [hFinalS, Nat.mul_zero]
        exact Nat.zero_le _
      · have hS1_pos : 0 < v1.totalSupply := Nat.pos_of_ne_zero hS1
        have hmul :
            v.posBalance * (v1.redeemSeq rest).1.totalSupply * v1.totalSupply ≤
              (v1.redeemSeq rest).1.posBalance * v.totalSupply * v1.totalSupply := by
          calc
            v.posBalance * (v1.redeemSeq rest).1.totalSupply * v1.totalSupply
                = (v.posBalance * v1.totalSupply) * (v1.redeemSeq rest).1.totalSupply := by ring
            _ ≤ (v1.posBalance * v.totalSupply) * (v1.redeemSeq rest).1.totalSupply :=
              Nat.mul_le_mul_right _ hrate1
            _ = (v1.posBalance * (v1.redeemSeq rest).1.totalSupply) * v.totalSupply := by ring
            _ ≤ ((v1.redeemSeq rest).1.posBalance * v1.totalSupply) * v.totalSupply :=
              Nat.mul_le_mul_right v.totalSupply hrateRest
            _ = (v1.redeemSeq rest).1.posBalance * v.totalSupply * v1.totalSupply := by ring
        exact Nat.le_of_mul_le_mul_right hmul hS1_pos

/-- Corollary: total underlying Position WAD paid out across ANY sequential redemption
    NEVER exceeds `v.posBalance` (zero 1-wei insolvency). -/
theorem redeemSeq_totalOut_le_posBalance (v : WrapVault) (qs : List ℕ)
    (hsum : qs.sum ≤ v.totalSupply) :
    (v.redeemSeq qs).2 ≤ v.posBalance := by
  have h := (redeemSeq_solvency v qs hsum).1
  omega

/-- Per-user fairness guarantee: after ANY prefix of earlier redemptions `prefixQs`,
    a subsequent holder burning `q` shares receives AT LEAST `v.redeemAmount q`
    (their original initial pro-rata floor; earlier redeemers can never dilute them by 1 wei). -/
theorem redeemSeq_later_holder_fairness (v : WrapVault) (prefixQs : List ℕ) (q : ℕ)
    (hsum : prefixQs.sum + q ≤ v.totalSupply) (hq_pos : 0 < q) :
    let vAfter := (v.redeemSeq prefixQs).1
    v.redeemAmount q ≤ vAfter.redeemAmount q := by
  intro vAfter
  have hpre : prefixQs.sum ≤ v.totalSupply := by omega
  obtain ⟨_, hS_cons, hrate⟩ := redeemSeq_solvency v prefixQs hpre
  have hS_pos : 0 < v.totalSupply := by omega
  have hS'_pos : 0 < vAfter.totalSupply := by
    change 0 < (v.redeemSeq prefixQs).1.totalSupply
    omega
  simp only [redeemAmount, ne_of_gt hS_pos, ne_of_gt hS'_pos, ↓reduceIte, mulDiv]
  apply nat_div_le_div_of_cross_le hS_pos hS'_pos
  calc
    q * v.posBalance * vAfter.totalSupply = q * (v.posBalance * vAfter.totalSupply) := by ring
    _ ≤ q * (vAfter.posBalance * v.totalSupply) := Nat.mul_le_mul_left q hrate
    _ = q * vAfter.posBalance * v.totalSupply := by ring

/-- Full-drain exhaustion: if `qs` sequentially burns 100% of `v.totalSupply` (`> 0`),
    the cumulative payout equals `v.posBalance` with ZERO stuck dust. -/
theorem redeemSeq_full_exhausts (v : WrapVault) (qs : List ℕ)
    (hS : 0 < v.totalSupply) (hsum : qs.sum = v.totalSupply) :
    let res := v.redeemSeq qs
    res.2 = v.posBalance ∧ res.1.posBalance = 0 ∧ res.1.totalSupply = 0 := by
  induction qs generalizing v with
  | nil =>
    simp at hsum
    omega
  | cons q rest ih =>
    simp only [List.sum_cons] at hsum
    by_cases hrest : rest.sum = 0
    · have hq_eq : q = v.totalSupply := by omega
      have hfull := redeem_full_exhausts v hS
      have hrest_zero : ∀ v0 : WrapVault, v0.totalSupply = 0 →
          (v0.redeemSeq rest).1 = v0 ∧ (v0.redeemSeq rest).2 = 0 := by
        clear hsum hrest hq_eq hfull hS ih q v
        induction rest with
        | nil => intro v0 _; simp [redeemSeq]
        | cons r rs ihr =>
          intro v0 hv0
          cases v0 with
          | mk p s u =>
            simp only at hv0
            subst hv0
            simp only [redeemSeq, redeem, redeemAmount, ↓reduceIte, Nat.sub_zero, Nat.zero_sub, Nat.zero_add]
            exact ihr ⟨p, 0, u⟩ rfl
      simp only [redeemSeq, hq_eq]
      have h0 := hrest_zero (v.redeem v.totalSupply).1 hfull.2.2
      rw [h0.1, h0.2, Nat.add_zero]
      exact hfull
    · have hq_le : q ≤ v.totalSupply := by omega
      set v1 := (v.redeem q).1
      have hS1_pos : 0 < v1.totalSupply := by
        change 0 < v.totalSupply - q
        omega
      have hrest_eq : rest.sum = v1.totalSupply := by
        change rest.sum = v.totalSupply - q
        omega
      have hout1_le : v.redeemAmount q ≤ v.posBalance := redeemAmount_le_posBalance v hq_le
      obtain ⟨houtRest, hBFinal, hSFinal⟩ := ih v1 hS1_pos hrest_eq
      have hstep : v.redeemSeq (q :: rest) = ((v1.redeemSeq rest).1, v.redeemAmount q + (v1.redeemSeq rest).2) := rfl
      rw [hstep]
      refine ⟨?_, hBFinal, hSFinal⟩
      have hB1 : v1.posBalance = v.posBalance - v.redeemAmount q := rfl
      omega

/-! ## 4. Post-Settlement USDC Claim Waterfall (`claimUsdcSeq`) -/

lemma claimUsdcAmount_le_usdcBalance (v : WrapVault) {q : ℕ} (hq : q ≤ v.totalSupply) :
    v.claimUsdcAmount q ≤ v.usdcBalance := by
  unfold claimUsdcAmount
  split_ifs
  · exact Nat.zero_le _
  · exact mulDiv_le_right hq

theorem claimUsdc_exchange_rate_nondecreasing (v : WrapVault) {q : ℕ} (hq : q ≤ v.totalSupply) :
    let v' := (v.claimUsdc q).1
    v.usdcBalance * v'.totalSupply ≤ v'.usdcBalance * v.totalSupply := by
  intro v'
  by_cases hS : v.totalSupply = 0
  · have hq0 : q = 0 := by omega
    simp [v', claimUsdc, claimUsdcAmount, hS, hq0]
  · have hout_le : v.claimUsdcAmount q ≤ v.usdcBalance := claimUsdcAmount_le_usdcBalance v hq
    have hmul : v.claimUsdcAmount q * v.totalSupply ≤ q * v.usdcBalance := by
      simp only [claimUsdcAmount, hS, ↓reduceIte]
      exact mulDiv_mul_le q v.usdcBalance v.totalSupply
    change v.usdcBalance * (v.totalSupply - q) ≤ (v.usdcBalance - v.claimUsdcAmount q) * v.totalSupply
    have h1 : v.usdcBalance * (v.totalSupply - q) + q * v.usdcBalance = v.usdcBalance * v.totalSupply := by
      calc
        v.usdcBalance * (v.totalSupply - q) + q * v.usdcBalance
            = v.usdcBalance * (v.totalSupply - q) + v.usdcBalance * q := by rw [Nat.mul_comm q]
        _ = v.usdcBalance * (v.totalSupply - q + q) := (Nat.mul_add _ _ _).symm
        _ = v.usdcBalance * v.totalSupply := by rw [Nat.sub_add_cancel hq]
    have h2 : (v.usdcBalance - v.claimUsdcAmount q) * v.totalSupply + v.claimUsdcAmount q * v.totalSupply =
        v.usdcBalance * v.totalSupply := by
      rw [← Nat.add_mul, Nat.sub_add_cancel hout_le]
    omega

/-- Exact post-settlement USDC claim waterfall solvency across ANY sequence of user burns:
    zero 1-wei insolvency, exact balance conservation, and non-decreasing USDC/share rate. -/
theorem claimUsdcSeq_solvency (v : WrapVault) (qs : List ℕ) (hsum : qs.sum ≤ v.totalSupply) :
    let res := v.claimUsdcSeq qs
    res.1.usdcBalance + res.2 = v.usdcBalance ∧
    res.1.totalSupply + qs.sum = v.totalSupply ∧
    v.usdcBalance * res.1.totalSupply ≤ res.1.usdcBalance * v.totalSupply := by
  induction qs generalizing v with
  | nil =>
    simp [claimUsdcSeq]
  | cons q rest ih =>
    simp only [List.sum_cons] at hsum ⊢
    have hq_le : q ≤ v.totalSupply := by omega
    have hout1_le : v.claimUsdcAmount q ≤ v.usdcBalance := claimUsdcAmount_le_usdcBalance v hq_le
    set v1 := (v.claimUsdc q).1
    have hsum_rest : rest.sum ≤ v1.totalSupply := by
      change rest.sum ≤ v.totalSupply - q
      omega
    obtain ⟨hconsU, hconsS, hrateRest⟩ := ih v1 hsum_rest
    have hrate1 : v.usdcBalance * v1.totalSupply ≤ v1.usdcBalance * v.totalSupply :=
      claimUsdc_exchange_rate_nondecreasing v hq_le
    have hU1 : v1.usdcBalance = v.usdcBalance - v.claimUsdcAmount q := rfl
    have hS1 : v1.totalSupply = v.totalSupply - q := rfl
    have hstep : v.claimUsdcSeq (q :: rest) = ((v1.claimUsdcSeq rest).1, v.claimUsdcAmount q + (v1.claimUsdcSeq rest).2) := rfl
    rw [hstep]
    dsimp only
    refine ⟨by omega, by omega, ?_⟩
    · by_cases hS1 : v1.totalSupply = 0
      · have hFinalS : (v1.claimUsdcSeq rest).1.totalSupply = 0 := by omega
        rw [hFinalS, Nat.mul_zero]
        exact Nat.zero_le _
      · have hS1_pos : 0 < v1.totalSupply := Nat.pos_of_ne_zero hS1
        have hmul :
            v.usdcBalance * (v1.claimUsdcSeq rest).1.totalSupply * v1.totalSupply ≤
              (v1.claimUsdcSeq rest).1.usdcBalance * v.totalSupply * v1.totalSupply := by
          calc
            v.usdcBalance * (v1.claimUsdcSeq rest).1.totalSupply * v1.totalSupply
                = (v.usdcBalance * v1.totalSupply) * (v1.claimUsdcSeq rest).1.totalSupply := by ring
            _ ≤ (v1.usdcBalance * v.totalSupply) * (v1.claimUsdcSeq rest).1.totalSupply :=
              Nat.mul_le_mul_right _ hrate1
            _ = (v1.usdcBalance * (v1.claimUsdcSeq rest).1.totalSupply) * v.totalSupply := by ring
            _ ≤ ((v1.claimUsdcSeq rest).1.usdcBalance * v1.totalSupply) * v.totalSupply :=
              Nat.mul_le_mul_right v.totalSupply hrateRest
            _ = (v1.claimUsdcSeq rest).1.usdcBalance * v.totalSupply * v1.totalSupply := by ring
        exact Nat.le_of_mul_le_mul_right hmul hS1_pos

/-- Exact post-settlement USDC full-drain exhaustion: burning 100% of shares pays out
    `v.usdcBalance` in full with zero stuck dust and zero 1-wei insolvency. -/
theorem claimUsdcSeq_full_exhausts (v : WrapVault) (qs : List ℕ)
    (hS : 0 < v.totalSupply) (hsum : qs.sum = v.totalSupply) :
    let res := v.claimUsdcSeq qs
    res.2 = v.usdcBalance ∧ res.1.usdcBalance = 0 ∧ res.1.totalSupply = 0 := by
  induction qs generalizing v with
  | nil =>
    simp at hsum
    omega
  | cons q rest ih =>
    simp only [List.sum_cons] at hsum
    by_cases hrest : rest.sum = 0
    · have hq_eq : q = v.totalSupply := by omega
      have hne : v.totalSupply ≠ 0 := ne_of_gt hS
      have hout : v.claimUsdcAmount v.totalSupply = v.usdcBalance := by
        simp only [claimUsdcAmount, hne, ↓reduceIte, mulDiv]
        exact Nat.mul_div_cancel_left v.usdcBalance hS
      have hfull : (v.claimUsdc v.totalSupply).2 = v.usdcBalance ∧
          (v.claimUsdc v.totalSupply).1.usdcBalance = 0 ∧
          (v.claimUsdc v.totalSupply).1.totalSupply = 0 := by
        simp [claimUsdc, hout]
      have hrest_zero : ∀ v0 : WrapVault, v0.totalSupply = 0 →
          (v0.claimUsdcSeq rest).1 = v0 ∧ (v0.claimUsdcSeq rest).2 = 0 := by
        clear hsum hrest hq_eq hfull hout hne hS ih q v
        induction rest with
        | nil => intro v0 _; simp [claimUsdcSeq]
        | cons r rs ihr =>
          intro v0 hv0
          cases v0 with
          | mk p s u =>
            simp only at hv0
            subst hv0
            simp only [claimUsdcSeq, claimUsdc, claimUsdcAmount, ↓reduceIte, Nat.sub_zero, Nat.zero_sub, Nat.zero_add]
            exact ihr ⟨p, 0, u⟩ rfl
      simp only [claimUsdcSeq, hq_eq]
      have h0 := hrest_zero (v.claimUsdc v.totalSupply).1 hfull.2.2
      rw [h0.1, h0.2, Nat.add_zero]
      exact hfull
    · have hq_le : q ≤ v.totalSupply := by omega
      set v1 := (v.claimUsdc q).1
      have hS1_pos : 0 < v1.totalSupply := by
        change 0 < v.totalSupply - q
        omega
      have hrest_eq : rest.sum = v1.totalSupply := by
        change rest.sum = v.totalSupply - q
        omega
      have hout1_le : v.claimUsdcAmount q ≤ v.usdcBalance := claimUsdcAmount_le_usdcBalance v hq_le
      obtain ⟨houtRest, hUFinal, hSFinal⟩ := ih v1 hS1_pos hrest_eq
      have hstep : v.claimUsdcSeq (q :: rest) = ((v1.claimUsdcSeq rest).1, v.claimUsdcAmount q + (v1.claimUsdcSeq rest).2) := rfl
      rw [hstep]
      refine ⟨?_, hUFinal, hSFinal⟩
      have hU1 : v1.usdcBalance = v.usdcBalance - v.claimUsdcAmount q := rfl
      omega

end WrapVault

end KashCore

