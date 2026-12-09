import { decodePaymentSignatureHeader, type HTTPRequestContext, type PaymentOption, type RouteConfig, type RoutesConfig } from "@x402/core/http";
import type { FacilitatorClient } from "@x402/core/server";
import type { Network } from "@x402/core/types";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { paymentMiddlewareFromHTTPServer, x402HTTPResourceServer, x402ResourceServer } from "@x402/hono";
import type { Context, MiddlewareHandler, Next } from "hono";
import { getAddress, type Address, type Hex } from "viem";
import { parseBaseUnits } from "../amount.js";
import type { BridgeRules } from "../config.js";
import { parseExactEvmPayload } from "../evm/eip3009.js";
import type { PaymentRef } from "../flows/deposits.js";
import { errMsg, type Logger } from "../log.js";
import { bazaarIn, bazaarOut, bazaarRgbToUsdc, bazaarUsdcToRgb } from "./bazaar.js";
import { feeAccepts, toPaymentOption, usdcToRgbFee, type PayAsset } from "./pricing.js";

export const PAID_ROUTES = {
  in: "POST /v1/in",
  out: "POST /v1/out",
  usdcToRgb: "POST /v1/usdc-to-rgb",
  rgbToUsdc: "POST /v1/rgb-to-usdc",
} as const;

export interface GatewayDeps {
  network: Network;
  bridge: Address;
  rules: BridgeRules;
  publicUrl?: string;
  facilitator: FacilitatorClient;
  usdc: () => PayAsset;
  tokens: () => PayAsset[];
  /** Price of a B2 withdrawal: the wrapped token and amount + fee, from the (validated) body. */
  priceOut: (body: { asset: string; amount: bigint }) => { token: Address; name: string; total: bigint };
  onSettled: (p: { asset: Address; payer: Address; nonce: Hex; transaction: Hex }) => Promise<void>;
  log: Logger;
}

/** Decode the verified x402 payment that accompanies a request (v2 PAYMENT-SIGNATURE header). */
export function paymentRefFromHeader(header: string | undefined): PaymentRef | undefined {
  if (!header) return undefined;
  try {
    const payload = decodePaymentSignatureHeader(header);
    const auth = parseExactEvmPayload(payload.payload);
    if (!auth) return undefined;
    return { asset: getAddress(payload.accepted.asset), payer: auth.from, nonce: auth.nonce, validBefore: Number(auth.validBefore), amount: auth.value };
  } catch {
    return undefined;
  }
}

async function bodyOf(ctx: HTTPRequestContext): Promise<Record<string, unknown>> {
  const b = (await (ctx.adapter.getBody?.() as Promise<unknown> | unknown)) as unknown;
  if (!b || typeof b !== "object") throw new Error("request body must be a JSON object");
  return b as Record<string, unknown>;
}

/**
 * x402 payment layer built on @x402/hono + @x402/core + @x402/evm. One x402ResourceServer with the
 * official ExactEvmScheme; facilitation is routed per asset (USDC to the configured facilitator,
 * wrapped tokens to the bridge's own facilitator). The accept list of the fee endpoints includes
 * every wrapped token, so the middleware is rebuilt (hot-swapped) whenever a token is deployed.
 */
export class X402Gateway {
  readonly resourceServer: x402ResourceServer;
  private current: MiddlewareHandler | undefined;
  private building: Promise<void> | undefined;
  lastError: string | undefined;

  constructor(private readonly d: GatewayDeps) {
    this.resourceServer = new x402ResourceServer(d.facilitator).register(d.network, new ExactEvmScheme());
    this.resourceServer.onAfterSettle(async (ctx) => {
      const auth = parseExactEvmPayload(ctx.paymentPayload.payload);
      if (!auth) return;
      try {
        await d.onSettled({ asset: getAddress(ctx.requirements.asset), payer: auth.from, nonce: auth.nonce, transaction: ctx.result.transaction as Hex });
      } catch (e) {
        d.log.error("recording settled payment failed; reconciler will retry", { err: errMsg(e) });
      }
    });
    this.resourceServer.onSettleFailure(async (ctx) => {
      d.log.warn("x402 settlement failed", { asset: ctx.requirements.asset, err: errMsg(ctx.error) });
    });
  }

