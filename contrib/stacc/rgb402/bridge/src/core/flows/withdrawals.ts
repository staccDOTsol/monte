import { encodeAbiParameters, encodeFunctionData, getAbiItem, getAddress, isAddressEqual, keccak256, parseEventLogs, type Address, type Hex } from "viem";
import { big, U64_MAX } from "../amount.js";
import type { Route, WithdrawalRow } from "../db/store.js";
import { BTC_ASSET_ID, tokenAbi } from "../evm/abi.js";
import { EvmPendingError, EvmRevertError } from "../evm/txSender.js";
import { btcOutboundMsat, canSendRgb } from "../lightning/policy.js";
import { errMsg } from "../log.js";
import { isRlnError, RlnTransportError } from "../rln/client.js";
import { planPayout, type PayoutPlan } from "../routing/destination.js";
import { MIRROR_PLACEHOLDER } from "./assets.js";
import type { PaymentRef } from "./deposits.js";
import { FlowError, type FlowDeps } from "./deps.js";
import { ensureMirrorSupply } from "./mirror.js";
import { outFee, usdcToRgbFee } from "../x402/pricing.js";

const META_BRIDGEOUT_CURSOR = "cursor.bridgeout";
const bridgeOutEvent = getAbiItem({ abi: tokenAbi, name: "BridgeOut" });

/** Deterministic outId / order id for an x402-paid withdrawal (one per EIP-3009 authorization). */
export function orderId(kind: "out" | "usdc-to-rgb", chainId: number, asset: Address, payer: Address, nonce: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "bytes32" }],
      [`rgb402.${kind}`, BigInt(chainId), asset, payer, nonce],
    ),
  );
}

// ------------------------------------------------------------------ order creation (B2, C)

export interface OutQuote {
  asset: string;
  token: Address;
  name: string;
  amount: bigint;
  fee: bigint;
  total: bigint;
  route: Route;
}

/** Validate a B2 request (destination decoded by RLN) and price it, before payment. */
export async function quoteOut(d: FlowDeps, req: { asset: string; amount: bigint; destination: string }): Promise<OutQuote> {
  const row = d.registry.lookup(req.asset);
  if (!row?.token) throw new FlowError(`no wrapped token for ${req.asset}`, 400);
  if (req.amount > U64_MAX) throw new FlowError("amount exceeds u64");
  const plan = await planPayout(d.rln, { asset: row.rgb_asset_id, amount: req.amount, destination: req.destination, network: d.network(), nowSec: d.nowSec(), rules: d.rules });
  if (!plan.ok) throw new FlowError(plan.reason, plan.retryable ? 503 : 400);
  await refuseIlliquidLightning(d, plan.plan);
  const fee = outFee(req.amount, d.rules);
  return { asset: row.rgb_asset_id, token: getAddress(row.token), name: row.name, amount: req.amount, fee, total: req.amount + fee, route: plan.plan.route };
}

/** Price only (no RLN call): used by the x402 dynamic price function. */
export function priceOut(d: FlowDeps, req: { asset: string; amount: bigint }): { token: Address; name: string; total: bigint } {
  const row = d.registry.lookup(req.asset);
  if (!row?.token) throw new FlowError(`no wrapped token for ${req.asset}`, 400);
  return { token: getAddress(row.token), name: row.name, total: req.amount + outFee(req.amount, d.rules) };
}

