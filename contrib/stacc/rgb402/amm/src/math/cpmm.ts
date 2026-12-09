// Constant-product AMM math, a line-by-line bigint port of the user's Raydium
// CP-Swap fork:
//   /Users/stacc/collection-amm/upstream/raydium-cp-swap/programs/cp-swap/src/curve/
//     fees.rs, calculator.rs, constant_product.rs
//   .../instructions/initialize.rs (sqrt(x*y) liquidity, 100 locked LP)
//   .../instructions/{deposit,withdraw}.rs (Ceiling on deposit, Floor on withdraw)
//   .../states/pool.rs (vault_amount_without_fee, update_fees)
// Rust `checked_*` returning None and `unwrap()` panics both become MathError.

import { MathError, U128_MAX, assertU64, isqrt } from "../util/bigint.js";

export const FEE_RATE_DENOMINATOR_VALUE = 1_000_000n;
/** initialize.rs: `let lock_lp_amount = 100;` */
export const LOCK_LP_AMOUNT = 100n;

function checkedU128(x: bigint, what: string): bigint {
  if (x < 0n || x > U128_MAX) throw new MathError("CALCULATION_FAILURE", `${what} overflows u128`);
  return x;
}

function ceilDivFee(tokenAmount: bigint, feeNumerator: bigint, feeDenominator: bigint): bigint {
  if (feeDenominator === 0n) throw new MathError("CALCULATION_FAILURE", "fee denominator 0");
  const n = checkedU128(checkedU128(tokenAmount * feeNumerator, "fee mul") + feeDenominator, "fee add");
  return (n - 1n) / feeDenominator;
}

export function floorDivFee(tokenAmount: bigint, feeNumerator: bigint, feeDenominator: bigint): bigint {
  if (feeDenominator === 0n) throw new MathError("CALCULATION_FAILURE", "fee denominator 0");
  return checkedU128(tokenAmount * feeNumerator, "fee mul") / feeDenominator;
}

export const Fees = {
  tradingFee(amount: bigint, tradeFeeRate: bigint): bigint {
    return ceilDivFee(amount, tradeFeeRate, FEE_RATE_DENOMINATOR_VALUE);
  },
  protocolFee(amount: bigint, protocolFeeRate: bigint): bigint {
    return floorDivFee(amount, protocolFeeRate, FEE_RATE_DENOMINATOR_VALUE);
  },
  fundFee(amount: bigint, fundFeeRate: bigint): bigint {
    return floorDivFee(amount, fundFeeRate, FEE_RATE_DENOMINATOR_VALUE);
  },
  creatorFee(amount: bigint, creatorFeeRate: bigint): bigint {
    return ceilDivFee(amount, creatorFeeRate, FEE_RATE_DENOMINATOR_VALUE);
  },
  splitCreatorFee(totalFee: bigint, tradeFeeRate: bigint, creatorFeeRate: bigint): bigint {
    return floorDivFee(totalFee, creatorFeeRate, tradeFeeRate + creatorFeeRate);
  },
  calculatePreFeeAmount(postFeeAmount: bigint, tradeFeeRate: bigint): bigint {
    if (tradeFeeRate === 0n) return postFeeAmount;
    const numerator = checkedU128(postFeeAmount * FEE_RATE_DENOMINATOR_VALUE, "pre-fee mul");
    const denominator = FEE_RATE_DENOMINATOR_VALUE - tradeFeeRate;
    if (denominator <= 0n) throw new MathError("CALCULATION_FAILURE", "fee rate >= denominator");
    return (checkedU128(numerator + denominator, "pre-fee add") - 1n) / denominator;
  },
};

