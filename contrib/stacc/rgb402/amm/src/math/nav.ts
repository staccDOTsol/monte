// fly.eat.ag reserve-backed coin (the user's own mechanism), ported from the
// formulas in /Users/stacc/solana-liquidity-engine at HEAD:
//   client/src/launch.ts capFees ........ R in [200, 9000] bps; buyBps = sellBps = floor(R/2)
//                                          (the Token-2022 transfer fee is dropped: RGB
//                                          peer-to-peer transfers cannot be taxed)
//   client/src/lst-swap.ts quoteMint .... gross = supply == 0 || reserve == 0 ? in : floor(in*supply/reserve)
//                                          fee = ceil(gross*buyBps/1e4), user gets gross - fee,
//                                          fee coins minted to the treasury
//   client/src/lst-swap.ts quoteRedeem .. fee = ceil(tokens*sellBps/1e4); burnt = tokens - fee;
//                                          out = burnt*reserve < supply ? 0 : floor(burnt*reserve/supply)
//   program/src/state.rs LstTreasury::split
//                                          burn = floor((fees + odd)/2), odd carries one unit,
//                                          pending += fees - burn
// Net effect, enforced on every trade: NAV = reserve / supply never decreases.
// In the enclave the fee split runs at every trade (the TEE is the only
// harvester); "burn" retires coins into the TEE treasury float, outside supply.

import { MathError } from "../util/bigint.js";

export const MIN_CAP_BPS = 200n;
export const MAX_CAP_BPS = 9000n;
const BPS = 10_000n;

/**
 * Either the fly.eat.ag cap policy (`capBps`, buy = sell = floor(R/2)) or
 * explicit fees (`buyBps`/`sellBps`, e.g. the pLST design at 25/25).
 */
export interface NavParams {
  capBps?: bigint;
  buyBps?: bigint;
  sellBps?: bigint;
}

export interface NavState {
  /** reserve asset backing the coin (sats/msat or a stable RGB asset) */
  reserve: bigint;
  /** coins outstanding, including the treasury's pending half */
  supply: bigint;
  /** treasury-owned coins (the un-burned half of fees), part of supply */
  pendingEmissions: bigint;
  totalBurned: bigint;
  oddRemainder: bigint;
}

export function capFees(capBps: bigint): { buyBps: bigint; sellBps: bigint } {
  if (capBps < MIN_CAP_BPS || capBps > MAX_CAP_BPS) throw new MathError("INVALID_PARAMS", "risk cap must be between 2% and 90%");
  return { buyBps: capBps / 2n, sellBps: capBps / 2n };
}

export function navFees(p: NavParams): { buyBps: bigint; sellBps: bigint } {
  if (p.capBps !== undefined) {
    if (p.buyBps !== undefined || p.sellBps !== undefined) throw new MathError("INVALID_PARAMS", "give capBps or buyBps/sellBps, not both");
    return capFees(p.capBps);
  }
  const buyBps = p.buyBps ?? -1n;
  const sellBps = p.sellBps ?? -1n;
  if (buyBps < 0n || buyBps >= BPS || sellBps < 0n || sellBps >= BPS) throw new MathError("INVALID_PARAMS", "buyBps/sellBps must be 0..9999");
  return { buyBps, sellBps };
}

export function emptyNavState(): NavState {
  return { reserve: 0n, supply: 0n, pendingEmissions: 0n, totalBurned: 0n, oddRemainder: 0n };
}

function feeCeil(amount: bigint, bps: bigint): bigint {
  return (amount * bps + BPS - 1n) / BPS;
}

/** LstTreasury::split */
export function splitTreasuryFees(s: NavState, fees: bigint): { burn: bigint; next: NavState } {
  const combined = fees + s.oddRemainder;
  const burn = combined / 2n;
  return {
    burn,
    next: {
      ...s,
      oddRemainder: combined % 2n,
      totalBurned: s.totalBurned + burn,
      pendingEmissions: s.pendingEmissions + (fees - burn),
      supply: s.supply - burn,
    },
  };
}

/** NAV as a rational (reserve per coin); null before genesis. */
export function nav(s: NavState): { num: bigint; den: bigint } | null {
  return s.supply === 0n ? null : { num: s.reserve, den: s.supply };
}

function assertNavMonotone(before: NavState, after: NavState): void {
  if (before.supply === 0n || after.supply === 0n) return;
  // after.reserve / after.supply >= before.reserve / before.supply
  if (after.reserve * before.supply < before.reserve * after.supply) throw new MathError("NAV_DECREASED");
}

export interface NavTrade {
  /** coins to the user (buy) or reserve to the user (sell) */
  out: bigint;
  /** fee in coins */
  fee: bigint;
  burned: bigint;
  next: NavState;
}

export function navBuy(s: NavState, p: NavParams, reserveIn: bigint): NavTrade {
  if (reserveIn <= 0n) throw new MathError("ZERO_TRADING_TOKENS");
  const { buyBps } = navFees(p);
  const gross = s.reserve === 0n || s.supply === 0n ? reserveIn : (reserveIn * s.supply) / s.reserve;
  const fee = feeCeil(gross, buyBps);
  const out = gross - fee;
  if (out <= 0n) throw new MathError("ZERO_TRADING_TOKENS", "buy too small");
  const minted: NavState = { ...s, reserve: s.reserve + reserveIn, supply: s.supply + gross };
  const { burn, next } = splitTreasuryFees(minted, fee);
  assertNavMonotone(s, next);
  return { out, fee, burned: burn, next };
}

export function navSell(s: NavState, p: NavParams, tokensIn: bigint): NavTrade {
  if (tokensIn <= 0n) throw new MathError("ZERO_TRADING_TOKENS");
  const userHeld = s.supply - s.pendingEmissions;
  if (tokensIn > userHeld) throw new MathError("INSUFFICIENT_SUPPLY", "redeem exceeds circulating coins");
  const { sellBps } = navFees(p);
  const fee = feeCeil(tokensIn, sellBps);
  const burnt = tokensIn - fee;
  const numerator = burnt * s.reserve;
  const out = s.supply === 0n || numerator < s.supply ? 0n : numerator / s.supply;
  if (out <= 0n) throw new MathError("ZERO_TRADING_TOKENS", "redeem too small");
  // the user's coins net of fee leave supply; the fee coins go to the treasury and are split
  const redeemed: NavState = { ...s, reserve: s.reserve - out, supply: s.supply - burnt };
  const { burn, next } = splitTreasuryFees(redeemed, fee);
  assertNavMonotone(s, next);
  return { out, fee, burned: burn, next };
}