export async function createOutOrder(d: FlowDeps, req: { asset: string; amount: bigint; destination: string }, pay: PaymentRef): Promise<WithdrawalRow> {
  const q = await quoteOut(d, req);
  if (!isAddressEqual(pay.asset, q.token)) throw new FlowError("payment asset does not match the withdrawn token", 400);
  if (pay.amount !== q.total) throw new FlowError("payment amount does not match amount + fee", 400);
  const id = orderId("out", d.port.chainId, q.token, pay.payer, pay.nonce);
  const [row] = d.store.insertWithdrawal({
    id,
    source: "x402",
    asset: q.asset,
    token: q.token,
    amount: q.amount.toString(),
    fee: q.fee.toString(),
    destination: req.destination.trim(),
    route: q.route,
    state: "requested",
    from_address: pay.payer,
    funding_status: "pending",
    x402_nonce: pay.nonce,
    x402_valid_before: pay.validBefore,
    funding_tx: null,
    burn_tx: null,
    burn_block: null,
    burn_log_index: null,
    pay_ref: null,
    pay_attempts: 0,
    pay_started_at: null,
    pay_snapshot: null,
    btc_txid: null,
    rgb_txid: null,
    payment_hash: null,
    payment_preimage: null,
    inflate_txid: null,
    error: null,
  });
  return row;
}

/** Validate a C request (USDC -> USDC mirror on RGB) before payment. */
export async function quoteUsdcToRgb(d: FlowDeps, req: { amount: bigint; destination: string }): Promise<{ amount: bigint; fee: bigint; total: bigint; route: Route }> {
  if (req.amount > U64_MAX) throw new FlowError("amount exceeds u64");
  const mirror = d.registry.mirrorAssetId() ?? MIRROR_PLACEHOLDER;
  const plan = await planPayout(d.rln, { asset: mirror, amount: req.amount, destination: req.destination, network: d.network(), nowSec: d.nowSec(), rules: d.rules });
  if (!plan.ok) {
    const hint = mirror === MIRROR_PLACEHOLDER ? " (the mirror is not issued yet: use an RGB invoice without an asset id)" : "";
    throw new FlowError(plan.reason + hint, plan.retryable ? 503 : 400);
  }
  await refuseIlliquidLightning(d, plan.plan);
  const fee = usdcToRgbFee(req.amount, d.rules);
  return { amount: req.amount, fee, total: req.amount + fee, route: plan.plan.route };
}

export async function createUsdcToRgbOrder(d: FlowDeps, req: { amount: bigint; destination: string }, pay: PaymentRef): Promise<WithdrawalRow> {
  const q = await quoteUsdcToRgb(d, req);
  const usdc = d.registry.usdc;
  if (!usdc || !isAddressEqual(pay.asset, usdc.address)) throw new FlowError("payment must be in USDC", 400);
  if (pay.amount !== q.total) throw new FlowError("payment amount does not match amount + fee", 400);
  const id = orderId("usdc-to-rgb", d.port.chainId, usdc.address, pay.payer, pay.nonce);
  const [row] = d.store.insertWithdrawal({
    id,
    source: "usdc",
    asset: d.registry.mirrorAssetId() ?? MIRROR_PLACEHOLDER,
    token: usdc.address,
    amount: q.amount.toString(),
    fee: q.fee.toString(),
    destination: req.destination.trim(),
    route: q.route,
    state: "requested",
    from_address: pay.payer,
    funding_status: "pending",
    x402_nonce: pay.nonce,
    x402_valid_before: pay.validBefore,
    funding_tx: null,
    burn_tx: null,
    burn_block: null,
    burn_log_index: null,
    pay_ref: null,
    pay_attempts: 0,
    pay_started_at: null,
    pay_snapshot: null,
    btc_txid: null,
    rgb_txid: null,
    payment_hash: null,
    payment_preimage: null,
    inflate_txid: null,
    error: null,
  });
  return row;
}

/**
 * Before taking payment for a Lightning payout, make sure a channel can carry it right now: a
 * Lightning invoice expires, so an order that would have to wait for liquidity is refused instead.
 */
async function refuseIlliquidLightning(d: FlowDeps, plan: PayoutPlan): Promise<void> {
  if (plan.route !== "rgb_lightning" && plan.route !== "btc_lightning") return;
  const problem = await liquidityProblem(d, plan);
  if (problem) throw new FlowError(`cannot pay this Lightning invoice now: ${problem.replace(/^waiting for /, "no ")}`, 409);
}

// ------------------------------------------------------------------ B1: BridgeOut events

