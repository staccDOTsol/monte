// fly.eat.ag NAV coin and the virtual-reserve launch curve that graduates into the CPMM.
import { describe, expect, it } from "vitest";
import { A, harness } from "./helpers.js";
import { capFees, emptyNavState, nav, navBuy, navSell, splitTreasuryFees, type NavState } from "../src/math/nav.js";
import { initLaunchState, launchTrade, type LaunchParams, type LaunchState } from "../src/math/launch.js";
import { reservesWithoutFee } from "../src/math/cpmm.js";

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

describe("NAV coin math (fly.eat.ag formulas)", () => {
  it("reproduces the user's ponzilst primaryQuote vector: 3e8 in at NAV 1 and 25 bps -> 299,250,000", () => {
    const s: NavState = { ...emptyNavState(), reserve: 1_000_000_000n, supply: 1_000_000_000n };
    // pLST runs the same design at 25/25 bps
    const r = navBuy(s, { buyBps: 25n, sellBps: 25n }, 300_000_000n);
    expect(r.out).toBe(299_250_000n);
    expect(r.fee).toBe(750_000n);
  });

  it("NAV vector: reserve 1e9 over supply 999e6 is 1,001,001,001 per 1e9", () => {
    const s: NavState = { ...emptyNavState(), reserve: 1_000_000_000n, supply: 999_000_000n };
    const n = nav(s)!;
    expect((n.num * 1_000_000_000n) / n.den).toBe(1_001_001_001n);
  });

  it("cap policy: R in [200, 9000] bps, buy = sell = floor(R/2)", () => {
    expect(capFees(201n)).toEqual({ buyBps: 100n, sellBps: 100n });
    expect(() => capFees(199n)).toThrow();
    expect(() => capFees(9001n)).toThrow();
  });

  it("genesis mints 1:1; the burn split carries the odd unit so half of every fee retires", () => {
    const r = navBuy(emptyNavState(), { capBps: 200n }, 1_001n);
    // gross 1001, fee ceil(1001 * 100 / 1e4) = 11, burn floor(11/2) = 5, odd 1 carried
    expect(r.out).toBe(990n);
    expect(r.next).toMatchObject({ reserve: 1_001n, supply: 1_001n - 5n, totalBurned: 5n, pendingEmissions: 6n, oddRemainder: 1n });
    const s2 = splitTreasuryFees(r.next, 1n);
    expect(s2.burn).toBe(1n);
    expect(s2.next.oddRemainder).toBe(0n);
  });

  it("NAV never decreases over a random buy/sell sequence, and sells redeem at <= NAV", () => {
    const r = rng(11);
    let s = emptyNavState();
    const p = { capBps: 600n };
    let lastNav = 0n;
    let trades = 0;
    for (let i = 0; i < 2000; i++) {
      try {
        if (s.supply === 0n || r() < 0.55) s = navBuy(s, p, BigInt(1 + Math.floor(r() * 1e9))).next;
        else {
          const held = s.supply - s.pendingEmissions;
          s = navSell(s, p, BigInt(1 + Math.floor(r() * Number(held)))).next;
        }
        trades++;
      } catch {
        continue;
      }
      const n = (s.reserve * 10n ** 18n) / s.supply;
      expect(n >= lastNav).toBe(true);
      lastNav = n;
    }
    expect(trades).toBeGreaterThan(1500);
    expect(s.totalBurned).toBeGreaterThan(0n);
  });
});

describe("NAV coin covenant pool through the engine", () => {
  it("buy deposits the reserve and pays coins from the IFA float; sell deposits coins and pays reserve", async () => {
    const h = harness({ config: { floatBatch: 5_000_000_000n } });
    const pool = await h.engine.createPool({ kind: "nav", assetA: A, params: { capBps: "200", token: { ticker: "EAT", name: "eat coin", precision: 0 } } });
    expect(pool.assetB).toBe(pool.shareAssetId);
    const coinTo = h.rln.userInvoice(pool.shareAssetId);
    const { op } = await h.engine.openSwap({
      poolId: pool.id, assetIn: A, assetOut: pool.assetB!, amountIn: 1_000_000n, minAmountOut: 1n,
      payoutInvoice: coinTo, refundInvoice: h.rln.userInvoice(A),
    });
    h.rln.externalPay(op.legs[0]!.invoice, 1_000_000);
    await h.engine.tick();
    const bought = h.engine.getOp(op.id);
    expect(bought.status).toBe("completed");
    expect(bought.result!.amountOut).toBe(990_000n);
    expect(h.rln.inflations).toHaveLength(1);
    const s1 = h.engine.getPool(pool.id).state as NavState;
    expect(s1).toMatchObject({ reserve: 1_000_000n, supply: 995_000n, pendingEmissions: 5_000n, totalBurned: 5_000n });

    const outA = h.rln.userInvoice(A);
    const { op: sell } = await h.engine.openSwap({
      poolId: pool.id, assetIn: pool.assetB!, assetOut: A, amountIn: 500_000n, minAmountOut: 1n,
      payoutInvoice: outA, refundInvoice: h.rln.userInvoice(pool.shareAssetId),
    });
    h.rln.externalPay(sell.legs[0]!.invoice, 500_000);
    await h.engine.tick();
    const sold = h.engine.getOp(sell.id);
    expect(sold.status).toBe("completed");
    // fee ceil(500000 * 100 / 1e4) = 5000 coins; (500000 - 5000) * 1e6 / 995000 = 497487
    expect(sold.result!.amountOut).toBe(497_487n);
    const s2 = h.engine.getPool(pool.id).state as NavState;
    expect(s2.reserve * s1.supply >= s1.reserve * s2.supply).toBe(true);
  });
});

