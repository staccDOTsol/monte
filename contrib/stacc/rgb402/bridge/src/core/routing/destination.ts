import { big, small } from "../amount.js";
import { addressToScript } from "../btc/address.js";
import type { BridgeRules } from "../config.js";
import type { Route } from "../db/store.js";
import { BTC_ASSET_ID, MAX_DESTINATION_BYTES } from "../evm/abi.js";
import { errMsg } from "../log.js";
import { isRlnError } from "../rln/client.js";
import type { BitcoinNetwork, RlnApi } from "../rln/types.js";

export type DestinationKind = "rgb_invoice" | "ln_invoice" | "btc_address";

/** Cheap syntactic classification (no RLN call). */
export function classifyDestination(destination: string): DestinationKind | undefined {
  const d = destination.trim();
  if (d.startsWith("rgb:")) return "rgb_invoice";
  const ln = d.toLowerCase().replace(/^lightning:/, "");
  if (/^ln(bc|tb|tbs|bcrt|sb)[0-9a-z]*1[02-9ac-hj-np-z]+$/.test(ln)) return "ln_invoice";
  if (/^(bc1|tb1|bcrt1)[02-9ac-hj-np-z]{8,87}$/i.test(d) || /^[123mn][1-9A-HJ-NP-Za-km-z]{25,39}$/.test(d)) return "btc_address";
  return undefined;
}

export type PayoutPlan =
  | {
      route: "rgb_onchain";
      assetId: string;
      amount: bigint;
      recipientId: string;
      witness: boolean;
      transportEndpoints: string[];
      expiresAt: number | null;
    }
  | { route: "rgb_lightning"; assetId: string; amount: bigint; invoice: string; amtMsat: bigint; paymentHash: string; expiresAt: number }
  | { route: "btc_onchain"; amount: bigint; address: string }
  | { route: "btc_lightning"; amount: bigint; invoice: string; amtMsat: bigint; zeroAmountInvoice: boolean; paymentHash: string; expiresAt: number };

export type PlanResult = { ok: true; plan: PayoutPlan } | { ok: false; reason: string; retryable: boolean };

const DUST_SATS = 546n;
const EXPIRY_MARGIN_SEC = 60;

function reject(reason: string, retryable = false): PlanResult {
  return { ok: false, reason, retryable };
}

/**
 * Decode and validate a payout destination for `amount` of `asset` before anything is burned or
 * paid. Invoices are decoded by RLN itself (decodergbinvoice / decodelninvoice) so the bridge
 * validates exactly what RLN will act on.
 */