/** Scan confirmed BridgeOut events on every wrapped token and record them as withdrawals. */
export async function scanBridgeOut(d: FlowDeps): Promise<void> {
  const pc = d.port.publicClient;
  const tokens = d.registry.deployedTokens();
  const head = await pc.getBlockNumber();
  const safe = head - BigInt(d.rules.chain.confirmations);
  let from = BigInt(d.store.getMeta(META_BRIDGEOUT_CURSOR) ?? d.rules.chain.factoryDeployBlock.toString());
  if (tokens.length === 0) {
    if (safe >= from) d.store.setMeta(META_BRIDGEOUT_CURSOR, (safe + 1n).toString());
    return;
  }
  const byToken = new Map(tokens.map((t) => [t.token.toLowerCase(), t]));
  while (from <= safe) {
    const to = from + d.rules.chain.logChunk - 1n < safe ? from + d.rules.chain.logChunk - 1n : safe;
    const logs = await pc.getLogs({ address: tokens.map((t) => getAddress(t.token)), event: bridgeOutEvent, fromBlock: from, toBlock: to });
    for (const log of parseEventLogs({ abi: tokenAbi, eventName: "BridgeOut", logs })) {
      const asset = byToken.get(log.address.toLowerCase());
      if (!asset) continue;
      const { outId, from: burner, amount, destination } = log.args;
      if (isAddressEqual(burner, d.port.account)) {
        // bridgeBurn for an x402 order: the row already exists under this outId.
        const w = d.store.getWithdrawal(outId);
        if (w && !w.burn_tx) d.store.patchWithdrawal(outId, { burn_tx: log.transactionHash, burn_block: Number(log.blockNumber) });
        continue;
      }
      const [, created] = d.store.insertWithdrawal({
        id: outId,
        source: "event",
        asset: asset.rgb_asset_id,
        token: getAddress(asset.token),
        amount: amount.toString(),
        fee: "0",
        destination,
        route: null,
        state: "burned",
        from_address: getAddress(burner),
        funding_status: "n/a",
        x402_nonce: null,
        x402_valid_before: null,
        funding_tx: null,
        burn_tx: log.transactionHash,
        burn_block: Number(log.blockNumber),
        burn_log_index: log.logIndex,
        pay_ref: null,
        pay_attempts: 0,
        pay_started_at: null,
        pay_snapshot: null,
        btc_txid: null,
        rgb_txid: null,
        payment_hash: null,
        payment_preimage: null,
        inflate_txid: null,
        error: null,
      });
      if (created) d.log.info("BridgeOut recorded", { outId, asset: asset.rgb_asset_id, amount: amount.toString() });
    }
    d.store.setMeta(META_BRIDGEOUT_CURSOR, (to + 1n).toString());
    from = to + 1n;
  }
}

// ------------------------------------------------------------------ processing

export async function processWithdrawals(d: FlowDeps): Promise<void> {
  for (const w of d.store.listWithdrawals(["requested", "burned", "paying"])) {
    try {
      if (w.state === "requested") await advanceRequested(d, w);
      else if (w.state === "burned") await startPayout(d, w);
      else await continuePayout(d, w);
    } catch (e) {
      if (e instanceof EvmPendingError) continue;
      d.log.error("withdrawal step failed; will retry", { id: w.id, state: w.state, err: errMsg(e) });
      d.store.patchWithdrawal(w.id, { error: errMsg(e).slice(0, 500) });
    }
  }
}

