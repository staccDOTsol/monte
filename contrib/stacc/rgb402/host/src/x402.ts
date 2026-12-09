import type { Context, MiddlewareHandler, Next } from "hono";
import { paymentMiddlewareFromHTTPServer, x402HTTPResourceServer, x402ResourceServer } from "@x402/hono";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { ExactEvmScheme as ExactEvmFacilitatorScheme } from "@x402/evm/exact/facilitator";
import { toFacilitatorEvmSigner } from "@x402/evm";
import { HTTPFacilitatorClient, type FacilitatorClient } from "@x402/core/server";
import { x402Facilitator } from "@x402/core/facilitator";
import { decodePaymentSignatureHeader, type PaymentOption, type RoutesConfig } from "@x402/core/http";
import type { PaymentPayload, PaymentRequirements, SettleResponse, SupportedResponse, VerifyResponse } from "@x402/core/types";
import { bazaarResourceServerExtension, declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { createWalletClient, getAddress, http, isAddressEqual, parseAbi, publicActions, zeroAddress, type Address, type PublicClient } from "viem";
import type { LocalAccount } from "viem/accounts";
import type { PaymentGate } from "./payments.js";

// Spec line 1: x402 on Base rents TEE compute. Spec line 4: assets on either
// side pay for it. One payment = one lease block of `leaseHours`, accepted in
//   - USDC (x402 `exact`, EIP-3009), settled by the configured facilitator, and
//   - every rgb402 wrapped token listed in X402_TOKEN_PRICES_JSON (EIP-3009 too,
//     so the official `exact` client pays them unchanged), self-facilitated.
// "self" facilitation runs the official @x402/core facilitator with the official
// @x402/evm exact scheme in-process, paying gas from the host's attested
// facilitator key. Leases use the x402 "upfront" payment flow: the payment is
// settled on chain before the handler grants or extends anything.

export const BASE_SEPOLIA_USDC = { address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as Address, name: "USDC", version: "2", decimals: 6 };

export interface Eip3009Asset {
  address: Address;
  name: string;
  version: string;
  decimals: number;
  rgbAssetId?: string;
  symbol?: string;
}

export interface X402Config {
  network: `eip155:${number}`;
  payTo: Address;
  facilitatorUrl: string; // URL, or "self"
  pricePerLeaseUsd: number;
  leaseHours: number;
  usdc?: Address; // USDC_ADDRESS (required off Base Sepolia)
  factory?: Address; // for wrapped-token pricing
  tokenPrices: Record<string, string>; // rgbAssetId -> base units per lease
  publicClient?: PublicClient;
  facilitatorAccount?: LocalAccount; // self-facilitation gas key
  log?: (m: string) => void;
}

const erc20 = parseAbi([
  "function name() view returns (string)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function version() view returns (string)",
]);
const factoryAbi = parseAbi(["function tokenOf(string rgbAssetId) view returns (address)"]);

function selfFacilitator(cfg: X402Config): FacilitatorClient {
  if (!cfg.publicClient || !cfg.facilitatorAccount) throw new Error("self facilitation needs EVM_RPC_URL and a facilitator key");
  const chain = cfg.publicClient.chain!;
  const wallet = createWalletClient({ account: cfg.facilitatorAccount, chain, transport: http(chain.rpcUrls.default.http[0]) }).extend(publicActions);
  const signer = toFacilitatorEvmSigner(wallet as never);
  const f = new x402Facilitator().register(cfg.network, new ExactEvmFacilitatorScheme(signer));
  return {
    verify: (p, r) => f.verify(p, r),
    settle: (p, r) => f.settle(p, r),
    getSupported: async () => f.getSupported() as SupportedResponse,
  };
}

// x402ResourceServer maps facilitators by (network, scheme) only, so per-asset
// routing lives here: USDC to the configured facilitator, wrapped tokens to self.
class RoutingFacilitator implements FacilitatorClient {
  constructor(
    private usdc: Address,
    private upstream: FacilitatorClient | undefined,
    private self: FacilitatorClient | undefined,
  ) {}
  private pick(req: PaymentRequirements): FacilitatorClient {
    const isUsdc = isAddressEqual(getAddress(req.asset), this.usdc);
    const f = isUsdc ? (this.upstream ?? this.self) : this.self;
    if (!f) throw new Error(`no facilitator for asset ${req.asset}`);
    return f;
  }
  verify(p: PaymentPayload, r: PaymentRequirements): Promise<VerifyResponse> {
    return this.pick(r).verify(p, r);
  }
  settle(p: PaymentPayload, r: PaymentRequirements): Promise<SettleResponse> {
    return this.pick(r).settle(p, r);
  }
  async getSupported(): Promise<SupportedResponse> {
    const parts = await Promise.all([this.upstream?.getSupported(), this.self?.getSupported()]);
    const ok = parts.filter((x): x is SupportedResponse => !!x);
    return {
      kinds: ok.flatMap((s) => s.kinds),
      extensions: [...new Set(ok.flatMap((s) => s.extensions))],
      signers: Object.assign({}, ...ok.map((s) => s.signers)),
    } as SupportedResponse;
  }
}

export class X402Rental {
  readonly resourceServer: x402ResourceServer;
  usdc?: Eip3009Asset;
  private tokens = new Map<string, Eip3009Asset>(); // rgbAssetId -> token
  private lastResolve = 0;
  private current?: MiddlewareHandler;
  private signature = "";
  private building?: Promise<void>;
  private settled = new Map<string, { tx: string; at: number }>();
  lastError?: string;

  constructor(readonly cfg: X402Config) {
    const self = cfg.facilitatorAccount && cfg.publicClient ? selfFacilitator(cfg) : undefined;
    const upstream = cfg.facilitatorUrl === "self" ? undefined : new HTTPFacilitatorClient({ url: cfg.facilitatorUrl });
    const usdcAddr = cfg.usdc ?? (cfg.network === "eip155:84532" ? BASE_SEPOLIA_USDC.address : zeroAddress);
    this.resourceServer = new x402ResourceServer(new RoutingFacilitator(usdcAddr, upstream, self))
      .register(cfg.network, new ExactEvmScheme())
      .registerExtension(bazaarResourceServerExtension);
    this.resourceServer.onAfterSettle(async (ctx) => {
      const auth = (ctx.paymentPayload.payload as { authorization?: { from?: string; nonce?: string } }).authorization;
      if (auth?.from && auth.nonce) this.settled.set(settlementKey(ctx.requirements.asset, auth.from, auth.nonce), { tx: ctx.result.transaction, at: Date.now() });
    });
  }

  get selfFacilitatorAddress(): Address | undefined {
    return this.cfg.facilitatorAccount?.address;
  }

  async init(): Promise<void> {
    const pc = this.cfg.publicClient;
    if (this.cfg.usdc && pc) {
      const [name, decimals] = await Promise.all([
        pc.readContract({ address: this.cfg.usdc, abi: erc20, functionName: "name" }),
        pc.readContract({ address: this.cfg.usdc, abi: erc20, functionName: "decimals" }),
      ]);
      const version = await pc.readContract({ address: this.cfg.usdc, abi: erc20, functionName: "version" }).catch(() => "2");
      this.usdc = { address: this.cfg.usdc, name, version, decimals };
    } else if (this.cfg.network === "eip155:84532") {
      this.usdc = BASE_SEPOLIA_USDC;
    }
    await this.refresh(true);
  }

  // Resolve configured wrapped tokens (deployed lazily by the bridge on first deposit).
  private async resolveTokens(force: boolean): Promise<void> {
    const pc = this.cfg.publicClient;
    if (!pc || !this.cfg.factory) return;
    if (!force && Date.now() - this.lastResolve < 5_000) return;
    this.lastResolve = Date.now();
    for (const id of Object.keys(this.cfg.tokenPrices)) {
      if (this.tokens.has(id)) continue;
      try {
        const token = await pc.readContract({ address: this.cfg.factory, abi: factoryAbi, functionName: "tokenOf", args: [id] });
        if (token === zeroAddress) continue;
        const [name, decimals, symbol] = await Promise.all([
          pc.readContract({ address: token, abi: erc20, functionName: "name" }),
          pc.readContract({ address: token, abi: erc20, functionName: "decimals" }),
          pc.readContract({ address: token, abi: erc20, functionName: "symbol" }),
        ]);
        this.tokens.set(id, { address: getAddress(token), name, version: "1", decimals, rgbAssetId: id, symbol });
        this.cfg.log?.(`x402: accepting wrapped ${symbol} (${id}) at ${token} for leases`);
      } catch (e) {
        this.cfg.log?.(`x402: could not resolve wrapped token for ${id}: ${(e as Error).message}`);
      }
    }
  }

  // The accept list, in the order clients see it: USDC first, then wrapped tokens.
  acceptedAssets(): Array<{ asset: Eip3009Asset; amount: bigint }> {
    const out: Array<{ asset: Eip3009Asset; amount: bigint }> = [];
    if (this.usdc) out.push({ asset: this.usdc, amount: BigInt(Math.round(this.cfg.pricePerLeaseUsd * 10 ** this.usdc.decimals)) });
    for (const [id, t] of this.tokens) out.push({ asset: t, amount: BigInt(this.cfg.tokenPrices[id]!) });
    return out;
  }

  routes(): RoutesConfig {
    const accepts: PaymentOption[] = this.acceptedAssets().map(({ asset, amount }) => ({
      scheme: "exact",
      network: this.cfg.network,
      payTo: this.cfg.payTo,
      maxTimeoutSeconds: 300,
      price: { asset: asset.address, amount: amount.toString(), extra: { name: asset.name, version: asset.version, paymentFlow: "upfront" } },
    }));
    return {
      "POST /covenants": {
        accepts,
        description: `Rent a TEE covenant on rgb402 for ${this.cfg.leaseHours}h: an attested app that custodies RGB/BTC and acts only by its hashed ruleset.`,
        mimeType: "application/json",
        extensions: declareDiscoveryExtension({
          bodyType: "json",
          input: { ruleset: { kind: "vault", version: 1, name: "my vault", params: {}, policy: { rules: [] }, lease: { graceSeconds: 600, exitActions: [] } } },
          inputSchema: { type: "object", required: ["ruleset"], properties: { ruleset: { type: "object" } } },
          output: { example: { id: "<covenantHash>", evm_address: "0x...", rln_pubkey: "02...", phase: "active" } },
        }),
      },
      "POST /covenants/*": {
        accepts,
        description: `Extend an rgb402 covenant lease by ${this.cfg.leaseHours}h (USDC or an rgb402 wrapped token).`,
        mimeType: "application/json",
      },
    } as unknown as RoutesConfig;
  }

  async refresh(force = false): Promise<void> {
    await this.resolveTokens(force);
    const sig = this.acceptedAssets().map((a) => `${a.asset.address}:${a.amount}`).join(",");
    if (!force && sig === this.signature && this.current) return;
    const run = async () => {
      const httpServer = new x402HTTPResourceServer(this.resourceServer, this.routes());
      const mw = paymentMiddlewareFromHTTPServer(httpServer, undefined, undefined, false);
      await httpServer.initialize();
      this.current = mw;
      this.signature = sig;
      this.lastError = undefined;
    };
    this.building = run().catch((e) => {
      this.lastError = (e as Error).message;
      this.cfg.log?.(`x402 middleware build failed: ${this.lastError}`);
    });
    await this.building;
  }

  // Stable middleware; the accept list is rebuilt when a wrapped token appears.
  middleware(): MiddlewareHandler {
    return async (c: Context, next: Next) => {
      if (c.req.method === "POST" && c.req.path.startsWith("/covenants")) await this.refresh();
      if (!this.current) return c.json({ error: `payment layer unavailable: ${this.lastError ?? "initializing"}` }, 503);
      return this.current(c, next);
    };
  }

  settlementTx(asset: string, payer: string, nonce: string): string | undefined {
    const now = Date.now();
    for (const [k, v] of this.settled) if (now - v.at > 3_600_000) this.settled.delete(k);
    return this.settled.get(settlementKey(asset, payer, nonce))?.tx;
  }

  // With the middleware in front, reaching the handler means the payment settled.
  gate(): PaymentGate {
    return async (c, _usd, _purpose) => {
      const header = c.req.header("PAYMENT-SIGNATURE") ?? c.req.header("X-PAYMENT");
      if (!header) return c.json({ error: "payment required" }, 402);
      const payload = decodePaymentSignatureHeader(header);
      const auth = (payload.payload as { authorization?: { from?: string; nonce?: string; value?: string } }).authorization;
      const asset = getAddress(payload.accepted.asset);
      const line = this.acceptedAssets().find((a) => isAddressEqual(a.asset.address, asset));
      if (!auth?.from || !auth.nonce || !line) return c.json({ error: "unsupported payment payload" }, 402);
      return {
        receiptId: `x402:${settlementKey(asset, auth.from, auth.nonce)}`,
        usd: line.asset.rgbAssetId ? 0 : this.cfg.pricePerLeaseUsd,
        asset,
        payer: getAddress(auth.from),
        amount: payload.accepted.amount,
        tx: this.settlementTx(asset, auth.from, auth.nonce),
        rgbAssetId: line.asset.rgbAssetId,
      };
    };
  }

  describe() {
    return {
      network: this.cfg.network,
      pay_to: this.cfg.payTo,
      lease_hours: this.cfg.leaseHours,
      facilitator: this.cfg.facilitatorUrl,
      self_facilitator: this.selfFacilitatorAddress ?? null,
      accepts: this.acceptedAssets().map(({ asset, amount }) => ({
        asset: asset.address,
        symbol: asset.symbol ?? asset.name,
        rgb_asset_id: asset.rgbAssetId ?? null,
        amount: amount.toString(),
        decimals: asset.decimals,
        eip712: { name: asset.name, version: asset.version },
      })),
    };
  }
}

function settlementKey(asset: string, payer: string, nonce: string): string {
  return `${asset.toLowerCase()}:${payer.toLowerCase()}:${nonce.toLowerCase()}`;
}

