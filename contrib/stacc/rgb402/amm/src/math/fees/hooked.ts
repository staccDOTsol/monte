// The user's hookedorca fee delta as pure functions, written from the formulas
// in docs/staccpad-inventory-amm.md section 3.1 (no Orca-licensed text copied;
// the delta itself is the user's work). Engine-agnostic: usable on top of the
// CPMM, a launch curve, or a future CLMM base.
//
//   fee rate ........ u32 ppm, capped at 999_999 (upstream Orca: u16, 60_000)
//   slider .......... share_k = floor(fee * bps_k / 10_000) for k in
//                     {protocol, creator, attrition, lottery, keys}, each against the
//                     whole fee; LP gets the remainder (rounding dust to LPs)
//   fee side ........ fee on output: curve runs fee-free;
//                     exact-in  fee = min(ceil(gross_out * rate / 1e6), gross_out)
//                     exact-out gross = ceil(net * 1e6 / (1e6 - rate)), surplus to fee
//   liquidity fees .. min(ceil(amount * bps / 10_000), amount); deposits pay delta + fee,
//                     withdrawals receive delta - fee; split with the same slider, LP
//                     remainder to fee growth or to creator owed when L == 0
//   taxed launch .... start - (start - end) * elapsed / duration, clamped to [0, 999_999]

import { MathError } from "../../util/bigint.js";

export const HOOKED_MAX_FEE_RATE = 999_999n;
export const HOOKED_FEE_DENOMINATOR = 1_000_000n;
export const SPLIT_DENOMINATOR = 10_000n;
/** hookedorca MAX_PROTOCOL_FEE_RATE (upstream Orca: 2_500) */
export const HOOKED_MAX_PROTOCOL_BPS = 10_000n;

export interface FeeSplitBps {
  protocol: bigint;
  creator: bigint;
  attrition: bigint;
  lottery: bigint;
  keys: bigint;
}

export interface FeeSplit {
  lp: bigint;
  protocol: bigint;
  creator: bigint;
  attrition: bigint;
  lottery: bigint;
  keys: bigint;
}

export const ZERO_SPLIT: FeeSplitBps = { protocol: 0n, creator: 0n, attrition: 0n, lottery: 0n, keys: 0n };

export function validateFeeRate(rate: bigint): bigint {
  if (rate < 0n || rate > HOOKED_MAX_FEE_RATE) throw new MathError("INVALID_PARAMS", `fee rate must be 0..=${HOOKED_MAX_FEE_RATE} ppm`);
  return rate;
}

/** update_fee_split: protocol + creator + attrition + lottery + keys <= 10_000 */
export function validateSplit(b: FeeSplitBps): FeeSplitBps {
  for (const [k, v] of Object.entries(b)) {
    if (v < 0n || v > SPLIT_DENOMINATOR) throw new MathError("INVALID_PARAMS", `split ${k} out of range`);
  }
  if (b.protocol > HOOKED_MAX_PROTOCOL_BPS) throw new MathError("INVALID_PARAMS", "protocol share too large");
  if (b.protocol + b.creator + b.attrition + b.lottery + b.keys > SPLIT_DENOMINATOR) {
    throw new MathError("INVALID_PARAMS", "fee split exceeds 10_000 bps");
  }
  return b;
}

/** Split one fill's fee. Every share is floored against the whole fee; LP takes the remainder. */
export function splitFee(fee: bigint, b: FeeSplitBps): FeeSplit {
  if (fee < 0n) throw new MathError("NEGATIVE");
  const share = (bps: bigint) => (fee * bps) / SPLIT_DENOMINATOR;
  const protocol = share(b.protocol);
  const creator = share(b.creator);
  const attrition = share(b.attrition);
  const lottery = share(b.lottery);
  const keys = share(b.keys);
  const lp = fee - protocol - creator - attrition - lottery - keys;
  if (lp < 0n) throw new MathError("INVARIANT", "split exceeds fee");
  return { lp, protocol, creator, attrition, lottery, keys };
}

