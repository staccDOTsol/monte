import type { FacilitatorClient } from "@x402/core/server";
import type {
  AssetAmount,
  Network,
  PaymentPayload,
  PaymentRequirements,
  Price,
  SchemeNetworkServer,
  SettleResponse,
  SupportedKind,
  SupportedResponse,
  VerifyResponse,
} from "@x402/core/types";

/**
 * STUB, NOT REGISTERED. Second x402 payment scheme for the bridge: RGB assets (and BTC) paid over
 * Lightning, modelled on the merged `exact` Lightning scheme (x402-foundation/x402
 * specs/schemes/exact/scheme_exact_lnbtc.md, 2026-09-23). Shape of that spec, as read on 2026-10-09:
 *
 *  - network: CAIP-2 `lnbtc:<first 32 hex chars of the genesis block hash>`
 *  - requirements: asset "BTC", amount in millisatoshis, payTo = 66-hex node pubkey (must sign the
 *    invoice), maxTimeoutSeconds = invoice expiry; extra = { assetTransferMethod?: "bolt11",
 *    paymentFlow: "upfront", invoice, requestHash, requestBindingProfile: "http:1" | "mcp:1",
 *    requestBindingParams }; the invoice description hash must equal requestHash.
 *  - payload: { preimage } (64 lowercase hex); no verify step (upfront flow).
 *  - settle: check accepted == requirements, decode + verify the invoice, sha256(preimage) ==
 *    payment hash, expiry policy (60 s skew), then insert `network:payment_hash` into a durable
 *    replay store; transaction = payment hash.
 *
 * RGB variant (this file): same flow, invoice issued by the bridge's RLN with lninvoice
 * { asset_id, asset_amount, amt_msat = HTLC_MIN_MSAT } (see lightning/policy.ts). Proposed
 * differences from lnbtc: `asset` = RGB asset id, `amount` = asset base units, extra.amtMsat = the
 * bitcoin carried by the HTLC. Settle additionally requires RLN getpayment(payment_hash) to report
 * an inbound Succeeded payment with the expected asset_id / asset_amount (the preimage alone proves
 * the bitcoin HTLC resolved, not which RGB allocation moved).
 *
 * Plugging in: register LnRgbExactServerScheme on the x402ResourceServer for the Lightning network
 * id, and add LnRgbFacilitator to AssetRoutingFacilitator (dispatching on `network`). The replay
 * store maps onto the existing x402_settlements table.
 */

export const LNBTC_NETWORKS = {
  mainnet: "lnbtc:000000000019d6689c085ae165831e93",
  testnet: "lnbtc:000000000933ea01ad0ee984209779ba",
  /** Regtest genesis 0f9188f1...: by the same rule (not listed in the spec). */
  regtest: "lnbtc:0f9188f13cb7b2c71f2a335e3a4fc328",
} as const satisfies Record<string, Network>;

export interface LnRgbRequirementsExtra {
  assetTransferMethod?: "bolt11";
  paymentFlow: "upfront";
  /** BOLT11 invoice issued by the bridge's RLN (lninvoice with asset_id/asset_amount). */
  invoice: string;
  /** 64 hex; the invoice description hash commits to it (request binding). */
  requestHash: string;
  requestBindingProfile: "http:1" | "mcp:1";
  requestBindingParams: Record<string, unknown>;
  /** RGB variant: msat carried with the asset (>= HTLC_MIN_MSAT). */
  amtMsat?: string;
}

export interface LnRgbPayload {
  /** 64 lowercase hex: preimage of the invoice payment hash, the proof of payment. */
  preimage: string;
}

/** Issues invoices and reports inbound payments; implemented by the bridge with RlnApi. */
export interface LnInvoiceIssuer {
  issue(input: { rgbAssetId: string; assetAmount?: bigint; amtMsat: bigint; expirySec: number; descriptionHash: string }): Promise<{
    invoice: string;
    paymentHash: string;
  }>;
  status(paymentHash: string): Promise<{ status: "Pending" | "Succeeded" | "Failed"; assetId?: string; assetAmount?: bigint; amtMsat?: bigint }>;
}

const notImplemented = (what: string): never => {
  throw new Error(`lnrgb x402 scheme is a stub: ${what} not implemented`);
};

export class LnRgbExactServerScheme implements SchemeNetworkServer {
  readonly scheme = "exact";
  readonly defaultAssetTransferMethod = "bolt11";
  readonly paymentFlows = { bolt11: { supported: ["upfront"] as const, default: "upfront" as const } };

  constructor(readonly issuer: LnInvoiceIssuer) {}

  parsePrice(_price: Price, _network: Network): Promise<AssetAmount> {
    return notImplemented("parsePrice");
  }

  enhancePaymentRequirements(_req: PaymentRequirements, _kind: SupportedKind, _ext: string[]): Promise<PaymentRequirements> {
    return notImplemented("enhancePaymentRequirements (issue the RLN invoice into extra.invoice)");
  }
}

export class LnRgbFacilitator implements FacilitatorClient {
  constructor(
    readonly network: Network,
    readonly issuer: LnInvoiceIssuer,
  ) {}

  verify(_payload: PaymentPayload, _req: PaymentRequirements): Promise<VerifyResponse> {
    return notImplemented("verify (the upfront flow has no verify step)");
  }

  settle(_payload: PaymentPayload, _req: PaymentRequirements): Promise<SettleResponse> {
    return notImplemented("settle (sha256(preimage) == payment hash, RLN inbound payment Succeeded with asset, replay store)");
  }

  async getSupported(): Promise<SupportedResponse> {
    return { kinds: [], extensions: [], signers: {} };
  }
}

