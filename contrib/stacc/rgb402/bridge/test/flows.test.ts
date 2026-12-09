import { decodeFunctionData, getAddress, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { tokenAbi } from "../src/core/evm/abi.js";
import { createInDeposit, createRgbToUsdcDeposit, processReceivedDeposits, watchDeposits, type PaymentRef } from "../src/core/flows/deposits.js";
import { createOutOrder, createUsdcToRgbOrder, orderId, processWithdrawals } from "../src/core/flows/withdrawals.js";
import { RlnTransportError } from "../src/core/rln/client.js";
import { addressToScript } from "../src/core/btc/address.js";
import { parseRawTx } from "../src/core/btc/tx.js";
import type { Channel, Transaction, Transfer } from "../src/core/rln/types.js";
import { ASSET, BRIDGE, FakeSender, TOKEN_BTC, TOKEN_RGB, USDC, fakePublicClient, flowDeps, mockRln, rlnError } from "./helpers.js";

const RECIPIENT = "0x9999999999999999999999999999999999999999" as const;
const PAYER = "0x8888888888888888888888888888888888888888" as const;
const BTC_ADDR = "bcrt1qnc5y6j6dmejrkwy93farhvpezk0lf46gk7aecs";
const LN_INV = "lnbcrt30u1pjv6yzndqud3jxktt5w46x7unfv9kz6mn0v3jsnp4qdpc280eur52luxppv6f3nnj8l6vnd9g2hnv3qv6mjhmhvlzf6327pp5tjjasx6g9dqptea3fhm6yllq5wxzycnnvp8l6wcq3d6j2uvpryuqsp5l8az8x3g8fe05dg7cmgddld3da09nfjvky8xftwsk4cj8p2l7kfq9qyysgqcqpcxqzdylzlwfnkyw3jv344x4rzwgkk53ng0fhxy5rdduk4g5tpvea8xa6rfckkza35va28xjn2tqkhgarcxep5umm4x5k56wfcdvu95eq7qzp20vrl4xz76syapsa3c09j7lg5gerkaj63llj0ark7ph8hfketn6fkqzm8laf66dhsncm23wkwm5l5377we9e8lnlknnkwje5eefkccusqm6rqt8";

function pay(asset: Hex = USDC, amount = 10_000n, nonce = `0x${"11".repeat(32)}`): PaymentRef {
  return { asset: getAddress(asset), payer: PAYER, nonce: nonce as Hex, validBefore: Math.floor(Date.now() / 1000) + 300, amount };
}

function transfer(over: Partial<Transfer>): Transfer {
  return { idx: 1n, created_at: 0n, updated_at: 0n, status: "WaitingCounterparty", assignments: [], kind: "ReceiveBlind", transport_endpoints: [], ...over };
}

function channel(over: Partial<Channel>): Channel {
  return {
    channel_id: "c1",
    peer_pubkey: "02aa",
    status: "Opened",
    ready: true,
    is_usable: true,
    public: true,
    capacity_sat: 100_000n,
    local_balance_sat: 50_000n,
    outbound_balance_msat: 50_000_000n,
    inbound_balance_msat: 50_000_000n,
    next_outbound_htlc_limit_msat: 50_000_000n,
    next_outbound_htlc_minimum_msat: 1n,
    ...over,
  };
}

describe("flow A: RGB on-chain deposit -> mint (exactly once)", () => {
  it("creates an invoice, waits for the fee, detects the settled transfer, deploys the token and mints once", async () => {
    const transfers: Transfer[] = [];
    const rln = mockRln({
      listassets: async () => ({ nia: [], uda: [], cfa: [], ifa: [] }),
      rgbinvoice: async (req) => {
        expect(req.asset_id).toBe(ASSET);
        expect(req.assignment).toEqual({ type: "Fungible", value: 700n });
        expect(req.transport_endpoints).toEqual(["rpc://proxy:3000/json-rpc"]);
        return { recipient_id: "utxob:abc", invoice: "rgb:inv", expiration_timestamp: 0n, batch_transfer_idx: 1n };
      },
      refreshtransfers: async () => ({ transfers: {} }),
      listtransfers: async () => ({ transfers }),
      assetmetadata: async () => ({ asset_schema: "Nia", initial_supply: 1n, max_supply: 1n, known_circulating_supply: 1n, timestamp: 0n, name: "Tether USD on RGB with a very long name", precision: 6n, ticker: "USDT" }),
    });
    let deployed = false;
    const d = flowDeps({
      rln,
      publicClient: fakePublicClient({
        read: (fn) => {
          if (fn === "tokenOf") return deployed ? TOKEN_RGB : "0x0000000000000000000000000000000000000000";
          throw new Error(fn);
        },
      }),
    });
    d.sender.fail = (key) => {
      if (key.startsWith("deploy:")) deployed = true;
      return undefined;
    };

    const row = await createInDeposit(d, { asset: ASSET, amount: 700n, recipient: RECIPIENT, rail: "onchain" }, pay());
    expect(row.state).toBe("awaiting_payment");
    expect(row.invoice).toBe("rgb:inv");
    expect(d.changes).toContain("deposit.invoice"); // backup requested after the invoice (blinding data)

    // fee not settled yet: nothing happens even if paid
    transfers.push(transfer({ recipient_id: "utxob:abc", status: "Settled", assignments: [{ type: "Fungible", value: 700n }], txid: "aa".repeat(32) }));
    await watchDeposits(d);
    expect(d.store.getDeposit(row.id)!.state).toBe("awaiting_payment");

    d.store.patchDeposit(row.id, { fee_status: "settled", fee_tx: "0xfee" });
    await watchDeposits(d);
    expect(d.store.getDeposit(row.id)!.state).toBe("received");
    expect(d.store.getDeposit(row.id)!.received_amount).toBe("700");

    await processReceivedDeposits(d);
    await processReceivedDeposits(d);
    const done = d.store.getDeposit(row.id)!;
    expect(done.state).toBe("minted");
    const keys = d.sender.sent.map((s) => s.key);
    expect(keys.filter((k) => k.startsWith("mint:"))).toHaveLength(1);
    expect(keys.filter((k) => k.startsWith("deploy:"))).toHaveLength(1);
    const mint = d.sender.sent.find((s) => s.key.startsWith("mint:"))!;
    const decoded = decodeFunctionData({ abi: tokenAbi, data: mint.data as Hex });
    expect(decoded.functionName).toBe("mint");
    expect(decoded.args).toEqual([RECIPIENT, 700n, row.id]);
    const asset = d.store.getAsset(ASSET)!;
    expect(asset.name.length).toBeLessThanOrEqual(31);
    expect(asset.symbol).toBe("USDT");
    expect(asset.decimals).toBe(6);
  });

  it("fails a deposit whose x402 fee never settled, and expires unpaid invoices", async () => {
    let n = 0;
    const rln = mockRln({
      listassets: async () => ({ nia: [], uda: [], cfa: [], ifa: [] }),
      rgbinvoice: async () => ({ recipient_id: `utxob:x${++n}`, invoice: "rgb:x", expiration_timestamp: 0n, batch_transfer_idx: 1n }),
      refreshtransfers: async () => ({ transfers: {} }),
      listtransfers: async () => ({ transfers: [] }),
    });
    let now = 1_000_000;
    const d = flowDeps({ rln, now: () => now });
    const a = await createInDeposit(d, { asset: ASSET, amount: 1n, recipient: RECIPIENT, rail: "onchain" }, pay(USDC, 10_000n, `0x${"01".repeat(32)}`));
    const b = await createInDeposit(d, { asset: ASSET, amount: 1n, recipient: RECIPIENT, rail: "onchain" }, pay(USDC, 10_000n, `0x${"02".repeat(32)}`));
    d.store.patchDeposit(a.id, { fee_status: "failed" });
    d.store.patchDeposit(b.id, { fee_status: "settled" });
    now += 3600 + 601;
    await watchDeposits(d);
    expect(d.store.getDeposit(a.id)!.state).toBe("failed");
    expect(d.store.getDeposit(b.id)!.state).toBe("failed");
    expect(d.store.getDeposit(b.id)!.error).toContain("expired");
  });

  it("refuses the USDC mirror and RGB Lightning deposits without a channel that can receive with HTLC_MIN_MSAT", async () => {
    const rln = mockRln({
      listassets: async () => ({ nia: [], uda: [], cfa: [], ifa: [] }),
      listchannels: async () => ({ channels: [channel({ asset_id: ASSET, asset_remote_amount: 1000n, inbound_balance_msat: 2_000_000n })] }),
    });
    const d = flowDeps({ rln });
    d.registry.setMirrorAssetId("rgb:mirror-mirror-mirror-mirror");
    await expect(createInDeposit(d, { asset: "rgb:mirror-mirror-mirror-mirror", amount: 1n, recipient: RECIPIENT, rail: "onchain" }, pay())).rejects.toThrow(/rgb-to-usdc/);
    await expect(createInDeposit(d, { asset: ASSET, amount: 10n, recipient: RECIPIENT, rail: "lightning" }, pay())).rejects.toThrow(/HTLC_MIN_MSAT/);
  });
});

describe("flow A: on-chain BTC deposit attribution", () => {
  it("matches outputs to the deposit address via a txid-verified raw transaction, even while the fee settles", async () => {
    const script = addressToScript(BTC_ADDR, "Regtest");
    if (!script.ok) throw new Error("bad test address");
    const value = Buffer.alloc(8);
    value.writeBigUInt64LE(50_000n);
    const raw =
      "02000000" + "01" + "11".repeat(32) + "00000000" + "00" + "ffffffff" + "01" + value.toString("hex") + script.scriptPubKey.length.toString(16).padStart(2, "0") + script.scriptPubKey.toString("hex") + "00000000";
    const txid = parseRawTx(raw).txid;
    let confirmed = false;
    let fetches = 0;
    const rln = mockRln({
      address: async () => ({ address: BTC_ADDR }),
      listtransactions: async () => ({
        transactions: [{ transaction_type: "Incoming", txid, received: 50_000n, sent: 0n, fee: 0n, confirmation_time: confirmed ? { height: 200n, timestamp: 0n } : null }],
      }),
      networkinfo: async () => ({ network: "Regtest", height: 200n }),
    });
    const d = flowDeps({ rln });
    (d as { rawTx?: unknown }).rawTx = {
      getVerifiedTx: async (id: string) => {
        fetches++;
        const tx = parseRawTx(raw);
        if (tx.txid !== id) throw new Error("txid mismatch");
        return tx;
      },
    };
    const row = await createInDeposit(d, { asset: "btc", amount: 50_000n, recipient: RECIPIENT, rail: "onchain" }, pay());
    expect(row.invoice).toBe(BTC_ADDR);

    await watchDeposits(d); // fee still pending: attributed, not received
    expect(d.store.getDeposit(row.id)!).toMatchObject({ state: "awaiting_payment", btc_txid: txid, received_amount: "50000", confirmations: 0 });
    d.store.patchDeposit(row.id, { fee_status: "settled" });
    await watchDeposits(d); // unconfirmed
    expect(d.store.getDeposit(row.id)!.state).toBe("awaiting_payment");
    confirmed = true;
    await watchDeposits(d);
    expect(d.store.getDeposit(row.id)!).toMatchObject({ state: "received", confirmations: 1 });
    expect(fetches).toBe(1); // each incoming transaction is fetched and verified once
  });
});

describe("flow A: Lightning deposits", () => {
  it("RGB over Lightning: invoice carries HTLC_MIN_MSAT; settles on Succeeded with the right asset", async () => {
    const rln = mockRln({
      listassets: async () => ({ nia: [], uda: [], cfa: [], ifa: [] }),
      listchannels: async () => ({ channels: [channel({ asset_id: ASSET, asset_remote_amount: 1000n, inbound_balance_msat: 5_000_000n })] }),
      lninvoice: async (req) => {
        expect(req.amt_msat).toBe(3_000_000n);
        expect(req.asset_amount).toBe(10n);
        return { invoice: LN_INV };
      },
      decodelninvoice: async () => ({ expiry_sec: 3600n, timestamp: 0n, payment_hash: "ph1", payment_secret: "s", network: "Regtest" }),
      invoicestatus: async () => ({ status: "Succeeded" }),
      getpayment: async () => ({ payment: { payment_hash: "ph1", inbound: true, status: "Succeeded", created_at: 0n, updated_at: 0n, payee_pubkey: "02", asset_id: ASSET, asset_amount: 10n, amt_msat: 3_000_000n } }),
    });
    const d = flowDeps({ rln });
    const row = await createInDeposit(d, { asset: ASSET, amount: 10n, recipient: RECIPIENT, rail: "lightning" }, pay());
    d.store.patchDeposit(row.id, { fee_status: "settled" });
    await watchDeposits(d);
    expect(d.store.getDeposit(row.id)!).toMatchObject({ state: "received", received_amount: "10" });
  });

  it("BTC over Lightning: msat invoice, received in sats", async () => {
    const rln = mockRln({
      listchannels: async () => ({ channels: [channel({})] }),
      lninvoice: async (req) => {
        expect(req.amt_msat).toBe(25_000_000n);
        return { invoice: LN_INV };
      },
      decodelninvoice: async () => ({ expiry_sec: 3600n, timestamp: 0n, payment_hash: "ph2", payment_secret: "s", network: "Regtest" }),
      invoicestatus: async () => ({ status: "Succeeded" }),
      getpayment: async () => ({ payment: { payment_hash: "ph2", inbound: true, status: "Succeeded", created_at: 0n, updated_at: 0n, payee_pubkey: "02", amt_msat: 25_000_000n } }),
    });
    const d = flowDeps({ rln });
    const row = await createInDeposit(d, { asset: "btc", amount: 25_000n, recipient: RECIPIENT, rail: "lightning" }, pay());
    d.store.patchDeposit(row.id, { fee_status: "settled" });
    await watchDeposits(d);
    expect(d.store.getDeposit(row.id)!).toMatchObject({ state: "received", received_amount: "25000" });
  });
});

function burned(d: ReturnType<typeof flowDeps>, over: { id?: string; asset?: string; token?: string; amount?: string; destination: string }) {
  const id = over.id ?? `0x${"0b".repeat(32)}`;
  d.store.upsertAsset({ rgb_asset_id: "btc", token: TOKEN_BTC, name: "Bitcoin", symbol: "BTC", decimals: 8, schema: "btc", deploy_tx: null });
  d.store.insertWithdrawal({
    id,
    source: "event",
    asset: over.asset ?? "btc",
    token: over.token ?? TOKEN_BTC,
    amount: over.amount ?? "50000",
    fee: "0",
    destination: over.destination,
    route: null,
    state: "burned",
    from_address: PAYER,
    funding_status: "n/a",
    x402_nonce: null,
    x402_valid_before: null,
    funding_tx: null,
    burn_tx: "0xburn",
    burn_block: 1,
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
  });
  return id;
}

describe("flow B1: BridgeOut -> Bitcoin payout, exactly once", () => {
  it("persists and anchors the intent before sendbtc, then marks paid", async () => {
    const order: string[] = [];
    const rln = mockRln({
      btcbalance: async () => ({ vanilla: { settled: 10n ** 8n, future: 10n ** 8n, spendable: 10n ** 8n }, colored: { settled: 0n, future: 0n, spendable: 0n } }),
      listtransactions: async () => ({ transactions: [] }),
      sendbtc: async (req) => {
        order.push(`sendbtc:${d.store.getWithdrawal(id)!.state}:${d.anchors}`);
        expect(req.amount).toBe(50_000n);
        expect(req.address).toBe(BTC_ADDR);
        return { txid: "bb".repeat(32) };
      },
    });
    const d = flowDeps({ rln });
    const id = burned(d, { destination: BTC_ADDR });
    await processWithdrawals(d);
    expect(order).toEqual(["sendbtc:paying:1"]);
    expect(d.store.getWithdrawal(id)!).toMatchObject({ state: "paid", btc_txid: "bb".repeat(32), route: "btc_onchain", pay_attempts: 1 });
    await processWithdrawals(d);
    expect(rln.calls.filter((c) => c === "sendbtc")).toHaveLength(1);
    expect(d.changes).toContain("withdrawal.sendbtc");
  });

  it("after an unknown outcome (crash / timeout) it reconciles against RLN instead of paying again", async () => {
    let now = 2_000_000;
    let sends = 0;
    const txs: Transaction[] = [{ transaction_type: "SendBtc", txid: "00".repeat(32), received: 0n, sent: 1n, fee: 0n }];
    const rln = mockRln({
      btcbalance: async () => ({ vanilla: { settled: 10n ** 8n, future: 10n ** 8n, spendable: 10n ** 8n }, colored: { settled: 0n, future: 0n, spendable: 0n } }),
      listtransactions: async () => ({ transactions: txs }),
      sendbtc: async () => {
        sends++;
        throw new RlnTransportError("/sendbtc", new Error("socket hang up"));
      },
    });
    const d = flowDeps({ rln, now: () => now });
    const id = burned(d, { destination: BTC_ADDR });
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(id)!.state).toBe("paying");
    expect(sends).toBe(1);

    // within the grace period and no trace in RLN: wait, do not resend
    now += 60;
    await processWithdrawals(d);
    expect(sends).toBe(1);

    // the transaction shows up in RLN: matched by amount, never resent
    txs.push({ transaction_type: "SendBtc", txid: "cc".repeat(32), received: 49_000n, sent: 100_000n, fee: 1_000n });
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(id)!).toMatchObject({ state: "paid", btc_txid: "cc".repeat(32) });
    expect(sends).toBe(1);
  });

  it("retries only after the grace period when RLN shows nothing was sent", async () => {
    let now = 3_000_000;
    let fail = true;
    const rln = mockRln({
      btcbalance: async () => ({ vanilla: { settled: 10n ** 8n, future: 10n ** 8n, spendable: 10n ** 8n }, colored: { settled: 0n, future: 0n, spendable: 0n } }),
      listtransactions: async () => ({ transactions: [] }),
      sendbtc: async () => {
        if (fail) throw new RlnTransportError("/sendbtc", new Error("timeout"));
        return { txid: "dd".repeat(32) };
      },
    });
    const d = flowDeps({ rln, now: () => now });
    const id = burned(d, { destination: BTC_ADDR });
    await processWithdrawals(d);
    fail = false;
    now += 601;
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(id)!).toMatchObject({ state: "paid", btc_txid: "dd".repeat(32), pay_attempts: 2 });
  });

  it("on-chain RGB: a RecipientIDAlreadyUsed answer is reconciled from listtransfers", async () => {
    const sendTransfers: Transfer[] = [];
    const rln = mockRln({
      decodergbinvoice: async () => ({
        recipient_id: "utxob:dest",
        recipient_type: "Blind",
        asset_id: ASSET,
        assignment: { type: "Fungible", value: 50_000n },
        network: "Regtest",
        transport_endpoints: ["rpc://proxy"],
        unknown_query_params: {},
      }),
      assetbalance: async () => ({ settled: 10n ** 6n, future: 10n ** 6n, spendable: 10n ** 6n, offchain_outbound: 0n, offchain_inbound: 0n }),
      sendrgb: async (req) => {
        expect(req.recipient_map[ASSET]![0]!.recipient_id).toBe("utxob:dest");
        sendTransfers.push(transfer({ kind: "Send", recipient_id: "utxob:dest", status: "WaitingCounterparty", txid: "ee".repeat(32) }));
        throw rlnError("RecipientIDAlreadyUsed");
      },
      listtransfers: async () => ({ transfers: sendTransfers }),
    });
    const d = flowDeps({ rln });
    d.store.upsertAsset({ rgb_asset_id: ASSET, token: TOKEN_RGB, name: "T", symbol: "T", decimals: 0, schema: "Nia", deploy_tx: null });
    const id = burned(d, { asset: ASSET, token: TOKEN_RGB, destination: "rgb:~/~/~/bcrt:utxob:dest" });
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(id)!.state).toBe("paying");
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(id)!).toMatchObject({ state: "paid", rgb_txid: "ee".repeat(32) });
    expect(rln.calls.filter((c) => c === "sendrgb")).toHaveLength(1);
  });

  it("Lightning RGB payout: waits for a channel whose outbound sats cover HTLC_MIN_MSAT, then pays and retries a Failed payment", async () => {
    let channels: Channel[] = [channel({ asset_id: ASSET, asset_local_amount: 100n, next_outbound_htlc_limit_msat: 2_000_000n })];
    let status: "Pending" | "Failed" | "Succeeded" = "Pending";
    const rln = mockRln({
      decodelninvoice: async () => ({ amt_msat: 3_000_000n, expiry_sec: 3600n, timestamp: BigInt(Math.floor(Date.now() / 1000)), asset_id: ASSET, asset_amount: 10n, payment_hash: "ph9", payment_secret: "s", network: "Regtest" }),
      listchannels: async () => ({ channels }),
      sendpayment: async () => ({ payment_id: "ph9", payment_hash: "ph9", status: "Pending" }),
      getpayment: async () => ({ payment: { payment_hash: "ph9", inbound: false, status, created_at: 0n, updated_at: 0n, payee_pubkey: "02", preimage: "pre" } }),
    });
    const d = flowDeps({ rln });
    d.store.upsertAsset({ rgb_asset_id: ASSET, token: TOKEN_RGB, name: "T", symbol: "T", decimals: 0, schema: "Nia", deploy_tx: null });
    const id = burned(d, { asset: ASSET, token: TOKEN_RGB, amount: "10", destination: LN_INV });
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(id)!).toMatchObject({ state: "burned" });
    expect(d.store.getWithdrawal(id)!.error).toMatch(/HTLC sats/);

    channels = [channel({ asset_id: ASSET, asset_local_amount: 100n, next_outbound_htlc_limit_msat: 10_000_000n })];
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(id)!).toMatchObject({ state: "paying", payment_hash: "ph9", pay_attempts: 1 });

    status = "Failed";
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(id)!).toMatchObject({ state: "paying", pay_attempts: 2 });
    status = "Succeeded";
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(id)!).toMatchObject({ state: "paid", payment_preimage: "pre" });
    expect(rln.calls.filter((c) => c === "sendpayment")).toHaveLength(2);
  });

  it("an undeliverable destination after a burn fails without any Bitcoin-side call", async () => {
    const d = flowDeps({ rln: mockRln({}) });
    const id = burned(d, { destination: "not-an-invoice" });
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(id)!.state).toBe("failed");
  });
});

