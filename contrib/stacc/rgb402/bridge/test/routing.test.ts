import { describe, expect, it } from "vitest";
import { addressToScript } from "../src/core/btc/address.js";
import { classifyDestination, planPayout } from "../src/core/routing/destination.js";
import type { DecodeLnInvoiceResponse, DecodeRgbInvoiceResponse } from "../src/core/rln/types.js";
import { ASSET, mockRln, rlnError, rules } from "./helpers.js";

const NOW = 1_800_000_000;
const RGB_INV = "rgb:~/~/~/bcrt:utxob:cbgHUJ4e-7QyKY4U-Jsj5AZw-oI0gxZh-7fxQY2_-tFFUAZN-4CgpX?expiry=1695811760&endpoints=rpc://127.0.0.1:3000/json-rpc";
const LN_INV =
  "lnbcrt30u1pjv6yzndqud3jxktt5w46x7unfv9kz6mn0v3jsnp4qdpc280eur52luxppv6f3nnj8l6vnd9g2hnv3qv6mjhmhvlzf6327pp5tjjasx6g9dqptea3fhm6yllq5wxzycnnvp8l6wcq3d6j2uvpryuqsp5l8az8x3g8fe05dg7cmgddld3da09nfjvky8xftwsk4cj8p2l7kfq9qyysgqcqpcxqzdylzlwfnkyw3jv344x4rzwgkk53ng0fhxy5rdduk4g5tpvea8xa6rfckkza35va28xjn2tqkhgarcxep5umm4x5k56wfcdvu95eq7qzp20vrl4xz76syapsa3c09j7lg5gerkaj63llj0ark7ph8hfketn6fkqzm8laf66dhsncm23wkwm5l5377we9e8lnlknnkwje5eefkccusqm6rqt8";
const REGTEST_ADDR = "bcrt1qnc5y6j6dmejrkwy93farhvpezk0lf46gk7aecs";

function rgbInvoice(over: Partial<DecodeRgbInvoiceResponse> = {}): DecodeRgbInvoiceResponse {
  return {
    recipient_id: "bcrt:utxob:cbgHUJ4e-7QyKY4U-Jsj5AZw-oI0gxZh-7fxQY2_-tFFUAZN-4CgpX",
    recipient_type: "Blind",
    asset_schema: "Nia",
    asset_id: ASSET,
    assignment: { type: "Fungible", value: 1000n },
    network: "Regtest",
    expiration_timestamp: BigInt(NOW + 3600),
    transport_endpoints: ["rpc://127.0.0.1:3000/json-rpc"],
    unknown_query_params: {},
    ...over,
  };
}

function lnInvoice(over: Partial<DecodeLnInvoiceResponse> = {}): DecodeLnInvoiceResponse {
  return {
    amt_msat: 3_000_000n,
    expiry_sec: 3600n,
    timestamp: BigInt(NOW),
    asset_id: ASSET,
    asset_amount: 1000n,
    payment_hash: "5c".repeat(32),
    payment_secret: "f9".repeat(32),
    network: "Regtest",
    ...over,
  };
}

const plan = (rln: ReturnType<typeof mockRln>, asset: string, amount: bigint, destination: string, r = rules()) =>
  planPayout(rln, { asset, amount, destination, network: "Regtest", nowSec: NOW, rules: r });

describe("classifyDestination", () => {
  it("routes by syntax", () => {
    expect(classifyDestination(RGB_INV)).toBe("rgb_invoice");
    expect(classifyDestination(LN_INV)).toBe("ln_invoice");
    expect(classifyDestination(`lightning:${LN_INV}`)).toBe("ln_invoice");
    expect(classifyDestination(REGTEST_ADDR)).toBe("btc_address");
    expect(classifyDestination("mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn")).toBe("btc_address");
    expect(classifyDestination("hello")).toBeUndefined();
    expect(classifyDestination("0x1111111111111111111111111111111111111111")).toBeUndefined();
  });
});

describe("BTC addresses", () => {
  it("decodes bech32 and rejects other networks", () => {
    const ok = addressToScript(REGTEST_ADDR, "Regtest");
    expect(ok.ok && ok.type).toBe("p2wpkh");
    expect(addressToScript(REGTEST_ADDR, "Mainnet").ok).toBe(false);
    expect(addressToScript("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", "Mainnet").ok).toBe(true);
    expect(addressToScript("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdx", "Mainnet").ok).toBe(false); // bad checksum
    expect(addressToScript("mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn", "Testnet").ok).toBe(true);
  });
});

