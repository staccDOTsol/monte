import KashCore.Defs

/-!
# Exact Integer (`Nat`) Curve Arithmetic Theorems (`pythag-math/kash-curve.ts`)

Proves exact `Nat` properties mirroring `@kashdao/protocol-sdk@0.4.2` (`kash-curve.ts`):
1. `mulDiv` and `isqrt` exact arithmetic lemmas.
2. Exact on-chain weight conservation: `∑_{i < n} weight n i = WAD` and positivity.
3. `aggregate` / `aggregateFin` equivalence and `replaceTerm` exact preservation.
4. `capitalShares` exact simplex conservation (`(capitalShares s).sum = WAD`).
5. Exact integer `buyQuote` `λ`-non-decrease theorem with ZERO tolerance:
   `A_after * reserve^2 ≤ A_before * (reserve + inputWad)^2`.
6. Exact integer `sellQuote` solvency, `A_after ≤ quoteAggregate`, fee retention,
   and exact integer `liquidityCoefficient` monotonicity:
   `liquidityCoefficient reserve A_before ≤ liquidityCoefficient reserveAfter A_after`.
7. Exact integer `redemptionWad` & `toUsdc` partition solvency and `genesis` invariants.
-/

namespace KashCore

open scoped BigOperators

/-! ## 1. `mulDiv` and `isqrt` Lemmas -/

lemma mulDiv_mul_le (a b d : ℕ) : mulDiv a b d * d ≤ a * b :=
  Nat.div_mul_le_self (a * b) d

lemma mulDiv_le_of_mul_le {a b d c : ℕ} (_hd : 0 < d) (h : a * b ≤ c * d) :
    mulDiv a b d ≤ c :=
  Nat.div_le_of_le_mul (by rw [Nat.mul_comm d c]; exact h)

lemma le_mulDiv_of_mul_le {a b d c : ℕ} (hd : 0 < d) (h : c * d ≤ a * b) :
    c ≤ mulDiv a b d :=
  (Nat.le_div_iff_mul_le hd).mpr h

lemma mulDiv_mono_left {a1 a2 b d : ℕ} (h : a1 ≤ a2) : mulDiv a1 b d ≤ mulDiv a2 b d :=
  Nat.div_le_div_right (Nat.mul_le_mul_right b h)

lemma mulDiv_mono_right {a b1 b2 d : ℕ} (h : b1 ≤ b2) : mulDiv a b1 d ≤ mulDiv a b2 d :=
  Nat.div_le_div_right (Nat.mul_le_mul_left a h)

lemma mulDiv_self_cancel {a d : ℕ} (hd : 0 < d) : mulDiv a d d = a :=
  Nat.mul_div_cancel a hd

lemma mulDiv_le_left {a b d : ℕ} (hb : b ≤ d) : mulDiv a b d ≤ a := by
  by_cases hd : d = 0
  · subst hd
    simp [mulDiv]
  · exact Nat.div_le_of_le_mul (by rw [Nat.mul_comm d a]; exact Nat.mul_le_mul_left a hb)

lemma mulDiv_le_right {a b d : ℕ} (ha : a ≤ d) : mulDiv a b d ≤ b := by
  rw [mulDiv, mul_comm]
  exact mulDiv_le_left ha

lemma isqrt_sq_le (v : ℕ) : isqrt v * isqrt v ≤ v :=
  Nat.sqrt_le v

lemma lt_succ_isqrt_sq (v : ℕ) : v < (isqrt v + 1) * (isqrt v + 1) :=
  Nat.lt_succ_sqrt v

lemma isqrt_mono {a b : ℕ} (h : a ≤ b) : isqrt a ≤ isqrt b :=
  Nat.sqrt_le_sqrt h

lemma isqrt_sq (v : ℕ) : isqrt (v * v) = v :=
  Nat.sqrt_eq v

lemma isqrt_pos_of_pos {v : ℕ} (hv : 0 < v) : 0 < isqrt v := by
  have h1 : 1 ≤ isqrt v := by
    rw [← isqrt_sq 1]
    exact isqrt_mono hv
  omega

lemma nat_sub_div_le_div_sub {a b d : ℕ} (hba : b ≤ a) :
    (a - b) / d ≤ a / d - b / d := by
  by_cases hd : d = 0
  · subst hd
    simp
  · have hd_pos : 0 < d := Nat.pos_of_ne_zero hd
    have h1 : (a - b) / d * d ≤ a - b := Nat.div_mul_le_self (a - b) d
    have h2 : b / d * d ≤ b := Nat.div_mul_le_self b d
    have hsum : ((a - b) / d + b / d) * d ≤ a := by
      rw [Nat.add_mul]
      omega
    have hdiv : (a - b) / d + b / d ≤ a / d := (Nat.le_div_iff_mul_le hd_pos).mpr hsum
    omega

lemma nat_div_le_div_of_cross_le {a b d1 d2 : ℕ} (hd1 : 0 < d1) (hd2 : 0 < d2)
    (hcross : a * d2 ≤ b * d1) :
    a / d1 ≤ b / d2 := by
  have h1 : (a / d1) * d1 ≤ a := Nat.div_mul_le_self a d1
  have h2 : (a / d1) * d2 * d1 ≤ b * d1 := by
    calc
      (a / d1) * d2 * d1 = ((a / d1) * d1) * d2 := by ring
      _ ≤ a * d2 := Nat.mul_le_mul_right d2 h1
      _ ≤ b * d1 := hcross
  have h3 : (a / d1) * d2 ≤ b := Nat.le_of_mul_le_mul_right h2 hd1
  exact (Nat.le_div_iff_mul_le hd2).mpr h3

/-! ## 2. Exact On-Chain Weight Conservation (`weight`) -/

lemma weight_lt_last {n i : ℕ} (hi : i < n - 1) : weight n i = WAD / n := by
  unfold weight
  simp [hi]

lemma weight_last_eq {n : ℕ} (hn : 1 ≤ n) : weight n (n - 1) = WAD / n + WAD % n := by
  unfold weight
  simp only [lt_self_iff_false, ↓reduceIte]
  have hdm : (WAD / n) * (n - 1) + (WAD / n + WAD % n) = WAD := by
    calc
      (WAD / n) * (n - 1) + (WAD / n + WAD % n)
          = n * (WAD / n) + WAD % n := by
            cases n with
            | zero => omega
            | succ k => simp only [Nat.add_sub_cancel]; ring
      _ = WAD := Nat.div_add_mod WAD n
  exact Nat.sub_eq_of_eq_add' hdm.symm

