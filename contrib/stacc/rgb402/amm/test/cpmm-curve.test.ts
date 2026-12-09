// CPMM properties beyond the vectors, the fork's rebalance guard, and the
// bonding-curve plug-in interface (exercised with a test-only fixture curve:
// the user's own curves plug in the same way; none ships in src/).
import { describe, expect, it } from "vitest";
import {
  LOCK_LP_AMOUNT,
  cpmmDeposit,
  cpmmSwap,
  cpmmWithdraw,
  emptyCpmmState,
  reservesWithoutFee,
  validateCpmmParams,
  type CpmmParams,
} from "../src/math/cpmm.js";
import { MathError } from "../src/util/bigint.js";
import { CurveRegistry, checkedBuy, checkedSell, floorPrice, type BondingCurve, type CurveState } from "../src/math/curve/types.js";
import { A, harness } from "./helpers.js";

const P: CpmmParams = { tradeFeeRate: 2500n, protocolFeeRate: 120_000n, fundFeeRate: 40_000n, creatorFeeRate: 0n, creatorFeeOn: "both" };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("CPMM state machine properties", () => {
  it("k never decreases, fee accruals stay outside reserves, LP value never falls across random swaps", () => {
    const r = rng(3);
    let s = cpmmDeposit(emptyCpmmState(), 10n ** 12n, 5n * 10n ** 11n).next;
    let lastValuePerLp = 0n;
    for (let i = 0; i < 3000; i++) {
      const zeroForOne = r() < 0.5;
      const exactIn = r() < 0.5;
      const amount = BigInt(1 + Math.floor(r() * 1e10));
      let res;
      try {
        res = cpmmSwap(s, P, { zeroForOne, exactIn, amount });
      } catch (e) {
        expect(e).toBeInstanceOf(MathError);
        continue;
      }
      const [b0, b1] = reservesWithoutFee(s);
      const [a0, a1] = reservesWithoutFee(res.next);
      expect(a0 * a1 >= b0 * b1).toBe(true);
      s = res.next;
      const v = (a0 * a1 * 10n ** 18n) / (s.lpSupply * s.lpSupply);
      expect(v >= lastValuePerLp).toBe(true);
      lastValuePerLp = v;
    }
    expect(s.protocolFees0 + s.protocolFees1).toBeGreaterThan(0n);
  });

  it("deposit then withdraw of the same shares never returns more than deposited", () => {
    const r = rng(9);
    let s = cpmmDeposit(emptyCpmmState(), 7_777_777n, 3_333_333n).next;
    for (let i = 0; i < 500; i++) {
      const a = BigInt(1 + Math.floor(r() * 1e7));
      const b = BigInt(1 + Math.floor(r() * 1e7));
      let d;
      try {
        d = cpmmDeposit(s, a, b);
      } catch {
        continue;
      }
      const w = cpmmWithdraw(d.next, d.lpToUser);
      expect(w.out0 <= d.used0 && w.out1 <= d.used1).toBe(true);
      s = d.next;
    }
  });

  it("the 100 locked LP can never be withdrawn", () => {
    const d = cpmmDeposit(emptyCpmmState(), 1_000_000n, 1_000_000n);
    expect(d.lpToUser).toBe(1_000_000n - LOCK_LP_AMOUNT);
    expect(() => cpmmWithdraw(d.next, d.lpToUser + 1n)).toThrow(/locked/);
    expect(cpmmWithdraw(d.next, d.lpToUser).next.lpSupply).toBe(LOCK_LP_AMOUNT);
  });

  it("rebalance swap: discounted fee only when it strictly reduces rate-weighted imbalance", () => {
    const s = cpmmDeposit(emptyCpmmState(), 1_000_000_000_000n, 1_200_000_000_000n).next;
    const guard = { rebalanceFeeDivisor: 10n, rate0: 1_000_000_000n, rate1: 1_000_000_000n, decimals0: 9, decimals1: 9 };
    // token0 is short: selling token0 into the pool... adds more token0 -> moves toward balance
    const ok = cpmmSwap(s, P, { zeroForOne: true, exactIn: true, amount: 50_000_000_000n }, guard);
    expect(ok.tradeFee).toBe(12_500_000n); // 250 ppm instead of 2500
    expect(() => cpmmSwap(s, P, { zeroForOne: false, exactIn: true, amount: 50_000_000_000n }, guard)).toThrow(/NOT_REBALANCING|imbalance/);
    // overshoot is rejected too
    expect(() => cpmmSwap(s, P, { zeroForOne: true, exactIn: true, amount: 900_000_000_000n }, guard)).toThrow();
  });

  it("rejects fee configs the program could not trade", () => {
    expect(() => validateCpmmParams({ ...P, tradeFeeRate: 0n })).toThrow();
    expect(() => validateCpmmParams({ ...P, tradeFeeRate: 1_000_000n })).toThrow();
    expect(() => validateCpmmParams({ ...P, protocolFeeRate: 900_000n, fundFeeRate: 200_000n })).toThrow();
    validateCpmmParams(P);
  });
});