describe("planPayout: on-chain RGB (sendrgb)", () => {
  it("accepts a matching invoice", async () => {
    const rln = mockRln({ decodergbinvoice: async () => rgbInvoice() });
    const res = await plan(rln, ASSET, 1000n, RGB_INV);
    expect(res.ok && res.plan.route).toBe("rgb_onchain");
    if (res.ok && res.plan.route === "rgb_onchain") {
      expect(res.plan.recipientId).toContain("utxob");
      expect(res.plan.witness).toBe(false);
    }
  });

  it("accepts an invoice without asset id or amount (Any)", async () => {
    const rln = mockRln({ decodergbinvoice: async () => rgbInvoice({ asset_id: null, assignment: { type: "Any" } }) });
    expect((await plan(rln, ASSET, 1000n, RGB_INV)).ok).toBe(true);
  });

  it.each([
    ["wrong asset", rgbInvoice({ asset_id: "rgb:icfqnK9y-wObZKTu-XJcDL98-sKbE5Mh-OuDJhiI-brRJrzE" })],
    ["wrong amount", rgbInvoice({ assignment: { type: "Fungible", value: 999n } })],
    ["expired", rgbInvoice({ expiration_timestamp: BigInt(NOW + 10) })],
    ["wrong network", rgbInvoice({ network: "Testnet" })],
    ["no transport endpoints", rgbInvoice({ transport_endpoints: [] })],
    ["non fungible", rgbInvoice({ assignment: { type: "NonFungible" } })],
  ])("rejects %s", async (_name, inv) => {
    const rln = mockRln({ decodergbinvoice: async () => inv });
    const res = await plan(rln, ASSET, 1000n, RGB_INV);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.retryable).toBe(false);
  });

  it("rejects an RGB invoice for btc and an undecodable invoice", async () => {
    expect((await plan(mockRln({}), "btc", 1000n, RGB_INV)).ok).toBe(false);
    const bad = await plan(mockRln({ decodergbinvoice: async () => Promise.reject(rlnError("InvalidInvoice", 400)) }), ASSET, 1000n, RGB_INV);
    expect(bad.ok).toBe(false);
  });

  it("marks witness recipients", async () => {
    const rln = mockRln({ decodergbinvoice: async () => rgbInvoice({ recipient_type: "Witness" }) });
    const res = await plan(rln, ASSET, 1000n, RGB_INV);
    expect(res.ok && res.plan.route === "rgb_onchain" && res.plan.witness).toBe(true);
  });
});

describe("planPayout: Lightning (sendpayment)", () => {
  it("RGB over Lightning with exactly HTLC_MIN_MSAT", async () => {
    const res = await plan(mockRln({ decodelninvoice: async () => lnInvoice() }), ASSET, 1000n, LN_INV);
    expect(res.ok && res.plan.route).toBe("rgb_lightning");
    if (res.ok && res.plan.route === "rgb_lightning") expect(res.plan.amtMsat).toBe(3_000_000n);
  });

  it("refuses RGB invoices below HTLC_MIN_MSAT or asking the bridge for more sats than the ruleset allows", async () => {
    expect((await plan(mockRln({ decodelninvoice: async () => lnInvoice({ amt_msat: 2_999_999n }) }), ASSET, 1000n, LN_INV)).ok).toBe(false);
    expect((await plan(mockRln({ decodelninvoice: async () => lnInvoice({ amt_msat: 5_000_000n }) }), ASSET, 1000n, LN_INV)).ok).toBe(false);
    const generous = rules({ lightning: { maxRgbPayoutMsat: "5000000" } });
    expect((await plan(mockRln({ decodelninvoice: async () => lnInvoice({ amt_msat: 5_000_000n }) }), ASSET, 1000n, LN_INV, generous)).ok).toBe(true);
  });

  it("refuses asset or amount mismatches and expired invoices", async () => {
    expect((await plan(mockRln({ decodelninvoice: async () => lnInvoice({ asset_amount: 10n }) }), ASSET, 1000n, LN_INV)).ok).toBe(false);
    expect((await plan(mockRln({ decodelninvoice: async () => lnInvoice({ asset_id: null, asset_amount: null }) }), ASSET, 1000n, LN_INV)).ok).toBe(false);
    expect((await plan(mockRln({ decodelninvoice: async () => lnInvoice({ timestamp: BigInt(NOW - 7200) }) }), ASSET, 1000n, LN_INV)).ok).toBe(false);
  });

  it("BTC over Lightning: amount must match in msat; zero-amount invoices are paid with amt_msat", async () => {
    const exact = await plan(mockRln({ decodelninvoice: async () => lnInvoice({ asset_id: null, asset_amount: null, amt_msat: 25_000_000n }) }), "btc", 25_000n, LN_INV);
    expect(exact.ok && exact.plan.route).toBe("btc_lightning");
    const mismatch = await plan(mockRln({ decodelninvoice: async () => lnInvoice({ asset_id: null, asset_amount: null, amt_msat: 1_000n }) }), "btc", 25_000n, LN_INV);
    expect(mismatch.ok).toBe(false);
    const zero = await plan(mockRln({ decodelninvoice: async () => lnInvoice({ asset_id: null, asset_amount: null, amt_msat: null }) }), "btc", 25_000n, LN_INV);
    expect(zero.ok && zero.plan.route === "btc_lightning" && zero.plan.zeroAmountInvoice && zero.plan.amtMsat).toBe(25_000_000n);
    const rgbForBtc = await plan(mockRln({ decodelninvoice: async () => lnInvoice() }), "btc", 1000n, LN_INV);
    expect(rgbForBtc.ok).toBe(false);
  });
});

describe("planPayout: on-chain BTC (sendbtc)", () => {
  it("accepts a valid address for the node's network, above dust", async () => {
    const res = await plan(mockRln({}), "btc", 10_000n, REGTEST_ADDR);
    expect(res.ok && res.plan.route).toBe("btc_onchain");
    expect((await plan(mockRln({}), "btc", 100n, REGTEST_ADDR)).ok).toBe(false);
    expect((await plan(mockRln({}), ASSET, 10_000n, REGTEST_ADDR)).ok).toBe(false);
    expect((await plan(mockRln({}), "btc", 10_000n, "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq")).ok).toBe(false);
  });

  it("rejects destinations longer than the contract allows", async () => {
    expect((await plan(mockRln({}), "btc", 10_000n, `rgb:${"a".repeat(2100)}`)).ok).toBe(false);
  });
});

