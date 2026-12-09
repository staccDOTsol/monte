// Atomic settlement over RGB Lightning with the RLN maker/taker swap API.
// The pool's node is the maker. Verified on regtest (spike/regtest-e2e.sh):
// makerinit {qty_from, from_asset} is what the TAKER pays the maker and
// {qty_to, to_asset} is what the maker pays the taker. So for a user trade
// assetIn -> assetOut: from = assetIn (user pays pool), to = assetOut.
// The maker controls execution: a swap only moves funds after makerexecute.
import { EngineError } from "../pools/kinds.js";
import { BTC, type AssetId } from "../pools/types.js";
import { HTLC_MIN_MSAT, RlnError, type Channel, type RlnApi } from "./rln/types.js";

export function toRlnAsset(a: AssetId): string | null {
  return a === BTC ? null : a;
}

export function toRlnQty(x: bigint, what: string): number {
  // RLN speaks JSON numbers; anything above 2^53 - 1 would be corrupted in transit.
  if (x <= 0n || x > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new EngineError("AMOUNT_OUT_OF_RLN_RANGE", `${what} must be 1..=${Number.MAX_SAFE_INTEGER} for the RLN JSON API`, 422);
  }
  return Number(x);
}

export type SwapOutcome = "pending" | "succeeded" | "failed" | "expired" | "unknown";

export interface ChannelPlanOptions {
  /** RGB asset amount to put in the channel (our side) */
  assetAmount: bigint;
  /** concurrent asset HTLCs each direction must be able to carry */
  htlcsInFlight?: number;
  /** channel reserve ratio each side must keep (LN default ~1%) */
  reserveRatio?: number;
  /** sats kept aside for commitment/anchor fees paid by the opener */
  feeBufferSat?: number;
  /** node minimum for RGB channels (NodeInfo.rgb_channel_capacity_min_sat) */
  minCapacitySat?: number;
}

/**
 * Size an RGB asset channel so BOTH sides can move asset HTLCs. Every RGB
 * Lightning HTLC carries at least HTLC_MIN_MSAT (3,000,000 msat) of BTC, so a
 * counterparty that holds fewer spendable sats than that cannot route an asset
 * HTLC back to us (the regtest failure in spike/receipts.json: a channel side
 * holding only 3,000 sats cannot pay back). We therefore push enough msat to
 * the counterparty to cover `htlcsInFlight` HTLCs above its channel reserve,
 * and keep the same headroom on our side.
 */
export function planAssetChannel(o: ChannelPlanOptions): { capacity_sat: number; push_msat: number; asset_amount: number } {
  const n = o.htlcsInFlight ?? 1;
  const reserveRatio = o.reserveRatio ?? 0.01;
  const feeBuffer = o.feeBufferSat ?? 5_000;
  const perSideSat = Math.ceil((HTLC_MIN_MSAT * n) / 1000);
  // each side needs perSideSat spendable above its reserve; opener also pays fees
  const raw = Math.ceil((2 * perSideSat + feeBuffer) / (1 - 2 * reserveRatio));
  const capacity = Math.max(raw, o.minCapacitySat ?? 0);
  const counterpartyReserveSat = Math.ceil(capacity * reserveRatio);
  const push = (perSideSat + counterpartyReserveSat) * 1000;
  return { capacity_sat: capacity, push_msat: push, asset_amount: toRlnQty(o.assetAmount, "assetAmount") };
}

export interface LiquidityCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Pre-flight against our own channels before locking a pool for a swap. We
 * cannot see the taker's channels; this only rejects swaps our side can
 * certainly not route.
 */
