import Mathlib.Tactic
import Mathlib.Analysis.Real.Sqrt
import Mathlib.Data.Nat.Sqrt

/-!
# Core Definitions for the Kash Pythagorean L2 AMM & Pooled Wrapper Vaults

This module defines:
1. Protocol constants matching `@kashdao/protocol-sdk@0.4.2` (`pythag-math/kash-curve.ts`).
2. Continuous real-valued Pythagorean L2 curve state, pricing, parimutuel payout,
   cancellation refund, complete-set floor, and buy/sell transitions.
3. Exact `Nat` integer arithmetic mirroring `kash-curve.ts` line-for-line
   (`mulDiv`, `isqrt`, `weight`, `term`, `aggregate`, `replaceTerm`,
   `liquidityCoefficient`, `marginalPrice`, `capitalShares`, `seedWad`,
   `buyQuote`, `sellQuote`, `redemptionWad`, `toUsdc`, `protocolFee`,
   `resolvedPayout`, `snapshotRefundWad`, `cancelledPayout`, `genesis`,
   `buyMarket`, `sellMarket`, `cancelMarket`, `resolveMarket`).
4. Pooled `kash_wrap` vault state and floor-rounded mint/redeem/claim/burn transitions.
-/

namespace KashCore

open scoped BigOperators

/-! ## 1. Protocol Constants (`KASH_CURVE` in `kash-curve.ts`) -/

/-- 18-decimal fixed-point WAD unit (`10^18`). -/
def WAD : ℕ := 10 ^ 18

/-- Basis-point denominator (`10_000`). -/
def BPS : ℕ := 10_000

/-- Conversion factor from 6-decimal USDC atomic units to 18-decimal WAD (`10^12`). -/
def USDC_TO_WAD : ℕ := 10 ^ 12

/-- Maximum supported outcome count per market (`100`). -/
def MAX_OUTCOMES : ℕ := 100

/-- Minimum genesis seed in atomic USDC (`20_000_000` = 20 USDC). -/
def MIN_SEED_USDC : ℕ := 20_000_000

/-- Maximum `u64` value (`2^64 - 1`). -/
def U64_MAX : ℕ := 2 ^ 64 - 1

/-- Maximum `u128` value (`2^128 - 1`). -/
def U128_MAX : ℕ := 2 ^ 128 - 1

/-- Maximum `u256` value (`2^256 - 1`). -/
def U256_MAX : ℕ := 2 ^ 256 - 1

/-- Supply/reserve cap in WAD (`2^127 - 1`). -/
def SUPPLY_CAP_WAD : ℕ := 2 ^ 127 - 1

/-- Default protocol fee in basis points (`100` bps = 1%). -/
def PROTOCOL_FEE_BPS : ℕ := 100

/-- Maximum protocol fee in basis points (`500` bps = 5%). -/
def MAX_PROTOCOL_FEE_BPS : ℕ := 500

/-- Default AMM sell fee retained in reserve in basis points (`50` bps = 0.5%). -/
def SELL_FEE_BPS : ℕ := 50

lemma WAD_pos : 0 < WAD := by norm_num [WAD]
lemma BPS_pos : 0 < BPS := by norm_num [BPS]
lemma USDC_TO_WAD_pos : 0 < USDC_TO_WAD := by norm_num [USDC_TO_WAD]

/-! ## 2. Continuous Real-Valued Pythagorean L2 Curve -/

/-- Uniform outcome weights `w_i = 1 / n`. -/
noncomputable def uniformWeight (n : ℕ) : Fin n → ℝ :=
  fun _ => (1 : ℝ) / (n : ℝ)

/-- Weighted L2 quadratic aggregate `A(s) = ∑_i w_i * s_i^2`. -/
def aggregateR {n : ℕ} (w s : Fin n → ℝ) : ℝ :=
  ∑ i : Fin n, w i * (s i) ^ 2

/-- Continuous real-valued state of an `n`-outcome Kash Pythagorean L2 AMM market. -/
structure RealMarket (n : ℕ) where
  /-- Outcome weights `w_i > 0` summing to `1` (uniform: `w_i = 1/n`). -/
  w : Fin n → ℝ
  /-- Outstanding outcome token supplies `s_i > 0`. -/
  s : Fin n → ℝ
  /-- Total USDC reserve `R > 0`. -/
  R : ℝ
  /-- Fraction of gross sell release retained in the reserve (`sell_fee_bps / 10000`). -/
  sellFeeRate : ℝ

