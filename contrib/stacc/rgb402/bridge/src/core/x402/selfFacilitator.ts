import type { FacilitatorClient } from "@x402/core/server";
import type { Network, PaymentPayload, PaymentRequirements, SettleResponse, SupportedResponse, VerifyResponse } from "@x402/core/types";
import { encodeFunctionData, getAddress, isAddress, isAddressEqual, parseEventLogs, parseSignature, type Address, type PublicClient } from "viem";
import type { Store } from "../db/store.js";
import { tokenAbi } from "../evm/abi.js";
import { verifyEip3009Offline, type ParsedAuthorization } from "../evm/eip3009.js";
import { EvmPendingError, type TxSender } from "../evm/txSender.js";
import { errMsg, type Logger } from "../log.js";
import type { PayAsset } from "./pricing.js";

export interface SelfFacilitatorDeps {
  network: Network;
  chainId: number;
  bridge: Address;
  store: Store;
  sender: TxSender;
  publicClient: PublicClient;
  /** EIP-3009 assets this facilitator settles (wrapped tokens; plus USDC when no external facilitator). */
  resolveAsset: (address: Address) => PayAsset | undefined;
  minValiditySec: number;
  leaseGuard: () => void;
  log: Logger;
  nowSec?: () => bigint;
}

export function settlementId(asset: string, payer: string, nonce: string): string {
  return `${asset.toLowerCase()}:${payer.toLowerCase()}:${nonce.toLowerCase()}`;
}

/**
 * x402 facilitator run by the bridge itself for EIP-3009 tokens it trusts (its own wrapped tokens).
 * verify: offline EIP-712 signature recovery + exact amount/payee/window checks, then on-chain
 * balance and nonce checks. settle: transferWithAuthorization from the bridge EOA, exactly once per
 * (asset, payer, nonce) via the persistent transaction sender.
 */
export class SelfFacilitator implements FacilitatorClient {
  constructor(private readonly d: SelfFacilitatorDeps) {}

  private now(): bigint {
    return this.d.nowSec ? this.d.nowSec() : BigInt(Math.floor(Date.now() / 1000));
  }

  async getSupported(): Promise<SupportedResponse> {
    return {
      kinds: [{ x402Version: 2, scheme: "exact", network: this.d.network }],
      extensions: [],
      signers: { "eip155:*": [this.d.bridge] },
    };
  }

  /** Offline part of verification (pure apart from asset lookup). Exposed for tests. */
  async verifyOffline(payload: PaymentPayload, req: PaymentRequirements): Promise<{ ok: true; auth: ParsedAuthorization; asset: PayAsset } | { ok: false; reason: string; payer?: string }> {
    if (payload.x402Version !== 2) return { ok: false, reason: "unsupported_x402_version" };
    if (req.scheme !== "exact") return { ok: false, reason: "unsupported_scheme" };
    if (req.network !== this.d.network) return { ok: false, reason: "network_mismatch" };
    const atm = req.extra?.assetTransferMethod;
    if (atm !== undefined && atm !== "eip3009") return { ok: false, reason: "unsupported_asset_transfer_method" };
    if (!isAddress(req.asset, { strict: false })) return { ok: false, reason: "invalid_asset" };
    const asset = this.d.resolveAsset(getAddress(req.asset));
    if (!asset) return { ok: false, reason: "unsupported_asset" };
    if (req.extra?.name !== asset.name || req.extra?.version !== asset.version) return { ok: false, reason: "eip712_domain_mismatch" };
    if (!isAddress(req.payTo, { strict: false }) || !isAddressEqual(getAddress(req.payTo), this.d.bridge)) return { ok: false, reason: "pay_to_not_bridge" };
    if (!/^[1-9]\d*$/.test(req.amount)) return { ok: false, reason: "invalid_amount" };
    const res = await verifyEip3009Offline({
      payload: payload.payload,
      domain: { name: asset.name, version: asset.version, chainId: this.d.chainId, verifyingContract: asset.address },
      payTo: this.d.bridge,
      amount: BigInt(req.amount),
      nowSec: this.now(),
      minValiditySec: BigInt(this.d.minValiditySec),
    });
    if (!res.ok) return { ok: false, reason: res.reason, payer: res.payer };
    return { ok: true, auth: res.auth, asset };
  }

