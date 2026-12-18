import KashCore.Defs

/-!
# Core Continuous Curve Invariants for Kash Pythagorean L2 AMM

Proves the exact real-valued AMM invariants with zero `sorry`:
1. Positivity & structural decompositions of `A`, `norm`, `lambda`, `marginalPrice`, `capitalShare`.
2. Euler market-cap conservation `∑_i (s_i * p_i) = R`.
3. Capital-share simplex `∑_i π_i = 1`, `0 < π_i < 1`, and `s_i * p_i = R * π_i`.
4. Constant-`λ` price-payout hyperbola `p_i * V_i = λ^2 * w_i`.
5. `λ = R / √A` conservation on buys (`afterBuy` and `afterBuySupply`) and strict monotonicity
   on sells with `sellFeeRate > 0` (with exact closed-form `λ` accretion formula).
6. Mark-to-market vs winning-payout inversion:
   - Buying outcome `i` strictly raises `p_i` while strictly diluting `V_i = R / s_i`.
   - Buying outcome `j ≠ i` strictly lowers `p_i` while strictly increasing `V_i = R / s_i`.
7. Concrete non-vacuity witness (`genesisRealMarket`) proving `Valid`, `Uniform`, and `λ = 1`.
-/

namespace KashCore

open scoped BigOperators

namespace RealMarket

variable {n : ℕ}

/-! ## 1. Basic Positivity and Decompositions -/

lemma valid_two_le {m : RealMarket n} (hm : m.Valid) : 2 ≤ n := hm.1
lemma valid_w_pos {m : RealMarket n} (hm : m.Valid) (i : Fin n) : 0 < m.w i := hm.2.1 i
lemma valid_w_sum {m : RealMarket n} (hm : m.Valid) : ∑ i : Fin n, m.w i = 1 := hm.2.2.1
lemma valid_s_pos {m : RealMarket n} (hm : m.Valid) (i : Fin n) : 0 < m.s i := hm.2.2.2.1 i
lemma valid_R_pos {m : RealMarket n} (hm : m.Valid) : 0 < m.R := hm.2.2.2.2.1
lemma valid_sellFee_nonneg {m : RealMarket n} (hm : m.Valid) : 0 ≤ m.sellFeeRate :=
  hm.2.2.2.2.2.1
lemma valid_sellFee_lt_one {m : RealMarket n} (hm : m.Valid) : m.sellFeeRate < 1 :=
  hm.2.2.2.2.2.2

lemma exists_ne_outcome {m : RealMarket n} (hm : m.Valid) (i : Fin n) : ∃ j : Fin n, j ≠ i := by
  have hn : 2 ≤ n := hm.1
  by_cases h0 : i.val = 0
  · refine ⟨⟨1, by omega⟩, ?_⟩
    intro heq
    have := congrArg Fin.val heq
    simp [h0] at this
  · refine ⟨⟨0, by omega⟩, ?_⟩
    intro heq
    have := congrArg Fin.val heq
    simp at this
    omega

lemma A_eq_term_add_other (m : RealMarket n) (i : Fin n) :
    m.A = m.w i * (m.s i) ^ 2 + ∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2 := by
  unfold A aggregateR
  exact (Finset.add_sum_erase Finset.univ (fun j => m.w j * (m.s j) ^ 2) (Finset.mem_univ i)).symm