describe("flow B2: x402-paid withdrawal (bridgeBurn then pay)", () => {
  it("creates the order with a deterministic outId, burns only after funding settles, then pays", async () => {
    const rln = mockRln({
      btcbalance: async () => ({ vanilla: { settled: 10n ** 8n, future: 10n ** 8n, spendable: 10n ** 8n }, colored: { settled: 0n, future: 0n, spendable: 0n } }),
      listtransactions: async () => ({ transactions: [] }),
      sendbtc: async () => ({ txid: "ab".repeat(32) }),
    });
    const d = flowDeps({ rln });
    d.store.upsertAsset({ rgb_asset_id: "btc", token: TOKEN_BTC, name: "Bitcoin", symbol: "BTC", decimals: 8, schema: "btc", deploy_tx: null });
    const total = 100_000n + 100n; // 10 bps
    const ref = pay(TOKEN_BTC, total);
    const w = await createOutOrder(d, { asset: "btc", amount: 100_000n, destination: BTC_ADDR }, ref);
    expect(w.id).toBe(orderId("out", 84532, TOKEN_BTC, PAYER, ref.nonce));
    expect(w).toMatchObject({ state: "requested", fee: "100", funding_status: "pending" });

    await processWithdrawals(d);
    expect(d.sender.sent).toHaveLength(0);

    d.store.patchWithdrawal(w.id, { funding_status: "settled", funding_tx: "0xpaid" });
    await processWithdrawals(d);
    const burn = d.sender.sent.find((s) => s.key === `burn:${w.id}`)!;
    expect(decodeFunctionData({ abi: tokenAbi, data: burn.data as Hex }).args).toEqual([100_000n, w.id, BTC_ADDR]);
    await processWithdrawals(d);
    expect(d.store.getWithdrawal(w.id)!.state).toBe("paid");
  });

  it("refuses a payment whose amount is not amount + fee", async () => {
    const d = flowDeps({ rln: mockRln({}) });
    d.store.upsertAsset({ rgb_asset_id: "btc", token: TOKEN_BTC, name: "Bitcoin", symbol: "BTC", decimals: 8, schema: "btc", deploy_tx: null });
    await expect(createOutOrder(d, { asset: "btc", amount: 100_000n, destination: BTC_ADDR }, pay(TOKEN_BTC, 100_000n))).rejects.toThrow(/amount \+ fee/);
  });
});

