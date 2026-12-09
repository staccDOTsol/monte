// Deposit-to-TEE settlement and CPMM LP share accounting (IFA treasury float).
import { describe, expect, it } from "vitest";
import { A, B, TAKER, harness, seededCpmm } from "./helpers.js";
import { LOCK_LP_AMOUNT, isCreatorFeeOnInput, reservesWithoutFee, swapBaseInput, type CpmmState } from "../src/math/cpmm.js";

describe("on-chain deposit settlement", () => {
  it("rgbinvoice -> settled deposit -> execute at the current price -> sendrgb payout", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const s0 = pool.state as CpmmState;
    const payTo = h.rln.userInvoice(B);
    const { op, claimToken } = await h.engine.openSwap({
      poolId: pool.id,
      assetIn: A,
      assetOut: B,
      amountIn: 5_000_000n,
      minAmountOut: 1n,
      payoutInvoice: payTo,
      refundInvoice: h.rln.userInvoice(A),
    });
    expect(claimToken.length).toBeGreaterThan(20);
    const inv = h.rln.calls.filter((c) => c.endpoint === "rgbinvoice").at(-1)!.body as Record<string, unknown>;
    expect(inv).toMatchObject({ asset_id: A, assignment: { type: "Fungible", value: 5_000_000 }, witness: false });
    // nothing happens until the deposit settles
    await h.engine.tick();
    expect(h.engine.getOp(op.id).status).toBe("awaiting_deposit");
    h.rln.externalPay(op.legs[0]!.invoice, 5_000_000, { settle: false });
    await h.engine.tick();
    expect(h.engine.getOp(op.id).status).toBe("awaiting_deposit");
    h.rln.settleAll();
    await h.engine.tick();
    const done = h.engine.getOp(op.id);
    expect(done.status).toBe("completed");
    const [r0, r1] = reservesWithoutFee(s0);
    const exp = swapBaseInput(5_000_000n, r0, r1, { tradeFeeRate: 2500n, creatorFeeRate: 0n, protocolFeeRate: 120000n, fundFeeRate: 40000n }, isCreatorFeeOnInput("both", true));
    expect(done.result!.amountOut).toBe(exp.outputAmount);
    const sent = h.rln.sends.find((s) => s.assetId === B && s.recipientId === h.rln.recipientIdOf(payTo))!;
    expect(BigInt(sent.amount!)).toBe(exp.outputAmount);
  });

  it("refunds instead of executing when the price moved below minAmountOut", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const quote = h.engine.quote({ poolId: pool.id, assetIn: A, assetOut: B, exactIn: true, amount: 5_000_000n, limit: 0n });
    const refundTo = h.rln.userInvoice(A);
    const { op } = await h.engine.openSwap({
      poolId: pool.id,
      assetIn: A,
      assetOut: B,
      amountIn: 5_000_000n,
      minAmountOut: quote.amountOut,
      payoutInvoice: h.rln.userInvoice(B),
      refundInvoice: refundTo,
    });
    // someone else trades first over Lightning, moving the price
    const r = await h.engine.reserve({ poolId: pool.id, assetIn: A, assetOut: B, exactIn: true, amount: 50_000_000n, limit: 1n });
    h.rln.takerAccept(r.swapstring!, TAKER);
    await h.engine.execute(r.id, TAKER);
    const v = h.engine.getPool(pool.id).version;
    h.rln.externalPay(op.legs[0]!.invoice, 5_000_000);
    await h.engine.tick();
    const o = h.engine.getOp(op.id);
    expect(o.status).toBe("refunded");
    expect(o.reason).toMatch(/SLIPPAGE/);
    expect(h.engine.getPool(pool.id).version).toBe(v);
    expect(h.rln.sends.some((s) => s.assetId === A && s.recipientId === h.rln.recipientIdOf(refundTo) && s.amount === 5_000_000)).toBe(true);
  });

  it("a settled deposit waits for in-flight Lightning quotes and blocks new ones meanwhile", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    h.rln.swapMode = "manual";
    const r = await h.engine.reserve({ poolId: pool.id, assetIn: A, assetOut: B, exactIn: true, amount: 1_000_000n, limit: 1n });
    const { op } = await h.engine.openSwap({
      poolId: pool.id, assetIn: A, assetOut: B, amountIn: 1_000_000n, minAmountOut: 1n,
      payoutInvoice: h.rln.userInvoice(B), refundInvoice: h.rln.userInvoice(A),
    });
    h.rln.externalPay(op.legs[0]!.invoice, 1_000_000);
    await h.engine.tick();
    expect(h.engine.getOp(op.id).status).toBe("awaiting_deposit");
    await expect(h.engine.reserve({ poolId: pool.id, assetIn: A, assetOut: B, exactIn: true, amount: 1_000n, limit: 1n })).rejects.toMatchObject({ code: "POOL_BUSY" });
    h.rln.takerAccept(r.swapstring!, TAKER);
    await h.engine.execute(r.id, TAKER);
    h.rln.resolveSwap(r.paymentHash!, "Succeeded");
    await h.engine.tick(); // settles r
    await h.engine.tick(); // runs the deposit op on the new state
    expect(h.engine.getReservation(r.id).status).toBe("settled");
    expect(h.engine.getOp(op.id).status).toBe("completed");
  });

  it("expired op with no deposit expires; a late deposit is still refunded", async () => {
    const h = harness({ config: { depositTtlMs: 60_000 } });
    const { pool } = await seededCpmm(h);
    const refundTo = h.rln.userInvoice(A);
    const { op } = await h.engine.openSwap({
      poolId: pool.id, assetIn: A, assetOut: B, amountIn: 1_000_000n, minAmountOut: 1n,
      payoutInvoice: h.rln.userInvoice(B), refundInvoice: refundTo,
    });
    h.clock.advance(60_001);
    await h.engine.tick();
    expect(h.engine.getOp(op.id).status).toBe("expired");
    h.rln.externalPay(op.legs[0]!.invoice, 1_000_000);
    await h.engine.tick();
    await h.engine.tick();
    expect(h.engine.getOp(op.id).status).toBe("refunded");
    expect(h.rln.sends.some((s) => s.recipientId === h.rln.recipientIdOf(refundTo))).toBe(true);
  });

  it("an ambiguous sendrgb is reconciled from RLN's transfer list, never paid twice", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const payTo = h.rln.userInvoice(B);
    const { op } = await h.engine.openSwap({
      poolId: pool.id, assetIn: A, assetOut: B, amountIn: 1_000_000n, minAmountOut: 1n,
      payoutInvoice: payTo, refundInvoice: h.rln.userInvoice(A),
    });
    h.rln.ambiguousNextSend = true;
    h.rln.externalPay(op.legs[0]!.invoice, 1_000_000);
    await h.engine.tick();
    const p = h.store.payoutsForOp(op.id)[0]!;
    expect(p.status).toBe("sending");
    // crash + restart in the ambiguous window
    const h2 = h.reopen();
    await h2.engine.tick();
    expect(h2.store.payoutsForOp(op.id)[0]!.status).toBe("sent");
    expect(h2.rln.sends.filter((s) => s.recipientId === h2.rln.recipientIdOf(payTo))).toHaveLength(1);
    expect(h2.engine.getOp(op.id).status).toBe("completed");
  });

  it("a payout to an expired invoice fails, and only the claim-token holder can redirect it", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const shortLived = h.rln.userInvoice(B, { expiresInSec: 5 * 3600 });
    const { op, claimToken } = await h.engine.openSwap({
      poolId: pool.id, assetIn: A, assetOut: B, amountIn: 1_000_000n, minAmountOut: 1n,
      payoutInvoice: shortLived, refundInvoice: h.rln.userInvoice(A),
    });
    h.rln.externalPay(op.legs[0]!.invoice, 1_000_000);
    h.clock.advance(6 * 3600_000);
    await h.engine.tick();
    const p = h.store.payoutsForOp(op.id)[0]!;
    expect(p.status).toBe("failed");
    const fresh = h.rln.userInvoice(B);
    await expect(h.engine.setPayoutDestination(op.id, p.id, "wrong", fresh)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await h.engine.setPayoutDestination(op.id, p.id, claimToken, fresh);
    await h.engine.tick();
    expect(h.store.getPayout(p.id)!.status).toBe("sent");
    expect(h.engine.getOp(op.id).status).toBe("completed");
  });

  it("rejects destinations that are for another asset or expire too soon, and on-chain BTC legs", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const base = { poolId: pool.id, assetIn: A, assetOut: B, amountIn: 1_000_000n, minAmountOut: 1n, refundInvoice: h.rln.userInvoice(A) };
    await expect(h.engine.openSwap({ ...base, payoutInvoice: h.rln.userInvoice(A) })).rejects.toMatchObject({ code: "BAD_INVOICE" });
    await expect(h.engine.openSwap({ ...base, payoutInvoice: h.rln.userInvoice(B, { expiresInSec: 60 }) })).rejects.toMatchObject({ code: "BAD_INVOICE" });
    const btcPool = await h.engine.createPool({ kind: "cpmm", assetA: "btc", assetB: A, params: {} });
    await expect(
      h.engine.openCpmmAdd({ poolId: btcPool.id, amountA: 1n, amountB: 1n, minLp: 1n, lpInvoice: h.rln.userInvoice(btcPool.shareAssetId), refundInvoiceA: "x".repeat(20), refundInvoiceB: h.rln.userInvoice(A) }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED" });
  });
});