theorem weight_pos {n : ℕ} (hn : 2 ≤ n) (hn_max : n ≤ MAX_OUTCOMES) (i : ℕ) :
    0 < weight n i := by
  have hbase : 0 < WAD / n := by
    have : n ≤ WAD := by unfold WAD MAX_OUTCOMES at *; omega
    exact Nat.div_pos this (by omega)
  unfold weight
  split_ifs with h
  · exact hbase
  · have hlast : WAD - WAD / n * (n - 1) = WAD / n + WAD % n := by
      have hdm : (WAD / n) * (n - 1) + (WAD / n + WAD % n) = WAD := by
        calc
          (WAD / n) * (n - 1) + (WAD / n + WAD % n)
              = n * (WAD / n) + WAD % n := by
                cases n with
                | zero => omega
                | succ k => simp only [Nat.add_sub_cancel]; ring
          _ = WAD := Nat.div_add_mod WAD n
      exact Nat.sub_eq_of_eq_add' hdm.symm
    rw [hlast]
    exact Nat.add_pos_left hbase _

theorem weight_le_WAD (n i : ℕ) : weight n i ≤ WAD := by
  unfold weight
  split_ifs
  · exact Nat.div_le_self WAD n
  · exact Nat.sub_le WAD _

/-- Exact on-chain weight conservation: `∑_{i < n} weight n i = WAD` for every `n ≥ 1`. -/
theorem weight_sum_eq_WAD {n : ℕ} (hn : 1 ≤ n) :
    ∑ i ∈ Finset.range n, weight n i = WAD := by
  cases n with
  | zero => omega
  | succ k =>
    rw [Finset.sum_range_succ]
    have hfirst : ∑ i ∈ Finset.range k, weight (k + 1) i = k * (WAD / (k + 1)) := by
      calc
        ∑ i ∈ Finset.range k, weight (k + 1) i
            = ∑ _i ∈ Finset.range k, (WAD / (k + 1)) := by
              apply Finset.sum_congr rfl
              intro i hi
              exact weight_lt_last (by simp only [Finset.mem_range] at hi; omega)
        _ = k * (WAD / (k + 1)) := by simp
    have hlast : weight (k + 1) k = WAD - (WAD / (k + 1)) * k := by
      unfold weight
      simp
    have hle : (WAD / (k + 1)) * k ≤ WAD := by
      have hdm := Nat.div_add_mod WAD (k + 1)
      have h1 : (WAD / (k + 1)) * k ≤ (k + 1) * (WAD / (k + 1)) := by
        rw [Nat.mul_comm (WAD / (k + 1)) k]
        exact Nat.mul_le_mul_right _ (Nat.le_succ k)
      omega
    rw [hfirst, hlast]
    have hcomm : k * (WAD / (k + 1)) = (WAD / (k + 1)) * k := Nat.mul_comm _ _
    omega

/-- `Fin n` version of exact on-chain weight conservation: `∑ i : Fin n, weight n i = WAD`. -/
theorem weight_fin_sum_eq_WAD {n : ℕ} (hn : 1 ≤ n) :
    ∑ i : Fin n, weight n i.val = WAD := by
  rw [Fin.sum_univ_eq_sum_range (fun i => weight n i) n]
  exact weight_sum_eq_WAD hn

/-! ## 3. `aggregate`, `aggregateFin`, and `replaceTerm` Exact Preservation -/

lemma foldl_add_range (f : ℕ → ℕ) (n init : ℕ) :
    (List.range n).foldl (fun acc i => acc + f i) init = init + ∑ i ∈ Finset.range n, f i := by
  induction n generalizing init with
  | zero => simp
  | succ k ih =>
    rw [List.range_succ, List.foldl_append, List.foldl_cons, List.foldl_nil,
      ih, Finset.sum_range_succ]
    omega

/-- Exact equivalence between list-based `aggregate` (matching `kash-curve.ts`) and `aggregateFin`. -/
theorem aggregate_ofFn {n : ℕ} (s : Fin n → ℕ) :
    aggregate (List.ofFn s) = aggregateFin s := by
  unfold aggregate aggregateFin
  rw [List.length_ofFn, foldl_add_range, Nat.zero_add, ← Fin.sum_univ_eq_sum_range]
  apply Finset.sum_congr rfl
  intro i _
  have hget : (List.ofFn s).getD i.val 0 = s i := by
    simp [List.getD_eq_getElem?_getD, i.isLt]
  rw [hget]

lemma term_le_aggregateFin {n : ℕ} (s : Fin n → ℕ) (i : Fin n) :
    term (weight n i.val) (s i) ≤ aggregateFin s := by
  unfold aggregateFin
  exact Finset.single_le_sum (f := fun j : Fin n => term (weight n j.val) (s j))
    (fun j _ => Nat.zero_le _) (Finset.mem_univ i)

/-- Exact incremental aggregate invariant (§5.1):
    `replaceTerm` produces the exact same `aggregateFin` as recomputing from scratch. -/
theorem replaceTerm_eq_aggregateFin_update {n : ℕ} (s : Fin n → ℕ) (i : Fin n) (sNew : ℕ) :
    replaceTerm (aggregateFin s) (weight n i.val) (s i) sNew =
      aggregateFin (Function.update s i sNew) := by
  unfold replaceTerm aggregateFin
  have h1 := (Finset.add_sum_erase Finset.univ
    (fun j : Fin n => term (weight n j.val) (s j)) (Finset.mem_univ i)).symm
  have h2 := (Finset.add_sum_erase Finset.univ
    (fun j : Fin n => term (weight n j.val) (Function.update s i sNew j)) (Finset.mem_univ i)).symm
  rw [h1, h2, Function.update_self, Nat.add_sub_cancel_left]
  have hrest :
      ∑ j ∈ Finset.univ.erase i, term (weight n j.val) (Function.update s i sNew j) =
        ∑ j ∈ Finset.univ.erase i, term (weight n j.val) (s j) := by
    apply Finset.sum_congr rfl
    intro j hj
    rw [Function.update_of_ne (Finset.mem_erase.mp hj).1]
  rw [hrest, Nat.add_comm]

