// The user's hookedorca fee delta (pure functions) against the fee fields of
// docs/vectors/clmm-hookedorca-swap-vectors.json. Only the vector JSON (data
// produced by the user's fork) is read; no Orca code is involved.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  feeFromGrossOutput,
  grossUpOutput,
  liquidityFee,
  absorbLiquidityFee,
  splitFee,
  taxedFeeRate,
  validateSplit,
  type FeeSplitBps,
} from "../src/math/fees/hooked.js";

const CLMM = join(import.meta.dirname, "../../docs/vectors/clmm-hookedorca-swap-vectors.json");
const B = (s: string | number) => BigInt(s);
type Obj = Record<string, any>;

describe.skipIf(!existsSync(CLMM))("hookedorca fee router vs CLMM vector fee fields", () => {
  const v = existsSync(CLMM) ? (JSON.parse(readFileSync(CLMM, "utf8")) as Obj) : { swaps: [] };
  const swaps = v.swaps as Obj[];
  const bpsOf = (i: Obj): FeeSplitBps => ({
    protocol: B(i.split_bps.protocol),
    creator: B(i.split_bps.creator),
    attrition: B(i.split_bps.attrition),
    lottery: B(i.split_bps.lottery),
    keys: B(i.split_bps.keys),
  });
  const total = (o: Obj) =>
    B(o.lp_fee) + B(o.protocol_fee) + B(o.creator_fee) + B(o.attrition_fee) + B(o.lottery_fee) + B(o.keys_fee);
  // single fill: the price stayed inside the inner range, so the swap was one step
  const singleStep = (o: Obj) => Math.abs(o.next_tick_index) < 2048 && o.next_liquidity === "1500000000000";
  const counts = { split: 0, splitBounded: 0, feeSide: 0, feeToken: 0 };

  it("slider split reproduces every split field for single-fill swaps", () => {
    for (const { input: i, output: o } of swaps) {
      if (!singleStep(o)) continue;
      const s = splitFee(total(o), validateSplit(bpsOf(i)));
      expect(s.lp).toBe(B(o.lp_fee));
      expect(s.protocol).toBe(B(o.protocol_fee));
      expect(s.creator).toBe(B(o.creator_fee));
      expect(s.attrition).toBe(B(o.attrition_fee));
      expect(s.lottery).toBe(B(o.lottery_fee));
      expect(s.keys).toBe(B(o.keys_fee));
      counts.split++;
    }
    expect(counts.split).toBeGreaterThanOrEqual(24);
  });

  it("multi-fill swaps: per-fill flooring keeps every share within [floor(total*bps) - fills, floor(total*bps)]", () => {
    for (const { input: i, output: o } of swaps) {
      if (singleStep(o)) continue;
      const t = total(o);
      const agg = splitFee(t, bpsOf(i));
      const fills = 3n; // at most 3 fills: the pool has 4 initialized ticks, each swap crosses <= 2
      for (const k of ["protocol", "creator", "attrition", "lottery", "keys"] as const) {
        const got = B(o[`${k}_fee`]);
        expect(got <= agg[k]).toBe(true);
        expect(got >= agg[k] - fills).toBe(true);
      }
      counts.splitBounded++;
    }
    expect(counts.splitBounded).toBeGreaterThan(0);
  });

  it("fee on output: exact-in fee = min(ceil(gross*rate/1e6), gross); exact-out gross = ceil(net*1e6/(1e6-rate))", () => {
    for (const { input: i, output: o } of swaps) {
      if (!i.fee_on_output || !singleStep(o)) continue;
      const rate = B(i.fee_rate);
      const fee = total(o);
      const outAmt = i.a_to_b ? B(o.amount_b) : B(o.amount_a);
      if (i.amount_specified_is_input) {
        expect(feeFromGrossOutput(outAmt + fee, rate)).toBe(fee);
      } else {
        expect(outAmt).toBe(B(i.amount));
        expect(grossUpOutput(outAmt, rate) - outAmt).toBe(fee);
      }
      counts.feeSide++;
    }
    expect(counts.feeSide).toBeGreaterThanOrEqual(8);
  });

  it("fee accrues on the input token, or on the output token with fee_on_output", () => {
    for (const { input: i, output: o } of swaps) {
      const inputToken = i.a_to_b ? "A" : "B";
      const outputToken = i.a_to_b ? "B" : "A";
      expect(o.fee_token).toBe(i.fee_on_output ? outputToken : inputToken);
      counts.feeToken++;
    }
    console.log(
      `hooked fee vectors: split exact ${counts.split}, split bounded ${counts.splitBounded}, fee side ${counts.feeSide}, fee token ${counts.feeToken}`,
    );
  });
});

describe("hookedorca liquidity fees and taxed launch", () => {
  it("liquidity_fee = min(ceil(amount*bps/1e4), amount)", () => {
    expect(liquidityFee(10_000n, 30n)).toBe(30n);
    expect(liquidityFee(10_001n, 30n)).toBe(31n);
    expect(liquidityFee(1n, 1n)).toBe(1n);
    expect(liquidityFee(5n, 10_000n)).toBe(5n);
    expect(liquidityFee(0n, 50n)).toBe(0n);
  });

  it("absorb_liquidity_fee sends the LP remainder to the creator when L == 0", () => {
    const b: FeeSplitBps = { protocol: 1000n, creator: 2000n, attrition: 0n, lottery: 0n, keys: 0n };
    const withL = absorbLiquidityFee(1_000n, b, 5n);
    expect(withL).toMatchObject({ protocol: 100n, creator: 200n, lp: 700n, lpToCreator: false });
    const noL = absorbLiquidityFee(1_000n, b, 0n);
    expect(noL).toMatchObject({ protocol: 100n, creator: 900n, lp: 0n, lpToCreator: true });
  });

  it("taxed launch decays linearly and clamps", () => {
    expect(taxedFeeRate(500_000n, 3_000n, 0n, 600n)).toBe(500_000n);
    expect(taxedFeeRate(500_000n, 3_000n, 300n, 600n)).toBe(500_000n - (497_000n * 300n) / 600n);
    expect(taxedFeeRate(500_000n, 3_000n, 600n, 600n)).toBe(3_000n);
    expect(taxedFeeRate(500_000n, 3_000n, 10_000n, 600n)).toBe(3_000n);
    expect(taxedFeeRate(2_000_000n, 0n, 0n, 600n)).toBe(999_999n);
  });

  it("rejects splits over 10_000 bps", () => {
    expect(() => validateSplit({ protocol: 5000n, creator: 5000n, attrition: 1n, lottery: 0n, keys: 0n })).toThrow();
  });
});