async function advanceRequested(d: FlowDeps, w: WithdrawalRow): Promise<void> {
  if (w.funding_status === "failed") {
    d.store.transitionWithdrawal(w.id, "failed", { error: "x402 payment was not settled" });
    return;
  }
  if (w.funding_status !== "settled") return;
  if (w.source === "usdc") {
    d.store.transitionWithdrawal(w.id, "burned", {});
    return;
  }
  // B2: burn the paid amount (fee stays with the bridge as wrapped tokens) under the order's outId.
  const token = getAddress(w.token!);
  const data = encodeFunctionData({ abi: tokenAbi, functionName: "bridgeBurn", args: [BigInt(w.amount), w.id as Hex, w.destination] });
  try {
    const res = await d.sender.send(`burn:${w.id}`, { to: token, data });
    if (res.status !== "success") {
      d.store.transitionWithdrawal(w.id, "failed", { error: `bridgeBurn reverted on chain (${res.hash})` });
      return;
    }
    d.store.transitionWithdrawal(w.id, "burned", { burn_tx: res.hash, burn_block: Number(res.blockNumber) });
  } catch (e) {
    if (e instanceof EvmRevertError && e.errorName === "OutIdAlreadyUsed") {
      const used = await d.port.publicClient.readContract({ address: token, abi: tokenAbi, functionName: "outIdUsed", args: [w.id as Hex] });
      const prior = await d.sender.lookup(`burn:${w.id}`);
      if (used && prior?.status === "success") {
        d.store.transitionWithdrawal(w.id, "burned", { burn_tx: prior.hash, burn_block: Number(prior.blockNumber) });
        return;
      }
    }
    throw e;
  }
}

async function resolvePlan(d: FlowDeps, w: WithdrawalRow): Promise<{ ok: true; plan: PayoutPlan } | { ok: false; reason: string; retryable: boolean }> {
  let asset = w.asset;
  if (w.source === "usdc") {
    const amount = BigInt(w.amount);
    const supply = await ensureMirrorSupply(d, amount);
    if (asset !== supply.assetId) {
      d.store.patchWithdrawal(w.id, { asset: supply.assetId });
      asset = supply.assetId;
    }
    if (!supply.ready) return { ok: false, reason: "waiting for USDC mirror supply (issuance or inflation confirming)", retryable: true };
  }
  return planPayout(d.rln, { asset, amount: BigInt(w.amount), destination: w.destination, network: d.network(), nowSec: d.nowSec(), rules: d.rules });
}

/** Liquidity checks: when they fail the withdrawal waits in "burned" rather than failing. */
async function liquidityProblem(d: FlowDeps, plan: PayoutPlan): Promise<string | undefined> {
  switch (plan.route) {
    case "rgb_onchain": {
      const bal = await d.rln.assetbalance({ asset_id: plan.assetId });
      return big(bal.spendable) >= plan.amount ? undefined : `waiting for spendable ${plan.assetId} (have ${big(bal.spendable)})`;
    }
    case "btc_onchain": {
      const bal = await d.rln.btcbalance({ skip_sync: false });
      return big(bal.vanilla.spendable) >= plan.amount + 10_000n ? undefined : "waiting for spendable on-chain BTC";
    }
    case "rgb_lightning": {
      const { channels } = await d.rln.listchannels();
      return canSendRgb(channels, plan.assetId, plan.amount, plan.amtMsat) ? undefined : "waiting for an asset channel with enough asset and HTLC sats outbound";
    }
    case "btc_lightning": {
      const { channels } = await d.rln.listchannels();
      return btcOutboundMsat(channels) >= plan.amtMsat ? undefined : "waiting for outbound Lightning liquidity";
    }
  }
}

function payRef(plan: PayoutPlan): string {
  switch (plan.route) {
    case "rgb_onchain":
      return plan.recipientId;
    case "btc_onchain":
      return plan.address;
    default:
      return plan.paymentHash;
  }
}

async function sendBtcSnapshot(d: FlowDeps): Promise<string> {
  const { transactions } = await d.rln.listtransactions({ skip_sync: false });
  return JSON.stringify(transactions.filter((t) => t.transaction_type === "SendBtc").map((t) => t.txid));
}

