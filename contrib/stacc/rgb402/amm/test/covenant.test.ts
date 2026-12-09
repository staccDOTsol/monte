// The amm as a covenant kind, driven through the real host pieces
// (host/src/ruleset.ts, policy.ts, rln.ts GatedRln) when they are present.
import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { A, B, TAKER } from "./helpers.js";
import { AMM_CODE_HASH, ammModule, ammRuleset, type CovenantContextLike } from "../src/covenant/module.js";
import { FakeRln } from "../src/settlement/rln/fake.js";
import { ManualClock } from "../src/util/lane.js";

const HOST = join(import.meta.dirname, "../../host/src");
const hasHost = existsSync(join(HOST, "rln.ts")) && existsSync(join(HOST, "policy.ts")) && existsSync(join(HOST, "ruleset.ts"));

async function hostCtx(opts: { maxPerTx?: string; dataDir?: string; rln?: FakeRln; clock?: ManualClock } = {}) {
  const { parseRuleset, covenantHash } = await import("../../host/src/ruleset.js");
  const { authorize, MemoryLedger } = await import("../../host/src/policy.js");
  const { GatedRln } = await import("../../host/src/rln.js");
  const clock = opts.clock ?? new ManualClock();
  const fake = opts.rln ?? new FakeRln(clock);
  const params = { assetA: A, assetB: B, params: { tradeFeeRate: "2500" }, engine: { checkChannels: false } };
  const ruleset = parseRuleset(ammRuleset({ kind: "cpmm", name: "A/B cpmm", params, maxPerTx: opts.maxPerTx }));
  const id = covenantHash(ruleset, AMM_CODE_HASH);
  const ledger = new MemoryLedger();
  const actions: { kind: string; asset?: string; amount?: bigint; destination?: string }[] = [];
  const raw = {
    baseUrl: "fake",
    post: (path: string, body: unknown) => (fake as unknown as Record<string, (b: unknown) => Promise<unknown>>)[path]!(body),
    get: (path: string) => (fake as unknown as Record<string, () => Promise<unknown>>)[path]!(),
  };
  const gate = (a: (typeof actions)[number]) => {
    const d = authorize(id, ruleset, a as never, ledger, "active", clock.nowMs());
    if (!d.ok) {
      class PolicyDenied extends Error {}
      throw new PolicyDenied(d.reason);
    }
    actions.push(a);
  };
  const kv = new Map<string, unknown>();
  const commits: Record<string, unknown>[] = [];
  const ctx: CovenantContextLike = {
    id,
    ruleset: ruleset as unknown as CovenantContextLike["ruleset"],
    params: ruleset.params,
    rln: new GatedRln(raw as never, gate as never),
    kv: { get: <T>(k: string) => kv.get(k) as T | undefined, set: (k, v) => void kv.set(k, v) },
    commit: (event) => {
      commits.push(event);
      return { seq: commits.length, root: "00" };
    },
    phase: () => "active",
    log: () => {},
    dataDir: opts.dataDir,
  };
  return { ctx, fake, clock, actions, commits, kv, ruleset };
}

