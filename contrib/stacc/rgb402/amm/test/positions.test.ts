// CLMM positions as UDAs: one UDA per position issued by the TEE, mapping
// UDA asset id -> position, return the UDA to close. The CLMM math base is
// pending the user's decision, so these tests drive the plumbing with a TEST
// DOUBLE that implements the ClmmEngine interface with trivial 1:1 accounting.
// It is not a CLMM and nothing in src/ uses it.
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { A, B, SCOPE, tmpDb } from "./helpers.js";
import { PoolEngine } from "../src/engine/engine.js";
import { Store } from "../src/store/db.js";
import { FakeRln } from "../src/settlement/rln/fake.js";
import { ManualClock } from "../src/util/lane.js";
import { ammRoutes } from "../src/http/app.js";
import type { ClmmEngine } from "../src/math/clmm/engine.js";

interface DoubleState {
  vaultA: string;
  vaultB: string;
  positions: Record<string, { lo: number; hi: number; liquidity: string }>;
}

/** TEST DOUBLE: liquidity L needs L of A and L of B; swaps are 1:1 with no fee. */
const ledgerDouble: ClmmEngine<Record<string, never>, DoubleState> = {
  id: "test-double",
  parseParams: () => ({}),
  init: () => ({ vaultA: "0", vaultB: "0", positions: {} }),
  swap: (s, _p, { aToB, amount }) => {
    const out = amount;
    const next = { ...s, vaultA: String(BigInt(s.vaultA) + (aToB ? amount : -out)), vaultB: String(BigInt(s.vaultB) + (aToB ? -out : amount)) };
    if (BigInt(next.vaultA) < 0n || BigInt(next.vaultB) < 0n) throw new Error("insufficient liquidity");
    return { amountIn: amount, amountOut: out, fee: 0n, next };
  },
  maxLiquidityForAmounts: (_s, _p, _lo, _hi, maxA, maxB) => (maxA < maxB ? maxA : maxB),
  openPosition: (s, _p, id, lo, hi, L) => ({
    amountA: L,
    amountB: L,
    next: { vaultA: String(BigInt(s.vaultA) + L), vaultB: String(BigInt(s.vaultB) + L), positions: { ...s.positions, [id]: { lo, hi, liquidity: String(L) } } },
  }),
  closePosition: (s, _p, id) => {
    const pos = s.positions[id]!;
    const L = BigInt(pos.liquidity);
    const total = Object.values(s.positions).reduce((x, q) => x + BigInt(q.liquidity), 0n);
    const a = (BigInt(s.vaultA) * L) / total;
    const b = (BigInt(s.vaultB) * L) / total;
    const positions = { ...s.positions };
    delete positions[id];
    return { principalA: a, principalB: b, feesA: 0n, feesB: 0n, next: { vaultA: String(BigInt(s.vaultA) - a), vaultB: String(BigInt(s.vaultB) - b), positions } };
  },
  position: (s, id) => {
    const p = s.positions[id];
    return p ? { tickLowerIndex: p.lo, tickUpperIndex: p.hi, liquidity: BigInt(p.liquidity) } : null;
  },
  summary: (s) => ({ vaultA: s.vaultA, vaultB: s.vaultB, positions: Object.keys(s.positions).length }),
};

function setup(path = tmpDb(), clock = new ManualClock(), rln = new FakeRln(clock)) {
  const store = new Store(path, SCOPE);
  const engine = new PoolEngine({ scope: SCOPE, store, rln, clock, clmm: [ledgerDouble as ClmmEngine], config: { checkChannels: false } });
  return { engine, store, rln, clock, path };
}

describe("CLMM base gating", () => {
  it("without an installed base, clmm pools are refused with CLMM_BASE_PENDING", async () => {
    const clock = new ManualClock();
    const engine = new PoolEngine({ scope: SCOPE, store: new Store(tmpDb(), SCOPE), rln: new FakeRln(clock), clock });
    await expect(engine.createPool({ kind: "clmm", assetA: A, assetB: B, params: { engineId: "anything" }, initialSqrtPrice: "18446744073709551616" })).rejects.toMatchObject({
      code: "CLMM_BASE_PENDING",
    });
  });
});