export const ConstantProductCurve = {
  /** delta_y = (delta_x * y) / (x + delta_x) */
  swapBaseInputWithoutFees(inputAmount: bigint, inputVaultAmount: bigint, outputVaultAmount: bigint): bigint {
    const numerator = checkedU128(inputAmount * outputVaultAmount, "swap numerator");
    const denominator = checkedU128(inputVaultAmount + inputAmount, "swap denominator");
    if (denominator === 0n) throw new MathError("CALCULATION_FAILURE", "empty vault");
    return numerator / denominator;
  },
  /** delta_x = ceil((x * delta_y) / (y - delta_y)) */
  swapBaseOutputWithoutFees(outputAmount: bigint, inputVaultAmount: bigint, outputVaultAmount: bigint): bigint {
    const numerator = checkedU128(inputVaultAmount * outputAmount, "swap numerator");
    const denominator = outputVaultAmount - outputAmount;
    if (denominator < 0n) throw new MathError("CALCULATION_FAILURE", "output exceeds vault");
    if (denominator === 0n) throw new MathError("CALCULATION_FAILURE", "output drains vault");
    let q = numerator / denominator;
    if (numerator % denominator !== 0n) q += 1n;
    return q;
  },
  lpTokensToTradingTokens(
    lpTokenAmount: bigint,
    lpTokenSupply: bigint,
    token0VaultAmount: bigint,
    token1VaultAmount: bigint,
    roundDirection: RoundDirection,
  ): TradingTokenResult {
    if (lpTokenSupply === 0n) throw new MathError("CALCULATION_FAILURE", "lp supply 0");
    const p0 = checkedU128(lpTokenAmount * token0VaultAmount, "lp mul 0");
    const p1 = checkedU128(lpTokenAmount * token1VaultAmount, "lp mul 1");
    let token0Amount = p0 / lpTokenSupply;
    let token1Amount = p1 / lpTokenSupply;
    if (roundDirection === "ceiling") {
      // Also check for 0 token amounts to avoid taking too much for tiny amounts of pool tokens.
      if (p0 % lpTokenSupply > 0n && token0Amount > 0n) token0Amount += 1n;
      if (p1 % lpTokenSupply > 0n && token1Amount > 0n) token1Amount += 1n;
    }
    return { token0Amount, token1Amount };
  },
};

export type RoundDirection = "floor" | "ceiling";

export interface TradingTokenResult {
  token0Amount: bigint;
  token1Amount: bigint;
}

export interface CpmmSwapResult {
  /** new input reserve excluding all trade fees (curve view) */
  newInputVaultAmount: bigint;
  /** new output reserve excluding trade fees (curve view) */
  newOutputVaultAmount: bigint;
  /** user's input amount, including trade fees */
  inputAmount: bigint;
  /** amount transferred to the user */
  outputAmount: bigint;
  /** total trade fee (LP + protocol + fund portions) */
  tradeFee: bigint;
  protocolFee: bigint;
  fundFee: bigint;
  creatorFee: bigint;
}

export interface CpmmFeeRates {
  tradeFeeRate: bigint;
  creatorFeeRate: bigint;
  protocolFeeRate: bigint;
  fundFeeRate: bigint;
}

/** calculator.rs CurveCalculator::swap_base_input */
export function swapBaseInput(
  inputAmount: bigint,
  inputVaultAmount: bigint,
  outputVaultAmount: bigint,
  rates: CpmmFeeRates,
  isCreatorFeeOnInput: boolean,
): CpmmSwapResult {
  let creatorFee = 0n;
  let tradeFee: bigint;
  let inputAmountLessFees: bigint;
  if (isCreatorFeeOnInput) {
    const totalFee = Fees.tradingFee(inputAmount, rates.tradeFeeRate + rates.creatorFeeRate);
    creatorFee = Fees.splitCreatorFee(totalFee, rates.tradeFeeRate, rates.creatorFeeRate);
    tradeFee = totalFee - creatorFee;
    inputAmountLessFees = inputAmount - totalFee;
  } else {
    tradeFee = Fees.tradingFee(inputAmount, rates.tradeFeeRate);
    inputAmountLessFees = inputAmount - tradeFee;
  }
  if (inputAmountLessFees < 0n) throw new MathError("CALCULATION_FAILURE", "fee exceeds input");
  const protocolFee = Fees.protocolFee(tradeFee, rates.protocolFeeRate);
  const fundFee = Fees.fundFee(tradeFee, rates.fundFeeRate);

  const outputAmountSwapped = ConstantProductCurve.swapBaseInputWithoutFees(
    inputAmountLessFees,
    inputVaultAmount,
    outputVaultAmount,
  );

  let outputAmount: bigint;
  if (isCreatorFeeOnInput) {
    outputAmount = outputAmountSwapped;
  } else {
    creatorFee = Fees.creatorFee(outputAmountSwapped, rates.creatorFeeRate);
    outputAmount = outputAmountSwapped - creatorFee;
    if (outputAmount < 0n) throw new MathError("CALCULATION_FAILURE", "creator fee exceeds output");
  }
  const newOutputVaultAmount = outputVaultAmount - outputAmountSwapped;
  if (newOutputVaultAmount < 0n) throw new MathError("CALCULATION_FAILURE", "output exceeds vault");
  return {
    newInputVaultAmount: checkedU128(inputVaultAmount + inputAmountLessFees, "new input vault"),
    newOutputVaultAmount,
    inputAmount,
    outputAmount,
    tradeFee,
    protocolFee,
    fundFee,
    creatorFee,
  };
}

