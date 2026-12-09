import { getAbiItem, getAddress, isAddressEqual, parseEventLogs, type Address, type Hex } from "viem";
import { tokenAbi } from "../evm/abi.js";
import { errMsg } from "../log.js";
import type { FlowDeps } from "./deps.js";

/**
 * x402 payment settlement bookkeeping. A payment only counts once a Transfer(payer -> bridge,
 * exact value) is observed on chain in the settlement transaction: a facilitator's "success" alone
 * is not trusted, and neither is a used EIP-3009 nonce (the payer could have burned the nonce with
 * a different authorization, or cancelled it).
 */

/** Does `txHash` contain Transfer(payer -> bridge, value) on `asset`? */
export async function verifyPaymentTx(d: FlowDeps, asset: Address, txHash: Hex, payer: Address, value: bigint): Promise<boolean> {
  const receipt = await d.port.publicClient.getTransactionReceipt({ hash: txHash }).catch(() => undefined);
  if (!receipt || receipt.status !== "success") return false;
  const transfers = parseEventLogs({ abi: tokenAbi, eventName: "Transfer", logs: receipt.logs.filter((l) => isAddressEqual(l.address, asset)) });
  return transfers.some((t) => isAddressEqual(t.args.from, payer) && isAddressEqual(t.args.to, d.port.account) && t.args.value === value);
}

/** Find the transaction that used (payer, nonce) on `asset` and paid the bridge `value`. */
export async function findSettlementTx(d: FlowDeps, asset: Address, payer: Address, nonce: Hex, value: bigint): Promise<Hex | undefined> {
  const pc = d.port.publicClient;
  const used = await pc.readContract({ address: asset, abi: tokenAbi, functionName: "authorizationState", args: [payer, nonce] });
  if (!used) return undefined;
  const head = await pc.getBlockNumber();
  const lookback = 50_000n;
  const logs = await pc.getLogs({
    address: asset,
    event: getAbiItem({ abi: tokenAbi, name: "AuthorizationUsed" }),
    args: { authorizer: payer, nonce },
    fromBlock: head > lookback ? head - lookback : 0n,
    toBlock: head,
  });
  for (const log of logs) {
    if (log.transactionHash && (await verifyPaymentTx(d, asset, log.transactionHash, payer, value))) return log.transactionHash;
  }
  return undefined;
}

export interface SettledPayment {
  asset: Address;
  payer: Address;
  nonce: Hex;
  transaction: Hex;
}

/** Called from the x402 afterSettle hook: verify on chain, then mark the order funded. */
export async function onPaymentSettled(d: FlowDeps, p: SettledPayment): Promise<void> {
  const asset = getAddress(p.asset);
  const payer = getAddress(p.payer);
  const nonce = p.nonce.toLowerCase() as Hex;
  const dep = d.store.findDepositByFeeAuth(asset, payer, nonce);
  if (dep) {
    if (dep.fee_status === "settled") return;
    if (await verifyPaymentTx(d, asset, p.transaction, payer, BigInt(dep.fee_amount ?? "0"))) d.store.patchDeposit(dep.id, { fee_status: "settled", fee_tx: p.transaction });
    else d.log.warn("facilitator reported success but the fee transfer is not on chain yet", { deposit: dep.id, tx: p.transaction });
    return;
  }
  const w = d.store.findWithdrawalByAuth(asset, payer, nonce);
  if (w) {
    if (w.funding_status === "settled") return;
    const value = BigInt(w.amount) + BigInt(w.fee);
    if (await verifyPaymentTx(d, asset, p.transaction, payer, value)) d.store.patchWithdrawal(w.id, { funding_status: "settled", funding_tx: p.transaction });
    else d.log.warn("facilitator reported success but the payment transfer is not on chain yet", { withdrawal: w.id, tx: p.transaction });
    return;
  }
  d.log.warn("settled x402 payment matches no order", { asset, payer, nonce });
}

/**
 * Resolve orders whose payment is still "pending" (crash between settle and hook, facilitator
 * timeout, unverifiable facilitator response): settled iff a matching transfer exists on chain,
 * failed once the authorization expired without one.
 */
export async function reconcileFunding(d: FlowDeps): Promise<void> {
  const now = d.nowSec();
  const due = (validBefore: number | null, createdAt: number) => !((validBefore ?? 0) > now && now - createdAt < 120);
  for (const r of d.store.listDeposits(["awaiting_payment"], "AND fee_status = 'pending' AND fee_nonce IS NOT NULL")) {
    if (!due(r.fee_valid_before, r.created_at)) continue;
    try {
      const tx = await findSettlementTx(d, getAddress(r.fee_asset!), getAddress(r.fee_payer!), r.fee_nonce as Hex, BigInt(r.fee_amount ?? "0"));
      if (tx) d.store.patchDeposit(r.id, { fee_status: "settled", fee_tx: tx });
      else if ((r.fee_valid_before ?? 0) + 60 < now) d.store.patchDeposit(r.id, { fee_status: "failed" });
    } catch (e) {
      d.log.warn("fee reconciliation failed", { id: r.id, err: errMsg(e) });
    }
  }
  for (const w of d.store.listWithdrawals(["requested"], "AND funding_status = 'pending' AND x402_nonce IS NOT NULL")) {
    if (!due(w.x402_valid_before, w.created_at)) continue;
    try {
      const value = BigInt(w.amount) + BigInt(w.fee);
      const tx = await findSettlementTx(d, getAddress(w.token!), getAddress(w.from_address!), w.x402_nonce as Hex, value);
      if (tx) d.store.patchWithdrawal(w.id, { funding_status: "settled", funding_tx: tx });
      else if ((w.x402_valid_before ?? 0) + 60 < now) d.store.patchWithdrawal(w.id, { funding_status: "failed" });
    } catch (e) {
      d.log.warn("funding reconciliation failed", { id: w.id, err: errMsg(e) });
    }
  }
}