export function checkSwapLiquidity(
  channels: Channel[],
  assetIn: AssetId,
  amountIn: bigint,
  assetOut: AssetId,
  amountOut: bigint,
): LiquidityCheck {
  const usable = channels.filter((c) => c.ready && c.is_usable);
  // outbound leg: maker pays the taker `assetOut`
  if (assetOut === BTC) {
    if (!usable.some((c) => !c.asset_id && BigInt(c.next_outbound_htlc_limit_msat) >= amountOut)) {
      return { ok: false, reason: `no BTC channel can send ${amountOut} msat` };
    }
  } else {
    const ok = usable.some(
      (c) =>
        c.asset_id === assetOut &&
        BigInt(c.asset_local_amount ?? 0) >= amountOut &&
        c.next_outbound_htlc_limit_msat >= HTLC_MIN_MSAT,
    );
    if (!ok) {
      return {
        ok: false,
        reason: `no ${assetOut} channel with ${amountOut} local asset and >= ${HTLC_MIN_MSAT} msat outbound HTLC headroom`,
      };
    }
  }
  // inbound leg: taker pays the maker `assetIn`
  if (assetIn === BTC) {
    if (!usable.some((c) => !c.asset_id && BigInt(c.inbound_balance_msat) >= amountIn)) {
      return { ok: false, reason: `no BTC channel can receive ${amountIn} msat` };
    }
  } else {
    const ok = usable.some(
      (c) =>
        c.asset_id === assetIn &&
        BigInt(c.asset_remote_amount ?? 0) >= amountIn &&
        c.inbound_balance_msat >= HTLC_MIN_MSAT,
    );
    if (!ok) {
      return {
        ok: false,
        reason: `no ${assetIn} channel with ${amountIn} remote asset and >= ${HTLC_MIN_MSAT} msat inbound (counterparty needs pushed sats)`,
      };
    }
  }
  return { ok: true };
}

export interface LightningOptions {
  /** reject reservations our channels cannot route (needs listchannels) */
  checkChannels: boolean;
}

export class LightningSwapAdapter {
  constructor(
    private rln: RlnApi,
    private opts: LightningOptions,
  ) {}

  async preflight(assetIn: AssetId, amountIn: bigint, assetOut: AssetId, amountOut: bigint): Promise<void> {
    toRlnQty(amountIn, "amountIn");
    toRlnQty(amountOut, "amountOut");
    if (!this.opts.checkChannels) return;
    const { channels } = await this.rln.listchannels();
    const c = checkSwapLiquidity(channels, assetIn, amountIn, assetOut, amountOut);
    if (!c.ok) throw new EngineError("LIQUIDITY_UNROUTABLE", c.reason, 409);
  }

  async open(
    assetIn: AssetId,
    amountIn: bigint,
    assetOut: AssetId,
    amountOut: bigint,
    timeoutSec: number,
  ): Promise<{ paymentHash: string; paymentSecret: string; swapstring: string }> {
    const r = await this.rln.makerinit({
      qty_from: toRlnQty(amountIn, "amountIn"),
      from_asset: toRlnAsset(assetIn),
      qty_to: toRlnQty(amountOut, "amountOut"),
      to_asset: toRlnAsset(assetOut),
      timeout_sec: timeoutSec,
    });
    return { paymentHash: r.payment_hash, paymentSecret: r.payment_secret, swapstring: r.swapstring };
  }

  /**
   * "sent": makerexecute returned OK. "ambiguous": transport failed after the
   * request may have reached the node. Definite RLN rejections are thrown.
   */
  async execute(swapstring: string, paymentSecret: string, takerPubkey: string): Promise<"sent" | "ambiguous"> {
    try {
      await this.rln.makerexecute({ swapstring, payment_secret: paymentSecret, taker_pubkey: takerPubkey });
      return "sent";
    } catch (e) {
      if (e instanceof RlnError && e.ambiguous) return "ambiguous";
      throw e;
    }
  }

  async status(paymentHash: string): Promise<SwapOutcome> {
    try {
      const { swap } = await this.rln.getswap({ payment_hash: paymentHash, taker: false });
      switch (swap.status) {
        case "Succeeded":
          return "succeeded";
        case "Failed":
          return "failed";
        case "Expired":
          return "expired";
        default:
          return "pending";
      }
    } catch {
      return "unknown";
    }
  }
}