/-! ## 4. `capitalShares` Exact Simplex Sum (`= WAD`) -/

lemma argmaxIdx_go_lt (rest : List ℕ) (idx bestIdx bestVal : ℕ)
    (hbest : bestIdx < idx) :
    argmaxIdx.go rest idx bestIdx bestVal < idx + rest.length := by
  induction rest generalizing idx bestIdx bestVal with
  | nil =>
    simpa [argmaxIdx.go] using hbest
  | cons x xs ih =>
    unfold argmaxIdx.go
    split_ifs
    · have := ih (idx + 1) idx x (by omega)
      simp only [List.length_cons]
      omega
    · have := ih (idx + 1) bestIdx bestVal (by omega)
      simp only [List.length_cons]
      omega

lemma argmaxIdx_lt_length {xs : List ℕ} (hxs : xs ≠ []) :
    argmaxIdx xs < xs.length := by
  cases xs with
  | nil => contradiction
  | cons x rest =>
    unfold argmaxIdx
    have := argmaxIdx_go_lt rest 1 0 x (by omega)
    simpa [List.length_cons, Nat.add_comm] using this

lemma list_sum_set_add (xs : List ℕ) (idx delta : ℕ) (hidx : idx < xs.length) :
    (xs.set idx (xs.getD idx 0 + delta)).sum = xs.sum + delta := by
  induction xs generalizing idx with
  | nil => simp at hidx
  | cons x rest ih =>
    cases idx with
    | zero =>
      simp [List.set, List.getD]
      omega
    | succ k =>
      simp only [List.length_cons] at hidx
      have hk : k < rest.length := by omega
      simp only [List.set, List.sum_cons, List.getD_cons_succ]
      rw [ih k hk]
      omega

lemma list_map_range_sum (f : ℕ → ℕ) (n : ℕ) :
    ((List.range n).map f).sum = ∑ i ∈ Finset.range n, f i := by
  induction n with
  | zero => simp
  | succ k ih =>
    rw [List.range_succ, List.map_append, List.sum_append, List.map_singleton,
      List.sum_singleton, ih, Finset.sum_range_succ]

/-- Non-circular capital-share floor-dust bound:
    whenever `supplies ≠ []` and `supplies.length * WAD ≤ aggregate supplies`
    (satisfied by every seeded market, where `A ≥ 4 * 10^38 ≫ 100 * 10^18`),
    the floored capital-share parts sum to `≤ WAD`, proving `kash-curve.ts:177`
    (`sum ≤ WAD`) holds unconditionally with zero dust underflow. -/
theorem capitalShares_parts_sum_le_WAD {supplies : List ℕ} (hne : supplies ≠ [])
    (hdom : supplies.length * WAD ≤ aggregate supplies) :
    ((List.range supplies.length).map (fun i =>
      let s := supplies.getD i 0
      mulDiv (weight supplies.length i) (s * s) (aggregate supplies))).sum ≤ WAD := by
  set n := supplies.length
  set A := aggregate supplies
  have hn_pos : 0 < n := List.length_pos_of_ne_nil hne
  have hA_pos : 0 < A := by
    have : 0 < n * WAD := Nat.mul_pos hn_pos WAD_pos
    omega
  have hagg_eq : A = ∑ i ∈ Finset.range n, term (weight n i) (supplies.getD i 0) := by
    change aggregate supplies = _
    unfold aggregate
    rw [foldl_add_range, Nat.zero_add]
  have hterm_lt : ∀ i ∈ Finset.range n,
      weight n i * (supplies.getD i 0 * supplies.getD i 0) <
        (term (weight n i) (supplies.getD i 0) + 1) * WAD := by
    intro i _
    set x := weight n i * (supplies.getD i 0 * supplies.getD i 0)
    have hdm := Nat.div_add_mod x WAD
    have hmod := Nat.mod_lt x WAD_pos
    unfold term mulDiv
    change x < (x / WAD + 1) * WAD
    rw [Nat.add_mul, Nat.one_mul, Nat.mul_comm (x / WAD) WAD]
    omega
  have hsum_lt :
      ∑ i ∈ Finset.range n, weight n i * (supplies.getD i 0 * supplies.getD i 0) <
        ∑ i ∈ Finset.range n, (term (weight n i) (supplies.getD i 0) + 1) * WAD :=
    Finset.sum_lt_sum_of_nonempty ⟨0, Finset.mem_range.mpr hn_pos⟩ hterm_lt
  have hrhs_le :
      ∑ i ∈ Finset.range n, (term (weight n i) (supplies.getD i 0) + 1) * WAD ≤
        (WAD + 1) * A := by
    calc
      ∑ i ∈ Finset.range n, (term (weight n i) (supplies.getD i 0) + 1) * WAD
          = (∑ i ∈ Finset.range n, (term (weight n i) (supplies.getD i 0) + 1)) * WAD :=
        (Finset.sum_mul _ _ _).symm
      _ = (∑ i ∈ Finset.range n, term (weight n i) (supplies.getD i 0) +
            ∑ _i ∈ Finset.range n, 1) * WAD := by rw [Finset.sum_add_distrib]
      _ = (A + n) * WAD := by simp [hagg_eq]
      _ = A * WAD + n * WAD := Nat.add_mul A n WAD
      _ ≤ A * WAD + A := Nat.add_le_add_left hdom (A * WAD)
      _ = (WAD + 1) * A := by ring
  have hparts_mul :
      ((List.range n).map (fun i =>
        let s := supplies.getD i 0
        mulDiv (weight n i) (s * s) A)).sum * A < (WAD + 1) * A := by
    rw [list_map_range_sum, Finset.sum_mul]
    calc
      ∑ i ∈ Finset.range n, mulDiv (weight n i) (supplies.getD i 0 * supplies.getD i 0) A * A
          ≤ ∑ i ∈ Finset.range n, weight n i * (supplies.getD i 0 * supplies.getD i 0) :=
        Finset.sum_le_sum (fun i _ => mulDiv_mul_le _ _ A)
      _ < ∑ i ∈ Finset.range n, (term (weight n i) (supplies.getD i 0) + 1) * WAD := hsum_lt
      _ ≤ (WAD + 1) * A := hrhs_le
  have hlt :
      ((List.range n).map (fun i =>
        let s := supplies.getD i 0
        mulDiv (weight n i) (s * s) A)).sum < WAD + 1 :=
    Nat.lt_of_mul_lt_mul_right hparts_mul
  omega

