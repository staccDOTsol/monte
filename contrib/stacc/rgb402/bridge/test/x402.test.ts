import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import type { FacilitatorClient } from "@x402/core/server";
import type { PaymentRequirements } from "@x402/core/types";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { Hono } from "hono";
import { decodeFunctionData, encodeAbiParameters, keccak256, toHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeEach, describe, expect, it } from "vitest";
import { Store } from "../src/core/db/store.js";
import { tokenAbi } from "../src/core/evm/abi.js";
import type { EvmTxSender, SendResult } from "../src/core/evm/txSender.js";
import { silentLogger } from "../src/core/log.js";
import { PAID_ROUTES, paymentRefFromHeader, X402Gateway } from "../src/core/x402/gateway.js";
import { feeAccepts, outFee, usdcToRgbFee, type PayAsset } from "../src/core/x402/pricing.js";
import { AssetRoutingFacilitator } from "../src/core/x402/routingFacilitator.js";
import { SelfFacilitator } from "../src/core/x402/selfFacilitator.js";
import { BRIDGE, TOKEN_BTC, USDC, fakePublicClient, rules } from "./helpers.js";

const NETWORK = "eip155:84532" as const;
const usdc: PayAsset = { address: USDC, name: "USDC", version: "2", decimals: 6, symbol: "USDC" };
const wbtc: PayAsset = { address: TOKEN_BTC, name: "Bitcoin", version: "1", decimals: 8, rgbAssetId: "btc", symbol: "BTC" };
const payer = privateKeyToAccount(generatePrivateKey());

/** Sender that "mines" transferWithAuthorization calls, emitting the Transfer the facilitator checks. */
class MiningSender {
  sent: string[] = [];
  async send(key: string, call: { to: Hex; data: Hex }): Promise<SendResult> {
    this.sent.push(key);
    const { args } = decodeFunctionData({ abi: tokenAbi, data: call.data }) as { args: readonly unknown[] };
    const [from, to, value] = args as [Hex, Hex, bigint];
    const pad = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
    const hash = keccak256(toHex(key));
    const receipt = {
      status: "success",
      transactionHash: hash,
      blockNumber: 7n,
      logs: [
        {
          address: call.to,
          topics: [keccak256(toHex("Transfer(address,address,uint256)")), pad(from), pad(to)],
          data: encodeAbiParameters([{ type: "uint256" }], [value]),
          blockNumber: 7n,
          transactionHash: hash,
          logIndex: 0,
          blockHash: `0x${"00".repeat(32)}`,
          transactionIndex: 0,
          removed: false,
        },
      ],
    };
    return { hash, status: "success", blockNumber: 7n, receipt } as unknown as SendResult;
  }
  async lookup() {
    return undefined;
  }
}

class FakeUpstream implements FacilitatorClient {
  settled: PaymentRequirements[] = [];
  async verify() {
    return { isValid: true, payer: payer.address };
  }
  async settle(_p: unknown, req: PaymentRequirements) {
    this.settled.push(req);
    return { success: true, transaction: `0x${"cd".repeat(32)}`, network: NETWORK, payer: payer.address };
  }
  async getSupported() {
    return { kinds: [{ x402Version: 2, scheme: "exact", network: NETWORK }], extensions: [], signers: {} };
  }
}

function setup() {
  const r = rules();
  const sender = new MiningSender();
  const self = new SelfFacilitator({
    network: NETWORK,
    chainId: 84532,
    bridge: BRIDGE,
    store: new Store(":memory:"),
    sender: sender as unknown as EvmTxSender,
    publicClient: fakePublicClient({ read: (fn) => (fn === "balanceOf" ? 10n ** 18n : false) }),
    resolveAsset: (a) => (a.toLowerCase() === TOKEN_BTC.toLowerCase() ? wbtc : undefined),
    minValiditySec: 30,
    leaseGuard: () => {},
    log: silentLogger,
  });
  const upstream = new FakeUpstream();
  const settled: Array<{ asset: string; nonce: string; transaction: string }> = [];
  const gw = new X402Gateway({
    network: NETWORK,
    bridge: BRIDGE,
    rules: r,
    publicUrl: "https://bridge.example",
    facilitator: new AssetRoutingFacilitator(NETWORK, USDC, self, upstream, silentLogger),
    usdc: () => usdc,
    tokens: () => [wbtc],
    priceOut: ({ amount }) => ({ token: TOKEN_BTC, name: "Bitcoin", total: amount + outFee(amount, r) }),
    onSettled: async (p) => {
      settled.push(p);
    },
    log: silentLogger,
  });
  const app = new Hono();
  const handlerRefs: unknown[] = [];
  for (const path of ["/v1/in", "/v1/out", "/v1/usdc-to-rgb", "/v1/rgb-to-usdc"]) {
    app.post(path, gw.middleware(), async (c) => {
      handlerRefs.push(paymentRefFromHeader(c.req.header("payment-signature")));
      return c.json({ ok: true, body: await c.req.json() }, 201);
    });
  }
  return { r, gw, app, sender, upstream, settled, handlerRefs };
}

