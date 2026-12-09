// Lightning (RLN maker/taker) settlement: reservations, chained pricing,
// expiry races, failure rollback, ambiguity, restart recovery.
import { describe, expect, it } from "vitest";
import { A, B, TAKER, harness, seededCpmm } from "./helpers.js";
import { reservesWithoutFee, type CpmmState } from "../src/math/cpmm.js";
import type { TradeRequest } from "../src/pools/types.js";

function buyB(poolId: string, amountIn: bigint): TradeRequest {
  return { poolId, assetIn: A, assetOut: B, exactIn: true, amount: amountIn, limit: 1n };
}

describe("lightning settlement", () => {
  it("makerinit maps the user's trade to from=assetIn (taker pays), to=assetOut (maker pays), and commits on Succeeded", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const before = pool.state as CpmmState;
    const r = await h.engine.reserve(buyB(pool.id, 10_000_000n));
    expect(r.status).toBe("reserved");
    const mi = h.rln.calls.find((c) => c.endpoint === "makerinit")!.body as Record<string, unknown>;
    expect(mi).toMatchObject({ from_asset: A, qty_from: 10_000_000, to_asset: B, qty_to: Number(r.quote.amountOut) });
    // the pool is reserved, not committed
    expect(h.engine.getPool(pool.id).state).toEqual(before);
    h.rln.takerAccept(r.swapstring!, TAKER);
    const done = await h.engine.execute(r.id, TAKER);
    expect(done.status).toBe("settled");
    const after = h.engine.getPool(pool.id).state as CpmmState;
    expect(after.vault0 - before.vault0).toBe(r.quote.amountIn);
    expect(before.vault1 - after.vault1).toBe(r.quote.amountOut);
    expect(h.events.map((e) => e.type)).toContain("swap.settled");
  });

  it("chains quotes: the second reservation is priced on top of the first (no free price impact)", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const solo = h.engine.quote(buyB(pool.id, 50_000_000n));
    const r1 = await h.engine.reserve(buyB(pool.id, 50_000_000n));
    const r2 = await h.engine.reserve(buyB(pool.id, 50_000_000n));
    expect(r1.quote.amountOut).toBe(solo.amountOut);
    expect(r2.quote.amountOut).toBeLessThan(r1.quote.amountOut);
    expect(r2.quote.basisPending).toBe(1);
    // only the head may execute
    h.rln.takerAccept(r2.swapstring!, TAKER);
    await expect(h.engine.execute(r2.id, TAKER)).rejects.toMatchObject({ code: "NOT_HEAD" });
    h.rln.takerAccept(r1.swapstring!, TAKER);
    expect((await h.engine.execute(r1.id, TAKER)).status).toBe("settled");
    expect((await h.engine.execute(r2.id, TAKER)).status).toBe("settled");
    const s = h.engine.getPool(pool.id).state as CpmmState;
    const [, rB] = reservesWithoutFee(s);
    expect(rB).toBe(2_000_000_000n - r1.quote.amountOut - r2.quote.amountOut);
  });

  it("expiry of the head releases it and invalidates every quote priced on top of it", async () => {
    const h = harness({ config: { reservationTtlMs: 30_000 } });
    const { pool } = await seededCpmm(h);
    const v0 = h.engine.getPool(pool.id).version;
    const r1 = await h.engine.reserve(buyB(pool.id, 10_000_000n));
    h.clock.advance(10_000);
    const r2 = await h.engine.reserve(buyB(pool.id, 10_000_000n));
    h.clock.advance(20_001); // r1 expired, r2 not yet
    await h.engine.tick();
    expect(h.engine.getReservation(r1.id).status).toBe("released");
    expect(h.engine.getReservation(r2.id).status).toBe("invalidated");
    expect(h.engine.pendingFor(pool.id)).toHaveLength(0);
    expect(h.engine.getPool(pool.id).version).toBe(v0);
    // the taker cannot resurrect either
    await expect(h.engine.execute(r2.id, TAKER)).rejects.toMatchObject({ code: "NOT_EXECUTABLE" });
  });

  it("execute racing expiry: whichever runs first in the pool lane wins, never both", async () => {
    const h = harness({ config: { reservationTtlMs: 30_000 } });
    const { pool } = await seededCpmm(h);
    const r = await h.engine.reserve(buyB(pool.id, 10_000_000n));
    h.rln.takerAccept(r.swapstring!, TAKER);
    h.clock.advance(30_000); // exactly at expiry
    const [exec, tick] = await Promise.allSettled([h.engine.execute(r.id, TAKER), h.engine.tick()]);
    expect(tick.status).toBe("fulfilled");
    expect(exec.status).toBe("rejected");
    expect(h.engine.getReservation(r.id).status).toBe("released");
    expect(h.rln.calls.filter((c) => c.endpoint === "makerexecute")).toHaveLength(0);

    // just before expiry, execute wins and the sweeper leaves it alone
    const r2 = await h.engine.reserve(buyB(pool.id, 10_000_000n));
    h.rln.takerAccept(r2.swapstring!, TAKER);
    h.clock.advance(29_999);
    const [e2] = await Promise.allSettled([h.engine.execute(r2.id, TAKER), h.engine.tick()]);
    expect(e2.status).toBe("fulfilled");
    expect(h.engine.getReservation(r2.id).status).toBe("settled");
  });

  it("settlement failure rolls back: Failed swap releases, pool state untouched", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const s0 = h.engine.getPool(pool.id).state;
    h.rln.swapMode = "manual";
    const r = await h.engine.reserve(buyB(pool.id, 10_000_000n));
    const r2 = await h.engine.reserve(buyB(pool.id, 5_000_000n));
    h.rln.takerAccept(r.swapstring!, TAKER);
    const ex = await h.engine.execute(r.id, TAKER);
    expect(ex.status).toBe("executing");
    h.clock.advance(10_000);
    await h.engine.tick();
    expect(h.engine.getReservation(r.id).status).toBe("executing");
    h.rln.resolveSwap(r.paymentHash!, "Failed");
    await h.engine.tick();
    expect(h.engine.getReservation(r.id).status).toBe("released");
    expect(h.engine.getReservation(r2.id).status).toBe("invalidated");
    expect(h.engine.getPool(pool.id).state).toEqual(s0);
  });

  it("an executing reservation is never expired by the sweeper, only by RLN's verdict", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    h.rln.swapMode = "manual";
    const r = await h.engine.reserve(buyB(pool.id, 10_000_000n));
    h.rln.takerAccept(r.swapstring!, TAKER);
    await h.engine.execute(r.id, TAKER);
    h.clock.advance(10 * 60_000);
    await h.engine.tick();
    expect(h.engine.getReservation(r.id).status).toBe("executing");
    h.rln.resolveSwap(r.paymentHash!, "Succeeded");
    await h.engine.tick();
    expect(h.engine.getReservation(r.id).status).toBe("settled");
  });

  it("a definite makerexecute rejection (taker not ready) keeps the quote; retry works", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const r = await h.engine.reserve(buyB(pool.id, 10_000_000n));
    await expect(h.engine.execute(r.id, TAKER)).rejects.toMatchObject({ code: "RLN_MAKEREXECUTE_REJECTED" });
    expect(h.engine.getReservation(r.id).status).toBe("reserved");
    h.rln.takerAccept(r.swapstring!, TAKER);
    expect((await h.engine.execute(r.id, TAKER)).status).toBe("settled");
  });

  it("an ambiguous makerexecute stays executing until RLN says Succeeded, then commits", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    h.rln.swapMode = "manual";
    h.rln.ambiguousNextExecute = true;
    const r = await h.engine.reserve(buyB(pool.id, 10_000_000n));
    h.rln.takerAccept(r.swapstring!, TAKER);
    expect((await h.engine.execute(r.id, TAKER)).status).toBe("executing");
    h.rln.resolveSwap(r.paymentHash!, "Succeeded");
    await h.engine.tick();
    expect(h.engine.getReservation(r.id).status).toBe("settled");
  });

  it("a makerinit failure releases the reservation immediately", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    h.rln.failNextMakerInit = true;
    await expect(h.engine.reserve(buyB(pool.id, 10_000_000n))).rejects.toMatchObject({ code: "RLN_MAKERINIT_FAILED" });
    expect(h.engine.pendingFor(pool.id)).toHaveLength(0);
  });

  it("slippage bound and pool-busy limits are enforced before anything is locked", async () => {
    const h = harness({ config: { maxPendingPerPool: 2 } });
    const { pool } = await seededCpmm(h);
    await expect(h.engine.reserve({ ...buyB(pool.id, 10_000_000n), limit: 10n ** 12n })).rejects.toMatchObject({ code: "SLIPPAGE" });
    await h.engine.reserve(buyB(pool.id, 1_000_000n));
    await h.engine.reserve(buyB(pool.id, 1_000_000n));
    await expect(h.engine.reserve(buyB(pool.id, 1_000_000n))).rejects.toMatchObject({ code: "POOL_BUSY" });
    expect(h.rln.calls.filter((c) => c.endpoint === "makerinit")).toHaveLength(2);
  });

  it("restart recovery: an executing reservation survives a crash and settles from RLN's record", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    h.rln.swapMode = "manual";
    const r = await h.engine.reserve(buyB(pool.id, 10_000_000n));
    const r2 = await h.engine.reserve(buyB(pool.id, 1_000_000n));
    h.rln.takerAccept(r.swapstring!, TAKER);
    await h.engine.execute(r.id, TAKER);
    // crash: reopen the same SQLite file with a fresh engine
    const h2 = h.reopen();
    expect(h2.engine.pendingFor(pool.id).map((x) => x.id)).toEqual([r.id, r2.id]);
    h2.rln.resolveSwap(r.paymentHash!, "Succeeded");
    await h2.engine.tick();
    expect(h2.engine.getReservation(r.id).status).toBe("settled");
    // r2 still valid and now head
    h2.rln.takerAccept(r2.swapstring!, TAKER);
    h2.rln.swapMode = "auto";
    expect((await h2.engine.execute(r2.id, TAKER)).status).toBe("settled");
    expect(h2.store.verifyEventChain()).toBeNull();
  });

  it("restart recovery: a reservation that crashed before makerinit answered is released and its successors invalidated", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const r1 = await h.engine.reserve(buyB(pool.id, 1_000_000n));
    // simulate the crash window by writing an 'initializing' row directly
    const ghost = { ...r1, id: "swp_ghost", seq: r1.seq + 1, status: "initializing" as const, paymentHash: null, swapstring: null, paymentSecret: null };
    h.store.tx(() => h.store.putReservation(ghost));
    const later = { ...r1, id: "swp_later", seq: r1.seq + 2, status: "reserved" as const, paymentHash: "ff".repeat(32) };
    h.store.tx(() => h.store.putReservation(later));
    const h2 = h.reopen();
    expect(h2.engine.getReservation("swp_ghost").status).toBe("released");
    expect(h2.engine.getReservation("swp_later").status).toBe("invalidated");
    expect(h2.engine.pendingFor(pool.id).map((x) => x.id)).toEqual([r1.id]);
  });

  it("lease wind-down refuses new swaps", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    h.phase.value = "wind-down";
    await expect(h.engine.reserve(buyB(pool.id, 1_000_000n))).rejects.toMatchObject({ code: "LEASE_NOT_ACTIVE" });
  });
});