/-- Exact discrete simplex conservation derived from the non-circular domain bound
    `supplies.length * WAD ≤ aggregate supplies`: proves `0 < aggregate supplies` and
    `(capitalShares supplies).sum = WAD` identically without assuming the dust bound. -/
theorem capitalShares_sum_eq_WAD {supplies : List ℕ} (hne : supplies ≠ [])
    (hdom : supplies.length * WAD ≤ aggregate supplies) :
    0 < aggregate supplies ∧ (capitalShares supplies).sum = WAD := by
  have hn_pos : 0 < supplies.length := List.length_pos_of_ne_nil hne
  have hA_pos : 0 < aggregate supplies := by
    have : 0 < supplies.length * WAD := Nat.mul_pos hn_pos WAD_pos
    omega
  have hdust := capitalShares_parts_sum_le_WAD hne hdom
  refine ⟨hA_pos, ?_⟩
  unfold capitalShares
  set parts := (List.range supplies.length).map (fun i =>
    let s := supplies.getD i 0
    mulDiv (weight supplies.length i) (s * s) (aggregate supplies))
  have hparts_len : parts.length = supplies.length := by simp [parts]
  have hparts_ne : parts ≠ [] := by
    intro h
    have : supplies.length = 0 := by rw [← hparts_len, h]; rfl
    exact hne (List.eq_nil_of_length_eq_zero this)
  have hidx : argmaxIdx parts < parts.length := argmaxIdx_lt_length hparts_ne
  rw [list_sum_set_add parts (argmaxIdx parts) (WAD - parts.sum) hidx]
  omega

/-! ## 5. Exact Integer `buyQuote` `λ`-Non-Decrease Theorem (Zero Tolerance) -/

/-- Exact integer `buyQuote` aggregate upper bound:
    `quoteAggregate * reserve^2 ≤ total * (reserve + inputWad)^2`. -/
