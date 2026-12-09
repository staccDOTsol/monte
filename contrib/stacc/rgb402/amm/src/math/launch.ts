// Virtual-reserve launch curve that graduates into the CPMM with no migration
// event (the hookedorca launchpad "afterlife" idea), per
// docs/staccpad-inventory-amm.md sections 3.1 (launchpad mode), 3.12 and 7.3:
//   - curve phase: the Raydium cp-swap CPMM math (src/math/cpmm.ts, verified
//     against the user's fork vectors) run on virtual reserves
//     (virtualQuote + quote raised, virtualBase - base sold);
//   - anti-snipe: the trade fee follows the user's hookedorca taxed-launch decay
//     start -> end over `taxDurationSec`;
//   - graduation: when the for-sale allocation is gone, the quote raised and the
//     afterlife allocation seed a CPMM pool whose liquidity is locked forever
//     (no LP asset is issued for it); trading continues on the same covenant.
// The token is issued once as an NIA held by the TEE (forSale + afterlife).
// Formulas only; no pump.fun program text is used.

import { MathError, isqrt } from "../util/bigint.js";
import {
  cpmmSwap,
  emptyCpmmState,
  swapBaseInput,
  swapBaseOutput,
  type CpmmParams,
  type CpmmState,
  type CpmmSwapResult,
} from "./cpmm.js";
import { taxedFeeRate } from "./fees/hooked.js";

export interface LaunchParams {
  virtualQuote: bigint;
  virtualBase: bigint;
  /** tokens sold along the curve */
  forSale: bigint;
  /** tokens that seed the graduated CPMM */
  afterlife: bigint;
  /** fee schedule during the curve phase (ppm, hookedorca taxed launch) */
  taxStartRate: bigint;
  taxEndRate: bigint;
  taxDurationSec: bigint;
  /** Raydium-style fee config used by the curve (with the taxed rate) and after graduation */
  cpmm: CpmmParams;
  /** true when the launched token is token0 in the graduated pool's canonical order */
  baseIsToken0: boolean;
}

export interface LaunchState {
  phase: "curve" | "amm";
  launchedAtSec: bigint;
  quoteRaised: bigint;
  baseSold: bigint;
  /** fees taken during the curve phase, by asset */
  curveFeesQuote: bigint;
  curveFeesBase: bigint;
  amm: CpmmState;
}

export function validateLaunchParams(p: LaunchParams): void {
  if (p.virtualQuote <= 0n || p.virtualBase <= 0n) throw new MathError("INVALID_PARAMS", "virtual reserves must be > 0");
  if (p.forSale <= 0n || p.forSale >= p.virtualBase) throw new MathError("INVALID_PARAMS", "forSale must be in 1..virtualBase-1");
  if (p.afterlife <= 0n) throw new MathError("INVALID_PARAMS", "afterlife must be > 0");
  if (p.taxDurationSec < 0n) throw new MathError("INVALID_PARAMS", "taxDurationSec");
}

export function initLaunchState(nowSec: bigint): LaunchState {
  return { phase: "curve", launchedAtSec: nowSec, quoteRaised: 0n, baseSold: 0n, curveFeesQuote: 0n, curveFeesBase: 0n, amm: emptyCpmmState() };
}

export function curveFeeRate(s: LaunchState, p: LaunchParams, nowSec: bigint): bigint {
  return taxedFeeRate(p.taxStartRate, p.taxEndRate, nowSec - s.launchedAtSec, p.taxDurationSec);
}

/** Price at which the curve ends (quote per base), as a rational. */
export function graduationPrice(p: LaunchParams): { num: bigint; den: bigint } {
  const k = p.virtualQuote * p.virtualBase;
  const baseLeft = p.virtualBase - p.forSale;
  // quote reserve at the end, by the invariant: k / baseLeft
  return { num: k, den: baseLeft * baseLeft };
}

export interface LaunchTrade {
  buy: boolean;
  amountIn: bigint;
  amountOut: bigint;
  fee: bigint;
  feeRate: bigint;
  graduated: boolean;
  next: LaunchState;
  raw: CpmmSwapResult;
}

