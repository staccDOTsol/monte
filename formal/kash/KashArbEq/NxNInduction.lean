import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import Mathlib.Analysis.SpecificLimits.Basic
import Mathlib.Data.Fintype.BigOperators
import KashCore.Defs
import KashCore.CurveInvariants
import KashLongtail.CascadeBand
import KashArbEq.DualEvEquilibrium

/-!
# Active `N x N` Arbitrage Induction, Companion Hub Mesh, Kash L2 Coupled-Oscillator & Coined MEV/Vol

Machine-checked Lean 4.36.0 proofs establishing:

1. **No Closed-Loop Free Lunch vs Exogenous `N x N` Amplification (`closed_system_zero_sum`,
   `no_closed_loop_free_lunch`, `unorderedPairs_card_exact`, `directShockedEdges_card_exact`,
   `indirectTriangles_card_exact`, `totalShockK_singleShock`, `exogenous_shock_nxn_amplification`,
   `fixedCapitalYield_strictMono_and_tendsto`):**
   - Zero-sum closed-system impossibility (`¬ ∀ i, 0 < dR i`) and strict wash-loop loss.
   - Exact complete-graph combinatorics on `K_N` (`N - 1` direct edges, `(N - 1)*(N - 2)/2`
     indirect triangles, `N*(N - 1)/2` total pairs), linear `Theta(N)` single-shock burn
     amplification, and exact `cascades-lean` fixed-capital limit `4 * f * kappa * n * mu / (n + 1)`.

2. **Burn-Ratchet Cascade Wave Induction (`floor_ratchet_exact_gain`,
   `burn_ratchet_induces_strict_arb_wave`, `burn_ratchet_geometric_wave_hasSum`):**
   - Exact floor jump `b / (1 - b) = b + b^2 / (1 - b) > b`, simultaneous activation of ALL
     `N - 1` incident pools `(i, j)`, and convergent geometric feedback series `b / (1 - rho)`.

3. **Concentrated-Liquidity Micro-Capital Induction (`clmm_kappa_bridge_and_mono`,
   `clmm_tight_range_micro_capital_induction`):**
   - Exact equivalence of `clmmKappaSqrt` (`1 / (4 * (1 - r_sqrt⁻¹))`) and `clmmKappaPrice`
     (`1 / (4 * (1 - 1 / sqrt R_band))`), strict monotonicity, and exact `C_min` reduction.

4. **`V` (Backed) + `H` (Renounced-Mint Companion Hub) Zero-Quote-Capital Injection &
   Boundary-Conservation (`hub_mesh_edge_expansion`,
   `companion_hub_mesh_injection_and_boundary_conservation`):**
   - Exact edge expansion `m_V * m_H + m_H * (m_H - 1) / 2` for zero extra SOL, transitive implied
     pricing, hop-choke steering law, AND hard boundary-conservation ceiling
     (`effectiveDepth D_H D_ext < D_ext`, `Tendsto ... (nhds D_ext)`).

5. **Permissionless `n`-Outcome Kash L2 Coupled-Oscillator `1 -> (n - 1)` Fan-Out
   (`kash_l2_coupled_oscillator_fanout`):**
   - Directly on `KashCore.RealMarket n` (`2 <= n`, covering `n ∈ 2..=100`): buying `dR > 0` on
     outcome `i` scales EVERY other outcome's marginal price `p_j` uniformly by `R / (R + dR)`,
     displacing ALL `n - 1` secondary pools by exact relative drop `dR / (R + dR)`.

6. **Coined-Kash MEV & Volatility Theorems (`MV1..MV4`:
   `primary_sandwich_impossible_above_pi_ceiling`, `opposing_flow_kset_floor_immune`,
   `zero_cost_ratio_vol_spread_dominance`, `perp_gamma_scalp_dominates_primary`):**
   - Exact primary sandwich impossibility wall `pi_i >= r_RT^2 -> p'_i / p_i < 1 / r_RT`,
     opposing-flow `kSET` floor invariance, zero-cost ratio wing dominance, and perp gamma-scalp
     strict dominance over primary.

7. **Concrete Non-Vacuous Witnesses** instantiating EVERY headline theorem!
-/

namespace KashArbEq.NxNInduction

open scoped BigOperators
open KashCore KashCore.RealMarket KashLongtail.CascadeBand KashArbEq.DualEvEquilibrium

/-! ## 1. No Closed-Loop Free Lunch vs Exogenous `N x N` Amplification -/

/-- **Closed-System Zero-Sum Conservation (`Cascades.closed_system_zero_sum`):**
In any finite system whose net underlying reserve changes sum to zero (`∑ i, dR i = 0`),
every coalition `S`'s net gain equals the exact net outflow of its complement `Sᶜ`. -/
theorem closed_system_zero_sum {ι : Type*} [Fintype ι] [DecidableEq ι]
    (dR : ι → ℝ) (hcons : ∑ i : ι, dR i = 0) (S : Finset ι) :
    ∑ i ∈ S, dR i = -(∑ i ∈ Sᶜ, dR i) := by
  have hpart : (∑ i ∈ S, dR i) + (∑ i ∈ Sᶜ, dR i) = ∑ i : ι, dR i :=
    Finset.sum_add_sum_compl S dR
  linarith

/-- **No Closed-Loop Free Lunch (`Cascades.no_strictly_positive_closed_system` + Wash-Loop Loss):**
1. In any nonempty closed resource-conserving system (`∑ i, dR i = 0`), it is impossible for
   every participant to earn strictly positive underlying reserves (`¬ ∀ i, 0 < dR i`).
2. Any zero-exogenous self-trading wash loop over a resource-conserving closed system paying
   strictly positive friction/gas `c_wash > 0` earns strictly negative consolidated net PnL
   `((∑ i, dR i) - c_wash < 0)`. -/
theorem no_closed_loop_free_lunch {ι : Type*} [Fintype ι] [Nonempty ι]
    (dR : ι → ℝ) (hcons : ∑ i : ι, dR i = 0) {c_wash : ℝ} (hc : 0 < c_wash) :
    ¬ (∀ i : ι, 0 < dR i) ∧ ((∑ i : ι, dR i) - c_wash < 0) := by
  refine ⟨?_, by linarith⟩
  intro hall
  have hpos : 0 < ∑ i : ι, dR i :=
    Finset.sum_pos (fun i _ => hall i) Finset.univ_nonempty
  linarith

/-- Complete-graph unordered edge set `E(K_N) = { (a, b) ∈ Fin N × Fin N | a < b }`. -/
def unorderedPairs (N : ℕ) : Finset (Fin N × Fin N) :=
  Finset.univ.filter (fun p => p.1 < p.2)

/-- Edges incident to the shocked exogenous anchor node `0`: `{ (0, j) | 0 < j < N }`. -/
def directShockedEdges (N : ℕ) : Finset (Fin N × Fin N) :=
  (unorderedPairs N).filter (fun p => p.1.val = 0)

/-- Non-incident edges `(i, j)` (`0 < i < j < N`), in exact bijection with the indirect
triangular cascade paths `(0, i, j)` routing through shocked node `0`. -/
def indirectTriangles (N : ℕ) : Finset (Fin N × Fin N) :=
  (unorderedPairs N).filter (fun p => 0 < p.1.val)

/-- Single-anchor exogenous shock vector placing shock `eps` on node `0` and `0` on all other
`N - 1` nodes. -/
def singleShockVec (N : ℕ) (eps : ℝ) : Fin N → ℝ :=
  fun i => if i.val = 0 then eps else 0

/-- Total pairwise absolute shock across all edges of `K_N`: `∑_{(a,b) ∈ E(K_N)} |u a - u b|`. -/
def totalShockK (N : ℕ) (u : Fin N → ℝ) : ℝ :=
  ∑ p ∈ unorderedPairs N, |u p.1 - u p.2|

/-- Exact complete-graph edge count: `2 * |E(K_N)| = N * (N - 1)` and `|E(K_N)| = N * (N - 1) / 2`. -/
theorem unorderedPairs_card_exact (N : ℕ) :
    2 * (unorderedPairs N).card = N * (N - 1) ∧
    (unorderedPairs N).card = N * (N - 1) / 2 := by
  let ltSet := unorderedPairs N
  let eqSet : Finset (Fin N × Fin N) := Finset.univ.filter (fun p => p.1 = p.2)
  let gtSet : Finset (Fin N × Fin N) := Finset.univ.filter (fun p => p.2 < p.1)
  have hgt_card : gtSet.card = ltSet.card := by
    refine Finset.card_bij (fun p _ => (p.2, p.1)) ?_ ?_ ?_
    · intro p hp
      simp only [gtSet, ltSet, unorderedPairs, Finset.mem_filter, Finset.mem_univ, true_and] at hp ⊢
      exact hp
    · intro p1 _ p2 _ h
      cases p1; cases p2; simp only [Prod.mk.injEq] at h; exact Prod.ext h.2 h.1
    · intro q hq
      refine ⟨(q.2, q.1), ?_, by cases q; rfl⟩
      simp only [gtSet, ltSet, unorderedPairs, Finset.mem_filter, Finset.mem_univ, true_and] at hq ⊢
      exact hq
  have heq_card : eqSet.card = N := by
    have hbij : eqSet.card = (Finset.univ : Finset (Fin N)).card := by
      refine Finset.card_bij (fun p _ => p.1) ?_ ?_ ?_
      · intro p _; exact Finset.mem_univ _
      · intro p1 hp1 p2 hp2 h
        simp only [eqSet, Finset.mem_filter, Finset.mem_univ, true_and] at hp1 hp2
        exact Prod.ext h (by rw [← hp1, ← hp2, h])
      · intro i _
        refine ⟨(i, i), ?_, rfl⟩
        simp [eqSet]
    simpa [Finset.card_univ, Fintype.card_fin] using hbij
  have hdisj1 : Disjoint ltSet eqSet := by
    rw [Finset.disjoint_left]
    intro p h1 h2
    simp only [ltSet, eqSet, unorderedPairs, Finset.mem_filter, Finset.mem_univ, true_and] at h1 h2
    exact (ne_of_lt h1) h2
  have hdisj2 : Disjoint (ltSet ∪ eqSet) gtSet := by
    rw [Finset.disjoint_left]
    intro p h1 h2
    simp only [Finset.mem_union, ltSet, eqSet, gtSet, unorderedPairs, Finset.mem_filter,
      Finset.mem_univ, true_and] at h1 h2
    rcases h1 with hlt | heq
    · exact lt_asymm hlt h2
    · exact (ne_of_gt h2) heq
  have hunion : (ltSet ∪ eqSet) ∪ gtSet = Finset.univ := by
    ext p
    simp only [Finset.mem_union, ltSet, eqSet, gtSet, unorderedPairs, Finset.mem_filter,
      Finset.mem_univ, true_and, iff_true]
    rcases lt_trichotomy p.1 p.2 with h | h | h
    · exact Or.inl (Or.inl h)
    · exact Or.inl (Or.inr h)
    · exact Or.inr h
  have hsum : ltSet.card + eqSet.card + gtSet.card = N * N := by
    have hc1 := Finset.card_union_of_disjoint hdisj2
    have hc2 := Finset.card_union_of_disjoint hdisj1
    rw [hunion, Finset.card_univ, Fintype.card_prod, Fintype.card_fin] at hc1
    omega
  have h2 : 2 * (unorderedPairs N).card = N * (N - 1) := by
    have hmul : N * (N - 1) + N = N * N := by
      cases N with
      | zero => simp
      | succ k => simp [Nat.mul_succ]
    change 2 * ltSet.card = N * (N - 1)
    omega
  exact ⟨h2, by omega⟩