describe("flows C and D: USDC <-> USDC.rgb402 mirror", () => {
  it("C: issues the IFA mirror on first use, then sends it to the RGB invoice", async () => {
    let issued = false;
    const rln = mockRln({
      decodergbinvoice: async () => ({
        recipient_id: "utxob:m",
        recipient_type: "Blind",
        asset_id: null,
        assignment: { type: "Fungible", value: 2_000_000n },
        network: "Regtest",
        transport_endpoints: ["rpc://proxy"],
        unknown_query_params: {},
      }),
      issueassetifa: async (req) => {
        expect(req).toMatchObject({ name: "USDC.rgb402", ticker: "USDCR", precision: 6, amounts: [2_000_000n] });
        issued = true;
        return { asset: { asset_id: "rgb:mirrorMirrorMirrorMirror", ticker: "USDCR", name: "USDC.rgb402", precision: 6n, initial_supply: 2_000_000n, max_supply: 0n, known_circulating_supply: 2_000_000n, timestamp: 0n, added_at: 0n, balance: { settled: 0n, future: 0n, spendable: 0n, offchain_outbound: 0n, offchain_inbound: 0n } } };
      },
      assetbalance: async () => ({ settled: issued ? 2_000_000n : 0n, future: 2_000_000n, spendable: issued ? 2_000_000n : 0n, offchain_outbound: 0n, offchain_inbound: 0n }),
      sendrgb: async (req) => {
        expect(Object.keys(req.recipient_map)).toEqual(["rgb:mirrorMirrorMirrorMirror"]);
        return { txid: "12".repeat(32) };
      },
    });
    const d = flowDeps({ rln });
    const total = 2_000_000n + 10_000n;
    const w = await createUsdcToRgbOrder(d, { amount: 2_000_000n, destination: "rgb:~/~/~/bcrt:utxob:m" }, pay(USDC, total));
    d.store.patchWithdrawal(w.id, { funding_status: "settled" });
    await processWithdrawals(d); // requested -> burned (USDC locked)
    await processWithdrawals(d); // issue + send
    expect(d.registry.mirrorAssetId()).toBe("rgb:mirrorMirrorMirrorMirror");
    expect(d.store.getWithdrawal(w.id)!).toMatchObject({ state: "paid", asset: "rgb:mirrorMirrorMirrorMirror" });
    expect(d.changes).toContain("mirror.issue");
  });

  it("D: refuses redemptions the USDC reserve cannot cover; pays USDC 1:1 when the mirror arrives", async () => {
    const rln = mockRln({
      rgbinvoice: async () => ({ recipient_id: "utxob:r", invoice: "rgb:redeem", expiration_timestamp: 0n, batch_transfer_idx: 1n }),
      refreshtransfers: async () => ({ transfers: {} }),
      listtransfers: async () => ({ transfers: [transfer({ recipient_id: "utxob:r", status: "Settled", assignments: [{ type: "Fungible", value: 1_000_000n }] })] }),
    });
    let usdcBalance = 500_000n;
    const d = flowDeps({ rln, publicClient: fakePublicClient({ read: (fn) => (fn === "balanceOf" ? usdcBalance : undefined) }) });
    d.registry.setMirrorAssetId("rgb:mirrorMirrorMirrorMirror");
    await expect(createRgbToUsdcDeposit(d, { amount: 1_000_000n, recipient: RECIPIENT }, pay())).rejects.toThrow(/reserve/);
    usdcBalance = 5_000_000n;
    const row = await createRgbToUsdcDeposit(d, { amount: 1_000_000n, recipient: RECIPIENT }, pay());
    d.store.patchDeposit(row.id, { fee_status: "settled" });
    await watchDeposits(d);
    await processReceivedDeposits(d);
    const done = d.store.getDeposit(row.id)!;
    expect(done.state).toBe("minted");
    const tx = d.sender.sent.find((s) => s.key === `usdc-payout:${row.id}`)!;
    expect(tx.to).toBe(USDC);
    expect(decodeFunctionData({ abi: tokenAbi, data: tx.data as Hex }).args).toEqual([RECIPIENT, 1_000_000n]);
  });
});

describe("helpers", () => {
  it("FakeSender is idempotent per key (models EvmTxSender)", async () => {
    const s = new FakeSender();
    const a = await s.send("k", { to: BRIDGE, data: "0x" });
    const b = await s.send("k", { to: BRIDGE, data: "0x" });
    expect(a.hash).toBe(b.hash);
    expect(s.sent).toHaveLength(1);
  });
});