namespace RealMarket

/-- Domain validity predicate for a continuous `RealMarket`. -/
def Valid {n : ℕ} (m : RealMarket n) : Prop :=
  2 ≤ n ∧
  (∀ i, 0 < m.w i) ∧
  (∑ i : Fin n, m.w i = 1) ∧
  (∀ i, 0 < m.s i) ∧
  0 < m.R ∧
  0 ≤ m.sellFeeRate ∧
  m.sellFeeRate < 1

/-- Uniform-weight predicate `w_i = 1 / n`. -/
def Uniform {n : ℕ} (m : RealMarket n) : Prop :=
  ∀ i : Fin n, m.w i = (1 : ℝ) / (n : ℝ)

/-- Weighted L2 quadratic aggregate `A = ∑_i w_i * s_i^2`. -/
def A {n : ℕ} (m : RealMarket n) : ℝ :=
  aggregateR m.w m.s

/-- Weighted L2 norm `√A`. -/
noncomputable def norm {n : ℕ} (m : RealMarket n) : ℝ :=
  Real.sqrt m.A

/-- Liquidity coefficient `λ = R / √A`. -/
noncomputable def lambda {n : ℕ} (m : RealMarket n) : ℝ :=
  m.R / m.norm

/-- Marginal price `p_i = R * w_i * s_i / A`. -/
noncomputable def marginalPrice {n : ℕ} (m : RealMarket n) (i : Fin n) : ℝ :=
  m.R * m.w i * m.s i / m.A

/-- Capital share `π_i = w_i * s_i^2 / A`. -/
noncomputable def capitalShare {n : ℕ} (m : RealMarket n) (i : Fin n) : ℝ :=
  m.w i * (m.s i) ^ 2 / m.A

/-- Parimutuel winning payout per share `V_i = R / s_i`. -/
noncomputable def winningPayoutPerShare {n : ℕ} (m : RealMarket n) (i : Fin n) : ℝ :=
  m.R / m.s i

/-- Parimutuel winning payout for holding `q` shares of winning outcome `i`. -/
noncomputable def resolvedPayout {n : ℕ} (m : RealMarket n) (i : Fin n) (q : ℝ) : ℝ :=
  q * m.winningPayoutPerShare i

/-- Multi-winner parimutuel payout for holding portfolio `q` under non-empty winning set `W`. -/
noncomputable def multiWinnerPayout {n : ℕ} (m : RealMarket n)
    (W : Finset (Fin n)) (q : Fin n → ℝ) : ℝ :=
  m.R * (∑ i ∈ W, q i) / (∑ i ∈ W, m.s i)

/-- Cancellation snapshot refund for holding `q` shares of outcome `i`: `q * p_i`. -/
noncomputable def cancelledRefund {n : ℕ} (m : RealMarket n) (i : Fin n) (q : ℝ) : ℝ :=
  q * m.marginalPrice i

/-- Total cancellation snapshot refund for an equal-share complete set `(q, ..., q)`. -/
noncomputable def completeSetCancelledRefund {n : ℕ} (m : RealMarket n) (q : ℝ) : ℝ :=
  ∑ i : Fin n, m.cancelledRefund i q

/-- Unconditional equal-share complete-set floor `λ * q / √n`. -/
noncomputable def completeSetFloor {n : ℕ} (m : RealMarket n) (q : ℝ) : ℝ :=
  m.lambda * q / Real.sqrt (n : ℝ)

/-- Post-buy state parameterized by reserve inflow `dR` on outcome `i`,
    matching exact continuous curve equation `A' = A * ((R + dR) / R)^2`. -/