async function startPayout(d: FlowDeps, w: WithdrawalRow): Promise<void> {
  const res = await resolvePlan(d, w);
  if (!res.ok) {
    if (res.retryable) {
      d.store.patchWithdrawal(w.id, { error: res.reason });
      return;
    }
    // Invalid destination after the burn (B1: the contract cannot validate it): fails, then
    // flows/refunds.ts re-mints the burned amount to the burner under a fresh depositId.
    d.store.transitionWithdrawal(w.id, "failed", { error: `undeliverable destination: ${res.reason}` });
    return;
  }
  const plan = res.plan;
  const problem = await liquidityProblem(d, plan);
  if (problem) {
    d.store.patchWithdrawal(w.id, { route: plan.route, error: problem });
    return;
  }
  await attemptPayout(d, w, plan);
}

/** Persist the attempt, then make exactly one Bitcoin-side call. */
async function attemptPayout(d: FlowDeps, w: WithdrawalRow, plan: PayoutPlan): Promise<void> {
  d.leaseGuard();
  const snapshot = plan.route === "btc_onchain" ? await sendBtcSnapshot(d) : null;
  w = d.store.transitionWithdrawal(w.id, "paying", {
    route: plan.route,
    pay_ref: payRef(plan),
    pay_attempts: w.pay_attempts + 1,
    pay_started_at: d.nowSec(),
    pay_snapshot: snapshot,
    payment_hash: plan.route === "rgb_lightning" || plan.route === "btc_lightning" ? plan.paymentHash : w.payment_hash,
    error: null,
  });
  // The intent is on disk; anchor it on Base before touching Bitcoin. If anchoring fails, nothing
  // was sent and the "paying" reconciliation retries after the grace period.
  await d.anchorNow();
  try {
    switch (plan.route) {
      case "rgb_onchain": {
        const { txid } = await sendRgb(d, plan);
        d.store.transitionWithdrawal(w.id, "paid", { rgb_txid: txid });
        d.bitcoinSideChanged("withdrawal.sendrgb");
        break;
      }
      case "btc_onchain": {
        const { txid } = await d.rln.sendbtc({ amount: plan.amount, address: plan.address, fee_rate: d.rules.bitcoin.feeRate, skip_sync: false });
        d.store.transitionWithdrawal(w.id, "paid", { btc_txid: txid });
        d.bitcoinSideChanged("withdrawal.sendbtc");
        break;
      }
      case "rgb_lightning":
      case "btc_lightning": {
        const r = await d.rln.sendpayment(
          plan.route === "btc_lightning" && plan.zeroAmountInvoice ? { invoice: plan.invoice, amt_msat: plan.amtMsat } : { invoice: plan.invoice },
        );
        d.bitcoinSideChanged("withdrawal.sendpayment");
        if (r.status === "Succeeded") d.store.transitionWithdrawal(w.id, "paid", {});
        else if (r.status === "Failed") await lightningFailed(d, d.store.getWithdrawal(w.id)!, "payment failed immediately");
        break;
      }
    }
  } catch (e) {
    if (e instanceof RlnTransportError) {
      // Outcome unknown: stay in "paying"; continuePayout reconciles against RLN before any retry.
      d.store.patchWithdrawal(w.id, { error: `RLN call outcome unknown: ${errMsg(e)}` });
      return;
    }
    if (isRlnError(e, "RecipientIDAlreadyUsed", "DuplicatePayment")) {
      d.store.patchWithdrawal(w.id, { error: `${e.rlnName}: reconciling` });
      return;
    }
    if (isRlnError(e, "NoAvailableUtxos", "InsufficientAllocationSlots")) {
      d.store.patchWithdrawal(w.id, { error: e.rlnName });
      await d.rln.createutxos({ up_to: true, num: d.rules.bitcoin.createUtxosNum, size: null, fee_rate: d.rules.bitcoin.feeRate, skip_sync: false });
      d.bitcoinSideChanged("createutxos");
      return;
    }
    // PolicyWindowLimit: the covenant ruleset's rolling window is full (hosted mode); it drains with time.
    if (isRlnError(e, "InsufficientAssets", "InsufficientFunds", "InsufficientCapacity", "NoRoute", "FailedBdkSync", "FailedBroadcast", "PolicyWindowLimit")) {
      d.store.patchWithdrawal(w.id, { error: `${e.rlnName}: will retry` });
      return;
    }
    if (isRlnError(e)) {
      d.store.transitionWithdrawal(w.id, "failed", { error: `RLN rejected the payout: ${e.message}` });
      return;
    }
    throw e;
  }
}

