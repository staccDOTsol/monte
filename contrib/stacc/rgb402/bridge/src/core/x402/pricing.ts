import type { PaymentOption } from "@x402/core/http";
import type { Network } from "@x402/core/types";
import type { Address } from "viem";
import { bpsCeil } from "../amount.js";
import type { BridgeRules } from "../config.js";

/** An EIP-3009 asset the bridge accepts, with its EIP-712 domain (name, version). */
export interface PayAsset {
  address: Address;
  name: string;
  version: string;
  decimals: number;
  /** rgbAssetId for wrapped tokens ("btc" for wrapped BTC); undefined for USDC. */
  rgbAssetId?: string;
  symbol: string;
}

export interface PriceLine {
  asset: PayAsset;
  amount: bigint;
}

/** Fee owed for a fee-only endpoint when paid with `asset`, or undefined when not accepted. */
export function feeFor(kind: "in" | "rgb_to_usdc", asset: PayAsset, rules: BridgeRules): bigint | undefined {
  if (asset.rgbAssetId === undefined) return kind === "in" ? rules.pricing.inFeeUsdc : rules.pricing.rgbToUsdcFeeUsdc;
  const fee = rules.pricing.tokenFees[asset.rgbAssetId] ?? rules.pricing.tokenFeeDefault ?? undefined;
  return fee !== undefined && fee > 0n ? fee : undefined;
}

/**
 * Accept list for the fee-only endpoints (A: POST /v1/in, D: POST /v1/rgb-to-usdc): USDC plus every
 * rgb402 wrapped token that has a fee in the ruleset (spec line 4: assets on either side pay).
 */
export function feeAccepts(kind: "in" | "rgb_to_usdc", usdc: PayAsset, tokens: PayAsset[], rules: BridgeRules): PriceLine[] {
  const lines: PriceLine[] = [];
  const usdcFee = feeFor(kind, usdc, rules)!;
  if (usdcFee > 0n) lines.push({ asset: usdc, amount: usdcFee });
  for (const t of tokens) {
    const fee = feeFor(kind, t, rules);
    if (fee !== undefined) lines.push({ asset: t, amount: fee });
  }
  return lines;
}

/** B2 fee, in the wrapped token being withdrawn. */
export function outFee(amount: bigint, rules: BridgeRules): bigint {
  const pct = bpsCeil(amount, rules.pricing.outFeeBps);
  return pct > rules.pricing.outFeeMin ? pct : rules.pricing.outFeeMin;
}

/** C fee, in USDC. */
export function usdcToRgbFee(amount: bigint, rules: BridgeRules): bigint {
  return rules.pricing.usdcToRgbFeeUsdc + bpsCeil(amount, rules.pricing.usdcToRgbFeeBps);
}

/** x402 `exact` payment option for a price line; the EIP-712 domain goes in `extra` (USDC-identical). */
export function toPaymentOption(line: PriceLine, payTo: Address, network: Network, maxTimeoutSeconds: number): PaymentOption {
  return {
    scheme: "exact",
    network,
    payTo,
    maxTimeoutSeconds,
    price: {
      asset: line.asset.address,
      amount: line.amount.toString(),
      extra: { name: line.asset.name, version: line.asset.version },
    },
  };
}