noncomputable def afterBuy {n : ℕ} (m : RealMarket n) (i : Fin n) (dR : ℝ) : RealMarket n :=
  let R' := m.R + dR
  let A' := m.A * (R' / m.R) ^ 2
  let s_i' := Real.sqrt ((m.s i) ^ 2 + (A' - m.A) / m.w i)
  { m with
    s := Function.update m.s i s_i'
    R := R' }

/-- Post-buy state parameterized by minted token delta `ds` on outcome `i`,
    holding `λ = R / √A` fixed. -/
noncomputable def afterBuySupply {n : ℕ} (m : RealMarket n) (i : Fin n) (ds : ℝ) : RealMarket n :=
  let s' := Function.update m.s i (m.s i + ds)
  let A' := aggregateR m.w s'
  { m with
    s := s'
    R := m.lambda * Real.sqrt A' }

/-- Gross reserve released by burning `ds` shares of outcome `i` along constant `λ`. -/
noncomputable def sellRelease {n : ℕ} (m : RealMarket n) (i : Fin n) (ds : ℝ) : ℝ :=
  let s' := Function.update m.s i (m.s i - ds)
  let A' := aggregateR m.w s'
  m.R * (m.norm - Real.sqrt A') / m.norm

/-- Net reserve paid out to seller after retaining `sellFeeRate` in the reserve. -/
noncomputable def sellNetOut {n : ℕ} (m : RealMarket n) (i : Fin n) (ds : ℝ) : ℝ :=
  m.sellRelease i ds * (1 - m.sellFeeRate)

/-- Post-sell state after burning `ds` shares of outcome `i` and retaining the AMM sell fee. -/
noncomputable def afterSell {n : ℕ} (m : RealMarket n) (i : Fin n) (ds : ℝ) : RealMarket n :=
  let s' := Function.update m.s i (m.s i - ds)
  { m with
    s := s'
    R := m.R - m.sellNetOut i ds }

end RealMarket

/-! ## 3. Exact `Nat` Integer Curve Arithmetic (`pythag-math/kash-curve.ts`) -/

/-- Full product then single floor division: `⌊left * right / divisor⌋`. -/
def mulDiv (left right divisor : ℕ) : ℕ :=
  (left * right) / divisor

/-- Floor integer square root `⌊√v⌋`, matching `root` in `kash-curve.ts` / Python `isqrt`. -/
def isqrt (v : ℕ) : ℕ :=
  Nat.sqrt v

/-- Exact on-chain outcome weight `weight(n, outcome)` summing to `WAD`:
    the first `n - 1` outcomes receive `⌊WAD / n⌋`, and the final outcome absorbs
    the remainder `WAD - ⌊WAD / n⌋ * (n - 1)`. -/
def weight (n outcome : ℕ) : ℕ :=
  let base := WAD / n
  if outcome < n - 1 then base else WAD - base * (n - 1)

/-- Single quadratic term `⌊weight * supply^2 / WAD⌋`. -/
def term (coefficient supply : ℕ) : ℕ :=
  mulDiv coefficient (supply * supply) WAD

/-- Aggregate `A = ∑_i term(weight(n, i), s_i)` over a `List ℕ` supply vector (E1). -/
def aggregate (supplies : List ℕ) : ℕ :=
  let n := supplies.length
  (List.range n).foldl (fun acc i => acc + term (weight n i) (supplies.getD i 0)) 0

/-- Finset-indexed equivalent of `aggregate` over `Fin n → ℕ`. -/
def aggregateFin {n : ℕ} (supplies : Fin n → ℕ) : ℕ :=
  ∑ i : Fin n, term (weight n i.val) (supplies i)

/-- Incremental aggregate update (`replaceTerm`, §5.1): replaces one outcome's floored term. -/
def replaceTerm (total coefficient before after : ℕ) : ℕ :=
  total - term coefficient before + term coefficient after

/-- Liquidity coefficient in WAD (`E3`): `⌊reserve * WAD / isqrt(total)⌋`. -/
def liquidityCoefficient (reserve total : ℕ) : ℕ :=
  mulDiv reserve WAD (isqrt total)

/-- Marginal price in WAD (`E4`): `⌊reserve * (coefficient * supply) / total⌋`. -/
def marginalPrice (reserve total coefficient supply : ℕ) : ℕ :=
  mulDiv reserve (coefficient * supply) total

/-- Helper finding the first index achieving the maximum value in a list (ties -> lowest index). -/
def argmaxIdx (xs : List ℕ) : ℕ :=
  let rec go : List ℕ → ℕ → ℕ → ℕ → ℕ
    | [], _, bestIdx, _ => bestIdx
    | x :: rest, idx, bestIdx, bestVal =>
        if x > bestVal then go rest (idx + 1) idx x
        else go rest (idx + 1) bestIdx bestVal
  match xs with
  | [] => 0
  | x :: rest => go rest 1 0 x

/-- Capital shares in WAD summing to `WAD` (`E5`), assigning floor dust to `argmaxIdx`. -/
def capitalShares (supplies : List ℕ) : List ℕ :=
  let n := supplies.length
  let total := aggregate supplies
  let parts := (List.range n).map (fun i =>
    let s := supplies.getD i 0
    mulDiv (weight n i) (s * s) total)
  let largest := argmaxIdx parts
  let s := parts.sum
  let dust := WAD - s
  parts.set largest (parts.getD largest 0 + dust)

/-- Convert atomic USDC seed to WAD (`rawSeed * USDC_TO_WAD`). -/
def seedWad (rawSeed : ℕ) : ℕ :=
  rawSeed * USDC_TO_WAD

/-- Result of `buyQuote` (`E7-E9`). -/
structure BuyQuote where
  quoteAggregate : ℕ
  discriminant : ℕ
  tokensWad : ℕ
  deriving DecidableEq, Repr

/-- Exact integer buy quote preserving chained floors and floor `isqrt` (`E7-E9`). -/
def buyQuote (total reserve coefficient supply inputWad : ℕ) : BuyQuote :=
  let enlarged := reserve + inputWad
  let first := mulDiv total enlarged reserve
  let quoted := mulDiv first enlarged reserve
  let disc := supply * supply + mulDiv (quoted - total) WAD coefficient
  let tokens := isqrt disc - supply
  { quoteAggregate := quoted, discriminant := disc, tokensWad := tokens }

/-- Result of `sellQuote` (`E10-E12`). -/
structure SellQuote where
  quoteAggregate : ℕ
  releaseWad : ℕ
  netWad : ℕ
  deriving DecidableEq, Repr

/-- Exact integer sell quote (`E10-E12`), retaining `sellFeeBps` inside the reserve. -/
def sellQuote (total reserve coefficient supply tokensWad : ℕ)
    (sellFeeBps : ℕ := SELL_FEE_BPS) : SellQuote :=
  let removed := mulDiv coefficient (tokensWad * (2 * supply - tokensWad)) WAD
  let quoted := total - removed
  let norm := isqrt total
  let released := mulDiv reserve (norm - isqrt quoted) norm
  let net := released - mulDiv released sellFeeBps BPS
  { quoteAggregate := quoted, releaseWad := released, netWad := net }

/-- Parimutuel winning redemption in WAD (`E16`). -/
def redemptionWad (reserve tokensWad winningSupply : ℕ) : ℕ :=
  mulDiv reserve tokensWad winningSupply

/-- Narrow WAD to atomic USDC by floor division (`E17`). -/
def toUsdc (wad : ℕ) : ℕ :=
  wad / USDC_TO_WAD

/-- Protocol fee floored on raw atomic USDC (`E18`). -/
def protocolFee (amountUsdc : ℕ) (feeBps : ℕ := PROTOCOL_FEE_BPS) : ℕ :=
  mulDiv amountUsdc feeBps BPS

/-- Settlement payout pair (`usdc`, `reserveAfter`). -/
structure Payout where
  usdc : ℕ
  reserveAfter : ℕ
  deriving DecidableEq, Repr

/-- Resolved market payout including final-claim substitution. -/
def resolvedPayout (reserve tokensWad winningSupply balanceUsdc feesUsdc : ℕ) : Payout :=
  let available := balanceUsdc - feesUsdc
  if tokensWad = winningSupply then
    { usdc := available, reserveAfter := 0 }
  else
    let calculated := redemptionWad reserve tokensWad winningSupply
    let payout := toUsdc calculated
    { usdc := payout, reserveAfter := reserve - payout * USDC_TO_WAD }

/-- Frozen cancellation snapshot (`reserve`, `aggregate`, `supplies`). -/
structure Snapshot where
  reserve : ℕ
  aggregate : ℕ
  supplies : List ℕ
  deriving DecidableEq, Repr

/-- Cancellation refund in WAD for `tokensWad` of `outcome` at frozen `snapshot`. -/
def snapshotRefundWad (snapshot : Snapshot) (outcome tokensWad : ℕ) : ℕ :=
  let n := snapshot.supplies.length
  let coeff := weight n outcome
  let price := marginalPrice snapshot.reserve snapshot.aggregate coeff (snapshot.supplies.getD outcome 0)
  mulDiv tokensWad price WAD

/-- Cancelled market payout in atomic USDC and updated reserve. -/
def cancelledPayout (snapshot : Snapshot) (outcome tokensWad currentReserve : ℕ) : Payout :=
  let payout := toUsdc (snapshotRefundWad snapshot outcome tokensWad)
  { usdc := payout, reserveAfter := currentReserve - payout * USDC_TO_WAD }

/-- Market lifecycle status matching `kash-curve.ts`. -/
inductive MarketStatus
  | active
  | resolved
  | cancelled
  deriving DecidableEq, Repr

/-- Immutable integer market state mirroring `CurveMarket` in `kash-curve.ts`. -/
structure CurveMarket where
  supplies : List ℕ
  reserve : ℕ
  aggregate : ℕ
  genesisLegWad : ℕ
  genesisUnharvested : ℕ
  balanceUsdc : ℕ
  feesUsdc : ℕ
  volumeWad : ℕ
  feeBps : ℕ
  sellFeeBps : ℕ
  status : MarketStatus
  snapshot : Option Snapshot
  winningOutcome : Option ℕ
  winningSupply : ℕ
  deriving DecidableEq, Repr

/-- Genesis market state initialized with `rawSeed` atomic USDC across `n` outcomes. -/
def genesis (n rawSeed : ℕ)
    (feeBps : ℕ := PROTOCOL_FEE_BPS)
    (sellFeeBps : ℕ := SELL_FEE_BPS) : CurveMarket :=
  let r := seedWad rawSeed
  let sups := List.replicate n r
  { supplies := sups
    reserve := r
    aggregate := aggregate sups
    genesisLegWad := r
    genesisUnharvested := (1 <<< n) - 1
    balanceUsdc := rawSeed
    feesUsdc := 0
    volumeWad := 0
    feeBps := feeBps
    sellFeeBps := sellFeeBps
    status := .active
    snapshot := none
    winningOutcome := none
    winningSupply := 0 }

/-- Exact integer buy transition on `CurveMarket`. -/
def buyMarket (m : CurveMarket) (outcome grossUsdc : ℕ) : CurveMarket × BuyQuote :=
  let coeff := weight m.supplies.length outcome
  let fee := protocolFee grossUsdc m.feeBps
  let incoming := (grossUsdc - fee) * USDC_TO_WAD
  let oldSup := m.supplies.getD outcome 0
  let q := buyQuote m.aggregate m.reserve coeff oldSup incoming
  let newSup := oldSup + q.tokensWad
  let newSupplies := m.supplies.set outcome newSup
  let newAgg := replaceTerm m.aggregate coeff oldSup newSup
  let m' : CurveMarket :=
    { m with
      supplies := newSupplies
      aggregate := newAgg
      reserve := m.reserve + incoming
      balanceUsdc := m.balanceUsdc + grossUsdc
      feesUsdc := m.feesUsdc + fee
      volumeWad := m.volumeWad + grossUsdc * USDC_TO_WAD }
  (m', q)

/-- Exact integer sell transition on `CurveMarket`, returning `(market', quote, netUsdc)`. -/
def sellMarket (m : CurveMarket) (outcome tokensWad : ℕ) : CurveMarket × SellQuote × ℕ :=
  let coeff := weight m.supplies.length outcome
  let oldSup := m.supplies.getD outcome 0
  let q := sellQuote m.aggregate m.reserve coeff oldSup tokensWad m.sellFeeBps
  let gross := toUsdc q.netWad
  let fee := protocolFee gross m.feeBps
  let net := gross - fee
  let newSup := oldSup - tokensWad
  let newSupplies := m.supplies.set outcome newSup
  let newAgg := replaceTerm m.aggregate coeff oldSup newSup
  let m' : CurveMarket :=
    { m with
      supplies := newSupplies
      aggregate := newAgg
      reserve := m.reserve - gross * USDC_TO_WAD
      balanceUsdc := m.balanceUsdc - net
      feesUsdc := m.feesUsdc + fee
      volumeWad := m.volumeWad + net * USDC_TO_WAD }
  (m', q, net)

/-- Exact integer cancel transition capturing the frozen snapshot. -/
def cancelMarket (m : CurveMarket) : CurveMarket :=
  { m with
    status := .cancelled
    snapshot := some { reserve := m.reserve, aggregate := m.aggregate, supplies := m.supplies } }

/-- Exact integer resolve transition for single winning `outcome`. -/
def resolveMarket (m : CurveMarket) (outcome : ℕ) : CurveMarket :=
  { m with
    status := .resolved
    winningOutcome := some outcome
    winningSupply := m.supplies.getD outcome 0 }

/-! ## 4. Pooled `kash_wrap` Vault State & Floor-Rounded Transitions -/

/-- State of a pooled `kash_wrap` vault holding a Kash `Position` balance (`posBalance` WAD),
    minted Token-2022 `kSH` share supply (`totalSupply`), and post-settlement `usdcBalance`. -/
structure WrapVault where
  /-- Vault's underlying Kash Position token balance (WAD). -/
  posBalance : ℕ
  /-- Total minted kSH supply across all holders. -/
  totalSupply : ℕ
  /-- Post-settlement redeemed USDC balance held by the vault ATA. -/
  usdcBalance : ℕ
  deriving DecidableEq, Repr

namespace WrapVault

/-- Floor-rounded kSH minted upon depositing `deltaPos` underlying Position WAD. -/
def mintShares (v : WrapVault) (deltaPos : ℕ) : ℕ :=
  if v.totalSupply = 0 ∨ v.posBalance = 0 then
    deltaPos
  else
    mulDiv deltaPos v.totalSupply v.posBalance

/-- Deposit `deltaPos` Position WAD and mint `mintShares v deltaPos` kSH. -/
def deposit (v : WrapVault) (deltaPos : ℕ) : WrapVault × ℕ :=
  let minted := v.mintShares deltaPos
  ({ v with posBalance := v.posBalance + deltaPos, totalSupply := v.totalSupply + minted }, minted)

/-- Floor-rounded underlying Position WAD released upon burning `burnShares` kSH. -/
def redeemAmount (v : WrapVault) (burnShares : ℕ) : ℕ :=
  if v.totalSupply = 0 then 0 else mulDiv burnShares v.posBalance v.totalSupply

/-- Burn `burnShares` kSH and release `redeemAmount v burnShares` Position WAD. -/
def redeem (v : WrapVault) (burnShares : ℕ) : WrapVault × ℕ :=
  let out := v.redeemAmount burnShares
  ({ v with posBalance := v.posBalance - out, totalSupply := v.totalSupply - burnShares }, out)

/-- Floor-rounded post-settlement USDC claimed upon burning `burnShares` kSH. -/
def claimUsdcAmount (v : WrapVault) (burnShares : ℕ) : ℕ :=
  if v.totalSupply = 0 then 0 else mulDiv burnShares v.usdcBalance v.totalSupply

/-- Burn `burnShares` kSH and pay `claimUsdcAmount v burnShares` atomic USDC. -/
def claimUsdc (v : WrapVault) (burnShares : ℕ) : WrapVault × ℕ :=
  let out := v.claimUsdcAmount burnShares
  ({ v with usdcBalance := v.usdcBalance - out, totalSupply := v.totalSupply - burnShares }, out)

/-- Token-2022 transfer-fee burn (`toro-kSH` appreciating-floor mode):
    reduces `totalSupply` without reducing `posBalance` or `usdcBalance`. -/
def burnFee (v : WrapVault) (feeShares : ℕ) : WrapVault :=
  { v with totalSupply := v.totalSupply - feeShares }

/-- Sequential redemption fold over a list of user share claims. -/
def redeemSeq (v : WrapVault) : List ℕ → WrapVault × ℕ
  | [] => (v, 0)
  | q :: qs =>
      let (v1, out1) := v.redeem q
      let (v2, outRest) := redeemSeq v1 qs
      (v2, out1 + outRest)

/-- Sequential post-settlement USDC claim fold over a list of user share claims. -/
def claimUsdcSeq (v : WrapVault) : List ℕ → WrapVault × ℕ
  | [] => (v, 0)
  | q :: qs =>
      let (v1, out1) := v.claimUsdc q
      let (v2, outRest) := claimUsdcSeq v1 qs
      (v2, out1 + outRest)

end WrapVault

end KashCore