export async function planPayout(
  rln: RlnApi,
  input: { asset: string; amount: bigint; destination: string; network: BitcoinNetwork; nowSec: number; rules: BridgeRules },
): Promise<PlanResult> {
  const { asset, amount, network, nowSec, rules } = input;
  const destination = input.destination.trim();
  if (Buffer.byteLength(destination) === 0 || Buffer.byteLength(destination) > MAX_DESTINATION_BYTES) return reject("destination length out of range");
  const kind = classifyDestination(destination);
  if (!kind) return reject("destination is not an RGB invoice, a BOLT11 invoice or a BTC address");

  if (kind === "btc_address") {
    if (asset !== BTC_ASSET_ID) return reject("a BTC address can only receive btc");
    const check = addressToScript(destination, network);
    if (!check.ok) return reject(`invalid BTC address: ${check.reason}`);
    if (amount < DUST_SATS) return reject(`on-chain BTC payouts must be at least ${DUST_SATS} sats`);
    return { ok: true, plan: { route: "btc_onchain", amount, address: destination } };
  }

  if (kind === "rgb_invoice") {
    if (asset === BTC_ASSET_ID) return reject("an RGB invoice cannot receive btc; use a BTC address or a BOLT11 invoice");
    let inv;
    try {
      inv = await rln.decodergbinvoice({ invoice: destination });
    } catch (e) {
      if (isRlnError(e)) return reject(`invalid RGB invoice: ${e.message}`);
      return reject(`could not decode RGB invoice: ${errMsg(e)}`, true);
    }
    if (inv.network !== network) return reject(`RGB invoice is for ${inv.network}, bridge runs on ${network}`);
    if (inv.asset_id && inv.asset_id !== asset) return reject(`RGB invoice is for asset ${inv.asset_id}, not ${asset}`);
    if (inv.asset_schema && inv.asset_schema === "Uda") return reject("RGB invoice is for a non-fungible asset");
    const a = inv.assignment;
    if (a.type === "Fungible") {
      if (big(a.value) !== amount) return reject(`RGB invoice requests ${big(a.value)} but the payout amount is ${amount}`);
    } else if (a.type !== "Any") return reject(`RGB invoice assignment ${a.type} is not payable by the bridge`);
    const exp = inv.expiration_timestamp === null || inv.expiration_timestamp === undefined ? null : small(inv.expiration_timestamp);
    if (exp !== null && exp <= nowSec + EXPIRY_MARGIN_SEC) return reject("RGB invoice is expired or about to expire");
    if (inv.transport_endpoints.length === 0) return reject("RGB invoice has no transport endpoints (out-of-band delivery is not supported)");
    return {
      ok: true,
      plan: {
        route: "rgb_onchain",
        assetId: asset,
        amount,
        recipientId: inv.recipient_id,
        witness: inv.recipient_type === "Witness",
        transportEndpoints: inv.transport_endpoints,
        expiresAt: exp,
      },
    };
  }

  // BOLT11
  const invoice = destination.replace(/^lightning:/i, "");
  let ln;
  try {
    ln = await rln.decodelninvoice({ invoice });
  } catch (e) {
    if (isRlnError(e)) return reject(`invalid Lightning invoice: ${e.message}`);
    return reject(`could not decode Lightning invoice: ${errMsg(e)}`, true);
  }
  if (ln.network !== network) return reject(`Lightning invoice is for ${ln.network}, bridge runs on ${network}`);
  const expiresAt = small(ln.timestamp) + small(ln.expiry_sec);
  if (expiresAt <= nowSec + EXPIRY_MARGIN_SEC) return reject("Lightning invoice is expired or about to expire");
  const amtMsat = ln.amt_msat === null || ln.amt_msat === undefined ? null : big(ln.amt_msat);

  if (asset === BTC_ASSET_ID) {
    if (ln.asset_id) return reject("Lightning invoice requests an RGB asset, payout asset is btc");
    const wanted = amount * 1000n;
    if (amtMsat !== null && amtMsat !== wanted) return reject(`Lightning invoice requests ${amtMsat} msat but the payout is ${wanted} msat`);
    return { ok: true, plan: { route: "btc_lightning", amount, invoice, amtMsat: wanted, zeroAmountInvoice: amtMsat === null, paymentHash: ln.payment_hash, expiresAt } };
  }

  if (!ln.asset_id) return reject("Lightning invoice has no RGB asset; it can only receive btc");
  if (ln.asset_id !== asset) return reject(`Lightning invoice is for asset ${ln.asset_id}, not ${asset}`);
  if (big(ln.asset_amount) !== amount) return reject(`Lightning invoice requests ${big(ln.asset_amount)} units but the payout is ${amount}`);
  if (amtMsat === null) return reject("RGB Lightning invoices must carry an amt_msat");
  if (amtMsat < rules.lightning.htlcMinMsat) return reject(`RGB Lightning invoices must carry at least ${rules.lightning.htlcMinMsat} msat (HTLC_MIN_MSAT)`);
  if (amtMsat > rules.lightning.maxRgbPayoutMsat)
    return reject(`RGB Lightning invoice asks for ${amtMsat} msat of bitcoin; the bridge attaches at most ${rules.lightning.maxRgbPayoutMsat} msat`);
  return { ok: true, plan: { route: "rgb_lightning", assetId: asset, amount, invoice, amtMsat, paymentHash: ln.payment_hash, expiresAt } };
}

export function routeOf(plan: PayoutPlan): Route {
  return plan.route;
}