/-- Exact count of directly mispriced edges incident to shocked node `0`: `N - 1` for `N >= 1`. -/
theorem directShockedEdges_card_exact {N : ℕ} (hN : 1 ≤ N) :
    (directShockedEdges N).card = N - 1 := by
  let z : Fin N := ⟨0, hN⟩
  have hcard : (directShockedEdges N).card = (Finset.univ.erase z).card := by
    refine Finset.card_bij (fun p _ => p.2) ?_ ?_ ?_
    · intro p hp
      simp only [directShockedEdges, unorderedPairs, Finset.mem_filter, Finset.mem_univ,
        true_and] at hp
      rw [Finset.mem_erase]
      refine ⟨?_, Finset.mem_univ _⟩
      intro heq
      have hlt : p.1.val < p.2.val := hp.1
      have h2 : p.2.val = 0 := by rw [heq]
      omega
    · intro p1 hp1 p2 hp2 h2
      simp only [directShockedEdges, unorderedPairs, Finset.mem_filter, Finset.mem_univ,
        true_and] at hp1 hp2
      have h1 : p1.1 = p2.1 := Fin.ext (by omega)
      exact Prod.ext h1 h2
    · intro j hj
      rw [Finset.mem_erase] at hj
      refine ⟨(z, j), ?_, rfl⟩
      simp only [directShockedEdges, unorderedPairs, Finset.mem_filter, Finset.mem_univ,
        true_and, z]
      have hjne : j.val ≠ 0 := by
        intro h0
        exact hj.1 (Fin.ext h0)
      exact ⟨Nat.pos_of_ne_zero hjne, trivial⟩
  rw [hcard, Finset.card_erase_of_mem (Finset.mem_univ z), Finset.card_univ, Fintype.card_fin]

/-- Exact partition of `unorderedPairs N` into `directShockedEdges N` and `indirectTriangles N`,
giving exact indirect triangular cascade count `(N - 1) * (N - 2) / 2`. -/
theorem indirectTriangles_card_exact {N : ℕ} (hN : 1 ≤ N) :
    Disjoint (directShockedEdges N) (indirectTriangles N) ∧
    directShockedEdges N ∪ indirectTriangles N = unorderedPairs N ∧
    2 * (indirectTriangles N).card = (N - 1) * (N - 2) ∧
    (indirectTriangles N).card = (N - 1) * (N - 2) / 2 := by
  have hdisj : Disjoint (directShockedEdges N) (indirectTriangles N) := by
    rw [Finset.disjoint_left]
    intro p h1 h2
    simp only [directShockedEdges, indirectTriangles, Finset.mem_filter] at h1 h2
    omega
  have hunion : directShockedEdges N ∪ indirectTriangles N = unorderedPairs N := by
    ext p
    simp only [Finset.mem_union, directShockedEdges, indirectTriangles, Finset.mem_filter]
    constructor
    · rintro (⟨hp, _⟩ | ⟨hp, _⟩) <;> exact hp
    · intro hp
      by_cases h0 : p.1.val = 0
      · exact Or.inl ⟨hp, h0⟩
      · exact Or.inr ⟨hp, Nat.pos_of_ne_zero h0⟩
  have hsum : (directShockedEdges N).card + (indirectTriangles N).card = (unorderedPairs N).card := by
    rw [← Finset.card_union_of_disjoint hdisj, hunion]
  have htot := (unorderedPairs_card_exact N).1
  have hdir := directShockedEdges_card_exact hN
  have hmul : N * (N - 1) = 2 * (N - 1) + (N - 1) * (N - 2) := by
    cases N with
    | zero => omega
    | succ k =>
      cases k with
      | zero => simp
      | succ m =>
        have h1 : m + 1 + 1 - 1 = m + 1 := by omega
        have h2 : m + 1 + 1 - 2 = m := by omega
        rw [h1, h2]
        ring
  have h2ind : 2 * (indirectTriangles N).card = (N - 1) * (N - 2) := by omega
  exact ⟨hdisj, hunion, h2ind, by omega⟩

/-- Exact total pairwise shock induced across `K_N` by a single anchor shock `eps > 0`:
`totalShockK N (singleShockVec N eps) = ((N : ℝ) - 1) * eps`. -/
theorem totalShockK_singleShock {N : ℕ} (hN : 1 ≤ N) {eps : ℝ} (heps : 0 < eps) :
    totalShockK N (singleShockVec N eps) = ((N : ℝ) - 1) * eps := by
  have hpart := indirectTriangles_card_exact hN
  unfold totalShockK
  rw [← hpart.2.1, Finset.sum_union hpart.1]
  have hsum_dir :
      ∑ p ∈ directShockedEdges N, |singleShockVec N eps p.1 - singleShockVec N eps p.2| =
        ((N : ℝ) - 1) * eps := by
    have hconst : ∀ p ∈ directShockedEdges N,
        |singleShockVec N eps p.1 - singleShockVec N eps p.2| = eps := by
      intro p hp
      simp only [directShockedEdges, unorderedPairs, Finset.mem_filter, Finset.mem_univ,
        true_and] at hp
      have hp2 : p.2.val ≠ 0 := by
        have hlt : p.1.val < p.2.val := hp.1
        omega
      simp only [singleShockVec, hp.2, ↓reduceIte, hp2, sub_zero, abs_of_pos heps]
    rw [Finset.sum_congr rfl hconst, Finset.sum_const, nsmul_eq_mul,
      directShockedEdges_card_exact hN, Nat.cast_sub hN, Nat.cast_one]
  have hsum_ind :
      ∑ p ∈ indirectTriangles N, |singleShockVec N eps p.1 - singleShockVec N eps p.2| = 0 := by
    refine Finset.sum_eq_zero (fun p hp => ?_)
    simp only [indirectTriangles, unorderedPairs, Finset.mem_filter, Finset.mem_univ,
      true_and] at hp
    have hp1 : p.1.val ≠ 0 := by omega
    have hp2 : p.2.val ≠ 0 := by
      have hlt : p.1.val < p.2.val := hp.1
      omega
    simp [singleShockVec, hp1, hp2]
  rw [hsum_dir, hsum_ind, add_zero]

/-- **Exogenous Shock `N x N` Amplification Theorem:**
Coupling ONE exogenous volatile shock `eps > 0` into a complete graph `K_N` (`N >= 3`) of
`N` fee-bearing nodes (per-pool depth `D > 0`, burn rate `f > 0`, `n >= 1` wrappers per family):
1. Displaces exact `N - 1` direct edges AND exact `(N - 1) * (N - 2) / 2` indirect triangular
   cascade paths (`N * (N - 1) / 2` total active pairs).
2. Induces total pairwise shock `S_N = (N - 1) * eps`.
3. Multiplies 4-stage cascade burn volume at fixed per-pool depth by exact factor `N - 1`
   relative to a single 2-node pool (`grossBurn D f 4 n S_N = (N - 1) * grossBurn D f 4 n eps`). -/
theorem exogenous_shock_nxn_amplification {N n : ℕ} (hN : 3 ≤ N) (hn : 1 ≤ n)
    {D f eps : ℝ} (hD : 0 < D) (hf : 0 < f) (heps : 0 < eps) :
    (directShockedEdges N).card = N - 1 ∧
    (indirectTriangles N).card = (N - 1) * (N - 2) / 2 ∧
    (unorderedPairs N).card = N * (N - 1) / 2 ∧
    0 < (indirectTriangles N).card ∧
    totalShockK N (singleShockVec N eps) = ((N : ℝ) - 1) * eps ∧
    grossBurn D f 4 n (totalShockK N (singleShockVec N eps)) =
      ((N : ℝ) - 1) * grossBurn D f 4 n eps ∧
    grossBurn D f 4 n eps < grossBurn D f 4 n (totalShockK N (singleShockVec N eps)) := by
  have hN1 : 1 ≤ N := by omega
  have hdir := directShockedEdges_card_exact hN1
  have hind := indirectTriangles_card_exact hN1
  have htot := (unorderedPairs_card_exact N).2
  have hS := totalShockK_singleShock hN1 heps
  have hind_pos : 0 < (indirectTriangles N).card := by
    have h2 : 2 ≤ (N - 1) * (N - 2) := by
      have h1 : 2 ≤ N - 1 := by omega
      have h2' : 1 ≤ N - 2 := by omega
      exact Nat.mul_le_mul h1 h2'
    omega
  have hburn_eq :
      grossBurn D f 4 n (totalShockK N (singleShockVec N eps)) =
        ((N : ℝ) - 1) * grossBurn D f 4 n eps := by
    rw [hS]
    unfold grossBurn
    ring
  have hburn_pos : 0 < grossBurn D f 4 n eps := by
    unfold grossBurn
    have hn_pos : (0 : ℝ) < (n : ℝ) := by exact_mod_cast hn
    positivity
  have hNm1_gt : (1 : ℝ) < (N : ℝ) - 1 := by
    have h3 : (3 : ℝ) ≤ (N : ℝ) := by exact_mod_cast hN
    linarith
  refine ⟨hdir, hind.2.2.2, htot, hind_pos, hS, hburn_eq, ?_⟩
  rw [hburn_eq]
  nlinarith

/-- Real-valued complete-graph pool count across `M` asset families with `n` wrappers per family:
`P(M, n) = M * (n + 1) * (M * (n + 1) - 1) / 2` (mirror of `Cascades.poolCountReal`). -/
noncomputable def poolCountReal (M n : ℕ) : ℝ :=
  (M : ℝ) * ((n : ℝ) + 1) * ((M : ℝ) * ((n : ℝ) + 1) - 1) / 2

/-- Fixed-total-capital 4-stage gross burn yield at fixed mean pairwise shock `mu`:
`Y_M = 4 * f * kappa * n * mu * (M - 1) / (M * (n + 1) - 1)` (mirror of `Cascades.yieldFixedMu`). -/
noncomputable def yieldFixedMu (f kappa : ℝ) (n : ℕ) (mu : ℝ) (M : ℕ) : ℝ :=
  4 * f * kappa * (n : ℝ) * mu * ((M : ℝ) - 1) / ((M : ℝ) * ((n : ℝ) + 1) - 1)