/** calculator.rs CurveCalculator::swap_base_output */
export function swapBaseOutput(
  outputAmount: bigint,
  inputVaultAmount: bigint,
  outputVaultAmount: bigint,
  rates: CpmmFeeRates,
  isCreatorFeeOnInput: boolean,
): CpmmSwapResult {
  let tradeFee: bigint;
  let creatorFee = 0n;
  let actualOutputAmount: bigint;
  if (isCreatorFeeOnInput) {
    actualOutputAmount = outputAmount;
  } else {
    const outAmountWithCreatorFee = Fees.calculatePreFeeAmount(outputAmount, rates.creatorFeeRate);
    creatorFee = outAmountWithCreatorFee - outputAmount;
    actualOutputAmount = outAmountWithCreatorFee;
  }

  const inputAmountSwapped = ConstantProductCurve.swapBaseOutputWithoutFees(
    actualOutputAmount,
    inputVaultAmount,
    outputVaultAmount,
  );

  let inputAmount: bigint;
  if (isCreatorFeeOnInput) {
    const inputAmountWithFee = Fees.calculatePreFeeAmount(inputAmountSwapped, rates.tradeFeeRate + rates.creatorFeeRate);
    const totalFee = inputAmountWithFee - inputAmountSwapped;
    creatorFee = Fees.splitCreatorFee(totalFee, rates.tradeFeeRate, rates.creatorFeeRate);
    tradeFee = totalFee - creatorFee;
    inputAmount = inputAmountWithFee;
  } else {
    const inputAmountWithFee = Fees.calculatePreFeeAmount(inputAmountSwapped, rates.tradeFeeRate);
    tradeFee = inputAmountWithFee - inputAmountSwapped;
    inputAmount = inputAmountWithFee;
  }
  const protocolFee = Fees.protocolFee(tradeFee, rates.protocolFeeRate);
  const fundFee = Fees.fundFee(tradeFee, rates.fundFeeRate);
  return {
    newInputVaultAmount: checkedU128(inputVaultAmount + inputAmountSwapped, "new input vault"),
    newOutputVaultAmount: outputVaultAmount - actualOutputAmount,
    inputAmount,
    outputAmount,
    tradeFee,
    protocolFee,
    fundFee,
    creatorFee,
  };
}

// ---------------------------------------------------------------------------
// Pool-level state, mirroring the PoolState fields the math reads and writes.

export type CreatorFeeOn = "both" | "token0" | "token1";

export interface CpmmParams {
  /** ppm of input, AmmConfig.trade_fee_rate */
  tradeFeeRate: bigint;
  /** ppm of trade fee, AmmConfig.protocol_fee_rate */
  protocolFeeRate: bigint;
  /** ppm of trade fee, AmmConfig.fund_fee_rate */
  fundFeeRate: bigint;
  /** ppm, AmmConfig.creator_fee_rate (0 disables, like enable_creator_fee = false) */
  creatorFeeRate: bigint;
  /** PoolState.creator_fee_on */
  creatorFeeOn: CreatorFeeOn;
}

export interface CpmmState {
  /** actual holdings the TEE attributes to this pool, including accrued protocol/fund/creator fees */
  vault0: bigint;
  vault1: bigint;
  protocolFees0: bigint;
  protocolFees1: bigint;
  fundFees0: bigint;
  fundFees1: bigint;
  creatorFees0: bigint;
  creatorFees1: bigint;
  /** PoolState.lp_supply, includes the LOCK_LP_AMOUNT that is never paid out */
  lpSupply: bigint;
}