lemma otherSum_pos {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    0 < ∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2 := by
  obtain ⟨j, hj⟩ := exists_ne_outcome hm i
  apply Finset.sum_pos
  · intro k _
    exact mul_pos (valid_w_pos hm k) (sq_pos_of_pos (valid_s_pos hm k))
  · exact ⟨j, Finset.mem_erase.mpr ⟨hj, Finset.mem_univ j⟩⟩

theorem A_pos {m : RealMarket n} (hm : m.Valid) : 0 < m.A := by
  have hn : 0 < n := by have := hm.1; omega
  let i0 : Fin n := ⟨0, hn⟩
  rw [A_eq_term_add_other m i0]
  exact add_pos (mul_pos (valid_w_pos hm i0) (sq_pos_of_pos (valid_s_pos hm i0))) (otherSum_pos hm i0)

theorem norm_pos {m : RealMarket n} (hm : m.Valid) : 0 < m.norm :=
  Real.sqrt_pos.mpr (A_pos hm)

theorem norm_sq {m : RealMarket n} (hm : m.Valid) : m.norm ^ 2 = m.A :=
  Real.sq_sqrt (le_of_lt (A_pos hm))

theorem lambda_pos {m : RealMarket n} (hm : m.Valid) : 0 < m.lambda :=
  div_pos (valid_R_pos hm) (norm_pos hm)

theorem R_eq_lambda_mul_norm {m : RealMarket n} (hm : m.Valid) :
    m.R = m.lambda * m.norm := by
  unfold lambda
  exact (div_mul_cancel₀ m.R (ne_of_gt (norm_pos hm))).symm

theorem marginalPrice_pos {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    0 < m.marginalPrice i := by
  unfold marginalPrice
  exact div_pos (mul_pos (mul_pos (valid_R_pos hm) (valid_w_pos hm i)) (valid_s_pos hm i)) (A_pos hm)

theorem winningPayoutPerShare_pos {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    0 < m.winningPayoutPerShare i :=
  div_pos (valid_R_pos hm) (valid_s_pos hm i)

lemma aggregateR_update (w s : Fin n → ℝ) (i : Fin n) (x : ℝ) :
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
    apply Finset.sum_congr rfl
    intro j hj
    rw [Function.update_of_ne (Finset.mem_erase.mp hj).1]
  rw [hsum]
  ring

/-! ## 2. Euler Market-Cap Conservation & Capital-Share Simplex -/

/-- Euler homogeneity / market-cap conservation: `∑_i s_i * p_i = R`. -/
theorem euler_market_cap_conservation {m : RealMarket n} (hm : m.Valid) :
    ∑ i : Fin n, m.s i * m.marginalPrice i = m.R := by
  have hA : m.A ≠ 0 := ne_of_gt (A_pos hm)
  have hterm : ∀ i : Fin n, m.s i * m.marginalPrice i = (m.R / m.A) * (m.w i * (m.s i) ^ 2) := by
    intro i
    unfold marginalPrice
    ring
  simp_rw [hterm, ← Finset.mul_sum]
  change (m.R / m.A) * m.A = m.R
  exact div_mul_cancel₀ m.R hA

/-- Each capital share `π_i = w_i * s_i^2 / A` is strictly positive. -/
theorem capitalShare_pos {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    0 < m.capitalShare i := by
  unfold capitalShare
  exact div_pos (mul_pos (valid_w_pos hm i) (sq_pos_of_pos (valid_s_pos hm i))) (A_pos hm)

/-- Each capital share `π_i` is strictly less than `1` when `n ≥ 2` and all supplies are positive. -/
theorem capitalShare_lt_one {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    m.capitalShare i < 1 := by
  unfold capitalShare
  rw [div_lt_one (A_pos hm), A_eq_term_add_other m i]
  linarith [otherSum_pos hm i]

/-- Capital shares lie on the probability simplex: `∑_i π_i = 1`. -/
theorem capitalShare_sum_eq_one {m : RealMarket n} (hm : m.Valid) :
    ∑ i : Fin n, m.capitalShare i = 1 := by
  have hA : m.A ≠ 0 := ne_of_gt (A_pos hm)
  unfold capitalShare
  rw [← Finset.sum_div]
  change m.A / m.A = 1
  exact div_self hA

/-- Exact identity tying outcome market cap to reserve times capital share: `s_i * p_i = R * π_i`. -/
theorem marketCap_eq_reserve_mul_capitalShare (m : RealMarket n) (i : Fin n) :
    m.s i * m.marginalPrice i = m.R * m.capitalShare i := by
  unfold marginalPrice capitalShare
  ring

/-- `λ`-parameterized marginal price: `p_i = λ * w_i * s_i / √A`. -/
theorem marginalPrice_eq_lambda_form {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    m.marginalPrice i = m.lambda * m.w i * m.s i / m.norm := by
  have hnorm : m.norm ≠ 0 := ne_of_gt (norm_pos hm)
  unfold marginalPrice lambda
  rw [← norm_sq hm]
  field_simp [hnorm]

/-- `λ`-parameterized parimutuel winning payout: `V_i = λ * √A / s_i`. -/
theorem winningPayout_eq_lambda_form {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    m.winningPayoutPerShare i = m.lambda * m.norm / m.s i := by
  rw [winningPayoutPerShare, R_eq_lambda_mul_norm hm]

/-- Constant-`λ` hyperbola linking mark-to-market price and winning payout:
    `p_i * V_i = λ^2 * w_i`. -/
theorem price_mul_winningPayout_eq {m : RealMarket n} (hm : m.Valid) (i : Fin n) :
    m.marginalPrice i * m.winningPayoutPerShare i = m.lambda ^ 2 * m.w i := by
  have hnorm : m.norm ≠ 0 := ne_of_gt (norm_pos hm)
  have hs : m.s i ≠ 0 := ne_of_gt (valid_s_pos hm i)
  rw [marginalPrice_eq_lambda_form hm i, winningPayout_eq_lambda_form hm i]
  field_simp [hnorm, hs]

/-! ## 3. `λ = R / √A` Conservation on Buys -/

lemma afterBuy_disc_gt_sq {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {dR : ℝ} (hdR : 0 < dR) :
    (m.s i) ^ 2 < (m.s i) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i := by
  have hR : 0 < m.R := valid_R_pos hm
  have hratio : 1 < (m.R + dR) / m.R := by
    rw [one_lt_div hR]
    linarith
  have hsq : 1 < ((m.R + dR) / m.R) ^ 2 := by nlinarith
  have hAdiff : 0 < m.A * ((m.R + dR) / m.R) ^ 2 - m.A := by
    have hA : 0 < m.A := A_pos hm
    nlinarith
  have hdiv : 0 < (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i :=
    div_pos hAdiff (valid_w_pos hm i)
  linarith

lemma afterBuy_supply_strictMono {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {dR : ℝ} (hdR : 0 < dR) :
    m.s i < (m.afterBuy i dR).s i := by
  simp only [afterBuy, Function.update_self]
  have hs : 0 ≤ m.s i := le_of_lt (valid_s_pos hm i)
  calc
    m.s i = Real.sqrt ((m.s i) ^ 2) := (Real.sqrt_sq hs).symm
    _ < Real.sqrt ((m.s i) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i) :=
      Real.sqrt_lt_sqrt (sq_nonneg _) (afterBuy_disc_gt_sq hm i hdR)

lemma afterBuy_supply_other (m : RealMarket n) (i j : Fin n) (hji : j ≠ i) (dR : ℝ) :
    (m.afterBuy i dR).s j = m.s j := by
  simp only [afterBuy, Function.update_of_ne hji]

lemma afterBuy_A {m : RealMarket n} (hm : m.Valid) (i : Fin n) {dR : ℝ} (hdR : 0 < dR) :
    (m.afterBuy i dR).A = m.A * ((m.R + dR) / m.R) ^ 2 := by
  have hwi : m.w i ≠ 0 := ne_of_gt (valid_w_pos hm i)
  have hdisc_nonneg :
      0 ≤ (m.s i) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i := by
    have := afterBuy_disc_gt_sq hm i hdR
    linarith [sq_nonneg (m.s i)]
  change aggregateR m.w (Function.update m.s i _) = _
  rw [aggregateR_update, Real.sq_sqrt hdisc_nonneg]
  change m.A - m.w i * (m.s i) ^ 2 +
      m.w i * ((m.s i) ^ 2 + (m.A * ((m.R + dR) / m.R) ^ 2 - m.A) / m.w i) =
    m.A * ((m.R + dR) / m.R) ^ 2
  field_simp [hwi]
  ring

theorem afterBuy_valid {m : RealMarket n} (hm : m.Valid) (i : Fin n) {dR : ℝ} (hdR : 0 < dR) :
    (m.afterBuy i dR).Valid := by
  refine ⟨hm.1, hm.2.1, hm.2.2.1, ?_, ?_, hm.2.2.2.2.2.1, hm.2.2.2.2.2.2⟩
  · intro j
    by_cases hji : j = i
    · subst hji
      exact lt_trans (valid_s_pos hm j) (afterBuy_supply_strictMono hm j hdR)
    · rw [afterBuy_supply_other m i j hji dR]
      exact valid_s_pos hm j
  · change 0 < m.R + dR
    linarith [valid_R_pos hm]

theorem afterBuy_norm {m : RealMarket n} (hm : m.Valid) (i : Fin n) {dR : ℝ} (hdR : 0 < dR) :
    (m.afterBuy i dR).norm = m.norm * ((m.R + dR) / m.R) := by
  have hratio_nonneg : 0 ≤ (m.R + dR) / m.R :=
    div_nonneg (by linarith [valid_R_pos hm]) (le_of_lt (valid_R_pos hm))
  unfold norm
  rw [afterBuy_A hm i hdR, Real.sqrt_mul (le_of_lt (A_pos hm)), Real.sqrt_sq hratio_nonneg]

/-- `λ = R / √A` is strictly conserved on every buy (`afterBuy`). -/
theorem lambda_conserved_on_buy {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {dR : ℝ} (hdR : 0 < dR) :
    (m.afterBuy i dR).lambda = m.lambda := by
  have hR : m.R ≠ 0 := ne_of_gt (valid_R_pos hm)
  have hR' : m.R + dR ≠ 0 := ne_of_gt (by linarith [valid_R_pos hm])
  have hnorm : m.norm ≠ 0 := ne_of_gt (norm_pos hm)
  unfold lambda
  rw [afterBuy_norm hm i hdR]
  change (m.R + dR) / (m.norm * ((m.R + dR) / m.R)) = m.R / m.norm
  field_simp [hR, hR', hnorm]

/-- `afterBuySupply` preserves validity for any minted supply delta `ds > 0`. -/
theorem afterBuySupply_valid {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {ds : ℝ} (hds : 0 < ds) :
    (m.afterBuySupply i ds).Valid := by
  have hA' : 0 < aggregateR m.w (Function.update m.s i (m.s i + ds)) := by
    rw [aggregateR_update]
    have hsq : (m.s i) ^ 2 < (m.s i + ds) ^ 2 := by nlinarith [valid_s_pos hm i]
    have hA : 0 < m.A := A_pos hm
    have hw : 0 < m.w i := valid_w_pos hm i
    change 0 < m.A - m.w i * (m.s i) ^ 2 + m.w i * (m.s i + ds) ^ 2
    nlinarith
  refine ⟨hm.1, hm.2.1, hm.2.2.1, ?_, ?_, hm.2.2.2.2.2.1, hm.2.2.2.2.2.2⟩
  · intro j
    by_cases hji : j = i
    · subst hji
      simp only [afterBuySupply, Function.update_self]
      linarith [valid_s_pos hm j]
    · simp only [afterBuySupply, Function.update_of_ne hji]
      exact valid_s_pos hm j
  · change 0 < m.lambda * Real.sqrt (aggregateR m.w (Function.update m.s i (m.s i + ds)))
    exact mul_pos (lambda_pos hm) (Real.sqrt_pos.mpr hA')

/-- `λ = R / √A` is strictly conserved on every supply-parameterized buy (`afterBuySupply`). -/
theorem lambda_conserved_on_buySupply {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {ds : ℝ} (hds : 0 < ds) :
    (m.afterBuySupply i ds).lambda = m.lambda := by
  have hm' := afterBuySupply_valid hm i hds
  have hnorm' : (m.afterBuySupply i ds).norm ≠ 0 := ne_of_gt (norm_pos hm')
  unfold lambda
  change (m.lambda * (m.afterBuySupply i ds).norm) / (m.afterBuySupply i ds).norm = m.lambda
  exact mul_div_cancel_right₀ m.lambda hnorm'

/-! ## 4. `λ = R / √A` Monotonicity & Strict Accretion on Sells -/

lemma afterSell_A_pos {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {ds : ℝ} (hds_lt : ds < m.s i) :
    0 < (m.afterSell i ds).A := by
  change 0 < aggregateR m.w (Function.update m.s i (m.s i - ds))
  unfold aggregateR
  have hsplit := (Finset.add_sum_erase Finset.univ
    (fun j => m.w j * (Function.update m.s i (m.s i - ds) j) ^ 2) (Finset.mem_univ i)).symm
  rw [hsplit, Function.update_self]
  have hsum :
      ∑ j ∈ Finset.univ.erase i, m.w j * (Function.update m.s i (m.s i - ds) j) ^ 2 =
        ∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2 := by
    apply Finset.sum_congr rfl
    intro j hj
    rw [Function.update_of_ne (Finset.mem_erase.mp hj).1]
  rw [hsum]
  have hterm : 0 < m.w i * (m.s i - ds) ^ 2 :=
    mul_pos (valid_w_pos hm i) (sq_pos_of_pos (by linarith))
  exact add_pos hterm (otherSum_pos hm i)

lemma afterSell_A_lt {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {ds : ℝ} (hds_pos : 0 < ds) (hds_lt : ds < m.s i) :
    (m.afterSell i ds).A < m.A := by
  change aggregateR m.w (Function.update m.s i (m.s i - ds)) < m.A
  rw [aggregateR_update]
  have hsq : (m.s i - ds) ^ 2 < (m.s i) ^ 2 := by nlinarith
  have hw : 0 < m.w i := valid_w_pos hm i
  change m.A - m.w i * (m.s i) ^ 2 + m.w i * (m.s i - ds) ^ 2 < m.A
  nlinarith

lemma afterSell_norm_pos {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {ds : ℝ} (hds_lt : ds < m.s i) :
    0 < (m.afterSell i ds).norm :=
  Real.sqrt_pos.mpr (afterSell_A_pos hm i hds_lt)

lemma afterSell_norm_lt {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {ds : ℝ} (hds_pos : 0 < ds) (hds_lt : ds < m.s i) :
    (m.afterSell i ds).norm < m.norm :=
  Real.sqrt_lt_sqrt (le_of_lt (afterSell_A_pos hm i hds_lt)) (afterSell_A_lt hm i hds_pos hds_lt)

theorem sellRelease_pos {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {ds : ℝ} (hds_pos : 0 < ds) (hds_lt : ds < m.s i) :
    0 < m.sellRelease i ds := by
  unfold sellRelease
  have hlt : (m.afterSell i ds).norm < m.norm := afterSell_norm_lt hm i hds_pos hds_lt
  exact div_pos (mul_pos (valid_R_pos hm) (sub_pos.mpr hlt)) (norm_pos hm)

theorem afterSell_R_exact {m : RealMarket n} (hm : m.Valid) (i : Fin n) (ds : ℝ) :
    (m.afterSell i ds).R =
      m.lambda * (m.afterSell i ds).norm + m.sellFeeRate * m.sellRelease i ds := by
  have hnorm : m.norm ≠ 0 := ne_of_gt (norm_pos hm)
  change m.R - m.sellRelease i ds * (1 - m.sellFeeRate) =
    m.lambda * (m.afterSell i ds).norm + m.sellFeeRate * m.sellRelease i ds
  unfold sellRelease lambda
  change m.R - (m.R * (m.norm - (m.afterSell i ds).norm) / m.norm) * (1 - m.sellFeeRate) =
    (m.R / m.norm) * (m.afterSell i ds).norm +
      m.sellFeeRate * (m.R * (m.norm - (m.afterSell i ds).norm) / m.norm)
  field_simp [hnorm]
  ring

theorem afterSell_valid {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {ds : ℝ} (hds_pos : 0 < ds) (hds_lt : ds < m.s i) :
    (m.afterSell i ds).Valid := by
  refine ⟨hm.1, hm.2.1, hm.2.2.1, ?_, ?_, hm.2.2.2.2.2.1, hm.2.2.2.2.2.2⟩
  · intro j
    by_cases hji : j = i
    · subst hji
      simp only [afterSell, Function.update_self]
      linarith
    · simp only [afterSell, Function.update_of_ne hji]
      exact valid_s_pos hm j
  · rw [afterSell_R_exact hm i ds]
    have h1 : 0 < m.lambda * (m.afterSell i ds).norm :=
      mul_pos (lambda_pos hm) (afterSell_norm_pos hm i hds_lt)
    have h2 : 0 ≤ m.sellFeeRate * m.sellRelease i ds :=
      mul_nonneg (valid_sellFee_nonneg hm) (le_of_lt (sellRelease_pos hm i hds_pos hds_lt))
    linarith

/-- Exact closed-form `λ` accretion on any sell:
    `λ' = λ + sellFeeRate * sellRelease / √A'`. -/
theorem lambda_afterSell_exact {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {ds : ℝ} (hds_lt : ds < m.s i) :
    (m.afterSell i ds).lambda =
      m.lambda + m.sellFeeRate * m.sellRelease i ds / (m.afterSell i ds).norm := by
  have hnorm' : (m.afterSell i ds).norm ≠ 0 := ne_of_gt (afterSell_norm_pos hm i hds_lt)
  change (m.afterSell i ds).R / (m.afterSell i ds).norm = _
  rw [afterSell_R_exact hm i ds, add_div, mul_div_cancel_right₀ m.lambda hnorm']

/-- `λ` is non-decreasing on every sell (`sellFeeRate ≥ 0`). -/
theorem lambda_nondecreasing_on_sell {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {ds : ℝ} (hds_pos : 0 < ds) (hds_lt : ds < m.s i) :
    m.lambda ≤ (m.afterSell i ds).lambda := by
  rw [lambda_afterSell_exact hm i hds_lt]
  have hacc : 0 ≤ m.sellFeeRate * m.sellRelease i ds / (m.afterSell i ds).norm :=
    div_nonneg
      (mul_nonneg (valid_sellFee_nonneg hm) (le_of_lt (sellRelease_pos hm i hds_pos hds_lt)))
      (le_of_lt (afterSell_norm_pos hm i hds_lt))
  linarith

/-- `λ` is strictly increasing on every sell whenever `sellFeeRate > 0` (`sell_fee_bps > 0`). -/
theorem lambda_strictMono_on_sell {m : RealMarket n} (hm : m.Valid)
    (hfee : 0 < m.sellFeeRate) (i : Fin n)
    {ds : ℝ} (hds_pos : 0 < ds) (hds_lt : ds < m.s i) :
    m.lambda < (m.afterSell i ds).lambda := by
  rw [lambda_afterSell_exact hm i hds_lt]
  have hacc : 0 < m.sellFeeRate * m.sellRelease i ds / (m.afterSell i ds).norm :=
    div_pos
      (mul_pos hfee (sellRelease_pos hm i hds_pos hds_lt))
      (afterSell_norm_pos hm i hds_lt)
  linarith

/-- When `sellFeeRate = 0`, sells conserve `λ` exactly. -/
theorem lambda_conserved_on_zero_fee_sell {m : RealMarket n} (hm : m.Valid)
    (hfee : m.sellFeeRate = 0) (i : Fin n) {ds : ℝ} (hds_lt : ds < m.s i) :
    (m.afterSell i ds).lambda = m.lambda := by
  rw [lambda_afterSell_exact hm i hds_lt, hfee]
  ring

/-! ## 5. Mark-to-Market vs Winning-Payout Inversion -/

/-- Buying outcome `i` strictly dilutes outcome `i`'s parimutuel winning payout `R / s_i`. -/
theorem buy_same_dilutes_winningPayout {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {dR : ℝ} (hdR : 0 < dR) :
    (m.afterBuy i dR).winningPayoutPerShare i < m.winningPayoutPerShare i := by
  let m' := m.afterBuy i dR
  have hm' : m'.Valid := afterBuy_valid hm i hdR
  have hs_lt : m.s i < m'.s i := afterBuy_supply_strictMono hm i hdR
  have hs_pos : 0 < m.s i := valid_s_pos hm i
  have hs'_pos : 0 < m'.s i := valid_s_pos hm' i
  have hC_pos : 0 < ∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2 := otherSum_pos hm i
  have hC_eq :
      ∑ j ∈ Finset.univ.erase i, m'.w j * (m'.s j) ^ 2 =
        ∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2 := by
    apply Finset.sum_congr rfl
    intro j hj
    have hji : j ≠ i := (Finset.mem_erase.mp hj).1
    change m.w j * ((m.afterBuy i dR).s j) ^ 2 = m.w j * (m.s j) ^ 2
    rw [afterBuy_supply_other m i j hji dR]
  have hAdiv_lt : m'.A / (m'.s i) ^ 2 < m.A / (m.s i) ^ 2 := by
    rw [A_eq_term_add_other m' i, A_eq_term_add_other m i, hC_eq]
    have h1 : m'.w i = m.w i := rfl
    rw [h1, add_div, add_div,
      mul_div_cancel_right₀ (m.w i) (ne_of_gt (sq_pos_of_pos hs'_pos)),
      mul_div_cancel_right₀ (m.w i) (ne_of_gt (sq_pos_of_pos hs_pos))]
    have hsq_lt : (m.s i) ^ 2 < (m'.s i) ^ 2 := by nlinarith
    have hdiv_lt :
        (∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2) / (m'.s i) ^ 2 <
          (∑ j ∈ Finset.univ.erase i, m.w j * (m.s j) ^ 2) / (m.s i) ^ 2 :=
      div_lt_div_of_pos_left hC_pos (sq_pos_of_pos hs_pos) hsq_lt
    linarith
  have hnorm_div_lt : m'.norm / m'.s i < m.norm / m.s i := by
    have hL : m'.norm / m'.s i = Real.sqrt (m'.A / (m'.s i) ^ 2) := by
      unfold norm
      rw [Real.sqrt_div (le_of_lt (A_pos hm')), Real.sqrt_sq (le_of_lt hs'_pos)]
    have hR : m.norm / m.s i = Real.sqrt (m.A / (m.s i) ^ 2) := by
      unfold norm
      rw [Real.sqrt_div (le_of_lt (A_pos hm)), Real.sqrt_sq (le_of_lt hs_pos)]
    rw [hL, hR]
    exact Real.sqrt_lt_sqrt (div_nonneg (le_of_lt (A_pos hm')) (sq_nonneg _)) hAdiv_lt
  rw [winningPayout_eq_lambda_form hm' i, winningPayout_eq_lambda_form hm i,
    lambda_conserved_on_buy hm i hdR]
  rw [mul_div_assoc, mul_div_assoc]
  exact mul_lt_mul_of_pos_left hnorm_div_lt (lambda_pos hm)

/-- Buying outcome `i` strictly raises outcome `i`'s mark-to-market price `p_i`. -/
theorem buy_same_raises_marginalPrice {m : RealMarket n} (hm : m.Valid) (i : Fin n)
    {dR : ℝ} (hdR : 0 < dR) :
    m.marginalPrice i < (m.afterBuy i dR).marginalPrice i := by
  let m' := m.afterBuy i dR
  have hm' : m'.Valid := afterBuy_valid hm i hdR
  have hprod_eq :
      m'.marginalPrice i * m'.winningPayoutPerShare i =
        m.marginalPrice i * m.winningPayoutPerShare i := by
    rw [price_mul_winningPayout_eq hm' i, price_mul_winningPayout_eq hm i,
      lambda_conserved_on_buy hm i hdR]
    rfl
  have hV_lt : m'.winningPayoutPerShare i < m.winningPayoutPerShare i :=
    buy_same_dilutes_winningPayout hm i hdR
  have hV'_pos : 0 < m'.winningPayoutPerShare i := winningPayoutPerShare_pos hm' i
  have hp_pos : 0 < m.marginalPrice i := marginalPrice_pos hm i
  nlinarith

/-- Buying outcome `j ≠ i` strictly lowers outcome `i`'s mark-to-market price `p_i`. -/
theorem buy_other_lowers_marginalPrice {m : RealMarket n} (hm : m.Valid) {i j : Fin n}
    (hji : j ≠ i) {dR : ℝ} (hdR : 0 < dR) :
    (m.afterBuy j dR).marginalPrice i < m.marginalPrice i := by
  let m' := m.afterBuy j dR
  have hm' : m'.Valid := afterBuy_valid hm j hdR
  have hnorm_gt : m.norm < m'.norm := by
    rw [afterBuy_norm hm j hdR]
    have hratio : 1 < (m.R + dR) / m.R := by
      rw [one_lt_div (valid_R_pos hm)]
      linarith
    nlinarith [norm_pos hm]
  have hs_eq : m'.s i = m.s i := afterBuy_supply_other m j i hji.symm dR
  have hw_eq : m'.w i = m.w i := rfl
  rw [marginalPrice_eq_lambda_form hm' i, marginalPrice_eq_lambda_form hm i,
    lambda_conserved_on_buy hm j hdR, hs_eq, hw_eq]
  have hnum_pos : 0 < m.lambda * m.w i * m.s i :=
    mul_pos (mul_pos (lambda_pos hm) (valid_w_pos hm i)) (valid_s_pos hm i)
  exact div_lt_div_of_pos_left hnum_pos (norm_pos hm) hnorm_gt

/-- Buying outcome `j ≠ i` strictly increases outcome `i`'s parimutuel winning payout `R / s_i`. -/
theorem buy_other_increases_winningPayout {m : RealMarket n} (hm : m.Valid) {i j : Fin n}
    (hji : j ≠ i) {dR : ℝ} (hdR : 0 < dR) :
    m.winningPayoutPerShare i < (m.afterBuy j dR).winningPayoutPerShare i := by
  unfold winningPayoutPerShare
  rw [afterBuy_supply_other m j i hji.symm dR]
  change m.R / m.s i < (m.R + dR) / m.s i
  exact div_lt_div_of_pos_right (by linarith) (valid_s_pos hm i)

/-- Combined mark-to-market vs winning-payout inversion theorem. -/
theorem markToMarket_vs_winningPayout_inversion {m : RealMarket n} (hm : m.Valid)
    {i j : Fin n} (hji : j ≠ i) {dR : ℝ} (hdR : 0 < dR) :
    (m.marginalPrice i < (m.afterBuy i dR).marginalPrice i ∧
      (m.afterBuy i dR).winningPayoutPerShare i < m.winningPayoutPerShare i) ∧
    ((m.afterBuy j dR).marginalPrice i < m.marginalPrice i ∧
      m.winningPayoutPerShare i < (m.afterBuy j dR).winningPayoutPerShare i) :=
  ⟨⟨buy_same_raises_marginalPrice hm i hdR, buy_same_dilutes_winningPayout hm i hdR⟩,
   ⟨buy_other_lowers_marginalPrice hm hji hdR, buy_other_increases_winningPayout hm hji hdR⟩⟩

/-! ## 6. Concrete Non-Vacuity Witness (`genesisRealMarket`) -/

/-- Uniformly seeded genesis `RealMarket` with `n` outcomes, reserve `R0`, and 50 bps sell fee. -/
noncomputable def genesisRealMarket (n : ℕ) (R0 : ℝ) : RealMarket n :=
  { w := uniformWeight n
    s := fun _ => R0
    R := R0
    sellFeeRate := 50 / 10000 }

theorem genesisRealMarket_uniform (n : ℕ) (R0 : ℝ) :
    (genesisRealMarket n R0).Uniform :=
  fun _ => rfl

theorem genesisRealMarket_valid {n : ℕ} (hn : 2 ≤ n) {R0 : ℝ} (hR0 : 0 < R0) :
    (genesisRealMarket n R0).Valid := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := Nat.cast_pos.mpr (by omega)
  refine ⟨hn, ?_, ?_, ?_, hR0, by norm_num [genesisRealMarket], by norm_num [genesisRealMarket]⟩
  · intro _
    exact div_pos one_pos hn_pos
  · simp only [genesisRealMarket, uniformWeight, Finset.sum_const, Finset.card_univ,
      Fintype.card_fin, nsmul_eq_mul]
    exact mul_one_div_cancel (ne_of_gt hn_pos)
  · intro _
    exact hR0

theorem genesisRealMarket_lambda_eq_one {n : ℕ} (hn : 2 ≤ n) {R0 : ℝ} (hR0 : 0 < R0) :
    (genesisRealMarket n R0).lambda = 1 := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := Nat.cast_pos.mpr (by omega)
  have hA : (genesisRealMarket n R0).A = R0 ^ 2 := by
    unfold A aggregateR genesisRealMarket uniformWeight
    simp only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul]
    field_simp [ne_of_gt hn_pos]
  unfold lambda norm
  rw [hA, Real.sqrt_sq (le_of_lt hR0)]
  exact div_self (ne_of_gt hR0)

end RealMarket

end KashCore

