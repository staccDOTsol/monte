import { decodeFunctionData, getAddress, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { Store } from "../src/core/db/store.js";
import { tokenAbi } from "../src/core/evm/abi.js";
import { processReceivedDeposits } from "../src/core/flows/deposits.js";
import { processLateDeposits, processRefunds, refundPlan } from "../src/core/flows/refunds.js";
import type { Transfer } from "../src/core/rln/types.js";
import { ASSET, TOKEN_RGB, USDC, fakePublicClient, flowDeps, mockRln } from "./helpers.js";

const BURNER = "0x7777777777777777777777777777777777777777" as const;
const RECIPIENT = "0x9999999999999999999999999999999999999999" as const;

function withdrawal(over: Record<string, unknown>) {
  return {
    id: `0x${"ab".repeat(32)}`,
    source: "event" as const,
    asset: ASSET,
    token: TOKEN_RGB,
    amount: "500",
    fee: "0",
    destination: "rgb:bad-invoice",
    route: null,
    state: "burned" as const,
    from_address: BURNER,
    funding_status: "n/a" as const,
    x402_nonce: null,
    x402_valid_before: null,
    funding_tx: null,
    burn_tx: `0x${"cd".repeat(32)}`,
    burn_block: 5,
    burn_log_index: 0,
    pay_ref: null,
    pay_attempts: 0,
    pay_started_at: null,
    pay_snapshot: null,
    btc_txid: null,
    rgb_txid: null,
    payment_hash: null,
    payment_preimage: null,
    inflate_txid: null,
    error: null,
    ...over,
  };
}

function deposit(over: Record<string, unknown>) {
  return {
    id: `0x${"12".repeat(32)}`,
    flow: "in" as const,
    asset: ASSET,
    rail: "onchain" as const,
    amount: "700",
    recipient: getAddress(RECIPIENT),
    state: "awaiting_payment" as const,
    invoice: "rgb:inv",
    recipient_id: "utxob:late",
    payment_hash: null,
    btc_address: null,
    expires_at: 1,
    fee_status: "settled" as const,
    fee_payer: BURNER,
    fee_asset: USDC,
    fee_amount: "10000",
    fee_nonce: `0x${"01".repeat(32)}`,
    fee_valid_before: 1,
    fee_tx: `0x${"02".repeat(32)}`,
    received_amount: null,
    btc_txid: null,
    btc_vout: null,
    rgb_txid: null,
    rgb_transfer_idx: null,
    confirmations: null,
    token: null,
    mint_tx: null,
    error: null,
    ...over,
  };
}

describe("refund plan", () => {
  it("re-mints burned value, transfers back unburned value, and refunds nothing that was never taken", () => {
    const burnedEvent = refundPlan(withdrawal({ state: "failed" }) as never);
    expect(burnedEvent).toMatchObject({ kind: "mint", amount: 500n, to: getAddress(BURNER), token: getAddress(TOKEN_RGB) });
    const b2Burned = refundPlan(withdrawal({ source: "x402", state: "failed", fee: "1", funding_status: "settled" }) as never);
    expect(b2Burned?.kind).toBe("mint");
    const b2NotBurned = refundPlan(withdrawal({ source: "x402", state: "failed", burn_tx: null, funding_status: "settled" }) as never);
    expect(b2NotBurned).toMatchObject({ kind: "transfer", amount: 500n });
    const b2Unfunded = refundPlan(withdrawal({ source: "x402", state: "failed", burn_tx: null, funding_status: "failed" }) as never);
    expect(b2Unfunded).toBeUndefined();
    const usdc = refundPlan(withdrawal({ source: "usdc", token: USDC, burn_tx: null, funding_status: "settled" }) as never);
    expect(usdc).toMatchObject({ kind: "transfer", token: getAddress(USDC) });
  });
});

describe("processRefunds", () => {
  it("re-mints a failed B1 withdrawal to the burner exactly once, under a fresh journaled depositId", async () => {
    const d = flowDeps({ rln: mockRln({}) });
    const [w] = d.store.insertWithdrawal(withdrawal({}) as never);
    d.store.transitionWithdrawal(w.id, "failed", { error: "undeliverable destination: not an invoice" });

    await processRefunds(d);
    const after = d.store.getWithdrawal(w.id)!;
    expect(after.refund_status).toBe("refunded");
    expect(after.refund_kind).toBe("mint");
    expect(after.refund_deposit_id).toMatch(/^0x[0-9a-f]{64}$/);
    expect(after.refund_deposit_id).not.toBe(w.id);
    expect(d.sender.sent).toHaveLength(1);
    const sent = d.sender.sent[0]!;
    expect(sent.key).toBe(`refund:${w.id}`);
    expect(getAddress(sent.to)).toBe(getAddress(TOKEN_RGB));
    const call = decodeFunctionData({ abi: tokenAbi, data: sent.data as Hex });
    expect(call.functionName).toBe("mint");
    expect(call.args).toEqual([getAddress(BURNER), 500n, after.refund_deposit_id]);

    // idempotent: nothing more is sent on later ticks
    await processRefunds(d);
    expect(d.sender.sent).toHaveLength(1);
    // the decision and the fresh id are in the hash-chained journal
    const events = (d.store.db.prepare("SELECT event FROM journal").all() as Array<{ event: string }>).map((r) => JSON.parse(r.event));
    expect(events.some((e) => e.type === "withdrawal.patch" && e.patch?.refund_status === "pending" && e.patch?.refund_deposit_id === after.refund_deposit_id)).toBe(true);
    expect(d.store.verifyJournal()).toBeNull();
  });

  it("marks failures that took nothing as refund none and sends nothing", async () => {
    const d = flowDeps({ rln: mockRln({}) });
    const [w] = d.store.insertWithdrawal(withdrawal({ source: "x402", state: "requested", burn_tx: null, funding_status: "pending", x402_nonce: `0x${"33".repeat(32)}` }) as never);
    d.store.transitionWithdrawal(w.id, "failed", { error: "x402 payment was not settled" });
    await processRefunds(d);
    expect(d.store.getWithdrawal(w.id)!.refund_status).toBe("none");
    expect(d.sender.sent).toHaveLength(0);
  });

  it("transfers USDC back for a failed USDC -> mirror order", async () => {
    const d = flowDeps({ rln: mockRln({}) });
    const [w] = d.store.insertWithdrawal(withdrawal({ source: "usdc", token: USDC, state: "requested", burn_tx: null, funding_status: "settled", x402_nonce: `0x${"44".repeat(32)}` }) as never);
    d.store.transitionWithdrawal(w.id, "failed", { error: "payout no longer possible" });
    await processRefunds(d);
    const call = decodeFunctionData({ abi: tokenAbi, data: d.sender.sent[0]!.data as Hex });
    expect(call.functionName).toBe("transfer");
    expect(call.args).toEqual([getAddress(BURNER), 500n]);
    expect(d.store.getWithdrawal(w.id)!.refund_status).toBe("refunded");
  });
});

describe("processLateDeposits", () => {
  it("mints a payment that arrived for a failed deposit under a fresh depositId, once", async () => {
    const transfers: Transfer[] = [
      { idx: 1n, created_at: 0n, updated_at: 0n, status: "Settled", kind: "ReceiveBlind", recipient_id: "utxob:late", assignments: [{ type: "Fungible", value: 650n }], transport_endpoints: [], txid: "ee".repeat(32) },
    ];
    const rln = mockRln({ refreshtransfers: async () => ({ transfers: {} }), listtransfers: async () => ({ transfers }) });
    const d = flowDeps({ rln, publicClient: fakePublicClient({ read: (fn) => (fn === "depositProcessed" ? false : TOKEN_RGB) }) });
    const orig = d.store.insertDeposit(deposit({}) as never);
    d.store.transitionDeposit(orig.id, "failed", { error: "invoice expired unpaid" });

    await processLateDeposits(d);
    const failed = d.store.getDeposit(orig.id)!;
    expect(failed.state).toBe("failed");
    expect(failed.late_redeposit).toMatch(/^0x[0-9a-f]{64}$/);
    const re = d.store.getDeposit(failed.late_redeposit!)!;
    expect(re).toMatchObject({ state: "received", late_of: orig.id, received_amount: "650", recipient: getAddress(RECIPIENT), recipient_id: null, fee_nonce: null });
    expect(d.changes).toContain("deposit.late");

    // the ordinary mint pipeline mints it to the original recipient under the new id
    d.store.upsertAsset({ rgb_asset_id: ASSET, token: TOKEN_RGB, name: "T", symbol: "T", decimals: 0, schema: "Nia", deploy_tx: null });
    await processReceivedDeposits(d);
    const mint = d.sender.sent.find((s) => s.key === `mint:${re.id}`)!;
    expect(decodeFunctionData({ abi: tokenAbi, data: mint.data as Hex }).args).toEqual([getAddress(RECIPIENT), 650n, re.id]);
    expect(d.store.getDeposit(re.id)!.state).toBe("minted");

    // not re-detected
    await processLateDeposits(d);
    expect(d.store.listDeposits(["received", "minting", "minted"])).toHaveLength(1);
  });

  it("ignores failed deposits whose payment never settled, and never re-mints a processed deposit id", async () => {
    const rln = mockRln({
      refreshtransfers: async () => ({ transfers: {} }),
      listtransfers: async () => ({ transfers: [{ idx: 1n, created_at: 0n, updated_at: 0n, status: "Failed", kind: "ReceiveBlind", recipient_id: "utxob:late", assignments: [], transport_endpoints: [] }] }),
    });
    const d = flowDeps({ rln });
    const orig = d.store.insertDeposit(deposit({}) as never);
    d.store.transitionDeposit(orig.id, "failed", { error: "RGB transfer failed" });
    await processLateDeposits(d);
    expect(d.store.getDeposit(orig.id)!.late_redeposit).toBeNull();

    const settled = mockRln({
      refreshtransfers: async () => ({ transfers: {} }),
      listtransfers: async () => ({ transfers: [{ idx: 1n, created_at: 0n, updated_at: 0n, status: "Settled", kind: "ReceiveBlind", recipient_id: "utxob:late", assignments: [{ type: "Fungible", value: 700n }], transport_endpoints: [] }] }),
    });
    const d2 = flowDeps({ rln: settled, publicClient: fakePublicClient({ read: (fn) => fn === "depositProcessed" }) });
    const o2 = d2.store.insertDeposit(deposit({ token: TOKEN_RGB }) as never);
    d2.store.transitionDeposit(o2.id, "failed", { error: "mint transaction reverted on chain" });
    await processLateDeposits(d2);
    expect(d2.store.getDeposit(o2.id)!.late_redeposit).toBeNull();
  });
});

describe("schema migration 2", () => {
  it("adds the refund and late-deposit columns to an existing database", () => {
    const s = new Store(":memory:");
    const cols = (t: string) => (s.db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols("withdrawals")).toEqual(expect.arrayContaining(["refund_status", "refund_kind", "refund_amount", "refund_deposit_id", "refund_tx"]));
    expect(cols("deposits")).toEqual(expect.arrayContaining(["late_of", "late_redeposit"]));
  });
});

describe("followRgbPayouts", () => {
  it("refreshes RLN until a paid on-chain RGB payout is Settled, then stops", async () => {
    const { followRgbPayouts } = await import("../src/core/flows/withdrawals.js");
    let status: Transfer["status"] = "WaitingCounterparty";
    let refreshes = 0;
    const rln = mockRln({
      refreshtransfers: async () => {
        refreshes++;
        return { transfers: {} };
      },
      listtransfers: async () => ({ transfers: [{ idx: 1n, created_at: 0n, updated_at: 0n, status, kind: "Send", recipient_id: "utxob:payee", assignments: [], transport_endpoints: [], txid: "ab".repeat(32) }] }),
    });
    const d = flowDeps({ rln });
    const [w] = d.store.insertWithdrawal(withdrawal({ route: "rgb_onchain", pay_ref: "utxob:payee" }) as never);
    d.store.transitionWithdrawal(w.id, "paying", {});
    d.store.transitionWithdrawal(w.id, "paid", { rgb_txid: "ab".repeat(32) });
    await followRgbPayouts(d);
    expect(refreshes).toBe(1);
    status = "Settled";
    await followRgbPayouts(d);
    expect(refreshes).toBe(2);
    expect(d.store.getMeta(`rgbpayout.done.${w.id}`)).toBe("settled");
    await followRgbPayouts(d);
    expect(refreshes).toBe(2);
  });

  it("flags a payout whose transfer failed after sendrgb", async () => {
    const { followRgbPayouts } = await import("../src/core/flows/withdrawals.js");
    const rln = mockRln({
      refreshtransfers: async () => ({ transfers: {} }),
      listtransfers: async () => ({ transfers: [{ idx: 1n, created_at: 0n, updated_at: 0n, status: "Failed", kind: "Send", recipient_id: "utxob:payee", assignments: [], transport_endpoints: [] }] }),
    });
    const d = flowDeps({ rln });
    const [w] = d.store.insertWithdrawal(withdrawal({ route: "rgb_onchain", pay_ref: "utxob:payee" }) as never);
    d.store.transitionWithdrawal(w.id, "paying", {});
    d.store.transitionWithdrawal(w.id, "paid", {});
    await followRgbPayouts(d);
    expect(d.store.getMeta(`rgbpayout.done.${w.id}`)).toBe("failed");
    expect(d.store.getWithdrawal(w.id)!.error).toMatch(/not delivered/);
  });
});