export function emptyCpmmState(): CpmmState {
  return {
    vault0: 0n,
    vault1: 0n,
    protocolFees0: 0n,
    protocolFees1: 0n,
    fundFees0: 0n,
    fundFees1: 0n,
    creatorFees0: 0n,
    creatorFees1: 0n,
    lpSupply: 0n,
  };
}

export function validateCpmmParams(p: CpmmParams): void {
  const D = FEE_RATE_DENOMINATOR_VALUE;
  if (p.tradeFeeRate < 0n || p.tradeFeeRate >= D) throw new MathError("INVALID_PARAMS", "tradeFeeRate");
  if (p.creatorFeeRate < 0n || p.tradeFeeRate + p.creatorFeeRate >= D) throw new MathError("INVALID_PARAMS", "creatorFeeRate");
  if (p.protocolFeeRate < 0n || p.fundFeeRate < 0n || p.protocolFeeRate + p.fundFeeRate > D) {
    throw new MathError("INVALID_PARAMS", "protocolFeeRate + fundFeeRate must be <= 1e6");
  }
  if (!["both", "token0", "token1"].includes(p.creatorFeeOn)) throw new MathError("INVALID_PARAMS", "creatorFeeOn");
  // Raydium's split_creator_fee divides by (trade + creator): with both 0 every creator-fee-on-input
  // swap fails in the program too, so such a pool would be untradeable.
  if (p.tradeFeeRate + p.creatorFeeRate === 0n) throw new MathError("INVALID_PARAMS", "tradeFeeRate + creatorFeeRate must be > 0");
}

/** pool.rs vault_amount_without_fee */
export function reservesWithoutFee(s: CpmmState): [bigint, bigint] {
  const r0 = s.vault0 - (s.protocolFees0 + s.fundFees0 + s.creatorFees0);
  const r1 = s.vault1 - (s.protocolFees1 + s.fundFees1 + s.creatorFees1);
  if (r0 < 0n || r1 < 0n) throw new MathError("INSUFFICIENT_VAULT");
  return [r0, r1];
}

/** pool.rs is_creator_fee_on_input */
export function isCreatorFeeOnInput(on: CreatorFeeOn, zeroForOne: boolean): boolean {
  if (on === "both") return true;
  if (on === "token0") return zeroForOne;
  return !zeroForOne;
}

export interface CpmmTrade {
  zeroForOne: boolean;
  exactIn: boolean;
  /** exactIn: input amount; exactOut: desired output amount */
  amount: bigint;
}

export interface CpmmTradeResult extends CpmmSwapResult {
  zeroForOne: boolean;
  next: CpmmState;
}

/**
 * swap_base_input.rs / swap_base_output.rs state transition, transfer-fee free
 * (RGB assets have no Token-2022 transfer fees). Enforces the same
 * `constant_after >= constant_before` and `amount_received > 0` checks.
 */