theorem buyQuote_quoteAggregate_bound (total reserve coeff supply inputWad : ℕ) :
    (buyQuote total reserve coeff supply inputWad).quoteAggregate * (reserve * reserve) ≤
      total * ((reserve + inputWad) * (reserve + inputWad)) := by
  unfold buyQuote
  dsimp only
  set R' := reserve + inputWad
  set first := mulDiv total R' reserve
  set quoted := mulDiv first R' reserve
  have h1 : first * reserve ≤ total * R' := mulDiv_mul_le total R' reserve
  have h2 : quoted * reserve ≤ first * R' := mulDiv_mul_le first R' reserve
  calc
    quoted * (reserve * reserve) = (quoted * reserve) * reserve := by ring
    _ ≤ (first * R') * reserve := Nat.mul_le_mul_right reserve h2
    _ = (first * reserve) * R' := by ring
    _ ≤ (total * R') * R' := Nat.mul_le_mul_right R' h1
    _ = total * (R' * R') := by ring

lemma buyQuote_total_le_quoteAggregate (total reserve coeff supply inputWad : ℕ)
    (hR : 0 < reserve) :
    total ≤ (buyQuote total reserve coeff supply inputWad).quoteAggregate := by
  unfold buyQuote
  dsimp only
  set R' := reserve + inputWad
  have hRR' : reserve ≤ R' := Nat.le_add_right reserve inputWad
  have hfirst : total ≤ mulDiv total R' reserve := by
    calc
      total = mulDiv total reserve reserve := (mulDiv_self_cancel hR).symm
      _ ≤ mulDiv total R' reserve := mulDiv_mono_right hRR'
  calc
    total = mulDiv total reserve reserve := (mulDiv_self_cancel hR).symm
    _ ≤ mulDiv (mulDiv total R' reserve) reserve reserve := mulDiv_mono_left hfirst
    _ ≤ mulDiv (mulDiv total R' reserve) R' reserve := mulDiv_mono_right hRR'

/-- Exact post-buy aggregate upper bound: replacing `supply` by `supply + tokensWad`
    yields an aggregate `A_after ≤ quoteAggregate` with ZERO rounding overshoot. -/
theorem buyQuote_replaceTerm_le_quoteAggregate
    (total reserve coeff supply inputWad : ℕ)
    (hR : 0 < reserve) (hold : term coeff supply ≤ total) :
    replaceTerm total coeff supply
      (supply + (buyQuote total reserve coeff supply inputWad).tokensWad) ≤
      (buyQuote total reserve coeff supply inputWad).quoteAggregate := by
  have htot_le : total ≤ (buyQuote total reserve coeff supply inputWad).quoteAggregate :=
    buyQuote_total_le_quoteAggregate total reserve coeff supply inputWad hR
  unfold buyQuote replaceTerm
  dsimp only
  set R' := reserve + inputWad
  set first := mulDiv total R' reserve
  set quoted := mulDiv first R' reserve
  set disc := supply * supply + mulDiv (quoted - total) WAD coeff
  have hsq_le : supply * supply ≤ disc := Nat.le_add_right _ _
  have hs_le : supply ≤ isqrt disc := by
    rw [← isqrt_sq supply]
    exact isqrt_mono hsq_le
  have hs'_eq : supply + (isqrt disc - supply) = isqrt disc := by omega
  rw [hs'_eq]
  have hisqrt_sq : isqrt disc * isqrt disc ≤ disc := isqrt_sq_le disc
  have hcoeff_mul :
      coeff * (isqrt disc * isqrt disc) ≤
        coeff * (supply * supply) + (quoted - total) * WAD := by
    have hmul_div : coeff * mulDiv (quoted - total) WAD coeff ≤ (quoted - total) * WAD := by
      rw [Nat.mul_comm]
      exact mulDiv_mul_le (quoted - total) WAD coeff
    calc
      coeff * (isqrt disc * isqrt disc) ≤ coeff * disc := Nat.mul_le_mul_left coeff hisqrt_sq
      _ = coeff * (supply * supply) + coeff * mulDiv (quoted - total) WAD coeff := by
        simp [disc, Nat.mul_add]
      _ ≤ coeff * (supply * supply) + (quoted - total) * WAD := Nat.add_le_add_left hmul_div _
  have hterm_le : term coeff (isqrt disc) ≤ term coeff supply + (quoted - total) := by
    unfold term mulDiv
    calc
      (coeff * (isqrt disc * isqrt disc)) / WAD
          ≤ (coeff * (supply * supply) + (quoted - total) * WAD) / WAD :=
        Nat.div_le_div_right hcoeff_mul
      _ = (coeff * (supply * supply)) / WAD + (quoted - total) :=
        Nat.add_mul_div_right _ _ WAD_pos
  have htot_q : total ≤ quoted := htot_le
  omega

/-- Exact Integer `buyQuote` `λ`-Non-Decrease Theorem (Zero Tolerance):
    Because `buyQuote` chains floor divisions and floor `isqrt`, the exact post-buy
    integer state ALWAYS satisfies `A_after * R^2 ≤ A_before * (R + inputWad)^2`,
    so integer rounding can NEVER decrease `λ = R / √A` by even 1 wei. -/
theorem buyQuote_lambda_nondecreasing_exact
    (total reserve coeff supply inputWad : ℕ)
    (hR : 0 < reserve) (hold : term coeff supply ≤ total) :
    replaceTerm total coeff supply
      (supply + (buyQuote total reserve coeff supply inputWad).tokensWad) *
      (reserve * reserve) ≤
      total * ((reserve + inputWad) * (reserve + inputWad)) := by
  have h1 := buyQuote_replaceTerm_le_quoteAggregate total reserve coeff supply inputWad hR hold
  have h2 := buyQuote_quoteAggregate_bound total reserve coeff supply inputWad
  exact le_trans (Nat.mul_le_mul_right (reserve * reserve) h1) h2

/-- Real-valued corollary: exact integer `buyQuote` never decreases true `R / √A`. -/
theorem buyQuote_real_lambda_nondecreasing
    (total reserve coeff supply inputWad : ℕ)
    (htot : 0 < total) (hR : 0 < reserve) (hold : term coeff supply ≤ total) :
    (reserve : ℝ) / Real.sqrt (total : ℝ) ≤
      ((reserve + inputWad : ℕ) : ℝ) /
        Real.sqrt ((replaceTerm total coeff supply
          (supply + (buyQuote total reserve coeff supply inputWad).tokensWad) : ℕ) : ℝ) := by
  set A' := replaceTerm total coeff supply
    (supply + (buyQuote total reserve coeff supply inputWad).tokensWad)
  have hA'_pos : 0 < A' := by
    have hsq_le : supply * supply ≤
        (supply + (buyQuote total reserve coeff supply inputWad).tokensWad) *
          (supply + (buyQuote total reserve coeff supply inputWad).tokensWad) :=
      Nat.mul_le_mul (Nat.le_add_right _ _) (Nat.le_add_right _ _)
    have hterm_ge : term coeff supply ≤
        term coeff (supply + (buyQuote total reserve coeff supply inputWad).tokensWad) :=
      mulDiv_mono_right hsq_le
    change 0 < total - term coeff supply +
      term coeff (supply + (buyQuote total reserve coeff supply inputWad).tokensWad)
    omega
  have hnat := buyQuote_lambda_nondecreasing_exact total reserve coeff supply inputWad hR hold
  have hreal : (A' : ℝ) * (reserve : ℝ) ^ 2 ≤ (total : ℝ) * ((reserve + inputWad : ℕ) : ℝ) ^ 2 := by
    have := Nat.cast_le (α := ℝ).mpr hnat
    push_cast at this ⊢
    linarith
  have hsqrt_le :
      Real.sqrt (A' : ℝ) * (reserve : ℝ) ≤ Real.sqrt (total : ℝ) * ((reserve + inputWad : ℕ) : ℝ) := by
    have hL : Real.sqrt ((A' : ℝ) * (reserve : ℝ) ^ 2) = Real.sqrt (A' : ℝ) * (reserve : ℝ) := by
      rw [Real.sqrt_mul (Nat.cast_nonneg _), Real.sqrt_sq (Nat.cast_nonneg _)]
    have hR' :
        Real.sqrt ((total : ℝ) * ((reserve + inputWad : ℕ) : ℝ) ^ 2) =
          Real.sqrt (total : ℝ) * ((reserve + inputWad : ℕ) : ℝ) := by
      rw [Real.sqrt_mul (Nat.cast_nonneg _), Real.sqrt_sq (Nat.cast_nonneg _)]
    rw [← hL, ← hR']
    exact Real.sqrt_le_sqrt hreal
  have hsqrt_tot_pos : 0 < Real.sqrt (total : ℝ) := Real.sqrt_pos.mpr (Nat.cast_pos.mpr htot)
  have hsqrt_A'_pos : 0 < Real.sqrt (A' : ℝ) := Real.sqrt_pos.mpr (Nat.cast_pos.mpr hA'_pos)
  rw [div_le_div_iff₀ hsqrt_tot_pos hsqrt_A'_pos]
  linarith

/-! ## 6. Exact Integer `sellQuote` Solvency & `liquidityCoefficient` Monotonicity -/

lemma sell_sq_diff_eq {supply tokensWad : ℕ} (ht : tokensWad ≤ supply) :
    tokensWad * (2 * supply - tokensWad) = supply * supply - (supply - tokensWad) * (supply - tokensWad) := by
  have h1 : (supply - tokensWad) * (supply - tokensWad) + tokensWad * (2 * supply - tokensWad) =
      supply * supply := by
    zify [ht, show tokensWad ≤ 2 * supply by omega]
    ring
  omega

/-- Exact post-sell aggregate upper bound: `replaceTerm` after burning `tokensWad`
    never exceeds `sellQuote.quoteAggregate`. -/
theorem sellQuote_replaceTerm_le_quoteAggregate
    (total reserve coeff supply tokensWad sellFeeBps : ℕ)
    (ht : tokensWad ≤ supply) (hold : term coeff supply ≤ total) :
    replaceTerm total coeff supply (supply - tokensWad) ≤
      (sellQuote total reserve coeff supply tokensWad sellFeeBps).quoteAggregate := by
  unfold replaceTerm sellQuote
  dsimp only
  have hdiff := sell_sq_diff_eq ht
  rw [hdiff]
  have hsq_le : (supply - tokensWad) * (supply - tokensWad) ≤ supply * supply :=
    Nat.mul_le_mul (Nat.sub_le _ _) (Nat.sub_le _ _)
  have hcmul_le : coeff * ((supply - tokensWad) * (supply - tokensWad)) ≤ coeff * (supply * supply) :=
    Nat.mul_le_mul_left coeff hsq_le
  have hremoved_le :
      mulDiv coeff (supply * supply - (supply - tokensWad) * (supply - tokensWad)) WAD ≤
        term coeff supply - term coeff (supply - tokensWad) := by
    unfold term mulDiv
    rw [Nat.mul_sub_left_distrib]
    exact nat_sub_div_le_div_sub hcmul_le
  have hterm_le : term coeff (supply - tokensWad) ≤ term coeff supply :=
    mulDiv_mono_right hsq_le
  omega

theorem sellQuote_release_le_reserve
    (total reserve coeff supply tokensWad sellFeeBps : ℕ) :
    (sellQuote total reserve coeff supply tokensWad sellFeeBps).releaseWad ≤ reserve := by
  unfold sellQuote
  dsimp only
  exact mulDiv_le_left (Nat.sub_le _ _)

theorem sellQuote_net_le_release
    (total reserve coeff supply tokensWad sellFeeBps : ℕ) :
    (sellQuote total reserve coeff supply tokensWad sellFeeBps).netWad ≤
      (sellQuote total reserve coeff supply tokensWad sellFeeBps).releaseWad :=
  Nat.sub_le _ _

/-- Strict fee retention in integer `sellQuote`: whenever `sellFeeBps ≤ BPS` and
    `BPS ≤ releaseWad * sellFeeBps`, `netWad < releaseWad` strictly. -/
theorem sellQuote_net_lt_release_of_fee
    (total reserve coeff supply tokensWad sellFeeBps : ℕ)
    (_hfee_le : sellFeeBps ≤ BPS)
    (hfee : BPS ≤ (sellQuote total reserve coeff supply tokensWad sellFeeBps).releaseWad * sellFeeBps) :
    (sellQuote total reserve coeff supply tokensWad sellFeeBps).netWad <
      (sellQuote total reserve coeff supply tokensWad sellFeeBps).releaseWad := by
  unfold sellQuote at hfee ⊢
  dsimp only at hfee ⊢
  set rel := mulDiv reserve (isqrt total - isqrt (total -
    mulDiv coeff (tokensWad * (2 * supply - tokensWad)) WAD)) (isqrt total)
  have hfee_pos : 0 < mulDiv rel sellFeeBps BPS := by
    unfold mulDiv
    exact Nat.div_pos hfee BPS_pos
  have hrel_pos : 0 < rel := by
    by_contra h
    have : rel = 0 := by omega
    rw [this, Nat.zero_mul] at hfee
    have := BPS_pos
    omega
  omega

/-- Exact Integer `sellQuote` `λ`-Monotonicity Cross-Inequality (Zero Tolerance):
    `reserve * isqrt(A_after) ≤ reserveAfter * isqrt(A_before)` for ANY `sellFeeBps ≤ BPS`,
    where `reserveAfter = reserve - toUsdc(netWad) * USDC_TO_WAD`. -/
theorem sellQuote_norm_ratio_nondecreasing
    (total reserve coeff supply tokensWad sellFeeBps : ℕ)
    (ht : tokensWad ≤ supply) (hold : term coeff supply ≤ total)
    (_hfee_le : sellFeeBps ≤ BPS) :
    let sq := sellQuote total reserve coeff supply tokensWad sellFeeBps
    let A' := replaceTerm total coeff supply (supply - tokensWad)
    let reserveAfter := reserve - toUsdc sq.netWad * USDC_TO_WAD
    reserve * isqrt A' ≤ reserveAfter * isqrt total := by
  intro sq A' reserveAfter
  have hA'_le : A' ≤ sq.quoteAggregate :=
    sellQuote_replaceTerm_le_quoteAggregate total reserve coeff supply tokensWad sellFeeBps ht hold
  have hq_le : sq.quoteAggregate ≤ total := Nat.sub_le _ _
  have hisqrt_A'_le : isqrt A' ≤ isqrt sq.quoteAggregate := isqrt_mono hA'_le
  have hisqrt_q_le : isqrt sq.quoteAggregate ≤ isqrt total := isqrt_mono hq_le
  have hrel_le : sq.releaseWad ≤ reserve :=
    sellQuote_release_le_reserve total reserve coeff supply tokensWad sellFeeBps
  have hnet_le : sq.netWad ≤ sq.releaseWad :=
    sellQuote_net_le_release total reserve coeff supply tokensWad sellFeeBps
  have husdc_le : toUsdc sq.netWad * USDC_TO_WAD ≤ sq.netWad :=
    Nat.div_mul_le_self sq.netWad USDC_TO_WAD
  have hR'_ge : reserve - sq.releaseWad ≤ reserveAfter := by
    change reserve - sq.releaseWad ≤ reserve - toUsdc sq.netWad * USDC_TO_WAD
    omega
  have hmul_rel : sq.releaseWad * isqrt total ≤ reserve * (isqrt total - isqrt sq.quoteAggregate) :=
    mulDiv_mul_le reserve (isqrt total - isqrt sq.quoteAggregate) (isqrt total)
  have hcross_q : reserve * isqrt sq.quoteAggregate ≤ (reserve - sq.releaseWad) * isqrt total := by
    have h1 : reserve * isqrt sq.quoteAggregate + reserve * (isqrt total - isqrt sq.quoteAggregate) =
        reserve * isqrt total := by
      rw [← Nat.mul_add, Nat.add_sub_of_le hisqrt_q_le]
    have h2 : (reserve - sq.releaseWad) * isqrt total + sq.releaseWad * isqrt total =
        reserve * isqrt total := by
      rw [← Nat.add_mul, Nat.sub_add_cancel hrel_le]
    omega
  calc
    reserve * isqrt A' ≤ reserve * isqrt sq.quoteAggregate :=
      Nat.mul_le_mul_left reserve hisqrt_A'_le
    _ ≤ (reserve - sq.releaseWad) * isqrt total := hcross_q
    _ ≤ reserveAfter * isqrt total := Nat.mul_le_mul_right (isqrt total) hR'_ge

/-- Exact Integer Strict `sellQuote` `λ`-Monotonicity Cross-Inequality:
    whenever `0 < total`, `sellFeeBps ≤ BPS`, and `BPS ≤ releaseWad * sellFeeBps`,
    the retained sell fee enforces STRICT growth `reserve * isqrt(A_after) < reserveAfter * isqrt(A_before)`. -/
theorem sellQuote_norm_ratio_strict_of_fee
    (total reserve coeff supply tokensWad sellFeeBps : ℕ)
    (ht : tokensWad ≤ supply) (hold : term coeff supply ≤ total)
    (htot : 0 < total) (hfee_le : sellFeeBps ≤ BPS)
    (hfee_pos : BPS ≤ (sellQuote total reserve coeff supply tokensWad sellFeeBps).releaseWad * sellFeeBps) :
    let sq := sellQuote total reserve coeff supply tokensWad sellFeeBps
    let A' := replaceTerm total coeff supply (supply - tokensWad)
    let reserveAfter := reserve - toUsdc sq.netWad * USDC_TO_WAD
    reserve * isqrt A' < reserveAfter * isqrt total := by
  intro sq A' reserveAfter
  have hA'_le : A' ≤ sq.quoteAggregate :=
    sellQuote_replaceTerm_le_quoteAggregate total reserve coeff supply tokensWad sellFeeBps ht hold
  have hq_le : sq.quoteAggregate ≤ total := Nat.sub_le _ _
  have hisqrt_A'_le : isqrt A' ≤ isqrt sq.quoteAggregate := isqrt_mono hA'_le
  have hisqrt_q_le : isqrt sq.quoteAggregate ≤ isqrt total := isqrt_mono hq_le
  have hrel_le : sq.releaseWad ≤ reserve :=
    sellQuote_release_le_reserve total reserve coeff supply tokensWad sellFeeBps
  have hnet_lt : sq.netWad < sq.releaseWad :=
    sellQuote_net_lt_release_of_fee total reserve coeff supply tokensWad sellFeeBps hfee_le hfee_pos
  have husdc_le : toUsdc sq.netWad * USDC_TO_WAD ≤ sq.netWad :=
    Nat.div_mul_le_self sq.netWad USDC_TO_WAD
  have hR'_gt : reserve - sq.releaseWad < reserveAfter := by
    change reserve - sq.releaseWad < reserve - toUsdc sq.netWad * USDC_TO_WAD
    omega
  have hmul_rel : sq.releaseWad * isqrt total ≤ reserve * (isqrt total - isqrt sq.quoteAggregate) :=
    mulDiv_mul_le reserve (isqrt total - isqrt sq.quoteAggregate) (isqrt total)
  have hcross_q : reserve * isqrt sq.quoteAggregate ≤ (reserve - sq.releaseWad) * isqrt total := by
    have h1 : reserve * isqrt sq.quoteAggregate + reserve * (isqrt total - isqrt sq.quoteAggregate) =
        reserve * isqrt total := by
      rw [← Nat.mul_add, Nat.add_sub_of_le hisqrt_q_le]
    have h2 : (reserve - sq.releaseWad) * isqrt total + sq.releaseWad * isqrt total =
        reserve * isqrt total := by
      rw [← Nat.add_mul, Nat.sub_add_cancel hrel_le]
    omega
  calc
    reserve * isqrt A' ≤ reserve * isqrt sq.quoteAggregate :=
      Nat.mul_le_mul_left reserve hisqrt_A'_le
    _ ≤ (reserve - sq.releaseWad) * isqrt total := hcross_q
    _ < reserveAfter * isqrt total :=
      Nat.mul_lt_mul_of_pos_right hR'_gt (isqrt_pos_of_pos htot)

/-- Exact Integer `liquidityCoefficient` Monotonicity on Every Sell (Zero Tolerance):
    `liquidityCoefficient reserve A_before ≤ liquidityCoefficient reserveAfter A_after`. -/
theorem sellQuote_liquidityCoefficient_nondecreasing
    (total reserve coeff supply tokensWad sellFeeBps : ℕ)
    (ht : tokensWad ≤ supply) (hold : term coeff supply ≤ total)
    (htot : 0 < total) (hA'_pos : 0 < replaceTerm total coeff supply (supply - tokensWad))
    (hfee_le : sellFeeBps ≤ BPS) :
    let sq := sellQuote total reserve coeff supply tokensWad sellFeeBps
    let A' := replaceTerm total coeff supply (supply - tokensWad)
    let reserveAfter := reserve - toUsdc sq.netWad * USDC_TO_WAD
    liquidityCoefficient reserve total ≤ liquidityCoefficient reserveAfter A' := by
  intro sq A' reserveAfter
  have hcross :=
    sellQuote_norm_ratio_nondecreasing total reserve coeff supply tokensWad sellFeeBps ht hold hfee_le
  unfold liquidityCoefficient mulDiv
  apply nat_div_le_div_of_cross_le (isqrt_pos_of_pos htot) (isqrt_pos_of_pos hA'_pos)
  calc
    reserve * WAD * isqrt A' = (reserve * isqrt A') * WAD := by ring
    _ ≤ (reserveAfter * isqrt total) * WAD := Nat.mul_le_mul_right WAD hcross
    _ = reserveAfter * WAD * isqrt total := by ring

/-! ## 7. Exact Integer Settlement Partition Solvency & `genesis` Invariants -/

/-- Exact integer partition solvency for parimutuel `redemptionWad`:
    summing `redemptionWad reserve (bal u) winningSupply` over any set of holders with
    `∑ u, bal u ≤ winningSupply` NEVER exceeds `reserve`. -/
theorem redemptionWad_partition_le {ι : Type*} (U : Finset ι) (bal : ι → ℕ)
    (reserve winningSupply : ℕ) (hsum : ∑ u ∈ U, bal u ≤ winningSupply) :
    ∑ u ∈ U, redemptionWad reserve (bal u) winningSupply ≤ reserve := by
  by_cases hS : winningSupply = 0
  · subst hS
    simp [redemptionWad, mulDiv]
  · have hS_pos : 0 < winningSupply := Nat.pos_of_ne_zero hS
    have hmul : (∑ u ∈ U, redemptionWad reserve (bal u) winningSupply) * winningSupply ≤
        reserve * winningSupply := by
      rw [Finset.sum_mul]
      calc
        ∑ u ∈ U, redemptionWad reserve (bal u) winningSupply * winningSupply
            ≤ ∑ u ∈ U, reserve * bal u :=
          Finset.sum_le_sum (fun u _ => mulDiv_mul_le reserve (bal u) winningSupply)
        _ = reserve * ∑ u ∈ U, bal u := (Finset.mul_sum U bal reserve).symm
        _ ≤ reserve * winningSupply := Nat.mul_le_mul_left reserve hsum
    exact Nat.le_of_mul_le_mul_right hmul hS_pos

/-- Exact atomic-USDC partition solvency for resolved claims (`toUsdc ∘ redemptionWad`). -/
theorem resolved_toUsdc_partition_le {ι : Type*} (U : Finset ι) (bal : ι → ℕ)
    (reserve winningSupply : ℕ) (hsum : ∑ u ∈ U, bal u ≤ winningSupply) :
    ∑ u ∈ U, toUsdc (redemptionWad reserve (bal u) winningSupply) ≤ toUsdc reserve := by
  have hwad := redemptionWad_partition_le U bal reserve winningSupply hsum
  have hmul :
      (∑ u ∈ U, toUsdc (redemptionWad reserve (bal u) winningSupply)) * USDC_TO_WAD ≤ reserve := by
    rw [Finset.sum_mul]
    calc
      ∑ u ∈ U, toUsdc (redemptionWad reserve (bal u) winningSupply) * USDC_TO_WAD
          ≤ ∑ u ∈ U, redemptionWad reserve (bal u) winningSupply :=
        Finset.sum_le_sum (fun u _ => Nat.div_mul_le_self _ USDC_TO_WAD)
      _ ≤ reserve := hwad
  exact (Nat.le_div_iff_mul_le USDC_TO_WAD_pos).mpr hmul

/-- Exact genesis market invariants matching `kash-curve.ts`:
    because `USDC_TO_WAD^2 = 10^24 = 10^6 * WAD`, every floored genesis term is exact with
    zero remainder, giving `m.aggregate = m.reserve * m.reserve` identically and
    `liquidityCoefficient m.reserve m.aggregate = WAD` for every positive seed. -/
theorem genesis_invariants {n rawSeed feeBps sellFeeBps : ℕ} (hn : 1 ≤ n) :
    let m := genesis n rawSeed feeBps sellFeeBps
    m.supplies.length = n ∧
    m.reserve = rawSeed * USDC_TO_WAD ∧
    m.balanceUsdc = rawSeed ∧
    m.feesUsdc = 0 ∧
    m.aggregate = m.reserve * m.reserve ∧
    (0 < rawSeed → liquidityCoefficient m.reserve m.aggregate = WAD) := by
  intro m
  have hscale : USDC_TO_WAD * USDC_TO_WAD = 10 ^ 6 * WAD := by
    norm_num [USDC_TO_WAD, WAD]
  have hagg : m.aggregate = m.reserve * m.reserve := by
    unfold m genesis aggregate
    simp only [List.length_replicate]
    rw [foldl_add_range, Nat.zero_add]
    have hterm_eq : ∀ i ∈ Finset.range n,
        term (weight n i) ((List.replicate n (seedWad rawSeed)).getD i 0) =
          weight n i * (rawSeed * rawSeed * 10 ^ 6) := by
      intro i hi
      have hi_lt : i < n := Finset.mem_range.mp hi
      have hget : (List.replicate n (seedWad rawSeed)).getD i 0 = seedWad rawSeed := by
        simp [List.getD_eq_getElem?_getD, hi_lt]
      rw [hget]
      unfold term mulDiv seedWad
      have hnum :
          weight n i * (rawSeed * USDC_TO_WAD * (rawSeed * USDC_TO_WAD)) =
            (weight n i * (rawSeed * rawSeed * 10 ^ 6)) * WAD := by
        calc
          weight n i * (rawSeed * USDC_TO_WAD * (rawSeed * USDC_TO_WAD))
              = weight n i * (rawSeed * rawSeed * (USDC_TO_WAD * USDC_TO_WAD)) := by ring
          _ = weight n i * (rawSeed * rawSeed * (10 ^ 6 * WAD)) := by rw [hscale]
          _ = (weight n i * (rawSeed * rawSeed * 10 ^ 6)) * WAD := by ring
      rw [hnum]
      exact Nat.mul_div_cancel _ WAD_pos
    calc
      ∑ i ∈ Finset.range n,
          term (weight n i) ((List.replicate n (seedWad rawSeed)).getD i 0)
          = ∑ i ∈ Finset.range n, weight n i * (rawSeed * rawSeed * 10 ^ 6) :=
        Finset.sum_congr rfl hterm_eq
      _ = (∑ i ∈ Finset.range n, weight n i) * (rawSeed * rawSeed * 10 ^ 6) :=
        (Finset.sum_mul _ _ _).symm
      _ = WAD * (rawSeed * rawSeed * 10 ^ 6) := by rw [weight_sum_eq_WAD hn]
      _ = rawSeed * rawSeed * (10 ^ 6 * WAD) := by ring
      _ = rawSeed * rawSeed * (USDC_TO_WAD * USDC_TO_WAD) := by rw [← hscale]
      _ = seedWad rawSeed * seedWad rawSeed := by unfold seedWad; ring
  refine ⟨by simp [m, genesis], rfl, rfl, rfl, hagg, ?_⟩
  intro hseed
  have hR_pos : 0 < m.reserve := Nat.mul_pos hseed USDC_TO_WAD_pos
  unfold liquidityCoefficient mulDiv
  rw [hagg, isqrt_sq]
  exact Nat.mul_div_cancel_left WAD hR_pos

end KashCore