async function post(app: Hono, path: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}

describe("x402 payment requirements construction", () => {
  let s: ReturnType<typeof setup>;
  beforeEach(async () => {
    s = setup();
    await s.gw.rebuild();
  });

  it("fee endpoints accept USDC and every wrapped token (spec line 4)", async () => {
    const lines = feeAccepts("in", usdc, [wbtc], s.r);
    expect(lines.map((l) => [l.asset.address, l.amount])).toEqual([
      [USDC, 10_000n],
      [TOKEN_BTC, 20n],
    ]);
    const routes = s.gw.routes() as Record<string, { accepts: unknown }>;
    const reqs = await s.gw.resourceServer.buildPaymentRequirementsFromOptions(routes[PAID_ROUTES.in]!.accepts as never, {});
    expect(reqs).toEqual([
      { scheme: "exact", network: NETWORK, asset: USDC, amount: "10000", payTo: BRIDGE, maxTimeoutSeconds: 300, extra: { name: "USDC", version: "2" } },
      { scheme: "exact", network: NETWORK, asset: TOKEN_BTC, amount: "20", payTo: BRIDGE, maxTimeoutSeconds: 300, extra: { name: "Bitcoin", version: "1" } },
    ]);
  });

  it("unlisted wrapped tokens use the ruleset default; a null default excludes them", () => {
    const other: PayAsset = { ...wbtc, address: "0x6666666666666666666666666666666666666666", rgbAssetId: "rgb:xyz", symbol: "XYZ" };
    expect(feeAccepts("rgb_to_usdc", usdc, [other], rules({ pricing: { tokenFeeDefault: "7" } })).map((l) => l.amount)).toEqual([10_000n, 7n]);
    expect(feeAccepts("rgb_to_usdc", usdc, [other], rules({ pricing: { tokenFeeDefault: null } })).map((l) => l.amount)).toEqual([10_000n]);
  });

  it("POST /v1/out answers 402 priced in the wrapped token itself (amount + fee, payTo bridge) with Bazaar metadata", async () => {
    const res = await post(s.app, "/v1/out", { asset: "btc", amount: "100000", destination: "bcrt1qnc5y6j6dmejrkwy93farhvpezk0lf46gk7aecs" });
    expect(res.status).toBe(402);
    const pr = decodePaymentRequiredHeader(res.headers.get("PAYMENT-REQUIRED")!);
    expect(pr.x402Version).toBe(2);
    expect(pr.accepts).toHaveLength(1);
    expect(pr.accepts[0]).toMatchObject({ scheme: "exact", network: NETWORK, asset: TOKEN_BTC, amount: (100_000n + outFee(100_000n, s.r)).toString(), payTo: BRIDGE, extra: { name: "Bitcoin", version: "1" } });
    expect(pr.resource.url).toBe("https://bridge.example/v1/out");
    const bazaar = pr.extensions?.bazaar as { info: { input: { method?: string; bodyType: string } }; schema: unknown } | undefined;
    expect(bazaar?.info.input.bodyType).toBe("json");
    expect(bazaar?.info.input.method).toBe("POST");
    expect(bazaar?.schema).toBeDefined();
  });

  it("POST /v1/usdc-to-rgb is priced in USDC for amount + fee", async () => {
    const res = await post(s.app, "/v1/usdc-to-rgb", { amount: "2500000", destination: "rgb:..." });
    expect(res.status).toBe(402);
    const pr = decodePaymentRequiredHeader(res.headers.get("PAYMENT-REQUIRED")!);
    expect(pr.accepts[0]).toMatchObject({ asset: USDC, amount: (2_500_000n + usdcToRgbFee(2_500_000n, s.r)).toString(), payTo: BRIDGE, extra: { name: "USDC", version: "2" } });
  });
});

