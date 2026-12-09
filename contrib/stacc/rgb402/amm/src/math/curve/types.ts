// Bonding-curve plug-in interface. The user's own curves (NGU floor =
// reserve / minted supply, ladders, ratchets) implement `BondingCurve` and are
// registered with the engine; nothing here ships a curve of its own. The
// engine never trusts a plug-in's arithmetic: `checkedBuy` / `checkedSell`
// re-verify conservation of reserve and supply and any invariant the curve
// declares (e.g. a ratchet's non-decreasing floor) before state is committed.
//
// Conventions: a curve pool pairs a reserve asset with a curve token that the
// TEE mints (IFA inflate) on buy and retires on sell. All values are bigint
// base units; curve-specific state must be JSON-safe after bigint->string.

import { MathError } from "../../util/bigint.js";

export interface Rational {
  num: bigint;
  den: bigint;
}

export interface CurveCore {
  /** reserve asset held by the pool (backs the floor) */
  reserve: bigint;
  /** curve tokens minted and outstanding */
  supply: bigint;
  /** reserve-asset fees taken out of the pool (protocol/creator), cumulative */
  feesOut: bigint;
}

export interface CurveState<S = Record<string, unknown>> extends CurveCore {
  curve: S;
}

export interface CurveTrade<S> {
  /** reserve paid in (buy) or paid out (sell), excluding `fee` */
  reserveDelta: bigint;
  /** tokens minted (buy) or burned (sell) */
  tokenDelta: bigint;
  /** reserve-asset fee leaving the pool (not added to reserve) */
  fee: bigint;
  next: CurveState<S>;
}

export interface BondingCurve<P = Record<string, unknown>, S = Record<string, unknown>> {
  /** stable identifier, part of the pool key, e.g. "ngu-floor-v1" */
  readonly id: string;
  /** declared invariants the engine enforces on every trade */
  readonly invariants: {
    /** floor (reserve / supply) may never decrease, e.g. NGU ratchets */
    floorNonDecreasing?: boolean;
  };
  /** validate + normalise params from the ruleset (JSON input, amounts as decimal strings) */
  parseParams(raw: unknown): P;
  init(params: P): CurveState<S>;
  /** pay `reserveIn` (gross, fee included), receive minted tokens */
  buyExactIn(state: CurveState<S>, params: P, reserveIn: bigint): CurveTrade<S>;
  /** return `tokensIn` for burning, receive reserve (net of fee) */
  sellExactIn(state: CurveState<S>, params: P, tokensIn: bigint): CurveTrade<S>;
  /** marginal price in reserve units per token */
  spotPrice(state: CurveState<S>, params: P): Rational;
}

/** NGU floor = reserve / minted supply */
export function floorPrice(s: CurveCore): Rational | null {
  if (s.supply === 0n) return null;
  return { num: s.reserve, den: s.supply };
}

function floorGte(a: Rational, b: Rational): boolean {
  return a.num * b.den >= b.num * a.den;
}

export function checkedBuy<P, S>(c: BondingCurve<P, S>, s: CurveState<S>, p: P, reserveIn: bigint): CurveTrade<S> {
  if (reserveIn <= 0n) throw new MathError("ZERO_TRADING_TOKENS");
  const t = c.buyExactIn(s, p, reserveIn);
  if (t.fee < 0n || t.reserveDelta < 0n || t.tokenDelta <= 0n) throw new MathError("CURVE_INVARIANT", "non-positive buy");
  if (t.reserveDelta + t.fee !== reserveIn) throw new MathError("CURVE_INVARIANT", "buy does not conserve reserve input");
  if (t.next.reserve !== s.reserve + t.reserveDelta) throw new MathError("CURVE_INVARIANT", "reserve mismatch");
  if (t.next.supply !== s.supply + t.tokenDelta) throw new MathError("CURVE_INVARIANT", "supply mismatch");
  if (t.next.feesOut !== s.feesOut + t.fee) throw new MathError("CURVE_INVARIANT", "fee accounting mismatch");
  checkFloor(c, s, t.next);
  return t;
}

export function checkedSell<P, S>(c: BondingCurve<P, S>, s: CurveState<S>, p: P, tokensIn: bigint): CurveTrade<S> {
  if (tokensIn <= 0n) throw new MathError("ZERO_TRADING_TOKENS");
  if (tokensIn > s.supply) throw new MathError("CURVE_INVARIANT", "sell exceeds supply");
  const t = c.sellExactIn(s, p, tokensIn);
  if (t.fee < 0n || t.reserveDelta <= 0n || t.tokenDelta !== tokensIn) throw new MathError("CURVE_INVARIANT", "bad sell");
  if (t.next.reserve !== s.reserve - t.reserveDelta - t.fee) throw new MathError("CURVE_INVARIANT", "reserve mismatch");
  if (t.next.reserve < 0n) throw new MathError("CURVE_INVARIANT", "reserve underflow");
  if (t.next.supply !== s.supply - tokensIn) throw new MathError("CURVE_INVARIANT", "supply mismatch");
  if (t.next.feesOut !== s.feesOut + t.fee) throw new MathError("CURVE_INVARIANT", "fee accounting mismatch");
  checkFloor(c, s, t.next);
  return t;
}

function checkFloor<P, S>(c: BondingCurve<P, S>, before: CurveCore, after: CurveCore): void {
  if (!c.invariants.floorNonDecreasing) return;
  const f0 = floorPrice(before);
  const f1 = floorPrice(after);
  if (f0 && f1 && !floorGte(f1, f0)) throw new MathError("CURVE_INVARIANT", "floor decreased");
  if (f0 && !f1 && after.reserve !== 0n) throw new MathError("CURVE_INVARIANT", "reserve left with zero supply");
}

export class CurveRegistry {
  private curves = new Map<string, BondingCurve<any, any>>();
  register(c: BondingCurve<any, any>): void {
    if (this.curves.has(c.id)) throw new Error(`curve ${c.id} already registered`);
    this.curves.set(c.id, c);
  }
  get(id: string): BondingCurve<any, any> {
    const c = this.curves.get(id);
    if (!c) throw new MathError("UNKNOWN_CURVE", `curve ${id} is not registered`);
    return c;
  }
  ids(): string[] {
    return [...this.curves.keys()].sort();
  }
}

