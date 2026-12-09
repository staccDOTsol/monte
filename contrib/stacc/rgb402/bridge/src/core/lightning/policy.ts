import { big } from "../amount.js";
import type { Channel } from "../rln/types.js";

/**
 * Lightning rail policy.
 *
 * Verified on regtest: every RGB Lightning payment must carry at least HTLC_MIN_MSAT (3,000,000
 * msat = 3,000 sats) of bitcoin alongside the asset, and RLN refuses RGB invoices below it. So:
 *
 *  - Deposits over Lightning RGB: the bridge issues invoices with amt_msat = htlcMinMsat. The payer
 *    sends 3,000 sats with the asset; they stay in the bridge's channel balance.
 *  - Payouts over Lightning RGB: the payee's invoice must ask for >= htlcMinMsat and the bridge
 *    refuses invoices asking for more than maxRgbPayoutMsat, so each payout costs the bridge exactly
 *    the sats one deposit brings in. The sats circulate instead of draining the channel.
 *  - Channel sizing: a side of an asset channel holding only htlcMinMsat cannot pay back once it
 *    has paid once. Any asset channel the bridge opens must push at least htlcMinMsat (plus the
 *    counterparty reserve) to the peer, and a channel opened to the bridge must leave the bridge at
 *    least htlcMinMsat outbound, or that direction is unusable for RGB. The checks below only treat
 *    a channel as usable in a direction when the sending side can carry the HTLC sats.
 */

export function usable(ch: Channel): boolean {
  return ch.ready && ch.is_usable && ch.status === "Opened";
}

/** Can the bridge pay `amount` of `assetId` with `amtMsat` sats attached over a single asset channel? */
export function canSendRgb(channels: Channel[], assetId: string, amount: bigint, amtMsat: bigint): boolean {
  return channels.some(
    (ch) => usable(ch) && ch.asset_id === assetId && big(ch.asset_local_amount) >= amount && big(ch.next_outbound_htlc_limit_msat) >= amtMsat,
  );
}

/** Can the bridge receive `amount` of `assetId` (with htlcMinMsat sats) over a single asset channel? */
export function canReceiveRgb(channels: Channel[], assetId: string, amount: bigint, htlcMinMsat: bigint): boolean {
  return channels.some((ch) => usable(ch) && ch.asset_id === assetId && big(ch.asset_remote_amount) >= amount && big(ch.inbound_balance_msat) >= htlcMinMsat);
}

/** Plain BTC Lightning outbound capacity across non-asset channels (LDK can split with MPP). */
export function btcOutboundMsat(channels: Channel[]): bigint {
  return channels.filter((ch) => usable(ch) && !ch.asset_id).reduce((s, ch) => s + big(ch.next_outbound_htlc_limit_msat), 0n);
}

export function btcInboundMsat(channels: Channel[]): bigint {
  return channels.filter((ch) => usable(ch) && !ch.asset_id).reduce((s, ch) => s + big(ch.inbound_balance_msat), 0n);
}

/** Per-channel summary for GET / and GET /v1/assets. */
export function describeChannels(channels: Channel[], htlcMinMsat: bigint) {
  return channels.map((ch) => ({
    channel_id: ch.channel_id,
    asset_id: ch.asset_id ?? null,
    usable: usable(ch),
    asset_local_amount: big(ch.asset_local_amount).toString(),
    asset_remote_amount: big(ch.asset_remote_amount).toString(),
    outbound_msat: big(ch.next_outbound_htlc_limit_msat).toString(),
    inbound_msat: big(ch.inbound_balance_msat).toString(),
    can_send_rgb: usable(ch) && !!ch.asset_id && big(ch.next_outbound_htlc_limit_msat) >= htlcMinMsat,
    can_receive_rgb: usable(ch) && !!ch.asset_id && big(ch.inbound_balance_msat) >= htlcMinMsat,
  }));
}

