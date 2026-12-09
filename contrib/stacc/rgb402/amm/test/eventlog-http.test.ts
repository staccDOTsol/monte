// Hash-chained event log, state root, HTTP API, x402 stub, channel sizing.
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { A, B, TAKER, harness, seededCpmm } from "./helpers.js";
import { ammRoutes } from "../src/http/app.js";
import { eventHash, genesisHash } from "../src/store/db.js";
import { canonicalJson, sha256Hex } from "../src/util/canonical.js";
import { checkSwapLiquidity, planAssetChannel } from "../src/settlement/lightning.js";
import { HTLC_MIN_MSAT, type Channel } from "../src/settlement/rln/types.js";

describe("event log and state root", () => {
  it("every transition appends a hash-chained event; tampering is detected", async () => {
    const h = harness();
    await seededCpmm(h);
    expect(h.events.length).toBeGreaterThan(3);
    expect(h.store.verifyEventChain()).toBeNull();
    const first = h.store.events(1, 1)[0]!;
    expect(first.prevHash).toBe(genesisHash(h.store.scope));
    expect(first.hash).toBe(eventHash(first.prevHash, first));
    h.store.db.prepare("UPDATE events SET payload_json = ? WHERE seq = 2").run('{"forged":true}');
    expect(h.store.verifyEventChain()).toBe(2);
  });

  it("state root = event head || digest of every pool's committed state (64 bytes for report_data)", async () => {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const root = h.engine.stateRoot() as Record<string, string>;
    expect(root.reportData).toMatch(/^[0-9a-f]{128}$/);
    expect(root.reportData!.slice(0, 64)).toBe(h.store.eventHead().hash);
    const p = h.engine.getPool(pool.id);
    const digest = sha256Hex(
      canonicalJson([{ id: p.id, kind: p.kind, assetA: p.assetA, assetB: p.assetB, shareAssetId: p.shareAssetId, version: p.version, state: p.state }]),
    );
    expect(root.stateDigest).toBe(digest);
    // a reservation does not change the committed root; settlement does
    const r = await h.engine.reserve({ poolId: pool.id, assetIn: A, assetOut: B, exactIn: true, amount: 1_000_000n, limit: 1n });
    expect((h.engine.stateRoot() as Record<string, string>).stateDigest).toBe(digest);
    h.rln.takerAccept(r.swapstring!, TAKER);
    await h.engine.execute(r.id, TAKER);
    expect((h.engine.stateRoot() as Record<string, string>).stateDigest).not.toBe(digest);
  });
});

describe("HTTP API", () => {
  async function api() {
    const h = harness();
    const { pool } = await seededCpmm(h);
    const app = ammRoutes(new Hono(), async () => h.engine);
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await app.request(path, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, json: (await res.json()) as Record<string, any>, headers: res.headers };
    };
    return { h, pool, call };
  }

  it("GET /pools, GET /pools/:id, POST /quote (indicative, x402 stub header)", async () => {
    const { pool, call } = await api();
    const list = await call("GET", "/pools");
    expect(list.json.pools[0].id).toBe(pool.id);
    expect(list.json.pools[0].reserveA).toBe("1000000000");
    const one = await call("GET", `/pools/${pool.id}`);
    expect(one.json.kind).toBe("cpmm");
    const q = await call("POST", "/quote", { poolId: pool.id, assetIn: A, assetOut: B, amountIn: "1000000", minAmountOut: "0" });
    expect(q.status).toBe(200);
    expect(q.json.binding).toBe(false);
    expect(BigInt(q.json.quote.amountOut)).toBeGreaterThan(0n);
    expect(q.headers.get("x-rgb402-x402")).toMatch(/^stub/);
  });

  it("POST /swap (lightning) -> swapstring; POST /swap/:id/execute; GET /swap/:id never leaks the payment secret", async () => {
    const { h, pool, call } = await api();
    const s = await call("POST", "/swap", { poolId: pool.id, assetIn: A, assetOut: B, amountIn: "1000000", minAmountOut: "1", settlement: "lightning" });
    expect(s.status).toBe(201);
    expect(s.json.swapstring).toBeTruthy();
    expect(JSON.stringify(s.json)).not.toMatch(/payment_?secret/i);
    h.rln.takerAccept(s.json.swapstring, TAKER);
    const ex = await call("POST", `/swap/${s.json.id}/execute`, { takerPubkey: TAKER });
    expect(ex.json.status).toBe("settled");
    const g = await call("GET", `/swap/${s.json.id}`);
    expect(g.json.status).toBe("settled");
    expect(JSON.stringify(g.json)).not.toMatch(/paymentSecret/);
  });

  it("POST /swap (onchain) -> deposit invoice + claim token; GET /swap/op_... tracks it", async () => {
    const { h, pool, call } = await api();
    const s = await call("POST", "/swap", {
      poolId: pool.id, assetIn: A, assetOut: B, amountIn: "1000000", minAmountOut: "1", settlement: "onchain",
      payoutInvoice: h.rln.userInvoice(B), refundInvoice: h.rln.userInvoice(A),
    });
    expect(s.status).toBe(201);
    expect(s.json.depositInvoice).toMatch(/^rgb:/);
    h.rln.externalPay(s.json.depositInvoice, 1_000_000);
    await h.engine.tick();
    const g = await call("GET", `/swap/${s.json.id}`);
    expect(g.json.status).toBe("completed");
    expect(g.json.payouts[0].status).toBe("sent");
  });

  it("POST /liquidity/add and /liquidity/remove return deposit invoices; GET /state-root; errors map to codes", async () => {
    const { h, pool, call } = await api();
    const add = await call("POST", "/liquidity/add", {
      poolId: pool.id, amountA: "1000", amountB: "2000", minLp: "1",
      lpInvoice: h.rln.userInvoice(pool.shareAssetId), refundInvoiceA: h.rln.userInvoice(A), refundInvoiceB: h.rln.userInvoice(B),
    });
    expect(add.status).toBe(201);
    expect(add.json.depositInvoices).toHaveLength(2);
    const rem = await call("POST", "/liquidity/remove", {
      poolId: pool.id, lpAmount: "1000", payoutInvoiceA: h.rln.userInvoice(A), payoutInvoiceB: h.rln.userInvoice(B),
      refundInvoice: h.rln.userInvoice(pool.shareAssetId),
    });
    expect(rem.status).toBe(201);
    expect(rem.json.lpAssetId).toBe(pool.shareAssetId);
    const root = await call("GET", "/state-root");
    expect(root.json.reportData).toMatch(/^[0-9a-f]{128}$/);
    const bad = await call("POST", "/quote", { poolId: pool.id, assetIn: A, assetOut: B, amountIn: "1000" });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe("BAD_REQUEST");
    const nf = await call("GET", "/pools/nope");
    expect(nf.status).toBe(404);
    const slip = await call("POST", "/swap", { poolId: pool.id, assetIn: A, assetOut: B, amountIn: "1000", minAmountOut: "999999999" });
    expect(slip.status).toBe(409);
    expect(slip.json.error).toBe("SLIPPAGE");
  });
});