async function sendRgb(d: FlowDeps, plan: Extract<PayoutPlan, { route: "rgb_onchain" }>): Promise<{ txid: string }> {
  const expiration = plan.expiresAt ?? d.nowSec() + 24 * 3600;
  return d.rln.sendrgb({
    donation: false,
    fee_rate: d.rules.bitcoin.feeRate,
    min_confirmations: d.rules.bitcoin.minConfirmations,
    expiration_timestamp: expiration,
    recipient_map: {
      [plan.assetId]: [
        {
          recipient_id: plan.recipientId,
          witness_data: plan.witness ? { amount_sat: d.rules.bitcoin.witnessAmountSat, blinding: null } : null,
          assignment: { type: "Fungible", value: plan.amount },
          transport_endpoints: plan.transportEndpoints,
        },
      ],
    },
  });
}

async function lightningFailed(d: FlowDeps, w: WithdrawalRow, why: string): Promise<void> {
  if (w.pay_attempts >= d.rules.lightning.maxPaymentAttempts) {
    d.store.transitionWithdrawal(w.id, "failed", { error: `Lightning payout failed after ${w.pay_attempts} attempts (${why})` });
    return;
  }
  const res = await resolvePlan(d, w);
  if (!res.ok) {
    if (!res.retryable) d.store.transitionWithdrawal(w.id, "failed", { error: `Lightning payout failed and invoice is no longer payable: ${res.reason}` });
    return;
  }
  const problem = await liquidityProblem(d, res.plan);
  if (problem) {
    d.store.patchWithdrawal(w.id, { error: `${why}; ${problem}` });
    return;
  }
  // LDK only marks a payment Failed once every HTLC has failed, so retrying cannot double pay.
  await attemptPayout(d, w, res.plan);
}

/** Reconcile a payout in "paying" against RLN, retrying only when RLN shows nothing was sent. */
async function continuePayout(d: FlowDeps, w: WithdrawalRow): Promise<void> {
  const graceOver = d.nowSec() - (w.pay_started_at ?? 0) > d.rules.reconcileGraceSec;
  switch (w.route) {
    case "rgb_onchain": {
      const { transfers } = await d.rln.listtransfers({ asset_filter: { type: "Id", value: w.asset } });
      const sent = transfers.filter((t) => t.kind === "Send" && t.recipient_id === w.pay_ref);
      const live = sent.find((t) => t.status !== "Failed");
      if (live) {
        d.store.transitionWithdrawal(w.id, "paid", { rgb_txid: live.txid ?? null });
        d.bitcoinSideChanged("withdrawal.sendrgb");
        return;
      }
      if (sent.length > 0 || graceOver) await retryOnchain(d, w);
      return;
    }
    case "btc_onchain": {
      const before = new Set<string>(JSON.parse(w.pay_snapshot ?? "[]") as string[]);
      const { transactions } = await d.rln.listtransactions({ skip_sync: false });
      const match = transactions.find(
        (t) => t.transaction_type === "SendBtc" && !before.has(t.txid) && big(t.sent) - big(t.received) - big(t.fee) === BigInt(w.amount) && !d.store.getMeta(`btc.claimed.${t.txid}`),
      );
      if (match) {
        d.store.tx(() => {
          d.store.setMeta(`btc.claimed.${match.txid}`, w.id);
          d.store.transitionWithdrawal(w.id, "paid", { btc_txid: match.txid });
        });
        d.bitcoinSideChanged("withdrawal.sendbtc");
        return;
      }
      if (graceOver) await retryOnchain(d, w);
      return;
    }
    case "rgb_lightning":
    case "btc_lightning": {
      try {
        const { payment } = await d.rln.getpayment({ payment_hash: w.payment_hash! });
        if (payment.inbound) throw new Error("payment hash belongs to an inbound payment");
        if (payment.status === "Succeeded") d.store.transitionWithdrawal(w.id, "paid", { payment_preimage: payment.preimage ?? null });
        else if (payment.status === "Failed") await lightningFailed(d, w, "payment failed");
      } catch (e) {
        if (isRlnError(e, "PaymentNotFound") && graceOver) await lightningFailed(d, w, "payment never reached RLN");
        else if (!isRlnError(e, "PaymentNotFound")) throw e;
      }
      return;
    }
    default:
      d.store.transitionWithdrawal(w.id, "failed", { error: `unknown route ${w.route}` });
  }
}