// ---- bonding curve plug-in interface --------------------------------------------

/** TEST FIXTURE ONLY: fixed-price issuance at `price` with a floor ratchet. Not one of the user's curves. */
const fixedPrice: BondingCurve<{ price: bigint }, Record<string, never>> = {
  id: "test-fixed-price",
  invariants: { floorNonDecreasing: true },
  parseParams: (raw) => ({ price: BigInt(String((raw as { price?: unknown }).price ?? "1")) }),
  init: () => ({ reserve: 0n, supply: 0n, feesOut: 0n, curve: {} }),
  buyExactIn: (s, p, reserveIn) => {
    const tokens = reserveIn / p.price;
    const used = tokens * p.price;
    const fee = reserveIn - used;
    return { reserveDelta: used, tokenDelta: tokens, fee, next: { ...s, reserve: s.reserve + used, supply: s.supply + tokens, feesOut: s.feesOut + fee } };
  },
  sellExactIn: (s, p, tokensIn) => {
    const out = tokensIn * p.price;
    return { reserveDelta: out, tokenDelta: tokensIn, fee: 0n, next: { ...s, reserve: s.reserve - out, supply: s.supply - tokensIn } };
  },
  spotPrice: (_s, p) => ({ num: p.price, den: 1n }),
};

/** TEST FIXTURE ONLY: a broken plug-in that mints more than it books. */
const cheating: BondingCurve<Record<string, never>, Record<string, never>> = {
  ...(fixedPrice as unknown as BondingCurve<Record<string, never>, Record<string, never>>),
  id: "test-cheating",
  parseParams: () => ({}),
  buyExactIn: (s, _p, reserveIn) => ({
    reserveDelta: reserveIn,
    tokenDelta: reserveIn,
    fee: 0n,
    next: { ...s, reserve: s.reserve + reserveIn, supply: s.supply + reserveIn + 1n },
  }),
};

describe("bonding-curve plug-in interface", () => {
  it("the engine re-checks conservation and declared invariants of every plug-in trade", () => {
    const p = fixedPrice.parseParams({ price: "10" });
    let s: CurveState<Record<string, never>> = fixedPrice.init(p);
    const b = checkedBuy(fixedPrice, s, p, 105n);
    expect(b).toMatchObject({ tokenDelta: 10n, reserveDelta: 100n, fee: 5n });
    s = b.next;
    expect(floorPrice(s)).toEqual({ num: 100n, den: 10n });
    const sl = checkedSell(fixedPrice, s, p, 4n);
    expect(sl.reserveDelta).toBe(40n);
    expect(() => checkedBuy(cheating, cheating.init({}), {}, 10n)).toThrow(/supply mismatch/);
  });

  it("a registered curve becomes a pool kind: buy mints the curve token from the IFA float", async () => {
    const curves = new CurveRegistry();
    curves.register(fixedPrice);
    const h = harness();
    // re-create the engine with the registry
    const { PoolEngine } = await import("../src/engine/engine.js");
    const eng = new PoolEngine({ scope: h.store.scope, store: h.store, rln: h.rln, clock: h.clock, curves, config: { checkChannels: false } });
    const pool = await eng.createPool({ kind: "curve", assetA: A, params: { curveId: "test-fixed-price", curve: { price: "10" }, token: { ticker: "FIX", name: "fixture", precision: 0 } } });
    const to = h.rln.userInvoice(pool.assetB);
    const { op } = await eng.openSwap({ poolId: pool.id, assetIn: A, assetOut: pool.assetB!, amountIn: 1_005n, minAmountOut: 1n, payoutInvoice: to, refundInvoice: h.rln.userInvoice(A) });
    h.rln.externalPay(op.legs[0]!.invoice, 1_005);
    await eng.tick();
    expect(eng.getOp(op.id).result!.amountOut).toBe(100n);
    expect(h.rln.sends.find((s) => s.recipientId === h.rln.recipientIdOf(to))!.amount).toBe(100);
  });
});