describe.skipIf(!hasHost)("cpmm covenant on the real host ruleset, policy gate and GatedRln", () => {
  it("ruleset template parses with the host schema; params schema rejects bad pools; code hash covers the amm", async () => {
    const { ruleset } = await hostCtx();
    expect(ruleset.kind).toBe("cpmm");
    expect(AMM_CODE_HASH).toMatch(/^[0-9a-f]{64}$/);
    const m = ammModule("cpmm", { selfTick: false });
    expect(() => m.paramsSchema.parse({ assetA: A, assetB: A, params: {} })).toThrow();
    expect(() => m.paramsSchema.parse({ assetA: A, assetB: B, params: { tradeFeeRate: "2000000" } })).toThrow();
    expect(() => m.paramsSchema.parse({ assetA: A, assetB: B, params: {}, admin: "x" })).toThrow();
    expect(m.paramsSchema.parse({ assetA: A, assetB: B, params: {} })).toBeTruthy();
  });

  it("init creates the pool, every RLN side effect passes the policy gate with a declared action, events reach the host chain", async () => {
    const { ctx, fake, actions, commits, kv, clock } = await hostCtx();
    const m = ammModule("cpmm", { selfTick: false, clock });
    const app = new Hono();
    m.routes(app, ctx); // the host mounts routes before init
    await m.init(ctx);
    const pools = (await (await app.request("/pools")).json()) as { pools: { id: string; shareAssetId: string }[] };
    expect(pools.pools).toHaveLength(1);
    expect(actions.map((a) => a.kind)).toEqual(["rln.issue"]);

    const eng = await m.engineFor(ctx);
    const pool = eng.getPool(pools.pools[0]!.id);
    const lpInv = fake.userInvoice(pool.shareAssetId);
    const { op } = await eng.openCpmmAdd({
      poolId: pool.id, amountA: 1_000_000n, amountB: 4_000_000n, minLp: 1n,
      lpInvoice: lpInv, refundInvoiceA: fake.userInvoice(A), refundInvoiceB: fake.userInvoice(B),
    });
    fake.externalPay(op.legs[0]!.invoice, 1_000_000);
    fake.externalPay(op.legs[1]!.invoice, 4_000_000);
    await m.onTick!(ctx);
    expect(eng.getOp(op.id).status).toBe("completed");
    const inflate = actions.find((a) => a.kind === "rln.inflate")!;
    expect(inflate.asset).toBe(pool.shareAssetId);
    const send = actions.find((a) => a.kind === "rln.sendrgb")!;
    expect(send).toMatchObject({ asset: pool.shareAssetId, amount: 1_999_900n, destination: fake.recipientIdOf(lpInv) });

    const r = await eng.reserve({ poolId: pool.id, assetIn: A, assetOut: B, exactIn: true, amount: 10_000n, limit: 1n });
    const mk = actions.filter((a) => a.kind === "rln.swap.maker");
    expect(mk[0]).toMatchObject({ asset: B, amount: r.quote.amountOut });
    fake.takerAccept(r.swapstring!, TAKER);
    expect((await eng.execute(r.id, TAKER)).status).toBe("settled");
    expect(actions.filter((a) => a.kind === "rln.swap.maker").at(-1)).toMatchObject({ asset: B });

    expect(commits.some((c) => c.type === "amm.swap.settled")).toBe(true);
    expect(kv.get("amm.forwardedSeq")).toBe(eng.store.eventHead().seq);
    await m.stop(ctx);
  });

  it("a ruleset maxPerTx denial at makerinit leaves the pool unlocked", async () => {
    const { ctx, fake, clock } = await hostCtx({ maxPerTx: "1000" });
    const m = ammModule("cpmm", { selfTick: false, clock });
    await m.init(ctx);
    const eng = await m.engineFor(ctx);
    const pool = eng.listPools()[0]!;
    // seed liquidity directly through the deposit path (sendrgb of 1,999,900 LP would exceed maxPerTx,
    // so check only the swap gate here)
    const { op } = await eng.openCpmmAdd({
      poolId: pool.id, amountA: 1_000_000n, amountB: 1_000_000n, minLp: 1n,
      lpInvoice: fake.userInvoice(pool.shareAssetId), refundInvoiceA: fake.userInvoice(A), refundInvoiceB: fake.userInvoice(B),
    });
    fake.externalPay(op.legs[0]!.invoice, 1_000_000);
    fake.externalPay(op.legs[1]!.invoice, 1_000_000);
    await eng.tick();
    await expect(eng.reserve({ poolId: pool.id, assetIn: A, assetOut: B, exactIn: true, amount: 100_000n, limit: 1n })).rejects.toMatchObject({
      code: "RLN_MAKERINIT_FAILED",
    });
    expect(eng.pendingFor(pool.id)).toHaveLength(0);
    const small = await eng.reserve({ poolId: pool.id, assetIn: A, assetOut: B, exactIn: true, amount: 500n, limit: 1n });
    expect(small.status).toBe("reserved");
    // the LP payout above maxPerTx was denied by policy and is retried, not lost
    const p = eng.store.payoutsForOp(op.id)[0]!;
    expect(p.status).toBe("pending");
    expect(p.lastError).toMatch(/policy/);
    await m.stop(ctx);
  });

  it("with a dataDir the covenant survives a restart and re-forwards events the host missed", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "amm-cov-"));
    const clock = new ManualClock();
    const fake = new FakeRln(clock);
    const a = await hostCtx({ dataDir, rln: fake, clock });
    const m1 = ammModule("cpmm", { selfTick: false, clock });
    await m1.init(a.ctx);
    const head1 = (await m1.engineFor(a.ctx)).store.eventHead().seq;
    await m1.stop(a.ctx);
    // the host lost its last two commits (crash between amm commit and ctx.commit)
    a.kv.set("amm.forwardedSeq", head1 - 2);
    const before = a.commits.length;
    const m2 = ammModule("cpmm", { selfTick: false, clock });
    await m2.init(a.ctx);
    const e2 = await m2.engineFor(a.ctx);
    expect(e2.listPools()).toHaveLength(1);
    expect(fake.calls.filter((c) => c.endpoint === "issueassetifa")).toHaveLength(1);
    expect(a.commits.length - before).toBe(2);
    expect(a.kv.get("amm.forwardedSeq")).toBe(head1);
    await m2.stop(a.ctx);
  });
});