  async verify(payload: PaymentPayload, req: PaymentRequirements): Promise<VerifyResponse> {
    const off = await this.verifyOffline(payload, req);
    if (!off.ok) return { isValid: false, invalidReason: off.reason, payer: off.payer };
    const { auth, asset } = off;
    try {
      const [balance, used] = await Promise.all([
        this.d.publicClient.readContract({ address: asset.address, abi: tokenAbi, functionName: "balanceOf", args: [auth.from] }),
        this.d.publicClient.readContract({ address: asset.address, abi: tokenAbi, functionName: "authorizationState", args: [auth.from, auth.nonce] }),
      ]);
      if (used) return { isValid: false, invalidReason: "nonce_already_used", payer: auth.from };
      if (balance < auth.value) return { isValid: false, invalidReason: "insufficient_funds", payer: auth.from };
    } catch (e) {
      return { isValid: false, invalidReason: "chain_read_failed", invalidMessage: errMsg(e), payer: auth.from };
    }
    return { isValid: true, payer: auth.from };
  }

  async settle(payload: PaymentPayload, req: PaymentRequirements): Promise<SettleResponse> {
    const fail = (reason: string, payer?: string, tx = ""): SettleResponse => ({ success: false, errorReason: reason, transaction: tx, network: this.d.network, payer });
    const off = await this.verifyOffline(payload, req);
    if (!off.ok) return fail(off.reason, off.payer);
    const { auth, asset } = off;
    const id = settlementId(asset.address, auth.from, auth.nonce);
    const existing = this.d.store.getSettlement(id);
    if (existing?.status === "settled" && existing.tx_hash) {
      return { success: true, transaction: existing.tx_hash, network: this.d.network, payer: auth.from, amount: existing.amount };
    }
    if (!existing) {
      const v = await this.verify(payload, req);
      if (!v.isValid) return fail(v.invalidReason ?? "invalid", auth.from);
    }
    try {
      this.d.leaseGuard();
    } catch (e) {
      return fail("service_unavailable", auth.from);
    }
    this.d.store.putSettlement({ id, asset: asset.address, payer: auth.from, nonce: auth.nonce, amount: auth.value.toString(), status: "settling", tx_hash: null, error: null });
    const sig = parseSignature(auth.signature);
    const data = encodeFunctionData({
      abi: tokenAbi,
      functionName: "transferWithAuthorization",
      args: [auth.from, auth.to, auth.value, auth.validAfter, auth.validBefore, auth.nonce, Number(sig.v ?? BigInt(sig.yParity + 27)), sig.r, sig.s],
    });
    try {
      const res = await this.d.sender.send(`x402:${id}`, { to: asset.address, data });
      if (res.status !== "success") {
        this.d.store.putSettlement({ id, asset: asset.address, payer: auth.from, nonce: auth.nonce, amount: auth.value.toString(), status: "failed", tx_hash: res.hash, error: "reverted" });
        return fail("transaction_reverted", auth.from, res.hash);
      }
      const transfers = parseEventLogs({ abi: tokenAbi, eventName: "Transfer", logs: res.receipt.logs.filter((l) => isAddressEqual(l.address, asset.address)) });
      const ok = transfers.some((l) => isAddressEqual(l.args.from, auth.from) && isAddressEqual(l.args.to, this.d.bridge) && l.args.value === auth.value);
      if (!ok) {
        this.d.store.putSettlement({ id, asset: asset.address, payer: auth.from, nonce: auth.nonce, amount: auth.value.toString(), status: "failed", tx_hash: res.hash, error: "transfer event missing" });
        return fail("transfer_event_mismatch", auth.from, res.hash);
      }
      this.d.store.putSettlement({ id, asset: asset.address, payer: auth.from, nonce: auth.nonce, amount: auth.value.toString(), status: "settled", tx_hash: res.hash, error: null });
      this.d.log.info("x402 payment settled (self-facilitated)", { asset: asset.address, payer: auth.from, value: auth.value.toString(), tx: res.hash });
      return { success: true, transaction: res.hash, network: this.d.network, payer: auth.from, amount: auth.value.toString() };
    } catch (e) {
      if (e instanceof EvmPendingError) return fail("settlement_pending", auth.from, e.hash);
      this.d.store.putSettlement({ id, asset: asset.address, payer: auth.from, nonce: auth.nonce, amount: auth.value.toString(), status: "failed", tx_hash: null, error: errMsg(e) });
      return fail("settlement_failed", auth.from);
    }
  }
}