describe("x402 end to end with the official client (@x402/core + @x402/evm)", () => {
  it("pays /v1/out in the wrapped token; the bridge self-facilitates (verify + transferWithAuthorization)", async () => {
    const s = setup();
    await s.gw.rebuild();
    const body = { asset: "btc", amount: "100000", destination: "bcrt1qnc5y6j6dmejrkwy93farhvpezk0lf46gk7aecs" };
    const first = await post(s.app, "/v1/out", body);
    const pr = decodePaymentRequiredHeader(first.headers.get("PAYMENT-REQUIRED")!);

    const client = x402Client.fromConfig({ schemes: [{ network: NETWORK, client: new ExactEvmScheme(payer) }], spendControls: false });
    const paymentPayload = await client.createPaymentPayload(pr);
    const paid = await post(s.app, "/v1/out", body, { "PAYMENT-SIGNATURE": encodePaymentSignatureHeader(paymentPayload) });
    expect(paid.status).toBe(201);
    const settle = decodePaymentResponseHeader(paid.headers.get("PAYMENT-RESPONSE")!);
    expect(settle.success).toBe(true);
    expect(s.sender.sent).toHaveLength(1);
    expect(s.upstream.settled).toHaveLength(0);
    expect(s.settled).toHaveLength(1);
    expect(s.settled[0]!.asset.toLowerCase()).toBe(TOKEN_BTC.toLowerCase());
    const ref = s.handlerRefs[0] as { payer: string; amount: bigint };
    expect(ref.payer).toBe(payer.address);
    expect(ref.amount).toBe(100_000n + outFee(100_000n, s.r));
  });

  it("pays the /v1/in fee in a wrapped token (self) or in USDC (external facilitator)", async () => {
    const s = setup();
    await s.gw.rebuild();
    const body = { asset: "btc", amount: "1000", recipient: payer.address, rail: "lightning" };
    const pr = decodePaymentRequiredHeader((await post(s.app, "/v1/in", body)).headers.get("PAYMENT-REQUIRED")!);
    expect(pr.accepts.map((a) => a.asset)).toEqual([USDC, TOKEN_BTC]);

    const withToken = x402Client.fromConfig({
      schemes: [{ network: NETWORK, client: new ExactEvmScheme(payer) }],
      spendControls: false,
      paymentRequirementsSelector: (_v, reqs) => reqs.find((r) => r.asset === TOKEN_BTC)!,
    });
    const r1 = await post(s.app, "/v1/in", body, { "PAYMENT-SIGNATURE": encodePaymentSignatureHeader(await withToken.createPaymentPayload(pr)) });
    expect(r1.status).toBe(201);
    expect(s.sender.sent).toHaveLength(1);

    const withUsdc = x402Client.fromConfig({ schemes: [{ network: NETWORK, client: new ExactEvmScheme(payer) }] });
    const r2 = await post(s.app, "/v1/in", body, { "PAYMENT-SIGNATURE": encodePaymentSignatureHeader(await withUsdc.createPaymentPayload(pr)) });
    expect(r2.status).toBe(201);
    expect(s.upstream.settled.map((q) => q.asset)).toEqual([USDC]);
    expect(s.sender.sent).toHaveLength(1);
  });

  it("rejects a payment signed for a different amount", async () => {
    const s = setup();
    await s.gw.rebuild();
    const body = { asset: "btc", amount: "100000", destination: "bcrt1qnc5y6j6dmejrkwy93farhvpezk0lf46gk7aecs" };
    const pr = decodePaymentRequiredHeader((await post(s.app, "/v1/out", body)).headers.get("PAYMENT-REQUIRED")!);
    const client = x402Client.fromConfig({ schemes: [{ network: NETWORK, client: new ExactEvmScheme(payer) }], spendControls: false });
    const payload = await client.createPaymentPayload(pr);
    const cheaper = { ...body, amount: "99999" };
    const res = await post(s.app, "/v1/out", cheaper, { "PAYMENT-SIGNATURE": encodePaymentSignatureHeader(payload) });
    expect(res.status).toBe(402);
    expect(s.sender.sent).toHaveLength(0);
  });
});