export function cpmmSwap(s: CpmmState, p: CpmmParams, t: CpmmTrade, rebalance?: RebalanceGuard): CpmmTradeResult {
  assertU64(t.amount, "amount");
  if (rebalance && !t.exactIn) throw new MathError("INVALID_INPUT", "rebalance swaps are base-input only");
  if (t.amount === 0n) throw new MathError("ZERO_TRADING_TOKENS");
  if (s.lpSupply === 0n) throw new MathError("EMPTY_POOL", "pool has no liquidity");
  const [r0, r1] = reservesWithoutFee(s);
  const [rin, rout] = t.zeroForOne ? [r0, r1] : [r1, r0];
  const constantBefore = rin * rout;
  const creatorOnInput = isCreatorFeeOnInput(p.creatorFeeOn, t.zeroForOne);
  const rates: CpmmFeeRates = {
    tradeFeeRate: rebalance ? rebalanceFeeRate(p.tradeFeeRate, rebalance.rebalanceFeeDivisor) : p.tradeFeeRate,
    creatorFeeRate: p.creatorFeeRate,
    protocolFeeRate: p.protocolFeeRate,
    fundFeeRate: p.fundFeeRate,
  };
  const res = t.exactIn
    ? swapBaseInput(t.amount, rin, rout, rates, creatorOnInput)
    : swapBaseOutput(t.amount, rin, rout, rates, creatorOnInput);
  const constantAfter = res.newInputVaultAmount * res.newOutputVaultAmount;
  if (t.exactIn && res.inputAmount !== t.amount) throw new MathError("CALCULATION_FAILURE", "input mismatch");
  if (res.outputAmount <= 0n) throw new MathError("ZERO_TRADING_TOKENS", "output is zero");
  assertU64(res.inputAmount, "input");
  assertU64(res.outputAmount, "output");
  if (constantAfter < constantBefore) throw new MathError("INVARIANT", "constant product decreased");
  if (rebalance) {
    const [inDec, outDec, inRate, outRate] = t.zeroForOne
      ? [rebalance.decimals0, rebalance.decimals1, rebalance.rate0, rebalance.rate1]
      : [rebalance.decimals1, rebalance.decimals0, rebalance.rate1, rebalance.rate0];
    const imbalance = (vin: bigint, vout: bigint): bigint => {
      const a = rateValue(vin, inDec, inRate);
      const b = rateValue(vout, outDec, outRate);
      return a > b ? a - b : b - a;
    };
    const before = imbalance(rin, rout);
    const after = imbalance(res.newInputVaultAmount, res.newOutputVaultAmount);
    if (!(before > after)) throw new MathError("NOT_REBALANCING", "swap does not strictly reduce imbalance");
  }

  const next: CpmmState = { ...s };
  if (t.zeroForOne) {
    next.vault0 = s.vault0 + res.inputAmount;
    next.vault1 = s.vault1 - res.outputAmount;
    next.protocolFees0 += res.protocolFee;
    next.fundFees0 += res.fundFee;
    if (creatorOnInput) next.creatorFees0 += res.creatorFee;
    else next.creatorFees1 += res.creatorFee;
  } else {
    next.vault1 = s.vault1 + res.inputAmount;
    next.vault0 = s.vault0 - res.outputAmount;
    next.protocolFees1 += res.protocolFee;
    next.fundFees1 += res.fundFee;
    if (creatorOnInput) next.creatorFees1 += res.creatorFee;
    else next.creatorFees0 += res.creatorFee;
  }
  assertU64(next.vault0, "vault0");
  assertU64(next.vault1, "vault1");
  return { ...res, zeroForOne: t.zeroForOne, next };
}

// ---------------------------------------------------------------------------
// Fork delta (collections): rebalance_swap_base_input.rs + the RebalanceGuard in
// swap_base_input.rs. fee = max(trade_fee_rate / divisor, 1) ppm, and the swap
// must strictly reduce |value(in_vault) - value(out_vault)| where
// value = amount * 10^(18 - decimals) * rate / 1e9.

export const RATE_ONE = 1_000_000_000n;

export interface RebalanceGuard {
  rebalanceFeeDivisor: bigint;
  rate0: bigint;
  rate1: bigint;
  decimals0: number;
  decimals1: number;
}

/** Never below 1 ppm: a zero fee rate would make the creator-fee split divide by zero. */
export function rebalanceFeeRate(tradeFeeRate: bigint, divisor: bigint): bigint {
  if (divisor <= 0n) throw new MathError("INVALID_INPUT", "rebalance divisor must be > 0");
  const r = tradeFeeRate / divisor;
  return r > 1n ? r : 1n;
}

export function rateValue(amount: bigint, decimals: number, rate: bigint): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new MathError("MATH_OVERFLOW", "decimals");
  const v = (amount * 10n ** BigInt(18 - decimals) * rate) / RATE_ONE;
  if (v > U128_MAX) throw new MathError("MATH_OVERFLOW");
  return v;
}

export interface CpmmDepositResult {
  /** LP shares minted to the depositor (excludes the locked amount on init) */
  lpToUser: bigint;
  /** how much of each deposited token the pool keeps */
  used0: bigint;
  used1: bigint;
  /** excess to refund */
  refund0: bigint;
  refund1: bigint;
  next: CpmmState;
  initial: boolean;
}

