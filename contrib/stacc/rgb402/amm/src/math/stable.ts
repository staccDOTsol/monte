// Curve StableSwap over N rate-normalised balances: a bigint port of the
// user's own module in the Raydium cp-swap fork (Apache-2.0 crate),
// /Users/stacc/collection-amm/upstream/raydium-cp-swap/programs/cp-swap/src/curve/stable.rs,
// composed exactly as instructions/collection_pool/intra_swap.rs does.
// The Rust code runs in U256 (`uint` crate, panics on overflow); here an
// intermediate above 2^256 - 1 is treated as the same failure (null).
import { MathError, U128_MAX, U256_MAX } from "../util/bigint.js";
import { Fees } from "./cpmm.js";

const MAX_ITER = 255;
/** CollectionMember.rate unit: 1e9 == 1.0 */
export const RATE_ONE = 1_000_000_000n;

class Overflow extends Error {}
function u(x: bigint): bigint {
  if (x < 0n || x > U256_MAX) throw new Overflow();
  return x;
}
function toU128(v: bigint): bigint | null {
  return v > U128_MAX ? null : v;
}

/** StableSwap D. `amp` is A (Ann = A * n). */
export function getD(xp: bigint[], amp: bigint): bigint | null {
  try {
    const n = BigInt(xp.length);
    let s = 0n;
    for (const x of xp) {
      s += x;
      if (s > U128_MAX) return null;
    }
    if (s === 0n) return 0n;
    const ann = u(amp * n);
    const nn = n;
    let d = s;
    for (let it = 0; it < MAX_ITER; it++) {
      let dP = d;
      for (const x of xp) {
        if (x === 0n) return null;
        dP = u(u(dP * d) / u(x * nn));
      }
      const dPrev = d;
      const num = u(u(u(ann * s) + u(dP * nn)) * d);
      const den = u(u((ann - 1n) * d) + u((nn + 1n) * dP));
      if (den === 0n) return null;
      d = num / den;
      const diff = d > dPrev ? d - dPrev : dPrev - d;
      if (diff <= 1n) return toU128(d);
    }
    return null;
  } catch (e) {
    if (e instanceof Overflow) return null;
    throw e;
  }
}

/** New balance of coin `j` after coin `i`'s balance becomes `x`, holding D. */
export function getY(i: number, j: number, x: bigint, xp: bigint[], amp: bigint): bigint | null {
  try {
    const n = xp.length;
    const d0 = getD(xp, amp);
    if (d0 === null) return null;
    const d = d0;
    const nn = BigInt(n);
    const ann = u(amp * nn);
    let c = d;
    let s = 0n;
    for (let k = 0; k < n; k++) {
      let xk: bigint;
      if (k === i) xk = x;
      else if (k !== j) xk = xp[k]!;
      else continue;
      if (xk === 0n) return null;
      s = u(s + xk);
      c = u(u(c * d) / u(xk * nn));
    }
    c = u(u(c * d) / u(ann * nn));
    const b = u(s + d / ann);
    let y = d;
    for (let it = 0; it < MAX_ITER; it++) {
      const yPrev = y;
      const den = u(2n * y + b) - d;
      if (den <= 0n) return null; // U256 underflow in Rust
      y = u(u(y * y) + c) / den;
      const diff = y > yPrev ? y - yPrev : yPrev - y;
      if (diff <= 1n) return toU128(y);
    }
    return null;
  } catch (e) {
    if (e instanceof Overflow) return null;
    throw e;
  }
}

/** Output (normalised) for `dx` normalised units of coin i into coin j; fee already removed. Subtracts 1 like Curve. */
export function swapOut(xp: bigint[], i: number, j: number, dx: bigint, amp: bigint): bigint | null {
  const xNew = xp[i]! + dx;
  if (xNew > U128_MAX) return null;
  const yNew = getY(i, j, xNew, xp, amp);
  if (yNew === null) return null;
  const diff = xp[j]! - yNew;
  if (diff < 0n) return null;
  return diff > 0n ? diff - 1n : 0n;
}

export interface IntraSwapInput {
  /** fee-excluded member reserves */
  reserves: bigint[];
  /** member rates, 1e9 == 1.0 */
  rates: bigint[];
  i: number;
  j: number;
  amountIn: bigint;
  amp: bigint;
  tradeFeeRate: bigint;
  rebalanceFeeDivisor: bigint;
  protocolFeeRate: bigint;
  fundFeeRate: bigint;
}

export interface IntraSwapResult {
  effectiveFeeRate: bigint;
  tradeFee: bigint;
  protocolFee: bigint;
  fundFee: bigint;
  xp: bigint[];
  d: bigint | null;
  dx: bigint;
  dy: bigint;
  amountOut: bigint;
}

/** intra_swap.rs, transfer-fee free. */
export function intraSwap(a: IntraSwapInput): IntraSwapResult {
  const n = a.reserves.length;
  if (n < 2 || n > 8 || a.rates.length !== n) throw new MathError("INVALID_POOL_MEMBERS");
  if (a.i === a.j || a.i < 0 || a.j < 0 || a.i >= n || a.j >= n) throw new MathError("INVALID_POOL_MEMBERS");
  if (a.amountIn <= 0n) throw new MathError("ZERO_TRADING_TOKENS");
  if (a.rebalanceFeeDivisor <= 0n) throw new MathError("INVALID_INPUT");
  const xp = a.reserves.map((r, k) => {
    const v = r * a.rates[k]!;
    if (v > U128_MAX) throw new MathError("MATH_OVERFLOW");
    return v;
  });
  const feeRate = a.tradeFeeRate / a.rebalanceFeeDivisor > 1n ? a.tradeFeeRate / a.rebalanceFeeDivisor : 1n;
  const tradeFee = Fees.tradingFee(a.amountIn, feeRate);
  const protocolFee = Fees.protocolFee(tradeFee, a.protocolFeeRate);
  const fundFee = Fees.fundFee(tradeFee, a.fundFeeRate);
  const netIn = a.amountIn - tradeFee;
  if (netIn < 0n) throw new MathError("MATH_OVERFLOW");
  const dx = netIn * a.rates[a.i]!;
  if (dx > U128_MAX) throw new MathError("MATH_OVERFLOW");
  const dy = swapOut(xp, a.i, a.j, dx, a.amp);
  if (dy === null) throw new MathError("STABLE_CURVE_CONVERGENCE");
  const amountOut = dy / a.rates[a.j]!;
  if (amountOut <= 0n) throw new MathError("ZERO_TRADING_TOKENS");
  if (amountOut >= a.reserves[a.j]!) throw new MathError("INSUFFICIENT_MEMBER_LIQUIDITY");
  return { effectiveFeeRate: feeRate, tradeFee, protocolFee, fundFee, xp, d: getD(xp, a.amp), dx, dy, amountOut };
}