describe("CPMM LP shares: IFA issued by the TEE, enclave ledger, batched treasury float", () => {
  it("issues the LP IFA once with the locked 100 as initial treasury balance", async () => {
    const h = harness();
    const pool = await h.engine.createPool({ kind: "cpmm", assetA: A, assetB: B, params: {} });
    const again = await h.engine.createPool({ kind: "cpmm", assetA: B, assetB: A, params: {} });
    expect(again.id).toBe(pool.id);
    expect(h.rln.calls.filter((c) => c.endpoint === "issueassetifa")).toHaveLength(1);
    const iss = h.rln.calls.find((c) => c.endpoint === "issueassetifa")!.body as Record<string, unknown>;
    expect(iss.amounts).toEqual([100]);
    expect(h.rln.balanceOf(pool.shareAssetId!)).toBe(100);
  });

  it("first deposit mints sqrt(a*b) - 100; later deposits mint pro rata with excess refunded; inflation is batched", async () => {
    const h = harness({ config: { floatBatch: 10_000_000_000n } });
    const { pool, op, lpInv } = await seededCpmm(h, 1_000_000_000n, 4_000_000_000n);
    expect(op.status).toBe("completed");
    const s1 = pool.state as CpmmState;
    expect(s1.lpSupply).toBe(2_000_000_000n);
    expect(op.result!.lpMinted).toBe(2_000_000_000n - LOCK_LP_AMOUNT);
    const lpSend = h.rln.sends.find((s) => s.recipientId === h.rln.recipientIdOf(lpInv))!;
    expect(lpSend.amount).toBe(1_999_999_900);
    expect(h.rln.inflations).toHaveLength(1);
    expect(h.rln.inflations[0]!.amount).toBe(10_000_000_000);

    // second LP deposits unbalanced amounts: shares by the binding side, excess refunded
    const lp2 = h.rln.userInvoice(pool.shareAssetId);
    const refB = h.rln.userInvoice(B);
    const { op: add2 } = await h.engine.openCpmmAdd({
      poolId: pool.id, amountA: 100_000_000n, amountB: 500_000_000n, minLp: 1n,
      lpInvoice: lp2, refundInvoiceA: h.rln.userInvoice(A), refundInvoiceB: refB,
    });
    h.rln.externalPay(add2.legs[0]!.invoice, 100_000_000);
    h.rln.externalPay(add2.legs[1]!.invoice, 500_000_000);
    await h.engine.tick();
    const r2 = h.engine.getOp(add2.id).result!;
    expect(r2.lpMinted).toBe(200_000_000n); // 100e6 * 2e9 / 1e9
    expect(r2.usedB).toBe(400_000_000n);
    expect(r2.refundB).toBe(100_000_000n);
    expect(h.rln.sends.some((s) => s.recipientId === h.rln.recipientIdOf(refB) && s.amount === 100_000_000)).toBe(true);
    // served from the float: no second inflation
    expect(h.rln.inflations).toHaveLength(1);
    const s2 = h.engine.getPool(pool.id).state as CpmmState;
    expect(s2.lpSupply).toBe(2_200_000_000n);
  });

  it("withdraw: LP returns shares to a TEE invoice, gets Floor-rounded tokens, shares retire into the float", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h, 1_000_000_000n, 4_000_000_000n);
    const floatBefore = h.rln.balanceOf(pool.shareAssetId!);
    const outA = h.rln.userInvoice(A);
    const outB = h.rln.userInvoice(B);
    const { op } = await h.engine.openCpmmRemove({
      poolId: pool.id, lpAmount: 500_000_000n, minA: 1n, minB: 1n,
      payoutInvoiceA: outA, payoutInvoiceB: outB, refundInvoice: h.rln.userInvoice(pool.shareAssetId),
    });
    expect(op.legs[0]!.assetId).toBe(pool.shareAssetId);
    h.rln.externalPay(op.legs[0]!.invoice, 500_000_000);
    await h.engine.tick();
    const o = h.engine.getOp(op.id);
    expect(o.status).toBe("completed");
    expect(o.result).toMatchObject({ lpRetired: 500_000_000n, outA: 250_000_000n, outB: 1_000_000_000n });
    const s = h.engine.getPool(pool.id).state as CpmmState;
    expect(s.lpSupply).toBe(1_500_000_000n);
    expect(h.rln.balanceOf(pool.shareAssetId!)).toBe(floatBefore + 500_000_000);
    // ledger: outstanding user LP = lpSupply - locked
    expect(s.lpSupply - LOCK_LP_AMOUNT).toBe(1_999_999_900n - 500_000_000n);
  });

  it("withdraw below the LP's minimums refunds the shares and leaves the pool untouched", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const v = h.engine.getPool(pool.id).version;
    const refund = h.rln.userInvoice(pool.shareAssetId);
    const { op } = await h.engine.openCpmmRemove({
      poolId: pool.id, lpAmount: 1_000_000n, minA: 10n ** 15n, minB: 1n,
      payoutInvoiceA: h.rln.userInvoice(A), payoutInvoiceB: h.rln.userInvoice(B), refundInvoice: refund,
    });
    h.rln.externalPay(op.legs[0]!.invoice, 1_000_000);
    await h.engine.tick();
    expect(h.engine.getOp(op.id).status).toBe("refunded");
    expect(h.engine.getPool(pool.id).version).toBe(v);
    expect(h.rln.sends.some((s) => s.recipientId === h.rln.recipientIdOf(refund) && s.amount === 1_000_000)).toBe(true);
  });

  it("a deposit with one leg missing at expiry refunds the leg that arrived", async () => {
    const h = harness({ config: { depositTtlMs: 60_000 } });
    const pool = await h.engine.createPool({ kind: "cpmm", assetA: A, assetB: B, params: {} });
    const refA = h.rln.userInvoice(A);
    const { op } = await h.engine.openCpmmAdd({
      poolId: pool.id, amountA: 1_000_000n, amountB: 1_000_000n, minLp: 1n,
      lpInvoice: h.rln.userInvoice(pool.shareAssetId), refundInvoiceA: refA, refundInvoiceB: h.rln.userInvoice(B),
    });
    h.rln.externalPay(op.legs[0]!.invoice, 1_000_000);
    await h.engine.tick();
    h.clock.advance(60_001);
    await h.engine.tick();
    expect(h.engine.getOp(op.id).status).toBe("refunded");
    expect(h.rln.sends.some((s) => s.recipientId === h.rln.recipientIdOf(refA))).toBe(true);
    expect((h.engine.getPool(pool.id).state as CpmmState).lpSupply).toBe(0n);
  });

  it("restart in the middle of LP issuance: the IFA is found by name, not issued twice", async () => {
    const h = harness();
    h.rln.dropNextResponse.add("issueassetifa");
    const pool = await h.engine.createPool({ kind: "cpmm", assetA: A, assetB: B, params: {} });
    expect(pool.status).toBe("pending_issuance");
    const h2 = h.reopen();
    await h2.engine.tick();
    expect(h2.engine.getPool(pool.id).status).toBe("active");
    expect(h2.rln.calls.filter((c) => c.endpoint === "issueassetifa")).toHaveLength(1);
  });
});

