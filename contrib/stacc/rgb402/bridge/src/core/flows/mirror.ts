import { big } from "../amount.js";
import { tokenAbi } from "../evm/abi.js";
import type { FlowDeps } from "./deps.js";

const META_ISSUING = "mirror.issuing";

/**
 * The USDC mirror: an RGB IFA asset ("USDC.rgb402") whose inflation rights the bridge holds. It is
 * issued on the first USDC -> RGB order and inflated whenever the bridge's spendable balance cannot
 * cover an order. Circulating supply = known issued supply minus what the bridge holds, and it is
 * always backed 1:1 by USDC held by the bridge EOA on Base.
 */
export async function ensureMirrorSupply(d: FlowDeps, amount: bigint): Promise<{ assetId: string; ready: boolean }> {
  let assetId = d.registry.mirrorAssetId();
  if (!assetId) {
    // Crash safety: an issuance may have happened before the asset id was persisted.
    if (d.store.getMeta(META_ISSUING)) {
      const { ifa } = await d.rln.listassets({ filter_asset_schemas: ["Ifa"] });
      const found = (ifa ?? []).find((a) => a.name === d.rules.mirror.name && a.ticker === d.rules.mirror.ticker);
      if (found) {
        d.registry.setMirrorAssetId(found.asset_id);
        return { assetId: found.asset_id, ready: false };
      }
    }
    const usdc = d.registry.usdc;
    if (!usdc) throw new Error("USDC not loaded");
    d.leaseGuard();
    d.store.setMeta(META_ISSUING, String(d.nowSec()));
    const { asset } = await d.rln.issueassetifa({
      amounts: [amount],
      inflation_amounts: [d.rules.mirror.inflationCap],
      ticker: d.rules.mirror.ticker,
      name: d.rules.mirror.name,
      precision: usdc.decimals,
    });
    d.registry.setMirrorAssetId(asset.asset_id);
    d.bitcoinSideChanged("mirror.issue");
    d.log.info("USDC mirror issued", { assetId: asset.asset_id, initial: amount.toString() });
    assetId = asset.asset_id;
  }
  const bal = await d.rln.assetbalance({ asset_id: assetId });
  if (big(bal.spendable) >= amount) return { assetId, ready: true };
  if (big(bal.future) >= amount) return { assetId, ready: false };
  d.leaseGuard();
  const missing = amount - big(bal.future);
  const { txid } = await d.rln.inflate({
    asset_id: assetId,
    inflation_amounts: [missing],
    fee_rate: d.rules.bitcoin.feeRate,
    min_confirmations: d.rules.bitcoin.minConfirmations,
  });
  d.bitcoinSideChanged("mirror.inflate");
  d.log.info("USDC mirror inflated", { assetId, amount: missing.toString(), txid });
  return { assetId, ready: false };
}

/** Mirror supply figures for proof of reserves. */
export async function mirrorReserves(d: FlowDeps): Promise<null | {
  asset_id: string;
  issued: bigint;
  held_by_bridge: bigint;
  circulating: bigint;
  usdc_held: bigint;
  backed: boolean;
}> {
  const assetId = d.registry.mirrorAssetId();
  const usdc = d.registry.usdc;
  if (!assetId || !usdc) return null;
  const [md, bal, usdcHeld] = await Promise.all([
    d.rln.assetmetadata({ asset_id: assetId }),
    d.rln.assetbalance({ asset_id: assetId }),
    d.port.publicClient.readContract({ address: usdc.address, abi: tokenAbi, functionName: "balanceOf", args: [d.port.account] }),
  ]);
  const issued = big(md.known_circulating_supply);
  const held = big(bal.settled) + big(bal.offchain_outbound);
  const circulating = issued > held ? issued - held : 0n;
  return { asset_id: assetId, issued, held_by_bridge: held, circulating, usdc_held: usdcHeld, backed: usdcHeld >= circulating };
}