/**
 * Deposit-to-TEE liquidity add. Funds arrive first, then shares are computed:
 * - first deposit: initialize.rs, liquidity = isqrt(a*b), lp_supply = liquidity,
 *   depositor receives liquidity - 100 (LOCK_LP_AMOUNT stays locked forever);
 * - later deposits: shares = min(a*S/R0, b*S/R1), and deposit.rs computes the
 *   tokens owed for those shares with RoundDirection::Ceiling; the excess is
 *   refunded.
 */
export function cpmmDeposit(s: CpmmState, amount0: bigint, amount1: bigint): CpmmDepositResult {
  assertU64(amount0, "amount0");
  assertU64(amount1, "amount1");
  if (amount0 === 0n || amount1 === 0n) throw new MathError("ZERO_TRADING_TOKENS");
  if (s.lpSupply === 0n) {
    const liquidity = isqrt(amount0 * amount1);
    assertU64(liquidity, "liquidity");
    if (liquidity <= LOCK_LP_AMOUNT) throw new MathError("INIT_LP_AMOUNT_TOO_LESS");
    return {
      lpToUser: liquidity - LOCK_LP_AMOUNT,
      used0: amount0,
      used1: amount1,
      refund0: 0n,
      refund1: 0n,
      initial: true,
      next: { ...s, vault0: s.vault0 + amount0, vault1: s.vault1 + amount1, lpSupply: liquidity },
    };
  }
  const [r0, r1] = reservesWithoutFee(s);
  if (r0 === 0n || r1 === 0n) throw new MathError("EMPTY_SUPPLY");
  const shares0 = (amount0 * s.lpSupply) / r0;
  const shares1 = (amount1 * s.lpSupply) / r1;
  const lp = shares0 < shares1 ? shares0 : shares1;
  if (lp === 0n) throw new MathError("ZERO_TRADING_TOKENS", "deposit too small for one LP unit");
  const owed = ConstantProductCurve.lpTokensToTradingTokens(lp, s.lpSupply, r0, r1, "ceiling");
  if (owed.token0Amount === 0n || owed.token1Amount === 0n) throw new MathError("ZERO_TRADING_TOKENS");
  if (owed.token0Amount > amount0 || owed.token1Amount > amount1) {
    throw new MathError("INVARIANT", "ceiling owed exceeds deposit");
  }
  const next = {
    ...s,
    vault0: s.vault0 + owed.token0Amount,
    vault1: s.vault1 + owed.token1Amount,
    lpSupply: s.lpSupply + lp,
  };
  assertU64(next.lpSupply, "lpSupply");
  return {
    lpToUser: lp,
    used0: owed.token0Amount,
    used1: owed.token1Amount,
    refund0: amount0 - owed.token0Amount,
    refund1: amount1 - owed.token1Amount,
    initial: false,
    next,
  };
}

export interface CpmmWithdrawResult {
  out0: bigint;
  out1: bigint;
  next: CpmmState;
}

/** withdraw.rs: RoundDirection::Floor, both amounts must be non-zero, capped at reserves. */
export function cpmmWithdraw(s: CpmmState, lpAmount: bigint): CpmmWithdrawResult {
  if (lpAmount <= 0n) throw new MathError("ZERO_TRADING_TOKENS");
  if (lpAmount > s.lpSupply - LOCK_LP_AMOUNT) throw new MathError("INSUFFICIENT_LP", "cannot withdraw locked liquidity");
  const [r0, r1] = reservesWithoutFee(s);
  const res = ConstantProductCurve.lpTokensToTradingTokens(lpAmount, s.lpSupply, r0, r1, "floor");
  if (res.token0Amount === 0n || res.token1Amount === 0n) throw new MathError("ZERO_TRADING_TOKENS");
  const out0 = res.token0Amount < r0 ? res.token0Amount : r0;
  const out1 = res.token1Amount < r1 ? res.token1Amount : r1;
  return {
    out0,
    out1,
    next: { ...s, vault0: s.vault0 - out0, vault1: s.vault1 - out1, lpSupply: s.lpSupply - lpAmount },
  };
}

/** Spot price of token0 in token1 as a rational (reserve1 / reserve0), fee-free. */
export function cpmmSpotPrice(s: CpmmState): { num: bigint; den: bigint } {
  const [r0, r1] = reservesWithoutFee(s);
  return { num: r1, den: r0 };
}