export function addSplits(a: FeeSplit, b: FeeSplit): FeeSplit {
  return {
    lp: a.lp + b.lp,
    protocol: a.protocol + b.protocol,
    creator: a.creator + b.creator,
    attrition: a.attrition + b.attrition,
    lottery: a.lottery + b.lottery,
    keys: a.keys + b.keys,
  };
}

/** Fee-on-input exact-in: the amount the curve sees, floor(in * (1e6 - rate) / 1e6), and the fee. */
export function applyInputFee(amountIn: bigint, rate: bigint): { net: bigint; fee: bigint } {
  validateFeeRate(rate);
  const net = (amountIn * (HOOKED_FEE_DENOMINATOR - rate)) / HOOKED_FEE_DENOMINATOR;
  return { net, fee: amountIn - net };
}

/** Fee-on-input exact-out: gross input for a fee-free curve input, ceil(x * rate / (1e6 - rate)) on top. */
export function grossUpInput(curveIn: bigint, rate: bigint): { gross: bigint; fee: bigint } {
  validateFeeRate(rate);
  const den = HOOKED_FEE_DENOMINATOR - rate;
  const fee = (curveIn * rate + den - 1n) / den;
  return { gross: curveIn + fee, fee };
}

/** Fee-on-output exact-in: fee = min(ceil(gross_out * rate / 1e6), gross_out). */
export function feeFromGrossOutput(grossOut: bigint, rate: bigint): bigint {
  validateFeeRate(rate);
  const f = (grossOut * rate + HOOKED_FEE_DENOMINATOR - 1n) / HOOKED_FEE_DENOMINATOR;
  return f < grossOut ? f : grossOut;
}

/** Fee-on-output exact-out: gross = ceil(net * 1e6 / (1e6 - rate)). */
export function grossUpOutput(net: bigint, rate: bigint): bigint {
  validateFeeRate(rate);
  const den = HOOKED_FEE_DENOMINATOR - rate;
  return (net * HOOKED_FEE_DENOMINATOR + den - 1n) / den;
}

/** Fee-on-output exact-out settlement: the user gets at most what remains; any surplus is fee. */
export function settleExactOutOnOutput(netRemaining: bigint, grossOut: bigint): { net: bigint; fee: bigint } {
  const net = grossOut < netRemaining ? grossOut : netRemaining;
  return { net, fee: grossOut - net };
}

/** Deposit / withdraw fee: min(ceil(amount * bps / 10_000), amount). */
export function liquidityFee(amount: bigint, bps: bigint): bigint {
  if (bps < 0n || bps > SPLIT_DENOMINATOR) throw new MathError("INVALID_PARAMS", "liquidity fee bps");
  const f = (amount * bps + SPLIT_DENOMINATOR - 1n) / SPLIT_DENOMINATOR;
  return f < amount ? f : amount;
}

/**
 * Where a liquidity fee goes (absorb_liquidity_fee): slider shares floored,
 * LP remainder to fee growth, or to creator owed when there is no liquidity.
 */
export function absorbLiquidityFee(fee: bigint, b: FeeSplitBps, liquidity: bigint): FeeSplit & { lpToCreator: boolean } {
  const s = splitFee(fee, b);
  if (liquidity === 0n) return { ...s, creator: s.creator + s.lp, lp: 0n, lpToCreator: true };
  return { ...s, lpToCreator: false };
}

/** FeeGames::taxed_fee_rate: linear decay from start to end over duration, clamped to [0, 999_999]. */
export function taxedFeeRate(start: bigint, end: bigint, elapsed: bigint, duration: bigint): bigint {
  if (duration <= 0n || elapsed >= duration) return clampRate(end);
  if (elapsed <= 0n) return clampRate(start);
  const r = start - ((start - end) * elapsed) / duration;
  return clampRate(r);
}

function clampRate(r: bigint): bigint {
  if (r < 0n) return 0n;
  return r > HOOKED_MAX_FEE_RATE ? HOOKED_MAX_FEE_RATE : r;
}