async function retryOnchain(d: FlowDeps, w: WithdrawalRow): Promise<void> {
  if (w.pay_attempts >= d.rules.lightning.maxPaymentAttempts + 2) {
    d.store.transitionWithdrawal(w.id, "failed", { error: `on-chain payout did not go through after ${w.pay_attempts} attempts` });
    return;
  }
  const res = await resolvePlan(d, w);
  if (!res.ok) {
    if (!res.retryable) d.store.transitionWithdrawal(w.id, "failed", { error: `payout no longer possible: ${res.reason}` });
    return;
  }
  const problem = await liquidityProblem(d, res.plan);
  if (problem) {
    d.store.patchWithdrawal(w.id, { error: problem });
    return;
  }
  await attemptPayout(d, w, res.plan);
}

// ------------------------------------------------------------------ on-chain RGB payout follow-up

const RGB_PAYOUT_FOLLOW_SEC = 7 * 86_400;

/**
 * An on-chain RGB payout is "paid" once RLN accepted sendrgb and returned its txid, but RGB only
 * broadcasts that transaction after the receiver ACKs the consignment, and RLN only notices the
 * ACK during a refresh (it has no background refresh). So while any recent on-chain RGB payout is
 * not yet Settled, refresh transfers every tick. A payout whose transfer later fails (receiver
 * NACK or expiry) is flagged on the withdrawal; see the report for the open question of re-paying.
 */
export async function followRgbPayouts(d: FlowDeps): Promise<void> {
  const since = d.nowSec() - RGB_PAYOUT_FOLLOW_SEC;
  const open = d.store
    .listWithdrawals(["paid"], "AND route = 'rgb_onchain' AND updated_at >= ?", since)
    .filter((w) => !d.store.getMeta(`rgbpayout.done.${w.id}`));
  if (open.length === 0) return;
  await d.rln.refreshtransfers({ filter: [], skip_sync: false });
  const byAsset = new Map<string, Awaited<ReturnType<FlowDeps["rln"]["listtransfers"]>>["transfers"]>();
  for (const w of open) {
    let transfers = byAsset.get(w.asset);
    if (!transfers) {
      transfers = (await d.rln.listtransfers({ asset_filter: { type: "Id", value: w.asset } })).transfers;
      byAsset.set(w.asset, transfers);
    }
    const t = transfers.find((x) => x.kind === "Send" && x.recipient_id === w.pay_ref);
    if (t?.status === "Settled") {
      d.store.tx(() => {
        d.store.setMeta(`rgbpayout.done.${w.id}`, "settled");
        d.store.appendJournal({ type: "withdrawal.rgb_settled", id: w.id, rgb_txid: t.txid ?? null });
      });
    } else if (t?.status === "Failed") {
      d.store.setMeta(`rgbpayout.done.${w.id}`, "failed");
      d.store.patchWithdrawal(w.id, { error: "RGB transfer failed after sendrgb (receiver did not accept); payout not delivered" });
      d.log.error("on-chain RGB payout failed after it was sent", { id: w.id, recipient: w.pay_ref });
    }
  }
}