function graduate(s: LaunchState, p: LaunchParams): LaunchState {
  const quote = s.quoteRaised;
  const base = p.afterlife;
  const liquidity = isqrt(quote * base);
  if (liquidity === 0n) throw new MathError("INVARIANT", "graduation with empty reserves");
  const amm: CpmmState = {
    ...emptyCpmmState(),
    vault0: p.baseIsToken0 ? base : quote,
    vault1: p.baseIsToken0 ? quote : base,
    // all liquidity is locked forever (owned by the covenant, no LP asset outstanding)
    lpSupply: liquidity,
  };
  return { ...s, phase: "amm", amm };
}

/**
 * One trade. `buy` = quote in, base out. In the curve phase only exact-in buys,
 * exact-out buys and exact-in sells are supported; a buy may not exceed the
 * remaining for-sale allocation (RLN quotes cannot partially fill), but an
 * exact-out buy of exactly the remainder graduates the pool.
 */
export function launchTrade(
  s: LaunchState,
  p: LaunchParams,
  t: { buy: boolean; exactIn: boolean; amount: bigint },
  nowSec: bigint,
): LaunchTrade {
  if (s.phase === "amm") {
    const zeroForOne = t.buy ? !p.baseIsToken0 : p.baseIsToken0;
    const r = cpmmSwap(s.amm, p.cpmm, { zeroForOne, exactIn: t.exactIn, amount: t.amount });
    return {
      buy: t.buy,
      amountIn: r.inputAmount,
      amountOut: r.outputAmount,
      fee: r.tradeFee,
      feeRate: p.cpmm.tradeFeeRate,
      graduated: false,
      next: { ...s, amm: r.next },
      raw: r,
    };
  }
  const feeRate = curveFeeRate(s, p, nowSec);
  const rates = { tradeFeeRate: feeRate, creatorFeeRate: 0n, protocolFeeRate: 0n, fundFeeRate: 0n };
  const vq = p.virtualQuote + s.quoteRaised;
  const vb = p.virtualBase - s.baseSold;
  const remaining = p.forSale - s.baseSold;
  if (t.buy) {
    // creator fee off-input (rate 0): with a zero taxed rate the on-input split would divide by zero
    const r = t.exactIn ? swapBaseInput(t.amount, vq, vb, rates, false) : swapBaseOutput(t.amount, vq, vb, rates, false);
    if (r.outputAmount <= 0n) throw new MathError("ZERO_TRADING_TOKENS");
    if (r.outputAmount > remaining) {
      throw new MathError("EXCEEDS_CURVE_SUPPLY", `only ${remaining} tokens left on the curve; buy exactly that amount (exact out) to graduate`);
    }
    const lpPart = r.inputAmount - r.tradeFee; // the curve keeps the fee outside the virtual reserve
    let next: LaunchState = {
      ...s,
      quoteRaised: s.quoteRaised + lpPart,
      baseSold: s.baseSold + r.outputAmount,
      curveFeesQuote: s.curveFeesQuote + r.tradeFee,
    };
    const graduated = next.baseSold === p.forSale;
    if (graduated) next = graduate(next, p);
    return { buy: true, amountIn: r.inputAmount, amountOut: r.outputAmount, fee: r.tradeFee, feeRate, graduated, next, raw: r };
  }
  if (!t.exactIn) throw new MathError("UNSUPPORTED", "curve-phase sells are exact-in only");
  const r = swapBaseInput(t.amount, vb, vq, rates, false);
  if (r.outputAmount <= 0n) throw new MathError("ZERO_TRADING_TOKENS");
  if (r.outputAmount > s.quoteRaised) throw new MathError("INSUFFICIENT_RESERVE", "sell exceeds quote raised");
  if (t.amount > s.baseSold) throw new MathError("INSUFFICIENT_SUPPLY", "sell exceeds tokens sold");
  const next: LaunchState = {
    ...s,
    quoteRaised: s.quoteRaised - r.outputAmount,
    baseSold: s.baseSold - (r.inputAmount - r.tradeFee),
    curveFeesBase: s.curveFeesBase + r.tradeFee,
  };
  return { buy: false, amountIn: r.inputAmount, amountOut: r.outputAmount, fee: r.tradeFee, feeRate, graduated: false, next, raw: r };
}