describe("Lightning channel sizing (HTLC_MIN_MSAT = 3,000,000 msat per RGB HTLC)", () => {
  it("pushes enough sats that the counterparty can route an asset HTLC back above its reserve", () => {
    const plan = planAssetChannel({ assetAmount: 1_000n, htlcsInFlight: 2 });
    const reserveSat = Math.ceil(plan.capacity_sat * 0.01);
    expect(plan.push_msat).toBeGreaterThanOrEqual(2 * HTLC_MIN_MSAT + reserveSat * 1000);
    // our side keeps the same headroom after the push
    expect(plan.capacity_sat * 1000 - plan.push_msat).toBeGreaterThanOrEqual(2 * HTLC_MIN_MSAT + reserveSat * 1000);
    expect(planAssetChannel({ assetAmount: 1n, minCapacitySat: 50_000 }).capacity_sat).toBe(50_000);
  });

  it("pre-flight rejects asset legs without 3,000,000 msat of HTLC headroom in the right direction", () => {
    const ch = (o: Partial<Channel>): Channel => ({
      channel_id: "c", peer_pubkey: "p", ready: true, is_usable: true, capacity_sat: 100_000,
      outbound_balance_msat: 0, inbound_balance_msat: 0, next_outbound_htlc_limit_msat: 0, ...o,
    });
    const btcIn = ch({ inbound_balance_msat: 10_000_000 });
    // the spike's failure mode: asset channel with only 3,000 sats on our side cannot send an asset HTLC
    const thin = ch({ asset_id: B, asset_local_amount: 600, next_outbound_htlc_limit_msat: 2_999_999 });
    expect(checkSwapLiquidity([btcIn, thin], "btc", 50_000n, B, 10n).ok).toBe(false);
    const ok = ch({ asset_id: B, asset_local_amount: 600, next_outbound_htlc_limit_msat: 50_000_000 });
    expect(checkSwapLiquidity([btcIn, ok], "btc", 50_000n, B, 10n).ok).toBe(true);
    expect(checkSwapLiquidity([btcIn, ok], "btc", 50_000n, B, 601n).ok).toBe(false);
    // inbound asset leg: the counterparty must hold pushed sats to send us the asset HTLC
    const noPush = ch({ asset_id: A, asset_remote_amount: 500, inbound_balance_msat: 1_000_000 });
    const btcOut = ch({ next_outbound_htlc_limit_msat: 10_000_000 });
    expect(checkSwapLiquidity([noPush, btcOut], A, 100n, "btc", 5_000n).ok).toBe(false);
    const pushed = ch({ asset_id: A, asset_remote_amount: 500, inbound_balance_msat: 4_000_000 });
    expect(checkSwapLiquidity([pushed, btcOut], A, 100n, "btc", 5_000n).ok).toBe(true);
  });

  it("the engine refuses to lock a pool for a swap its channels cannot route", async () => {
    const h = harness({ config: { checkChannels: true } });
    const { pool } = await seededCpmm(h);
    await expect(h.engine.reserve({ poolId: pool.id, assetIn: A, assetOut: B, exactIn: true, amount: 1_000n, limit: 1n })).rejects.toMatchObject({
      code: "LIQUIDITY_UNROUTABLE",
    });
    expect(h.engine.pendingFor(pool.id)).toHaveLength(0);
  });
});