  private resource(path: string): string | undefined {
    return this.d.publicUrl ? `${this.d.publicUrl}${path}` : undefined;
  }

  /** Build the route table. Exposed for tests (x402 requirement construction). */
  routes(): RoutesConfig {
    const { network, bridge, rules } = this.d;
    const max = rules.x402.maxTimeoutSeconds;
    const usdc = this.d.usdc();
    const tokens = this.d.tokens();
    const common: Pick<RouteConfig, "mimeType" | "serviceName" | "tags"> = {
      mimeType: "application/json",
      serviceName: "rgb402 bridge",
      tags: ["rgb", "bitcoin", "lightning", "bridge", "base"],
    };
    const outOption: PaymentOption = {
      scheme: "exact",
      network,
      payTo: bridge,
      maxTimeoutSeconds: max,
      price: async (ctx) => {
        const body = await bodyOf(ctx);
        const q = this.d.priceOut({ asset: String(body.asset), amount: parseBaseUnits(body.amount) });
        return { asset: q.token, amount: q.total.toString(), extra: { name: q.name, version: "1" } };
      },
    };
    const usdcToRgbOption: PaymentOption = {
      scheme: "exact",
      network,
      payTo: bridge,
      maxTimeoutSeconds: max,
      price: async (ctx) => {
        const body = await bodyOf(ctx);
        const amount = parseBaseUnits(body.amount);
        return { asset: usdc.address, amount: (amount + usdcToRgbFee(amount, rules)).toString(), extra: { name: usdc.name, version: usdc.version } };
      },
    };
    return {
      [PAID_ROUTES.in]: {
        ...common,
        resource: this.resource("/v1/in"),
        description: "Bridge an RGB asset or BTC from Bitcoin (on-chain or Lightning) to Base: returns the invoice to pay; the wrapped token is minted to the recipient once the payment settles.",
        accepts: feeAccepts("in", usdc, tokens, rules).map((l) => toPaymentOption(l, bridge, network, max)),
        extensions: { ...bazaarIn },
      },
      [PAID_ROUTES.out]: {
        ...common,
        resource: this.resource("/v1/out"),
        description: "Bridge a wrapped rgb402 token from Base back to Bitcoin: pay amount + fee in the token itself (EIP-3009); the bridge burns it and pays the RGB invoice, BOLT11 invoice or BTC address.",
        accepts: outOption,
        extensions: { ...bazaarOut },
      },
      [PAID_ROUTES.usdcToRgb]: {
        ...common,
        resource: this.resource("/v1/usdc-to-rgb"),
        description: "Pay USDC on Base and receive USDC.rgb402 (an RGB IFA asset backed 1:1 by the bridge's USDC) at an RGB invoice.",
        accepts: usdcToRgbOption,
        extensions: { ...bazaarUsdcToRgb },
      },
      [PAID_ROUTES.rgbToUsdc]: {
        ...common,
        resource: this.resource("/v1/rgb-to-usdc"),
        description: "Redeem USDC.rgb402 for USDC on Base: returns an RGB invoice; USDC is sent to the recipient once the RGB transfer settles.",
        accepts: feeAccepts("rgb_to_usdc", usdc, tokens, rules).map((l) => toPaymentOption(l, bridge, network, max)),
        extensions: { ...bazaarRgbToUsdc },
      },
    };
  }

  /** (Re)build the middleware from the current token set. */
  async rebuild(): Promise<void> {
    const run = async () => {
      const httpServer = new x402HTTPResourceServer(this.resourceServer, this.routes());
      const mw = paymentMiddlewareFromHTTPServer(httpServer, undefined, undefined, false);
      await httpServer.initialize();
      this.current = mw;
      this.lastError = undefined;
    };
    this.building = run().catch((e) => {
      this.lastError = errMsg(e);
      this.d.log.error("x402 gateway build failed", { err: this.lastError });
    });
    await this.building;
  }

  /** Stable middleware that delegates to the latest build. */
  middleware(): MiddlewareHandler {
    return async (c: Context, next: Next) => {
      if (!this.current) {
        if (this.building) await this.building;
        if (!this.current) return c.json({ error: `payment layer unavailable: ${this.lastError ?? "initializing"}` }, 503);
      }
      return this.current(c, next);
    };
  }
}

