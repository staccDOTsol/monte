import { randomBytes } from "node:crypto";
import { encodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { big } from "../amount.js";
import type { DepositRow, RefundKind, WithdrawalRow } from "../db/store.js";
import { BTC_ASSET_ID, tokenAbi } from "../evm/abi.js";
import { EvmPendingError, EvmRevertError } from "../evm/txSender.js";
import { errMsg } from "../log.js";
import { isRlnError } from "../rln/client.js";
import type { Transfer } from "../rln/types.js";
import type { FlowDeps } from "./deps.js";

/**
 * Refunds: nobody's value is left stranded by a terminal failure.
 *
 * 1. Withdrawals (Base -> Bitcoin) that end "failed" after value was taken on Base:
 *    - tokens burned (B1 burnToBitcoin, or B2 after bridgeBurn): re-mint `amount` to the burner
 *      with a fresh random depositId (never one the user chose, so it cannot collide with or
 *      replay a real deposit). The mint is an ordinary policy-gated base.call on a factory token.
 *    - B2 paid but not burned (bridgeBurn reverted): transfer `amount` of the token back.
 *    - C (USDC -> mirror) paid: transfer `amount` USDC back.
 *    The x402 fee is kept in every case. A withdrawal only reaches "failed" once RLN shows the
 *    payout did not happen (LDK reports the payment Failed, or nothing was ever sent), so a refund
 *    cannot double pay. The refund decision and the fresh depositId are journaled before the mint
 *    is signed; the mint is sent exactly once under the key `refund:<withdrawal id>`.
 *
 * 2. Deposits (Bitcoin -> Base) already marked "failed" (invoice expired, fee never settled, mint
 *    reverted) whose Bitcoin-side payment nevertheless arrives: RLN shows the transfer Settled (or
 *    the Lightning payment Succeeded) for the invoiced asset. A Bitcoin-side refund would need a
 *    destination the payer never gave (an RGB invoice or BOLT11 of theirs; Lightning does not
 *    reveal the payer), so the state allows exactly one remedy: mint. A new deposit row with a
 *    fresh depositId is created in "received" for the amount actually received, linked both ways
 *    (late_of / late_redeposit), and the normal mint pipeline mints it to the original recipient.
 *    Before that, depositProcessed(original id) is checked on chain so a deposit is never minted twice.
 */

const LATE_LOOKBACK_SEC = 7 * 86_400;

function freshDepositId(): Hex {
  return `0x${randomBytes(32).toString("hex")}`;
}

/** What, if anything, a failed withdrawal took on Base. Pure; exposed for tests. */
export function refundPlan(w: WithdrawalRow): { kind: RefundKind; amount: bigint; token: Address; to: Address } | undefined {
  if (!w.from_address || !w.token) return undefined;
  const amount = BigInt(w.amount);
  if (amount <= 0n) return undefined;
  const to = getAddress(w.from_address);
  const token = getAddress(w.token);
  if (w.source === "event") return { kind: "mint", amount, token, to };
  if (w.source === "x402") {
    if (w.burn_tx) return { kind: "mint", amount, token, to };
    if (w.funding_status === "settled") return { kind: "transfer", amount, token, to };
    return undefined;
  }
  if (w.source === "usdc" && w.funding_status === "settled") return { kind: "transfer", amount, token, to };
  return undefined;
}

/** Classify newly failed withdrawals, then execute pending refunds. One worker step. */
export async function processRefunds(d: FlowDeps): Promise<void> {
  for (const w of d.store.listWithdrawals(["failed"], "AND refund_status IS NULL")) {
    const plan = refundPlan(w);
    if (!plan) {
      d.store.patchWithdrawal(w.id, { refund_status: "none" });
      continue;
    }
    d.store.patchWithdrawal(w.id, {
      refund_status: "pending",
      refund_kind: plan.kind,
      refund_amount: plan.amount.toString(),
      refund_deposit_id: plan.kind === "mint" ? freshDepositId() : null,
    });
    d.log.warn("withdrawal failed after value was taken on Base: refunding", { id: w.id, kind: plan.kind, amount: plan.amount.toString(), to: plan.to });
  }
  for (const w of d.store.listWithdrawals(["failed"], "AND refund_status = 'pending'")) {
    try {
      await executeRefund(d, w);
    } catch (e) {
      if (e instanceof EvmPendingError) continue;
      d.log.error("refund step failed; will retry", { id: w.id, err: errMsg(e) });
      d.store.patchWithdrawal(w.id, { error: `${(w.error ?? "").split(" | refund: ")[0]} | refund: ${errMsg(e)}`.slice(0, 500) });
    }
  }
}

async function executeRefund(d: FlowDeps, w: WithdrawalRow): Promise<void> {
  const plan = refundPlan(w);
  if (!plan || !w.refund_kind || !w.refund_amount) return;
  const amount = BigInt(w.refund_amount);
  const key = `refund:${w.id}`;
  if (w.refund_kind === "mint") {
    const depositId = w.refund_deposit_id as Hex;
    const data = encodeFunctionData({ abi: tokenAbi, functionName: "mint", args: [plan.to, amount, depositId] });
    try {
      const res = await d.sender.send(key, { to: plan.token, data });
      if (res.status !== "success") {
        d.store.patchWithdrawal(w.id, { refund_status: "failed", refund_tx: res.hash });
        return;
      }
      d.store.patchWithdrawal(w.id, { refund_status: "refunded", refund_tx: res.hash });
      d.log.info("refund minted", { id: w.id, to: plan.to, amount: amount.toString(), depositId, tx: res.hash });
    } catch (e) {
      if (e instanceof EvmRevertError && e.errorName === "DepositAlreadyProcessed") {
        const prior = await d.sender.lookup(key);
        if (prior?.status === "success") d.store.patchWithdrawal(w.id, { refund_status: "refunded", refund_tx: prior.hash });
        return;
      }
      throw e;
    }
    return;
  }
  const data = encodeFunctionData({ abi: tokenAbi, functionName: "transfer", args: [plan.to, amount] });
  const res = await d.sender.send(key, { to: plan.token, data });
  d.store.patchWithdrawal(w.id, res.status === "success" ? { refund_status: "refunded", refund_tx: res.hash } : { refund_status: "failed", refund_tx: res.hash });
  if (res.status === "success") d.log.info("refund transferred", { id: w.id, to: plan.to, amount: amount.toString(), tx: res.hash });
}

function fungibleSum(t: Transfer): bigint {
  return t.assignments.reduce((s, a) => (a.type === "Fungible" ? s + big(a.value) : s), 0n);
}

/** Amount the Bitcoin side actually received for a failed deposit, if it did. */
async function lateReceipt(d: FlowDeps, r: DepositRow, transfersByAsset: Map<string, Transfer[]>): Promise<{ amount: bigint; rgbTxid: string | null } | undefined> {
  if (r.recipient_id) {
    let transfers = transfersByAsset.get(r.asset);
    if (!transfers) {
      transfers = (await d.rln.listtransfers({ asset_filter: { type: "Id", value: r.asset } })).transfers;
      transfersByAsset.set(r.asset, transfers);
    }
    const t = transfers.find((x) => x.recipient_id === r.recipient_id && (x.kind === "ReceiveBlind" || x.kind === "ReceiveWitness"));
    if (t?.status !== "Settled") return undefined;
    const amount = fungibleSum(t);
    return amount > 0n ? { amount, rgbTxid: t.txid ?? null } : undefined;
  }
  if (r.payment_hash) {
    try {
      const { payment } = await d.rln.getpayment({ payment_hash: r.payment_hash });
      if (!payment.inbound || payment.status !== "Succeeded") return undefined;
      if (r.asset === BTC_ASSET_ID) {
        if (payment.asset_id) return undefined;
        const amount = big(payment.amt_msat) / 1000n;
        return amount > 0n ? { amount, rgbTxid: null } : undefined;
      }
      if (payment.asset_id !== r.asset) return undefined;
      const amount = big(payment.asset_amount);
      return amount > 0n ? { amount, rgbTxid: null } : undefined;
    } catch (e) {
      if (isRlnError(e, "PaymentNotFound")) return undefined;
      throw e;
    }
  }
  return undefined;
}

/** Failed deposits whose payment arrived anyway: mint under a fresh depositId. One worker step. */
export async function processLateDeposits(d: FlowDeps): Promise<void> {
  const since = d.nowSec() - LATE_LOOKBACK_SEC;
  const rows = d.store.listDeposits(
    ["failed"],
    "AND flow = 'in' AND late_redeposit IS NULL AND late_of IS NULL AND created_at >= ? AND (recipient_id IS NOT NULL OR payment_hash IS NOT NULL)",
    since,
  );
  if (rows.length === 0) return;
  if (rows.some((r) => r.recipient_id)) await d.rln.refreshtransfers({ filter: [], skip_sync: false });
  const cache = new Map<string, Transfer[]>();
  for (const r of rows) {
    const got = await lateReceipt(d, r, cache);
    if (!got) continue;
    if (r.token) {
      const done = await d.port.publicClient.readContract({ address: getAddress(r.token), abi: tokenAbi, functionName: "depositProcessed", args: [r.id as Hex] });
      if (done) continue;
    }
    const id = freshDepositId();
    const now = d.nowSec();
    d.store.tx(() => {
      d.store.insertDeposit({
        id,
        flow: "in",
        asset: r.asset,
        rail: r.rail,
        amount: got.amount.toString(),
        recipient: r.recipient,
        state: "received",
        invoice: null,
        recipient_id: null,
        payment_hash: null,
        btc_address: null,
        expires_at: now,
        fee_status: r.fee_status,
        fee_payer: null,
        fee_asset: null,
        fee_amount: null,
        fee_nonce: null,
        fee_valid_before: null,
        fee_tx: r.fee_tx,
        received_amount: got.amount.toString(),
        btc_txid: null,
        btc_vout: null,
        rgb_txid: got.rgbTxid,
        rgb_transfer_idx: null,
        confirmations: r.rail === "lightning" ? 0 : d.rules.bitcoin.minConfirmations,
        token: null,
        mint_tx: null,
        error: null,
        late_of: r.id,
      });
      d.store.patchDeposit(r.id, { late_redeposit: id, error: `${r.error ?? "failed"}; paid late: minting under deposit ${id}`.slice(0, 500) });
    });
    d.log.warn("payment arrived for a failed deposit: minting under a fresh deposit id", { original: r.id, redeposit: id, amount: got.amount.toString() });
    d.bitcoinSideChanged("deposit.late");
  }
}