const PRESET: LaunchParams = {
  virtualQuote: 30_000_000_000n,
  virtualBase: 1_073_000_000n,
  forSale: 793_100_000n,
  afterlife: 206_900_000n,
  taxStartRate: 500_000n,
  taxEndRate: 10_000n,
  taxDurationSec: 600n,
  cpmm: { tradeFeeRate: 2500n, protocolFeeRate: 0n, fundFeeRate: 0n, creatorFeeRate: 0n, creatorFeeOn: "both" },
  baseIsToken0: true,
};

describe("launch curve (virtual reserves, taxed decay, graduation into a locked CPMM)", () => {
  it("anti-snipe: the curve fee decays linearly from 50% to 1% over 10 minutes", () => {
    const s = initLaunchState(1_000n);
    const early = launchTrade(s, PRESET, { buy: true, exactIn: true, amount: 1_000_000_000n }, 1_000n);
    const mid = launchTrade(s, PRESET, { buy: true, exactIn: true, amount: 1_000_000_000n }, 1_300n);
    const late = launchTrade(s, PRESET, { buy: true, exactIn: true, amount: 1_000_000_000n }, 1_600n);
    expect(early.feeRate).toBe(500_000n);
    expect(mid.feeRate).toBe(500_000n - (490_000n * 300n) / 600n);
    expect(late.feeRate).toBe(10_000n);
    expect(early.amountOut).toBeLessThan(mid.amountOut);
    expect(mid.amountOut).toBeLessThan(late.amountOut);
  });

  it("refuses buys past the for-sale allocation; an exact-out buy of the remainder graduates with price continuity", () => {
    let s: LaunchState = initLaunchState(0n);
    const now = 10_000n; // tax over
    s = launchTrade(s, PRESET, { buy: true, exactIn: true, amount: 40_000_000_000n }, now).next;
    expect(s.phase).toBe("curve");
    const remaining = PRESET.forSale - s.baseSold;
    expect(() => launchTrade(s, PRESET, { buy: true, exactIn: true, amount: 10n ** 12n }, now)).toThrow(/EXCEEDS|left on the curve/);
    // curve price just before graduation, quote per base, scaled 1e18
    const vq = PRESET.virtualQuote + s.quoteRaised;
    const vb = PRESET.virtualBase - s.baseSold;
    const fin = launchTrade(s, PRESET, { buy: true, exactIn: false, amount: remaining }, now);
    expect(fin.graduated).toBe(true);
    expect(fin.next.phase).toBe("amm");
    const endCurveVq = PRESET.virtualQuote + fin.next.quoteRaised;
    const endCurveVb = PRESET.virtualBase - PRESET.forSale;
    const curvePx = (endCurveVq * 10n ** 18n) / endCurveVb;
    const [base, quote] = reservesWithoutFee(fin.next.amm);
    expect(base).toBe(PRESET.afterlife);
    const ammPx = (quote * 10n ** 18n) / base;
    // the pump preset is constructed so the afterlife pool opens at the curve's end price (within 0.1%)
    const diff = curvePx > ammPx ? curvePx - ammPx : ammPx - curvePx;
    expect(diff * 1000n < curvePx).toBe(true);
    expect(vq * vb > 0n).toBe(true);
    // after graduation the same covenant keeps trading on the CPMM
    const after = launchTrade(fin.next, PRESET, { buy: true, exactIn: true, amount: 1_000_000_000n }, now);
    expect(after.feeRate).toBe(2500n);
    expect(after.amountOut).toBeGreaterThan(0n);
  });

  it("curve-phase sells return quote from what was raised and never more", () => {
    let s = initLaunchState(0n);
    const b = launchTrade(s, PRESET, { buy: true, exactIn: true, amount: 5_000_000_000n }, 10_000n);
    s = b.next;
    const sell = launchTrade(s, PRESET, { buy: false, exactIn: true, amount: b.amountOut }, 10_000n);
    expect(sell.amountOut).toBeLessThan(b.amountIn);
    expect(sell.next.quoteRaised).toBeGreaterThanOrEqual(0n);
  });

  it("engine: the launch token is one NIA issuance held by the TEE; buys pay out of holdings without inflation", async () => {
    const h = harness();
    const pool = await h.engine.createPool({
      kind: "launch",
      assetA: A,
      params: {
        virtualQuote: "30000000000", virtualBase: "1073000000", forSale: "793100000", afterlife: "206900000",
        taxStartRate: "0", taxEndRate: "0", taxDurationSec: "0",
        token: { ticker: "PUMP", name: "pump on rgb", precision: 0 },
      },
    });
    const nia = h.rln.calls.find((c) => c.endpoint === "issueassetnia")!.body as Record<string, unknown>;
    expect(nia.amounts).toEqual([1_000_000_000]);
    const to = h.rln.userInvoice(pool.assetB);
    const { op } = await h.engine.openSwap({
      poolId: pool.id, assetIn: A, assetOut: pool.assetB!, amountIn: 1_000_000_000n, minAmountOut: 1n,
      payoutInvoice: to, refundInvoice: h.rln.userInvoice(A),
    });
    h.rln.externalPay(op.legs[0]!.invoice, 1_000_000_000);
    await h.engine.tick();
    expect(h.engine.getOp(op.id).status).toBe("completed");
    expect(h.rln.inflations).toHaveLength(0);
    expect(h.rln.balanceOf(pool.assetB!)).toBe(1_000_000_000 - Number(h.engine.getOp(op.id).result!.amountOut));
  });
});

