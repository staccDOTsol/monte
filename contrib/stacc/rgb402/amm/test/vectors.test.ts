// Replays the Rust-generated vectors in docs/vectors (produced by another agent
// from the user's forks, see docs/vectors/regen.sh) against this engine.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ConstantProductCurve,
  LOCK_LP_AMOUNT,
  rebalanceFeeRate,
  swapBaseInput,
  swapBaseOutput,
} from "../src/math/cpmm.js";
import { isqrt } from "../src/util/bigint.js";
import { intraSwap, getD } from "../src/math/stable.js";

const DIR = join(import.meta.dirname, "../../docs/vectors");
const CPMM = join(DIR, "cpmm-cpswap-swap-vectors.json");
const CLMM = join(DIR, "clmm-hookedorca-swap-vectors.json");
const B = (s: string | number) => BigInt(s);

type Obj = Record<string, any>;

describe.skipIf(!existsSync(CPMM))("CPMM vs Raydium cp-swap fork vectors (docs/vectors)", () => {
  const v = existsSync(CPMM) ? (JSON.parse(readFileSync(CPMM, "utf8")) as Obj) : {};
  const counts = { swaps: 0, lp: 0, rebalance: 0, stable: 0 };

  it("swap_base_input / swap_base_output: every field matches", () => {
    let n = 0;
    for (const { input: i, output: o } of v.swaps as Obj[]) {
      const rates = {
        tradeFeeRate: B(i.trade_fee_rate),
        creatorFeeRate: B(i.creator_fee_rate),
        protocolFeeRate: B(i.protocol_fee_rate),
        fundFeeRate: B(i.fund_fee_rate),
      };
      const fn = i.mode === "swap_base_input" ? swapBaseInput : swapBaseOutput;
      const amt = i.mode === "swap_base_input" ? B(i.amount_in) : B(i.amount_out);
      if (!o.ok) {
        expect(() => fn(amt, B(i.input_vault_amount), B(i.output_vault_amount), rates, i.is_creator_fee_on_input)).toThrow();
        counts.swaps++;
        continue;
      }
      const r = fn(amt, B(i.input_vault_amount), B(i.output_vault_amount), rates, i.is_creator_fee_on_input);
      expect(r.inputAmount).toBe(B(o.input_amount));
      expect(r.outputAmount).toBe(B(o.output_amount));
      expect(r.tradeFee).toBe(B(o.trade_fee));
      expect(r.protocolFee).toBe(B(o.protocol_fee));
      expect(r.fundFee).toBe(B(o.fund_fee));
      expect(r.creatorFee).toBe(B(o.creator_fee));
      expect(r.newInputVaultAmount).toBe(B(o.new_input_vault_amount));
      expect(r.newOutputVaultAmount).toBe(B(o.new_output_vault_amount));
      n++;
      counts.swaps++;
    }
    expect(n).toBe((v.swaps as Obj[]).length);
  });

  it("initial LP (isqrt, 100 locked) and lp_tokens_to_trading_tokens (ceiling deposit / floor withdraw)", () => {
    for (const x of v.lp as Obj[]) {
      if (x.kind === "initial_lp") {
        const liq = isqrt(B(x.vault_0) * B(x.vault_1));
        expect(liq).toBe(B(x.liquidity));
        expect(B(x.lock_lp_amount)).toBe(LOCK_LP_AMOUNT);
        expect(liq - LOCK_LP_AMOUNT).toBe(B(x.user_lp));
      } else {
        const r = ConstantProductCurve.lpTokensToTradingTokens(
          B(x.lp_amount),
          B(x.lp_supply),
          B(x.vault_0),
          B(x.vault_1),
          x.round === "ceiling_deposit" ? "ceiling" : "floor",
        );
        expect(r.token0Amount).toBe(B(x.token_0_amount));
        expect(r.token1Amount).toBe(B(x.token_1_amount));
      }
      counts.lp++;
    }
  });

  it("rebalance_swap_base_input: fee = max(trade / divisor, 1) ppm, then swap_base_input", () => {
    for (const { input: i, output: o } of v.rebalance_swaps as Obj[]) {
      const fee = rebalanceFeeRate(B(i.trade_fee_rate), B(i.rebalance_fee_divisor));
      expect(fee).toBe(B(i.effective_fee_rate));
      const r = swapBaseInput(
        B(i.amount_in),
        B(i.input_vault_amount),
        B(i.output_vault_amount),
        { tradeFeeRate: fee, creatorFeeRate: 0n, protocolFeeRate: B(i.protocol_fee_rate), fundFeeRate: B(i.fund_fee_rate) },
        true,
      );
      expect(r.inputAmount).toBe(B(o.input_amount));
      expect(r.outputAmount).toBe(B(o.output_amount));
      expect(r.tradeFee).toBe(B(o.trade_fee));
      expect(r.protocolFee).toBe(B(o.protocol_fee));
      expect(r.fundFee).toBe(B(o.fund_fee));
      expect(r.creatorFee).toBe(B(o.creator_fee));
      expect(r.newInputVaultAmount).toBe(B(o.new_input_vault_amount));
      expect(r.newOutputVaultAmount).toBe(B(o.new_output_vault_amount));
      counts.rebalance++;
    }
  });

  it("StableSwap intra swaps (curve/stable.rs + intra_swap.rs): xp, D, dx, dy, out, fee", () => {
    for (const { input: i, output: o } of v.stable_intra_swaps as Obj[]) {
      const r = intraSwap({
        reserves: (i.reserves as string[]).map(B),
        rates: (i.rates_1e9 as string[]).map(B),
        i: i.i,
        j: i.j,
        amountIn: B(i.amount_in),
        amp: B(i.amp),
        tradeFeeRate: B(i.trade_fee_rate),
        rebalanceFeeDivisor: B(i.rebalance_fee_divisor),
        protocolFeeRate: 0n,
        fundFeeRate: 0n,
      });
      expect(r.effectiveFeeRate).toBe(B(o.effective_fee_rate));
      expect(r.tradeFee).toBe(B(o.trade_fee));
      expect(r.xp).toEqual((o.xp as string[]).map(B));
      expect(getD(r.xp, B(i.amp))).toBe(B(o.D));
      expect(r.dx).toBe(B(o.dx_normalised));
      expect(r.dy).toBe(B(o.dy_normalised));
      expect(r.amountOut).toBe(B(o.amount_out));
      counts.stable++;
    }
  });

  it("every CPMM vector was replayed", () => {
    expect(counts).toEqual({
      swaps: (v.swaps as Obj[]).length,
      lp: (v.lp as Obj[]).length,
      rebalance: (v.rebalance_swaps as Obj[]).length,
      stable: (v.stable_intra_swaps as Obj[]).length,
    });
    console.log(`CPMM vectors passed: swaps ${counts.swaps}, lp ${counts.lp}, rebalance ${counts.rebalance}, stable ${counts.stable}`);
  });
});