/-- **Fixed-Total-Capital `cascades-lean` Limit Bridge:**
Spreading fixed total capital `K_tot > 0` evenly across all `P(M, n)` pools (`L = K_tot / P(M, n)`,
local depth `D = kappa * L`) under mean pairwise shock `mu > 0`:
1. Consolidated gross burn yield equals exact `yieldFixedMu f kappa n mu M` (scale-invariant in `K_tot`).
2. `yieldFixedMu` is **strictly increasing** in family count `M >= 2`.
3. `yieldFixedMu` converges to the exact `cascades-lean` limit `4 * f * kappa * n * mu / (n + 1)`. -/
theorem fixedCapitalYield_strictMono_and_tendsto {n : ℕ} (hn : 1 ≤ n)
    {f kappa mu K_tot : ℝ} (hf : 0 < f) (hkap : 0 < kappa) (hmu : 0 < mu) (hK : 0 < K_tot) :
    (∀ M : ℕ, 2 ≤ M →
      grossBurn (kappa * (K_tot / poolCountReal M n)) f 4 n
          ((M : ℝ) * ((M : ℝ) - 1) / 2 * mu) / K_tot =
        yieldFixedMu f kappa n mu M) ∧
    (∀ M : ℕ, 2 ≤ M → yieldFixedMu f kappa n mu M < yieldFixedMu f kappa n mu (M + 1)) ∧
    Filter.Tendsto (fun M : ℕ => yieldFixedMu f kappa n mu M)
      Filter.atTop (nhds (4 * f * kappa * (n : ℝ) * mu / ((n : ℝ) + 1))) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by exact_mod_cast hn
  have hn1_pos : (0 : ℝ) < (n : ℝ) + 1 := by positivity
  refine ⟨?_, ?_, ?_⟩
  · intro M hM
    have hMr : (2 : ℝ) ≤ (M : ℝ) := by exact_mod_cast hM
    have hM0 : (M : ℝ) ≠ 0 := by linarith
    have hden : (M : ℝ) * ((n : ℝ) + 1) - 1 ≠ 0 := by nlinarith
    unfold grossBurn poolCountReal yieldFixedMu
    field_simp [hK.ne', hM0, hn1_pos.ne', hden]
  · intro M hM
    have hMr : (2 : ℝ) ≤ (M : ℝ) := by exact_mod_cast hM
    have hd1 : 0 < (M : ℝ) * ((n : ℝ) + 1) - 1 := by nlinarith
    have hd2 : 0 < ((M : ℝ) + 1) * ((n : ℝ) + 1) - 1 := by nlinarith
    have hdiff :
        yieldFixedMu f kappa n mu (M + 1) - yieldFixedMu f kappa n mu M =
          4 * f * kappa * (n : ℝ) ^ 2 * mu /
            (((M : ℝ) * ((n : ℝ) + 1) - 1) * (((M : ℝ) + 1) * ((n : ℝ) + 1) - 1)) := by
      unfold yieldFixedMu
      simp only [Nat.cast_add, Nat.cast_one]
      field_simp [hd1.ne', hd2.ne']
      ring
    have hpos : 0 < 4 * f * kappa * (n : ℝ) ^ 2 * mu /
        (((M : ℝ) * ((n : ℝ) + 1) - 1) * (((M : ℝ) + 1) * ((n : ℝ) + 1) - 1)) := by
      positivity
    linarith
  · have hnat : Filter.Tendsto (fun M : ℕ => (M : ℝ)) Filter.atTop Filter.atTop :=
      tendsto_natCast_atTop_atTop
    have hinv : Filter.Tendsto (fun M : ℕ => ((M : ℝ))⁻¹) Filter.atTop (nhds 0) :=
      tendsto_inv_atTop_zero.comp hnat
    have hnum : Filter.Tendsto (fun M : ℕ => (1 : ℝ) - ((M : ℝ))⁻¹) Filter.atTop (nhds 1) := by
      simpa using tendsto_const_nhds.sub hinv
    have hden : Filter.Tendsto (fun M : ℕ => ((n : ℝ) + 1) - ((M : ℝ))⁻¹)
        Filter.atTop (nhds ((n : ℝ) + 1)) := by
      simpa using tendsto_const_nhds.sub hinv
    have hquot :
        Filter.Tendsto
          (fun M : ℕ => 4 * f * kappa * (n : ℝ) * mu * ((1 - ((M : ℝ))⁻¹) / (((n : ℝ) + 1) - ((M : ℝ))⁻¹)))
          Filter.atTop
          (nhds (4 * f * kappa * (n : ℝ) * mu * (1 / ((n : ℝ) + 1)))) :=
      (hnum.div hden hn1_pos.ne').const_mul _
    have hlim_eq : 4 * f * kappa * (n : ℝ) * mu * (1 / ((n : ℝ) + 1)) =
        4 * f * kappa * (n : ℝ) * mu / ((n : ℝ) + 1) := by ring
    rw [← hlim_eq]
    refine hquot.congr' ?_
    filter_upwards [Filter.eventually_ge_atTop (2 : ℕ)] with M hM
    have hMr : (2 : ℝ) ≤ (M : ℝ) := by exact_mod_cast hM
    have hM0 : (M : ℝ) ≠ 0 := by linarith
    have hd : (M : ℝ) * ((n : ℝ) + 1) - 1 ≠ 0 := by nlinarith
    have hd' : ((n : ℝ) + 1) - ((M : ℝ))⁻¹ ≠ 0 := by
      have : ((M : ℝ))⁻¹ ≤ 1 / 2 := by
        rw [inv_le_comm₀ (by linarith) (by norm_num)]
        linarith
      linarith
    unfold yieldFixedMu
    field_simp [hM0, hd, hd']

/-! ## 2. Burn-Ratchet Cascade Wave Induction -/

/-- Exact wrapper redemption floor value `r(B_sh) = R_0 / (S_0 - B_sh)` (mirror of
`Cascades.wrapperNAV`). -/
noncomputable def floorPrice (R0 S0 B_sh : ℝ) : ℝ :=
  R0 / (S0 - B_sh)

/-- Two-pool / edge arber net profit from a relative floor jump `delta_r` on a pool of depth `D`,
per-unit edge cost `c_edge`, and fixed tx/Jito gas `G`:
`(delta_r - c_edge) * q - q^2 / (2 * D) - G`. -/
noncomputable def edgeArbProfit (D delta_r c_edge G q : ℝ) : ℝ :=
  (delta_r - c_edge) * q - q ^ 2 / (2 * D) - G

/-- **Exact Burn-Ratchet Floor Jump (`Cascades.nav_appreciation_exact` + Super-Linearity):**
Burning fraction `b ∈ (0, 1)` of supply (`B_sh = b * S_0`) with intact backing `R_0 > 0`:
1. Strictly raises redemption floor `r_i < r_i'`.
2. Relative floor jump equals exact `b / (1 - b) = b + b^2 / (1 - b)`.
3. Strictly exceeds the first-order burn fraction (`b < b / (1 - b)`). -/
theorem floor_ratchet_exact_gain {R0 S0 b : ℝ}
    (hR : 0 < R0) (hS : 0 < S0) (hb0 : 0 < b) (hb1 : b < 1) :
    let r_i := floorPrice R0 S0 0
    let r_i' := floorPrice R0 S0 (b * S0)
    r_i < r_i' ∧
    (r_i' - r_i) / r_i = b / (1 - b) ∧
    b / (1 - b) = b + b ^ 2 / (1 - b) ∧
    b < b / (1 - b) := by
  intro r_i r_i'
  have h1mb : 0 < 1 - b := by linarith
  have hSrem : 0 < S0 - b * S0 := by nlinarith
  have hri_pos : 0 < r_i := by dsimp [r_i, floorPrice]; rw [sub_zero]; exact div_pos hR hS
  have hrel : (r_i' - r_i) / r_i = b / (1 - b) := by
    dsimp [r_i, r_i', floorPrice]
    field_simp [hR.ne', hS.ne', h1mb.ne', hSrem.ne']
    ring
  have hdecomp : b / (1 - b) = b + b ^ 2 / (1 - b) := by
    field_simp [h1mb.ne']
    ring
  have hgt : b < b / (1 - b) := by
    have hrem : 0 < b ^ 2 / (1 - b) := by positivity
    linarith
  have hlt : r_i < r_i' := by
    have hpos : 0 < (r_i' - r_i) / r_i := by rw [hrel]; positivity
    have hnum : 0 < r_i' - r_i := (div_pos_iff_of_pos_right hri_pos).mp hpos
    linarith
  exact ⟨hlt, hrel, hdecomp, hgt⟩

/-- **Exact Edge-Arb Activation Equivalence:**
For `D > 0` and `G >= 0`, strictly positive edge arb profit exists iff
`c_edge + sqrt(2 * G / D) < delta_r`. -/
theorem edge_arb_profit_pos_iff {D G : ℝ} (hD : 0 < D) (hG : 0 ≤ G) (delta_r c_edge : ℝ) :
    (∃ q > 0, 0 < edgeArbProfit D delta_r c_edge G q) ↔
      c_edge + Real.sqrt (2 * G / D) < delta_r := by
  set m := delta_r - c_edge
  have h2G : 0 ≤ 2 * G / D := div_nonneg (by linarith) hD.le
  have hsqrt_nn : 0 ≤ Real.sqrt (2 * G / D) := Real.sqrt_nonneg _
  have hsqrt_sq : (Real.sqrt (2 * G / D)) ^ 2 = 2 * G / D := Real.sq_sqrt h2G
  constructor
  · rintro ⟨q, hq, hprof⟩
    have hm_pos : 0 < m := by
      unfold edgeArbProfit at hprof
      have hsq : 0 < q ^ 2 / (2 * D) := by positivity
      have hmul : 0 < m * q := by dsimp [m]; linarith
      exact (mul_pos_iff_of_pos_right hq).mp hmul
    have hmax : 0 < D * m ^ 2 / 2 - G := by
      have hcomp :
          edgeArbProfit D delta_r c_edge G q =
            (D * m ^ 2 / 2 - G) - (q - D * m) ^ 2 / (2 * D) := by
        unfold edgeArbProfit; dsimp [m]; field_simp [hD.ne']; ring
      have hnn : 0 ≤ (q - D * m) ^ 2 / (2 * D) := by positivity
      linarith
    have hsq_gt : (Real.sqrt (2 * G / D)) ^ 2 < m ^ 2 := by
      rw [hsqrt_sq, div_lt_iff₀ hD]
      linarith
    have hm_gt : Real.sqrt (2 * G / D) < m := by nlinarith
    dsimp [m] at hm_gt
    linarith
  · intro hlt
    have hm_gt : Real.sqrt (2 * G / D) < m := by dsimp [m]; linarith
    have hm_pos : 0 < m := by linarith
    refine ⟨D * m, mul_pos hD hm_pos, ?_⟩
    have hval : edgeArbProfit D delta_r c_edge G (D * m) = D * m ^ 2 / 2 - G := by
      unfold edgeArbProfit; dsimp [m]; field_simp [hD.ne']; ring
    rw [hval]
    have hsq_lt : (Real.sqrt (2 * G / D)) ^ 2 < m ^ 2 := by nlinarith
    rw [hsqrt_sq, div_lt_iff₀ hD] at hsq_lt
    linarith

/-- **Burn-Ratchet Induces Strict Arb Wave Across ALL `(N - 1)` Paired Pools:**
When `harvest_and_burn_fees` burns fraction `b ∈ (0, 1)` of wrapper `i`'s supply (`R_0, S_0 > 0`),
raising floor from `r_i` to `r_i' > r_i`:
For EVERY paired pool `(i, j)` (`j ∈ Finset.univ.erase i`, exact count `N - 1` pools) whose
quoted price stayed at `r_i` with depth `D_j > 0`, edge cost `c_edge j`, and gas `G_j >= 0`:
strictly positive arber profit exists on pool `(i, j)` **if and only if**
`c_edge j + sqrt(2 * G_j / D_j) < (r_i' - r_i) / r_i` (`= b / (1 - b)`). -/
theorem burn_ratchet_induces_strict_arb_wave {N : ℕ} (i : Fin N)
    {R0 S0 b : ℝ} (hR : 0 < R0) (hS : 0 < S0) (hb0 : 0 < b) (hb1 : b < 1)
    (D_j c_edge G_j : Fin N → ℝ)
    (hD : ∀ j ∈ Finset.univ.erase i, 0 < D_j j)
    (hG : ∀ j ∈ Finset.univ.erase i, 0 ≤ G_j j) :
    let r_i := floorPrice R0 S0 0
    let r_i' := floorPrice R0 S0 (b * S0)
    let delta_r := (r_i' - r_i) / r_i
    (Finset.univ.erase i).card = N - 1 ∧
    r_i < r_i' ∧
    delta_r = b / (1 - b) ∧
    (∀ j ∈ Finset.univ.erase i,
      (∃ q > 0, 0 < edgeArbProfit (D_j j) delta_r (c_edge j) (G_j j) q) ↔
        c_edge j + Real.sqrt (2 * G_j j / D_j j) < delta_r) := by
  intro r_i r_i' delta_r
  have hgain := floor_ratchet_exact_gain hR hS hb0 hb1
  refine ⟨?_, hgain.1, hgain.2.1, ?_⟩
  · rw [Finset.card_erase_of_mem (Finset.mem_univ i), Finset.card_univ, Fintype.card_fin]
  · intro j hj
    exact edge_arb_profit_pos_iff (hD j hj) (hG j hj) delta_r (c_edge j)

/-- **Convergent Burn-Ratchet Geometric Feedback Wave (`HasSum` + Supply Conservation + `floorPrice`):**
If each triggered arb wave burns a contraction fraction `rho ∈ (0, 1)` of the previous wave
starting from initial burn `b > 0` on reserve `R0 > 0` and supply `S0 > 0`:
1. Exact supply conservation equivalence: cumulative burned fraction `b / (1 - rho) < 1`
   **if and only if** `b + rho < 1` (preventing >= 100% supply exhaustion).
2. `HasSum (fun t : ℕ => rho ^ t) (1 / (1 - rho))` and
   `HasSum (fun t : ℕ => b * rho ^ t) (b / (1 - rho))`, with strict amplification `b < b / (1 - rho)`.
3. Exact finite `T`-wave partial sum: `∑ t ∈ Finset.range T, b * rho ^ t = b * (1 - rho ^ T) / (1 - rho)`.
4. Under supply conservation `b + rho < 1`, remaining supply stays strictly positive
   (`0 < S0 - (b / (1 - rho)) * S0`) and the cumulative wave strictly lifts `floorPrice` beyond
   Wave 1: `floorPrice R0 S0 0 < floorPrice R0 S0 (b * S0) < floorPrice R0 S0 ((b / (1 - rho)) * S0)`. -/
theorem burn_ratchet_geometric_wave_hasSum {R0 S0 b rho : ℝ}
    (hR : 0 < R0) (hS : 0 < S0) (hb : 0 < b) (hrho0 : 0 < rho) (hrho1 : rho < 1) :
    (b / (1 - rho) < 1 ↔ b + rho < 1) ∧
    HasSum (fun t : ℕ => rho ^ t) (1 / (1 - rho)) ∧
    HasSum (fun t : ℕ => b * rho ^ t) (b / (1 - rho)) ∧
    b < b / (1 - rho) ∧
    (∀ T : ℕ, ∑ t ∈ Finset.range T, b * rho ^ t = b * (1 - rho ^ T) / (1 - rho)) ∧
    (b + rho < 1 →
      0 < S0 - (b / (1 - rho)) * S0 ∧
      floorPrice R0 S0 0 < floorPrice R0 S0 (b * S0) ∧
      floorPrice R0 S0 (b * S0) < floorPrice R0 S0 ((b / (1 - rho)) * S0)) := by
  have h1mr : 0 < 1 - rho := by linarith
  have hcons_iff : b / (1 - rho) < 1 ↔ b + rho < 1 := by
    rw [div_lt_one h1mr]
    constructor <;> intro h <;> linarith
  have hunit : HasSum (fun t : ℕ => rho ^ t) (1 / (1 - rho)) := by
    simpa [one_div] using hasSum_geometric_of_lt_one hrho0.le hrho1
  have hscaled : HasSum (fun t : ℕ => b * rho ^ t) (b / (1 - rho)) := by
    simpa [div_eq_mul_inv] using hunit.mul_left b
  have hgt : b < b / (1 - rho) := by
    rw [lt_div_iff₀ h1mr]
    nlinarith
  refine ⟨hcons_iff, hunit, hscaled, hgt, ?_, ?_⟩
  · intro T
    rw [← Finset.mul_sum, geom_sum_eq (ne_of_lt hrho1)]
    field_simp [h1mr.ne', (sub_ne_zero.mpr (ne_of_lt hrho1))]
    ring
  · intro hbr
    have hbtot_lt1 : b / (1 - rho) < 1 := hcons_iff.mpr hbr
    have hb1 : b < 1 := lt_trans hgt hbtot_lt1
    have hrem_tot : 0 < S0 - (b / (1 - rho)) * S0 := by nlinarith
    have hrem_w1 : 0 < S0 - b * S0 := by nlinarith
    have hrem_lt : S0 - (b / (1 - rho)) * S0 < S0 - b * S0 := by nlinarith
    have hfl1 := (floor_ratchet_exact_gain hR hS hb hb1).1
    have hfl2 : floorPrice R0 S0 (b * S0) < floorPrice R0 S0 ((b / (1 - rho)) * S0) := by
      unfold floorPrice
      exact div_lt_div_of_pos_left hR hrem_tot hrem_lt
    exact ⟨hrem_tot, hfl1, hfl2⟩

/-! ## 3. Concentrated-Liquidity Micro-Capital Induction -/

/-- Exact `cascades-lean` symmetric CLMM concentration depth multiplier as a function of
sqrt-price half-width `r_sqrt > 1`: `kappa = 1 / (4 * (1 - r_sqrt⁻¹))`. -/
noncomputable def clmmKappaSqrt (r_sqrt : ℝ) : ℝ :=
  1 / (4 * (1 - r_sqrt⁻¹))

/-- Equivalent price-band CLMM concentration multiplier for symmetric price band
`[P / R_band, P * R_band]` (`R_band = r_sqrt^2 > 1`):
`kappa = 1 / (4 * (1 - 1 / sqrt(R_band)))`. -/
noncomputable def clmmKappaPrice (R_band : ℝ) : ℝ :=
  1 / (4 * (1 - 1 / Real.sqrt R_band))

/-- Arber net profit on a concentrated pool with capital `C`, concentration multiplier `kappa`
(effective depth `D = kappa * C`), net per-unit spread `net_edge`, slippage leg factor
`alpha_slip > 0` (`1` single pool, `3` triangle), and fixed tx/Jito gas `G`. -/
noncomputable def clmmArbNetProfit (C kappa net_edge alpha_slip G q : ℝ) : ℝ :=
  net_edge * q - alpha_slip * q ^ 2 / (2 * (kappa * C)) - G

/-- Exact minimum capital `C_min` required to induce strictly positive searcher profit above
fixed gas `G`: `C_min = 2 * alpha_slip * G / (kappa * net_edge^2)`. -/
noncomputable def clmmMinCapital (kappa net_edge alpha_slip G : ℝ) : ℝ :=
  2 * alpha_slip * G / (kappa * net_edge ^ 2)

/-- **CLMM Concentration Multiplier Equivalence & Strict Range-Tightening Monotonicity:**
Bridges `clmmKappaSqrt` (`cascades-lean`) and `clmmKappaPrice` (`[P / R, P * R]`), derives
`kappa * (2 * Lv3 * (1 - r_sqrt⁻¹)) = Lv3 / 2`, proves `1 / 4 < kappa`, and proves strict
increase of `kappa` under range tightening (`1 < r_tight < r_wide`). -/
theorem clmm_kappa_bridge_and_mono {r_tight r_wide Lv3 : ℝ}
    (ht : 1 < r_tight) (hlt : r_tight < r_wide) :
    clmmKappaPrice (r_tight ^ 2) = clmmKappaSqrt r_tight ∧
    clmmKappaSqrt (Real.sqrt (r_tight ^ 2)) = clmmKappaPrice (r_tight ^ 2) ∧
    clmmKappaSqrt r_tight * (2 * Lv3 * (1 - r_tight⁻¹)) = Lv3 / 2 ∧
    1 / 4 < clmmKappaSqrt r_tight ∧
    clmmKappaSqrt r_wide < clmmKappaSqrt r_tight := by
  have ht0 : 0 < r_tight := by linarith
  have hw0 : 0 < r_wide := by linarith
  have hinv_t : r_tight⁻¹ < 1 := (inv_lt_one_iff₀).mpr (Or.inr ht)
  have hinv_w : r_wide⁻¹ < 1 := (inv_lt_one_iff₀).mpr (Or.inr (lt_trans ht hlt))
  have h1mt : 0 < 1 - r_tight⁻¹ := by linarith
  have h1mw : 0 < 1 - r_wide⁻¹ := by linarith
  have hinv_lt : r_wide⁻¹ < r_tight⁻¹ := inv_strictAnti₀ ht0 hlt
  have hden_lt : 4 * (1 - r_tight⁻¹) < 4 * (1 - r_wide⁻¹) := by linarith
  have hsqrt : Real.sqrt (r_tight ^ 2) = r_tight := Real.sqrt_sq ht0.le
  refine ⟨?_, ?_, ?_, ?_, ?_⟩
  · unfold clmmKappaPrice clmmKappaSqrt
    rw [hsqrt, one_div r_tight]
  · unfold clmmKappaPrice clmmKappaSqrt
    rw [hsqrt, one_div r_tight]
  · unfold clmmKappaSqrt
    field_simp [h1mt.ne']
    ring
  · unfold clmmKappaSqrt
    rw [div_lt_div_iff₀ (by norm_num) (by positivity)]
    have hinv_pos : 0 < r_tight⁻¹ := inv_pos.mpr ht0
    linarith
  · unfold clmmKappaSqrt
    exact one_div_lt_one_div_of_lt (by positivity) hden_lt

/-- **`clmm_tight_range_micro_capital_induction`:**
Tightening CLMM range (`1 < r_tight < r_wide`) strictly lowers minimum capital `C_min` by exact
ratio `kappa_wide / kappa_tight < 1`, unlocking strictly positive searcher execution for any
micro-capital `C ∈ (C_min(kappa_tight), C_min(kappa_wide)]` where wide liquidity remains dead. -/
theorem clmm_tight_range_micro_capital_induction
    {C r_tight r_wide net_edge alpha_slip G : ℝ}
    (hC : 0 < C) (ht : 1 < r_tight) (hlt : r_tight < r_wide)
    (he : 0 < net_edge) (hslip : 0 < alpha_slip) (hG : 0 < G) :
    let kt := clmmKappaSqrt r_tight
    let kw := clmmKappaSqrt r_wide
    ((∃ q > 0, 0 < clmmArbNetProfit C kt net_edge alpha_slip G q) ↔
      clmmMinCapital kt net_edge alpha_slip G < C) ∧
    ((∃ q > 0, 0 < clmmArbNetProfit C kw net_edge alpha_slip G q) ↔
      clmmMinCapital kw net_edge alpha_slip G < C) ∧
    clmmMinCapital kt net_edge alpha_slip G < clmmMinCapital kw net_edge alpha_slip G ∧
    clmmMinCapital kt net_edge alpha_slip G / clmmMinCapital kw net_edge alpha_slip G = kw / kt ∧
    (clmmMinCapital kt net_edge alpha_slip G < C ∧ C ≤ clmmMinCapital kw net_edge alpha_slip G →
      ¬ (∃ q > 0, 0 < clmmArbNetProfit C kw net_edge alpha_slip G q) ∧
      (∃ q > 0, 0 < clmmArbNetProfit C kt net_edge alpha_slip G q)) := by
  intro kt kw
  have hmono := clmm_kappa_bridge_and_mono (Lv3 := 1) ht hlt
  have hkt_pos : 0 < kt := by dsimp [kt]; linarith [hmono.2.2.2.1]
  have hkw_pos : 0 < kw := by
    dsimp [kw]; unfold clmmKappaSqrt
    have hw : 1 < r_wide := lt_trans ht hlt
    have hinv : r_wide⁻¹ < 1 := (inv_lt_one_iff₀).mpr (Or.inr hw)
    have h1mw : 0 < 1 - r_wide⁻¹ := by linarith
    positivity
  have hkw_lt_kt : kw < kt := hmono.2.2.2.2
  have hiff : ∀ {k : ℝ}, 0 < k →
      ((∃ q > 0, 0 < clmmArbNetProfit C k net_edge alpha_slip G q) ↔
        clmmMinCapital k net_edge alpha_slip G < C) := by
    intro k hk
    have hD : 0 < k * C := mul_pos hk hC
    unfold clmmMinCapital
    rw [div_lt_iff₀ (by positivity)]
    constructor
    · rintro ⟨q, _, hprof⟩
      have hcomp :
          clmmArbNetProfit C k net_edge alpha_slip G q =
            ((k * C) * net_edge ^ 2 / (2 * alpha_slip) - G) -
              alpha_slip * (q - (k * C) * net_edge / alpha_slip) ^ 2 / (2 * (k * C)) := by
        unfold clmmArbNetProfit
        field_simp [hD.ne', hslip.ne']
        ring
      have hnn : 0 ≤ alpha_slip * (q - (k * C) * net_edge / alpha_slip) ^ 2 / (2 * (k * C)) := by
        positivity
      have hmax : 0 < (k * C) * net_edge ^ 2 / (2 * alpha_slip) - G := by linarith
      have h2a : 0 < 2 * alpha_slip := by positivity
      have hmul := (lt_div_iff₀ h2a).mp (by linarith : G < (k * C) * net_edge ^ 2 / (2 * alpha_slip))
      linarith
    · intro hltC
      refine ⟨(k * C) * net_edge / alpha_slip, by positivity, ?_⟩
      have hval :
          clmmArbNetProfit C k net_edge alpha_slip G ((k * C) * net_edge / alpha_slip) =
            (k * C) * net_edge ^ 2 / (2 * alpha_slip) - G := by
        unfold clmmArbNetProfit
        field_simp [hD.ne', hslip.ne']
        ring
      rw [hval]
      have h2a : 0 < 2 * alpha_slip := by positivity
      have hdiv : G < (k * C) * net_edge ^ 2 / (2 * alpha_slip) := by
        rw [lt_div_iff₀ h2a]; linarith
      linarith
  have hiff_t := hiff hkt_pos
  have hiff_w := hiff hkw_pos
  have hCmin_lt : clmmMinCapital kt net_edge alpha_slip G < clmmMinCapital kw net_edge alpha_slip G := by
    unfold clmmMinCapital
    exact div_lt_div_of_pos_left (by positivity) (by positivity)
      (mul_lt_mul_of_pos_right hkw_lt_kt (sq_pos_of_pos he))
  have hratio : clmmMinCapital kt net_edge alpha_slip G / clmmMinCapital kw net_edge alpha_slip G = kw / kt := by
    unfold clmmMinCapital
    field_simp [hkt_pos.ne', hkw_pos.ne', he.ne', hslip.ne', hG.ne']
  refine ⟨hiff_t, hiff_w, hCmin_lt, hratio, ?_⟩
  rintro ⟨h1, h2⟩
  exact ⟨by rw [hiff_w]; linarith, hiff_t.mpr h1⟩

/-! ## 4. `V` (Backed) + `H` (Renounced-Mint Companion Hub) Injection & Boundary Conservation -/

/-- Exact complete-graph edge expansion when attaching `m_H` zero-extra-SOL renounced-mint
companion hubs to `m_V` backed value-loaded nodes:
`|E(K_{m_V + m_H})| = |E(K_{m_V})| + m_V * m_H + |E(K_{m_H})|`. -/
theorem hub_mesh_edge_expansion (m_V m_H : ℕ) :
    (unorderedPairs (m_V + m_H)).card =
      (unorderedPairs m_V).card + m_V * m_H + (unorderedPairs m_H).card := by
  have h1 := (unorderedPairs_card_exact (m_V + m_H)).1
  have h2 := (unorderedPairs_card_exact m_V).1
  have h3 := (unorderedPairs_card_exact m_H).1
  have hmul : (m_V + m_H) * (m_V + m_H - 1) =
      m_V * (m_V - 1) + 2 * (m_V * m_H) + m_H * (m_H - 1) := by
    cases m_V with
    | zero => simp
    | succ a =>
      cases m_H with
      | zero => simp
      | succ b =>
        have hsub : a + 1 + (b + 1) - 1 = a + b + 1 := by omega
        have ha : a + 1 - 1 = a := by omega
        have hb : b + 1 - 1 = b := by omega
        rw [hsub, ha, hb]
        ring
  omega

/-- **`V` (Backed) + `H` (Renounced-Mint Hub) Zero-Quote-Capital Injection & Boundary-Conservation:**
Proves BOTH sides of the transitive hub architecture honestly:
1. **Zero-Extra-SOL Expansion & Transitive Price Implication:** Adding `m_H >= 1` companion hubs
   to `m_V >= 2` backed nodes adds exact `m_V * m_H + m_H * (m_H - 1) / 2` routable edges, and
   pools `A <-> C` (`P_AC > 0`) and `C <-> B` (`P_CB > 0`) anchored to `A <-> SOL` (`P_A > 0`)
   imply exact transitive SOL prices `P_C = P_A / P_AC > 0` and `P_B = P_C / P_CB > 0` satisfying
   `P_B * (P_AC * P_CB) = P_A`.
2. **Hop-Choke & Route-Steering Law:** A `k`-hop hub route (`k >= 1`, per-hop cost `c_hop > 0`)
   clears a real injection gap `gap` (at `D_route > 0`, `G >= 0`) iff
   `(k : ℝ) * c_hop + sqrt(2 * G / D_route) < gap`, and strictly undercuts a direct pool of
   fee `phi_dir` iff `(k : ℝ) * c_hop < phi_dir`.
3. **Hard Boundary-Conservation Ceiling (`Cascades.effectiveDepth_saturates_at_ext`):**
   Regardless of hub internal depth `D_H > 0`, effective routed depth against boundary external
   depth `D_ext > 0` ALWAYS obeys `effectiveDepth D_H D_ext < D_ext`, and converges to `D_ext`
   as `D_H -> ∞` (zero free SOL created; hubs amplify velocity on real boundary reserves!). -/
theorem companion_hub_mesh_injection_and_boundary_conservation
    {m_V m_H k : ℕ} (hmV : 2 ≤ m_V) (hmH : 1 ≤ m_H)
    {P_A P_AC P_CB D_route D_ext c_hop phi_dir gap G : ℝ}
    (hPA : 0 < P_A) (hPAC : 0 < P_AC) (hPCB : 0 < P_CB)
    (hDr : 0 < D_route) (hExt : 0 < D_ext) (hG : 0 ≤ G) :
    let P_C := P_A / P_AC
    let P_B := P_C / P_CB
    (unorderedPairs m_V).card < (unorderedPairs (m_V + m_H)).card ∧
    (0 < P_C ∧ 0 < P_B ∧ P_B * (P_AC * P_CB) = P_A) ∧
    ((∃ q > 0, 0 < edgeArbProfit D_route gap ((k : ℝ) * c_hop) G q) ↔
      (k : ℝ) * c_hop + Real.sqrt (2 * G / D_route) < gap) ∧
    (0 < phi_dir - (k : ℝ) * c_hop ↔ (k : ℝ) * c_hop < phi_dir) ∧
    (∀ D_H : ℝ, 0 < D_H → effectiveDepth D_H D_ext < D_ext) ∧
    Filter.Tendsto (fun D_H : ℝ => effectiveDepth D_H D_ext) Filter.atTop (nhds D_ext) := by
  intro P_C P_B
  have hexp := hub_mesh_edge_expansion m_V m_H
  have hprod_pos : 0 < m_V * m_H := Nat.mul_pos (by omega) (by omega)
  refine ⟨by omega, ⟨div_pos hPA hPAC, div_pos (div_pos hPA hPAC) hPCB, ?_⟩,
    edge_arb_profit_pos_iff hDr hG gap ((k : ℝ) * c_hop),
    ⟨fun h => by linarith, fun h => by linarith⟩, ?_, ?_⟩
  · dsimp [P_B, P_C]
    field_simp [hPAC.ne', hPCB.ne']
  · intro D_H hDH
    unfold effectiveDepth
    have hsum : 0 < D_H + D_ext := by linarith
    rw [div_lt_iff₀ hsum]
    nlinarith
  · have hlin : Filter.Tendsto (fun D_H : ℝ => D_H + D_ext) Filter.atTop Filter.atTop :=
      Filter.tendsto_id.atTop_add tendsto_const_nhds
    have hrem : Filter.Tendsto (fun D_H : ℝ => D_ext ^ 2 / (D_H + D_ext)) Filter.atTop (nhds 0) :=
      tendsto_const_nhds.div_atTop hlin
    have hlim : Filter.Tendsto (fun D_H : ℝ => D_ext - D_ext ^ 2 / (D_H + D_ext))
        Filter.atTop (nhds D_ext) := by
      simpa using tendsto_const_nhds.sub hrem
    refine hlim.congr' ?_
    filter_upwards [Filter.eventually_gt_atTop (0 : ℝ)] with D_H hDH
    unfold effectiveDepth
    have hsum : D_H + D_ext ≠ 0 := by linarith
    field_simp [hsum]
    ring

/-! ## 5. Permissionless `n`-Outcome Kash L2 Coupled-Oscillator `1 -> (n - 1)` Fan-Out -/

/-- **Permissionless `n`-Outcome Kash L2 Coupled-Oscillator Fan-Out Theorem:**
Directly on ANY valid `m : KashCore.RealMarket n` (`m.Valid`, covering ALL `n ∈ 2..=100`
permissionless Kash markets created via `kash_market::create_market`):
Executing ONE buy with reserve inflow `dR > 0` on outcome `i : Fin n` (`m' := m.afterBuy i dR`):
1. Displaces ALL `n - 1` other outcomes (`(Finset.univ.erase i).card = n - 1`) simultaneously.
2. Preserves every other outcome's supply (`m'.s j = m.s j`).
3. Scales EVERY other outcome's marginal price uniformly by the EXACT factor `m.R / (m.R + dR)`:
   `m'.marginalPrice j = m.marginalPrice j * (m.R / (m.R + dR))`.
4. Strictly lowers every other outcome's marginal price by exact uniform relative drop:
   `(m.marginalPrice j - m'.marginalPrice j) / m.marginalPrice j = dR / (m.R + dR)`.
5. Induces strictly positive arber profit on EVERY secondary pool `(toro-kSH_j, C/SOL/USDC)`
   initially quoting `m.marginalPrice j` iff `c_j + sqrt(2 * G_j / D_j) < dR / (m.R + dR)`! -/
theorem kash_l2_coupled_oscillator_fanout {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (i : Fin n) {dR : ℝ} (hdR : 0 < dR)
    (D_j c_j G_j : Fin n → ℝ)
    (hD : ∀ j ∈ Finset.univ.erase i, 0 < D_j j)
    (hG : ∀ j ∈ Finset.univ.erase i, 0 ≤ G_j j) :
    let m' := m.afterBuy i dR
    (Finset.univ.erase i).card = n - 1 ∧
    (∀ j ∈ Finset.univ.erase i,
      m'.s j = m.s j ∧
      m'.marginalPrice j = m.marginalPrice j * (m.R / (m.R + dR)) ∧
      m'.marginalPrice j < m.marginalPrice j ∧
      (m.marginalPrice j - m'.marginalPrice j) / m.marginalPrice j = dR / (m.R + dR) ∧
      ((∃ q > 0, 0 < edgeArbProfit (D_j j)
          ((m.marginalPrice j - m'.marginalPrice j) / m.marginalPrice j) (c_j j) (G_j j) q) ↔
        c_j j + Real.sqrt (2 * G_j j / D_j j) < dR / (m.R + dR))) := by
  intro m'
  have hR : 0 < m.R := hm.2.2.2.2.1
  have hRdR : 0 < m.R + dR := by linarith
  have hm' : m'.Valid := afterBuy_valid hm i hdR
  have hnorm_pos : 0 < m.norm := norm_pos hm
  have hnorm'_pos : 0 < m'.norm := norm_pos hm'
  have hnorm'_eq : m'.norm = m.norm * ((m.R + dR) / m.R) := afterBuy_norm hm i hdR
  have hlam_eq : m'.lambda = m.lambda := lambda_conserved_on_buy hm i hdR
  refine ⟨?_, ?_⟩
  · rw [Finset.card_erase_of_mem (Finset.mem_univ i), Finset.card_univ, Fintype.card_fin]
  · intro j hj
    have hji : j ≠ i := (Finset.mem_erase.mp hj).1
    have hsj : m'.s j = m.s j := afterBuy_supply_other m i j hji dR
    have hwj : m'.w j = m.w j := rfl
    have hpj_pos : 0 < m.marginalPrice j := marginalPrice_pos hm j
    have hp_scale : m'.marginalPrice j = m.marginalPrice j * (m.R / (m.R + dR)) := by
      rw [marginalPrice_eq_lambda_form hm' j, marginalPrice_eq_lambda_form hm j,
        hlam_eq, hsj, hwj, hnorm'_eq]
      field_simp [hnorm_pos.ne', hR.ne', hRdR.ne']
    have hp_lt : m'.marginalPrice j < m.marginalPrice j :=
      buy_other_lowers_marginalPrice hm hji.symm hdR
    have hrel : (m.marginalPrice j - m'.marginalPrice j) / m.marginalPrice j = dR / (m.R + dR) := by
      rw [hp_scale]
      field_simp [hpj_pos.ne', hRdR.ne']
      ring
    refine ⟨hsj, hp_scale, hp_lt, hrel, ?_⟩
    rw [hrel]
    exact edge_arb_profit_pos_iff (hD j hj) (hG j hj) (dR / (m.R + dR)) (c_j j)

/-! ## 6. Coined-Kash MEV & Volatility Theorems (`MV1..MV4`) -/

/-- **MV1 (`primary_sandwich_impossible_above_pi_ceiling`):**
On ANY valid `KashCore.RealMarket n`, if outcome `i`'s pre-trade capital share satisfies
`r_RT^2 <= m.capitalShare i` for round-trip retention factor `r_RT > 0` (e.g.
`r_RT = 1 - kashLiveOuterBand = 1950399 / 2000000 ≈ 0.9752`, so `r_RT^2 ≈ 0.9510`), then
for EVERY victim buy inflow `dR > 0` of ANY size, the post-buy price ratio strictly obeys
`m'.marginalPrice i / m.marginalPrice i < 1 / r_RT` (i.e. `r_RT * m'.marginalPrice i < m.marginalPrice i`),
making primary-curve sandwiching mathematically impossible! -/
theorem primary_sandwich_impossible_above_pi_ceiling {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) (i : Fin n) {r_RT dR : ℝ}
    (hr : 0 < r_RT) (hpi : r_RT ^ 2 ≤ m.capitalShare i) (hdR : 0 < dR) :
    let m' := m.afterBuy i dR
    m'.marginalPrice i / m.marginalPrice i < 1 / r_RT ∧
    r_RT * m'.marginalPrice i < m.marginalPrice i := by
  intro m'
  have hm' : m'.Valid := afterBuy_valid hm i hdR
  have hp : 0 < m.marginalPrice i := marginalPrice_pos hm i
  have hp' : 0 < m'.marginalPrice i := marginalPrice_pos hm' i
  have hpi0 : 0 < m.capitalShare i := capitalShare_pos hm i
  have hpi'_lt1 : m'.capitalShare i < 1 := capitalShare_lt_one hm' i
  have hA : 0 < m.A := A_pos hm
  have hA' : 0 < m'.A := A_pos hm'
  have hwi : 0 < m.w i := hm.2.1 i
  have hlam : 0 < m.lambda := lambda_pos hm
  have hlam_eq : m'.lambda = m.lambda := lambda_conserved_on_buy hm i hdR
  have hnorm_sq : m.norm ^ 2 = m.A := norm_sq hm
  have hnorm'_sq : m'.norm ^ 2 = m'.A := norm_sq hm'
  have hsq_ratio :
      (m'.marginalPrice i / m.marginalPrice i) ^ 2 = m'.capitalShare i / m.capitalShare i := by
    rw [marginalPrice_eq_lambda_form hm' i, marginalPrice_eq_lambda_form hm i, hlam_eq]
    have hw_eq : m'.w i = m.w i := rfl
    rw [hw_eq]
    unfold RealMarket.capitalShare
    rw [hw_eq]
    have hnorm : m.norm ≠ 0 := (norm_pos hm).ne'
    have hnorm' : m'.norm ≠ 0 := (norm_pos hm').ne'
    have hsi : m.s i ≠ 0 := (hm.2.2.2.1 i).ne'
    have hsi' : m'.s i ≠ 0 := (hm'.2.2.2.1 i).ne'
    rw [div_pow, div_pow, div_pow, mul_pow, mul_pow, mul_pow, mul_pow, hnorm_sq, hnorm'_sq]
    field_simp [hlam.ne', hwi.ne', hsi, hsi', hA.ne', hA'.ne']
  have hsq_lt : (m'.marginalPrice i / m.marginalPrice i) ^ 2 < (1 / r_RT) ^ 2 := by
    rw [hsq_ratio]
    have h1 : m'.capitalShare i / m.capitalShare i < 1 / m.capitalShare i :=
      div_lt_div_of_pos_right hpi'_lt1 hpi0
    have h2 : 1 / m.capitalShare i ≤ 1 / r_RT ^ 2 :=
      one_div_le_one_div_of_le (sq_pos_of_pos hr) hpi
    have h3 : 1 / r_RT ^ 2 = (1 / r_RT) ^ 2 := by ring
    linarith
  have hratio_lt : m'.marginalPrice i / m.marginalPrice i < 1 / r_RT := by
    have hpos_l : 0 < m'.marginalPrice i / m.marginalPrice i := div_pos hp' hp
    have hpos_r : 0 < 1 / r_RT := div_pos one_pos hr
    nlinarith
  have hmul_lt : r_RT * m'.marginalPrice i < m.marginalPrice i := by
    rw [div_lt_div_iff₀ hp hr] at hratio_lt
    linarith
  exact ⟨hratio_lt, hmul_lt⟩

/-- **MV2 (`opposing_flow_kset_floor_immune`):**
On ANY valid `KashCore.RealMarket n`, an opposing buy `dR > 0` on `j ≠ i`:
1. Strictly lowers outcome `i`'s mark-to-market price `p_i`,
2. Strictly raises outcome `i`'s winning payout `V_i`, AND
3. Leaves the equal-share `kSET` complete-set floor IDENTICALLY unchanged (`100%` immune to
   opposing-flow mark-to-market liquidation attacks!). -/
theorem opposing_flow_kset_floor_immune {n : ℕ} {m : RealMarket n}
    (hm : m.Valid) {i j : Fin n} (hji : j ≠ i) {dR : ℝ} (hdR : 0 < dR) (q : ℝ) :
    (m.afterBuy j dR).marginalPrice i < m.marginalPrice i ∧
    m.winningPayoutPerShare i < (m.afterBuy j dR).winningPayoutPerShare i ∧
    (m.afterBuy j dR).completeSetFloor q = m.completeSetFloor q := by
  refine ⟨buy_other_lowers_marginalPrice hm hji hdR,
    buy_other_increases_winningPayout hm hji hdR, ?_⟩
  unfold RealMarket.completeSetFloor
  rw [lambda_conserved_on_buy hm j hdR]

/-- State-contingent terminal payoff of a zero-cost ratio wing spread (short `1` external wing,
long `ratio` Kash wings): `0` on vol crush (`wingHit = false`) and `ratio * 1 - 1` on wing hit
(`wingHit = true`). -/
def ratioSpreadTerminalPayoff (ratio : ℝ) (wingHit : Bool) : ℝ :=
  if wingHit then ratio * 1 - 1 else ratio * 0 - 0

/-- **MV3 (`zero_cost_ratio_vol_spread_dominance`):**
When Kash L2 prices tail wings at `C_kash` strictly below net external short proceeds
`net_ext = P_ext * (1 - fee_ext)` on Polymarket or `blender_binary` Gaussian `pm-AMM`
(`0 < C_kash < P_ext * (1 - fee_ext)`, `0 <= fee_ext < 1`), shorting `1` external wing and
buying `ratio = (P_ext * (1 - fee_ext)) / C_kash` Kash wings achieves:
1. Strictly leveraged ratio `1 < ratio`,
2. Exact `$0` upfront net cost (`net_ext - ratio * C_kash = 0`),
3. Exact `$0` terminal loss on vol crush (`ratioSpreadTerminalPayoff ratio false = 0`), AND
4. Strictly positive pure upside on wing hit:
   `ratioSpreadTerminalPayoff ratio true = (P_ext * (1 - fee_ext) - C_kash) / C_kash > 0`. -/
theorem zero_cost_ratio_vol_spread_dominance {C_kash P_ext fee_ext : ℝ}
    (hC : 0 < C_kash) (hf0 : 0 ≤ fee_ext) (hf1 : fee_ext < 1)
    (hlt : C_kash < P_ext * (1 - fee_ext)) :
    let net_ext := P_ext * (1 - fee_ext)
    let ratio := net_ext / C_kash
    0 < P_ext ∧
    net_ext ≤ P_ext ∧
    1 < ratio ∧
    net_ext - ratio * C_kash = 0 ∧
    ratioSpreadTerminalPayoff ratio false = 0 ∧
    ratioSpreadTerminalPayoff ratio true = (net_ext - C_kash) / C_kash ∧
    0 < ratioSpreadTerminalPayoff ratio true := by
  intro net_ext ratio
  have h1mf : 0 < 1 - fee_ext := by linarith
  have hnet_pos : 0 < net_ext := lt_trans hC hlt
  have hP_pos : 0 < P_ext := (mul_pos_iff_of_pos_right h1mf).mp hnet_pos
  have hnet_le : net_ext ≤ P_ext := by dsimp [net_ext]; nlinarith
  have h1 : 1 < ratio := (one_lt_div hC).mpr hlt
  have hcost : net_ext - ratio * C_kash = 0 := by
    dsimp [ratio]; field_simp [hC.ne']; ring
  have hcrush : ratioSpreadTerminalPayoff ratio false = 0 := by
    unfold ratioSpreadTerminalPayoff; simp
  have hup : ratioSpreadTerminalPayoff ratio true = (net_ext - C_kash) / C_kash := by
    unfold ratioSpreadTerminalPayoff
    dsimp [ratio]
    simp only [mul_one]
    field_simp [hC.ne']
  have hup_pos : 0 < ratioSpreadTerminalPayoff ratio true := by
    rw [hup]
    exact div_pos (by dsimp [net_ext]; linarith) hC
  exact ⟨hP_pos, hnet_le, h1, hcost, hcrush, hup, hup_pos⟩

/-- Quadratic gamma-scalping single-rebalance net PnL for book convexity `Gamma`, spot move
`move`, and one-way venue fee `c` (matching `sim_coined_mev_vol.py:638-641`):
`(1 / 2) * Gamma * move^2 - Gamma * move * c`. -/
noncomputable def gammaScalpNetPnL (Gamma move c : ℝ) : ℝ :=
  (1 / 2) * Gamma * move ^ 2 - Gamma * move * c

/-- **MV4 (`perp_gamma_scalp_dominates_primary`):**
For positive book convexity `Gamma > 0` and spot oscillation `move > 0`:
1. Exact factorization: `gammaScalpNetPnL Gamma move c = (1 / 2) * Gamma * move * (move - 2 * c)`.
2. Exact breakeven characterization: `0 < gammaScalpNetPnL Gamma move c ↔ 2 * c < move` and
   `gammaScalpNetPnL Gamma move c < 0 ↔ move < 2 * c`.
3. Linking Kash primary one-way cost directly to `kashLiveOuterBand / 2` (`2 * c_prim = 248.005 bps`):
   whenever `2 * c_perp < move < kashLiveOuterBand`, dynamic gamma scalping on `kash_perp` earns
   strictly positive PnL while the identical rebalance on Kash primary loses strictly! -/
theorem perp_gamma_scalp_dominates_primary {Gamma move c_perp : ℝ}
    (hG : 0 < Gamma) (hm : 0 < move) :
    (∀ c : ℝ, gammaScalpNetPnL Gamma move c = (1 / 2) * Gamma * move * (move - 2 * c)) ∧
    (∀ c : ℝ, 0 < gammaScalpNetPnL Gamma move c ↔ 2 * c < move) ∧
    (∀ c : ℝ, gammaScalpNetPnL Gamma move c < 0 ↔ move < 2 * c) ∧
    (2 * c_perp < move ∧ move < kashLiveOuterBand →
      0 < gammaScalpNetPnL Gamma move c_perp ∧
      gammaScalpNetPnL Gamma move (kashLiveOuterBand / 2) < 0) := by
  have hfac : ∀ c : ℝ, gammaScalpNetPnL Gamma move c = (1 / 2) * Gamma * move * (move - 2 * c) := by
    intro c; unfold gammaScalpNetPnL; ring
  have hcoeff : 0 < (1 / 2) * Gamma * move := by positivity
  have hpos_iff : ∀ c : ℝ, 0 < gammaScalpNetPnL Gamma move c ↔ 2 * c < move := by
    intro c
    rw [hfac c, mul_pos_iff_of_pos_left hcoeff, sub_pos]
  have hneg_iff : ∀ c : ℝ, gammaScalpNetPnL Gamma move c < 0 ↔ move < 2 * c := by
    intro c
    rw [hfac c]
    constructor
    · intro h
      by_contra hge
      have hge' : 2 * c ≤ move := not_lt.mp hge
      have : 0 ≤ (1 / 2) * Gamma * move * (move - 2 * c) :=
        mul_nonneg hcoeff.le (sub_nonneg.mpr hge')
      linarith
    · intro h
      exact mul_neg_of_pos_of_neg hcoeff (sub_neg.mpr h)
  refine ⟨hfac, hpos_iff, hneg_iff, ?_⟩
  rintro ⟨h1, h2⟩
  refine ⟨(hpos_iff c_perp).mpr h1, (hneg_iff (kashLiveOuterBand / 2)).mpr (by linarith)⟩

/-! ## 7. Concrete Non-Vacuous Witnesses -/

/-- **Witness 1 (`K_12` & `K_16` Exogenous Amplification + Closed-Loop Conservation + Fixed-Capital Yield):**
Instantiates `closed_system_zero_sum`, `no_closed_loop_free_lunch`,
`exogenous_shock_nxn_amplification`, and `fixedCapitalYield_strictMono_and_tendsto`. -/
theorem witness_nxn_amplification_12_and_16 :
    (∑ i ∈ ({(0 : Fin 2)} : Finset (Fin 2)), (![(10 : ℝ), -10] : Fin 2 → ℝ) i =
      -(∑ i ∈ ({(0 : Fin 2)} : Finset (Fin 2))ᶜ, (![(10 : ℝ), -10] : Fin 2 → ℝ) i)) ∧
    (¬ (∀ i : Fin 2, 0 < (![(10 : ℝ), -10] : Fin 2 → ℝ) i) ∧
      ((∑ i : Fin 2, (![(10 : ℝ), -10] : Fin 2 → ℝ) i) - (1 / 20 : ℝ) < 0)) ∧
    ((directShockedEdges 12).card = 11 ∧
      (indirectTriangles 12).card = 55 ∧
      (unorderedPairs 12).card = 66 ∧
      grossBurn 1000 (25 / 10000) 4 1 (totalShockK 12 (singleShockVec 12 (50 / 10000))) =
        11 * grossBurn 1000 (25 / 10000) 4 1 (50 / 10000)) ∧
    ((directShockedEdges 16).card = 15 ∧
      (indirectTriangles 16).card = 105 ∧
      (unorderedPairs 16).card = 120 ∧
      grossBurn 1000 (25 / 10000) 4 1 (totalShockK 16 (singleShockVec 16 (50 / 10000))) =
        15 * grossBurn 1000 (25 / 10000) 4 1 (50 / 10000)) ∧
    (yieldFixedMu (25 / 10000) 1 1 (50 / 10000) 12 <
      yieldFixedMu (25 / 10000) 1 1 (50 / 10000) 13) := by
  have hcons : ∑ i : Fin 2, (![(10 : ℝ), -10] : Fin 2 → ℝ) i = 0 := by
    rw [Fin.sum_univ_two]; norm_num
  have hzs := closed_system_zero_sum (![(10 : ℝ), -10] : Fin 2 → ℝ) hcons {(0 : Fin 2)}
  have hclosed := no_closed_loop_free_lunch (![(10 : ℝ), -10] : Fin 2 → ℝ)
    hcons (c_wash := 1 / 20) (by norm_num)
  have h12 := exogenous_shock_nxn_amplification (N := 12) (n := 1) (by omega) (by omega)
    (D := 1000) (f := 25 / 10000) (eps := 50 / 10000) (by norm_num) (by norm_num) (by norm_num)
  have h16 := exogenous_shock_nxn_amplification (N := 16) (n := 1) (by omega) (by omega)
    (D := 1000) (f := 25 / 10000) (eps := 50 / 10000) (by norm_num) (by norm_num) (by norm_num)
  have hfc := fixedCapitalYield_strictMono_and_tendsto (n := 1) (by omega)
    (f := 25 / 10000) (kappa := 1) (mu := 50 / 10000) (K_tot := 10000)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num)
  have h11 : ((12 : ℕ) : ℝ) - 1 = 11 := by norm_num
  have h15 : ((16 : ℕ) : ℝ) - 1 = 15 := by norm_num
  refine ⟨hzs, hclosed, ⟨h12.1, h12.2.1, h12.2.2.1, ?_⟩, ⟨h16.1, h16.2.1, h16.2.2.1, ?_⟩,
    hfc.2.1 12 (by omega)⟩
  · rw [h12.2.2.2.2.2.1, h11]
  · rw [h16.2.2.2.2.2.1, h15]

/-- **Witness 2 (Burn-Ratchet Cascade Wave on `K_12` + Supply Conservation + `floorPrice` Chain):** -/
theorem witness_burn_ratchet_wave_k12 :
    let i0 : Fin 12 := ⟨0, by omega⟩
    let b : ℝ := 1 / 50
    let rho : ℝ := 1 / 4
    (Finset.univ.erase i0).card = 11 ∧
    (floorPrice 10000 10000 (b * 10000) - floorPrice 10000 10000 0) / floorPrice 10000 10000 0 =
      1 / 49 ∧
    (∀ j ∈ Finset.univ.erase i0,
      ∃ q > 0, 0 < edgeArbProfit 100000
        ((floorPrice 10000 10000 (b * 10000) - floorPrice 10000 10000 0) / floorPrice 10000 10000 0)
        (80 / 10000) (1 / 20) q) ∧
    HasSum (fun t : ℕ => b * rho ^ t) (2 / 75) ∧
    b < (2 / 75 : ℝ) ∧
    0 < 10000 - (2 / 75 : ℝ) * 10000 ∧
    floorPrice 10000 10000 0 < floorPrice 10000 10000 (b * 10000) ∧
    floorPrice 10000 10000 (b * 10000) < floorPrice 10000 10000 ((2 / 75 : ℝ) * 10000) := by
  dsimp only
  have hwave := burn_ratchet_induces_strict_arb_wave (N := 12) ⟨0, by omega⟩
    (R0 := 10000) (S0 := 10000) (b := 1 / 50) (by norm_num) (by norm_num) (by norm_num) (by norm_num)
    (D_j := fun _ => 100000) (c_edge := fun _ => 80 / 10000) (G_j := fun _ => 1 / 20)
    (fun _ _ => by norm_num) (fun _ _ => by norm_num)
  have hgeom := burn_ratchet_geometric_wave_hasSum (R0 := 10000) (S0 := 10000)
    (b := 1 / 50) (rho := 1 / 4)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)
  have hrel : (1 / 50 : ℝ) / (1 - 1 / 50) = 1 / 49 := by norm_num
  have hsum_val : (1 / 50 : ℝ) / (1 - 1 / 4) = 2 / 75 := by norm_num
  have hsqrt : Real.sqrt (2 * (1 / 20 : ℝ) / 100000) = 10 / 10000 := by
    have hrat : 2 * (1 / 20 : ℝ) / 100000 = (10 / 10000 : ℝ) ^ 2 := by norm_num
    rw [hrat, Real.sqrt_sq (by norm_num)]
  have hfloor_chain := hgeom.2.2.2.2.2 (by norm_num)
  refine ⟨hwave.1, by rw [hwave.2.2.1, hrel], ?_, ?_, ?_, ?_, hfloor_chain.2.1, ?_⟩
  · intro j hj
    rw [hwave.2.2.2 j hj, hwave.2.2.1, hrel, hsqrt]
    norm_num
  · have hg := hgeom.2.2.1
    rwa [hsum_val] at hg
  · have hlt := hgeom.2.2.2.1
    rwa [hsum_val] at hlt
  · have hr := hfloor_chain.1
    rwa [hsum_val] at hr
  · have hf2 := hfloor_chain.2.2
    rwa [hsum_val] at hf2

/-- **Witness 3 (`$100` Micro-Capital CLMM Induction Witness, matching `#143` bit-for-bit!):** -/
theorem witness_clmm_micro_capital_100usd :
    clmmKappaSqrt (101 / 100) = 101 / 4 ∧
    clmmKappaPrice ((101 / 100 : ℝ) ^ 2) = 101 / 4 ∧
    clmmKappaSqrt 2 = 1 / 2 ∧
    clmmMinCapital (clmmKappaSqrt (101 / 100)) (100 / 10000) 1 (1 / 50) = 1600 / 101 ∧
    clmmMinCapital (clmmKappaSqrt 2) (100 / 10000) 1 (1 / 50) = 800 ∧
    ¬ (∃ q > 0, 0 < clmmArbNetProfit 100 (clmmKappaSqrt 2) (100 / 10000) 1 (1 / 50) q) ∧
    (∃ q > 0, 0 < clmmArbNetProfit 100 (clmmKappaSqrt (101 / 100)) (100 / 10000) 1 (1 / 50) q) ∧
    clmmArbNetProfit 100 (clmmKappaSqrt (101 / 100)) (100 / 10000) 1 (1 / 50) (101 / 4) = 17 / 160 := by
  have hkt : clmmKappaSqrt (101 / 100) = 101 / 4 := by
    unfold clmmKappaSqrt; norm_num
  have hkw : clmmKappaSqrt 2 = 1 / 2 := by
    unfold clmmKappaSqrt; norm_num
  have hbridge := clmm_kappa_bridge_and_mono (r_tight := 101 / 100) (r_wide := 2) (Lv3 := 1)
    (by norm_num) (by norm_num)
  have hkt_price : clmmKappaPrice ((101 / 100 : ℝ) ^ 2) = 101 / 4 := by
    rw [hbridge.1, hkt]
  have hc_tight : clmmMinCapital (clmmKappaSqrt (101 / 100)) (100 / 10000) 1 (1 / 50) = 1600 / 101 := by
    rw [hkt]; unfold clmmMinCapital; norm_num
  have hc_wide : clmmMinCapital (clmmKappaSqrt 2) (100 / 10000) 1 (1 / 50) = 800 := by
    rw [hkw]; unfold clmmMinCapital; norm_num
  have hind := clmm_tight_range_micro_capital_induction (C := 100) (r_tight := 101 / 100)
    (r_wide := 2) (net_edge := 100 / 10000) (alpha_slip := 1) (G := 1 / 50)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)
  have hunlock := hind.2.2.2.2 ⟨by rw [hc_tight]; norm_num, by rw [hc_wide]; norm_num⟩
  have hprof : clmmArbNetProfit 100 (clmmKappaSqrt (101 / 100)) (100 / 10000) 1 (1 / 50) (101 / 4) =
      17 / 160 := by
    rw [hkt]; unfold clmmArbNetProfit; norm_num
  exact ⟨hkt, hkt_price, hkw, hc_tight, hc_wide, hunlock.1, hunlock.2, hprof⟩

/-- **Witness 4 (`V + H` Companion Hub Mesh & Boundary Conservation):**
Attaching `4` zero-extra-SOL renounced-mint hubs `H` to `12` backed value-loaded nodes `V`
expands edges from `66` to `120` (`+54` edges = `48` bipartite + `6` inter-hub), steers a
2-hop `21 bps/hop` (`42 bps` total) route strictly below `100 bps` direct fee, clears a `100 bps`
injection gap at `D = 100000`, `G = $0.05`, and obeys `effectiveDepth D_H 50000 < 50000`
even at `D_H = 10^9`! -/
theorem witness_companion_hub_mesh_and_ceiling :
    (unorderedPairs 12).card = 66 ∧
    (unorderedPairs (12 + 4)).card = 120 ∧
    (∃ q > 0, 0 < edgeArbProfit 100000 (100 / 10000) ((2 : ℕ) * (21 / 10000)) (1 / 20) q) ∧
    (2 : ℕ) * (21 / 10000 : ℝ) < 100 / 10000 ∧
    effectiveDepth 1000000000 50000 < 50000 := by
  have hhub := companion_hub_mesh_injection_and_boundary_conservation
    (m_V := 12) (m_H := 4) (k := 2) (by omega) (by omega)
    (P_A := 150) (P_AC := 3) (P_CB := 5) (D_route := 100000) (D_ext := 50000)
    (c_hop := 21 / 10000) (phi_dir := 100 / 10000) (gap := 100 / 10000) (G := 1 / 20)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num) (by norm_num)
  have hsqrt : Real.sqrt (2 * (1 / 20 : ℝ) / 100000) = 10 / 10000 := by
    have hrat : 2 * (1 / 20 : ℝ) / 100000 = (10 / 10000 : ℝ) ^ 2 := by norm_num
    rw [hrat, Real.sqrt_sq (by norm_num)]
  refine ⟨by rw [(unorderedPairs_card_exact 12).2], by rw [(unorderedPairs_card_exact 16).2],
    hhub.2.2.1.mpr (by rw [hsqrt]; norm_num),
    hhub.2.2.2.1.mp (by norm_num),
    hhub.2.2.2.2.1 1000000000 (by norm_num)⟩

/-- **Witness 5 (`n = 100` Permissionless Kash L2 Coupled-Oscillator `1 -> 99` Fan-Out):**
On a permissionless `100`-outcome Kash genesis market (`$20` seed, `R = 20`), a single net
post-fee reserve inflow `dR = 2` on outcome `0` simultaneously displaces ALL `99` other outcomes
by exact relative drop `2 / 22 = 1 / 11` (`909.09 bps`), clearing `80 bps` secondary edge cost +
`10 bps` gas across ALL `99` secondary pools in one atomic move! -/
theorem witness_kash_100_outcome_coupled_oscillator :
    let m := genesisRealMarket 100 20
    let i0 : Fin 100 := ⟨0, by omega⟩
    let m' := m.afterBuy i0 2
    m.Valid ∧
    (Finset.univ.erase i0).card = 99 ∧
    (∀ j ∈ Finset.univ.erase i0,
      m'.marginalPrice j = m.marginalPrice j * (10 / 11) ∧
      (m.marginalPrice j - m'.marginalPrice j) / m.marginalPrice j = 1 / 11 ∧
      ∃ q > 0, 0 < edgeArbProfit 100000
        ((m.marginalPrice j - m'.marginalPrice j) / m.marginalPrice j) (80 / 10000) (1 / 20) q) := by
  dsimp only
  have hm : (genesisRealMarket 100 20).Valid := genesisRealMarket_valid (by omega) (by norm_num)
  have hfan := kash_l2_coupled_oscillator_fanout hm ⟨0, by omega⟩ (dR := 2) (by norm_num)
    (D_j := fun _ => 100000) (c_j := fun _ => 80 / 10000) (G_j := fun _ => 1 / 20)
    (fun _ _ => by norm_num) (fun _ _ => by norm_num)
  have hsqrt : Real.sqrt (2 * (1 / 20 : ℝ) / 100000) = 10 / 10000 := by
    have hrat : 2 * (1 / 20 : ℝ) / 100000 = (10 / 10000 : ℝ) ^ 2 := by norm_num
    rw [hrat, Real.sqrt_sq (by norm_num)]
  refine ⟨hm, hfan.1, ?_⟩
  intro j hj
  have h := hfan.2 j hj
  have hR : (genesisRealMarket 100 20).R = 20 := rfl
  refine ⟨?_, ?_, ?_⟩
  · rw [h.2.1, hR]; norm_num
  · rw [h.2.2.2.1, hR]; norm_num
  · rw [h.2.2.2.2, hR, hsqrt]; norm_num

/-- **Witness 6 (Coined-Kash MEV & Volatility `MV1..MV4`, Exact `sim_coined_mev_vol.py` Parity):**
* MV1: Binary Kash market with `s = ![7, 1]` (`pi_0 = 49 / 50 = 98% >= (1950399/2000000)^2 ≈ 95.10%`)
  cannot be sandwiched by a `$10,000,000` victim buy (`dR = 10^7`).
* MV2: Opposing buy on `genesisRealMarket 2 100` strictly lowers `p_0`, strictly raises `V_0`,
  AND preserves `completeSetFloor 10` identically.
* MV3: Kash wing `C_kash = 109 / 10000` vs `blender_binary` pm-AMM `P_ext = 719 / 10000` with
  `50 bps` fee (`fee_ext = 50 / 10000`, `sim_coined_mev_vol.py:493`) yields `$0` upfront cost,
  `$0` vol-crush terminal payoff, and exact `121281 / 21800 > 11 / 2` (`+5.5633 > +5.5`) pure
  wing-hit upside.
* MV4: Quadratic `gammaScalpNetPnL` at `Gamma = 6000`, `move = 100 bps` strictly profits on
  `kash_perp` (`c_perp = 10 bps`) while strictly losing at exact Kash primary `kashLiveOuterBand / 2`. -/
theorem witness_coined_mev_vol_mv1_mv4 :
    let m_skew : RealMarket 2 :=
      { w := uniformWeight 2, s := ![7, 1], R := 100000, sellFeeRate := 50 / 10000 }
    let r_RT : ℝ := 1 - kashLiveOuterBand
    let net_ext : ℝ := (719 / 10000 : ℝ) * (1 - 50 / 10000)
    let ratio : ℝ := net_ext / (109 / 10000 : ℝ)
    (m_skew.Valid ∧ m_skew.capitalShare 0 = 49 / 50 ∧
      r_RT * (m_skew.afterBuy 0 10000000).marginalPrice 0 < m_skew.marginalPrice 0) ∧
    (((genesisRealMarket 2 100).afterBuy 1 50).marginalPrice 0 < (genesisRealMarket 2 100).marginalPrice 0 ∧
      (genesisRealMarket 2 100).winningPayoutPerShare 0 < ((genesisRealMarket 2 100).afterBuy 1 50).winningPayoutPerShare 0 ∧
      ((genesisRealMarket 2 100).afterBuy 1 50).completeSetFloor 10 =
        (genesisRealMarket 2 100).completeSetFloor 10) ∧
    (net_ext - ratio * (109 / 10000) = 0 ∧
      ratioSpreadTerminalPayoff ratio false = 0 ∧
      (11 / 2 : ℝ) < ratioSpreadTerminalPayoff ratio true) ∧
    (0 < gammaScalpNetPnL 6000 (100 / 10000) (10 / 10000) ∧
      gammaScalpNetPnL 6000 (100 / 10000) (kashLiveOuterBand / 2) < 0) := by
  intro m_skew r_RT net_ext ratio
  have hm_skew : m_skew.Valid := by
    refine ⟨le_rfl, ?_, ?_, ?_, by norm_num [m_skew], by norm_num [m_skew], by norm_num [m_skew]⟩
    · intro i; unfold m_skew uniformWeight; norm_num
    · unfold m_skew uniformWeight; rw [Fin.sum_univ_two]; norm_num
    · intro i; fin_cases i <;> norm_num [m_skew]
  have hpi : m_skew.capitalShare 0 = 49 / 50 := by
    unfold m_skew RealMarket.capitalShare RealMarket.A aggregateR uniformWeight
    rw [Fin.sum_univ_two]
    norm_num
  have hmv1 := primary_sandwich_impossible_above_pi_ceiling hm_skew 0
    (r_RT := r_RT) (dR := 10000000)
    (by dsimp [r_RT]; rw [kashLiveOuterBand_eq]; norm_num)
    (by dsimp [r_RT]; rw [hpi, kashLiveOuterBand_eq]; norm_num) (by norm_num)
  have hm_gen : (genesisRealMarket 2 100).Valid := genesisRealMarket_valid le_rfl (by norm_num)
  have hmv2 := opposing_flow_kset_floor_immune hm_gen (i := 0) (j := 1) (by decide)
    (dR := 50) (by norm_num) 10
  have hmv3 := zero_cost_ratio_vol_spread_dominance (C_kash := 109 / 10000)
    (P_ext := 719 / 10000) (fee_ext := 50 / 10000)
    (by norm_num) (by norm_num) (by norm_num) (by norm_num)
  have hmv4 := (perp_gamma_scalp_dominates_primary (Gamma := 6000) (move := 100 / 10000)
    (c_perp := 10 / 10000) (by norm_num) (by norm_num)).2.2.2
    ⟨by norm_num, by rw [kashLiveOuterBand_eq]; norm_num⟩
  refine ⟨⟨hm_skew, hpi, hmv1.2⟩, hmv2,
    ⟨hmv3.2.2.2.1, hmv3.2.2.2.2.1, by rw [hmv3.2.2.2.2.2.1]; norm_num⟩, hmv4⟩

end KashArbEq.NxNInduction