describe("CLMM positions as UDA NFTs (plumbing, test-double math)", () => {
  async function openPosition(t: ReturnType<typeof setup>) {
    const pool = await t.engine.createPool({ kind: "clmm", assetA: A, assetB: B, params: { engineId: "test-double" }, initialSqrtPrice: "18446744073709551616" });
    const udaTo = t.rln.userInvoice(null);
    const refA = t.rln.userInvoice(A);
    const { op } = await t.engine.openClmmPosition({
      poolId: pool.id, tickLower: -128, tickUpper: 128, amountA: 1_000n, amountB: 1_200n, minLiquidity: 1n,
      udaInvoice: udaTo, refundInvoiceA: refA, refundInvoiceB: t.rln.userInvoice(B),
    });
    t.rln.externalPay(op.legs[0]!.invoice, 1_000);
    t.rln.externalPay(op.legs[1]!.invoice, 1_200);
    return { pool, op, udaTo };
  }

  it("opening issues one UDA per position with the position metadata and delivers it; excess is refunded", async () => {
    const t = setup();
    const { op, udaTo, pool } = await openPosition(t);
    await t.engine.tick();
    const done = t.engine.getOp(op.id);
    expect(done.status).toBe("completed");
    const issue = t.rln.calls.find((c) => c.endpoint === "issueassetuda")!.body as { details: string; name: string };
    const meta = JSON.parse(issue.details);
    expect(meta).toMatchObject({ pool: pool.id, tickLower: -128, tickUpper: 128, liquidity: "1000", position: done.result!.positionId });
    const pos = t.engine.store.getPosition(done.result!.positionId as string)!;
    expect(pos.udaAssetId).toMatch(/^rgb:uda/);
    expect(t.engine.positionByUda(pos.udaAssetId!).id).toBe(pos.id);
    const sent = t.rln.sends.find((s) => s.assetId === pos.udaAssetId)!;
    expect(sent).toMatchObject({ recipientId: t.rln.recipientIdOf(udaTo), nonFungible: true });
    // 1,200 B deposited, 1,000 used
    expect(t.rln.sends.some((s) => s.assetId === B && s.amount === 200)).toBe(true);
  });

  it("returning the UDA closes exactly that position and pays principal + fees; the UDA cannot be reused", async () => {
    const t = setup();
    const { op } = await openPosition(t);
    await t.engine.tick();
    const pos = t.engine.store.getPosition(t.engine.getOp(op.id).result!.positionId as string)!;
    const outA = t.rln.userInvoice(A);
    const outB = t.rln.userInvoice(B);
    const close = await t.engine.closeClmmPosition({
      positionAssetId: pos.udaAssetId!, minA: 1n, minB: 1n, payoutInvoiceA: outA, payoutInvoiceB: outB, refundInvoice: t.rln.userInvoice(pos.udaAssetId!),
    });
    expect(close.op.legs[0]).toMatchObject({ assetId: pos.udaAssetId, nonFungible: true });
    const inv = t.rln.calls.filter((c) => c.endpoint === "rgbinvoice").at(-1)!.body as Record<string, unknown>;
    expect(inv).toMatchObject({ asset_id: pos.udaAssetId, assignment: { type: "NonFungible" } });
    t.rln.externalPay(close.op.legs[0]!.invoice, 1);
    await t.engine.tick();
    expect(t.engine.getOp(close.op.id).status).toBe("completed");
    expect(t.rln.sends.some((s) => s.recipientId === t.rln.recipientIdOf(outA) && s.amount === 1000)).toBe(true);
    expect(t.rln.sends.some((s) => s.recipientId === t.rln.recipientIdOf(outB) && s.amount === 1000)).toBe(true);
    const closed = t.engine.positionByUda(pos.udaAssetId!);
    expect(closed.status).toBe("closed");
    await expect(
      t.engine.closeClmmPosition({ positionAssetId: pos.udaAssetId!, minA: 0n, minB: 0n, payoutInvoiceA: outA, payoutInvoiceB: outB, refundInvoice: t.rln.userInvoice(pos.udaAssetId!) }),
    ).rejects.toMatchObject({ code: "POSITION_NOT_OPEN" });
  });

  it("a crash after the UDA was issued but before it was recorded finds it by name instead of issuing twice", async () => {
    const t = setup();
    await openPosition(t);
    t.rln.dropNextResponse.add("issueassetuda");
    await t.engine.tick();
    expect(t.engine.store.positionsByStatus("issuing")).toHaveLength(1);
    t.store.close();
    const t2 = setup(t.path, t.clock, t.rln);
    await t2.engine.tick();
    expect(t2.engine.store.positionsByStatus("open")).toHaveLength(1);
    expect(t2.rln.calls.filter((c) => c.endpoint === "issueassetuda")).toHaveLength(1);
  });

  it("HTTP: /liquidity/add on a clmm pool, GET /positions/:udaAssetId, /liquidity/remove with positionAssetId", async () => {
    const t = setup();
    const pool = await t.engine.createPool({ kind: "clmm", assetA: A, assetB: B, params: { engineId: "test-double" }, initialSqrtPrice: "18446744073709551616" });
    const app = ammRoutes(new Hono(), async () => t.engine);
    const post = async (path: string, b: unknown) => (await app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json() as Promise<Record<string, any>>;
    const add = await post("/liquidity/add", {
      poolId: pool.id, tickLower: -64, tickUpper: 64, amountA: "500", amountB: "500",
      udaInvoice: t.rln.userInvoice(null), refundInvoiceA: t.rln.userInvoice(A), refundInvoiceB: t.rln.userInvoice(B),
    });
    expect(add.depositInvoices).toHaveLength(2);
    for (const d of add.depositInvoices) t.rln.externalPay(d.invoice, 500);
    await t.engine.tick();
    const uda = t.engine.store.positionsByStatus("open")[0]!.udaAssetId!;
    const pos = (await (await app.request(`/positions/${uda}`)).json()) as Record<string, unknown>;
    expect(pos.liquidity).toBe("500");
    const rem = await post("/liquidity/remove", {
      positionAssetId: uda, payoutInvoiceA: t.rln.userInvoice(A), payoutInvoiceB: t.rln.userInvoice(B), refundInvoice: t.rln.userInvoice(uda),
    });
    expect(rem.returnUdaTo).toMatch(/^rgb:/);
    expect(rem.positionId).toBe(pos.id);
  });
});

