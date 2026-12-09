import type { Context } from "hono";
import type { Store } from "./store.js";

export interface Paid {
  receiptId: string;
  usd: number;
  asset: string; // "usdc:base", "<wrapped token address>", or "lnrgb:<asset id>"
  payer?: string;
  amount?: string; // base units of `asset`
  tx?: string; // settlement transaction
  rgbAssetId?: string; // set when paid with an rgb402 wrapped token
}

// Returns Paid when the request carries a valid payment for `usd`, otherwise a
// 402 Response describing what to pay. The x402 implementation (USDC on Base,
// rgb402 wrapped tokens self-facilitated via EIP-3009, RGB over Lightning) plugs
// in here; until then only the dev gate exists.
export type PaymentGate = (c: Context, usd: number, purpose: string) => Promise<Paid | Response>;

// Dev only: accepts `x-dev-payment: <unique id>` when RGB402_DEV_PAYMENTS=1.
export function devPaymentGate(store: Store): PaymentGate {
  return async (c, usd, purpose) => {
    const id = c.req.header("x-dev-payment");
    if (process.env.RGB402_DEV_PAYMENTS !== "1" || !id) {
      return c.json({ x402Version: 2, error: "payment required", accepts: [], purpose, usd }, 402);
    }
    if (!store.recordPayment(`dev:${id}`, null, purpose, { usd })) return c.json({ error: "payment replayed" }, 409);
    return { receiptId: `dev:${id}`, usd, asset: "dev" };
  };
}

