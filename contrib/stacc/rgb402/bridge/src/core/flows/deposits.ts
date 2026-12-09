import { randomBytes } from "node:crypto";
import { encodeFunctionData, getAddress, isAddress, type Address, type Hex } from "viem";
import { big, small, U64_MAX } from "../amount.js";
import { addressToScript } from "../btc/address.js";
import type { DepositRow, Rail } from "../db/store.js";
import { BTC_ASSET_ID, tokenAbi } from "../evm/abi.js";
import { EvmPendingError, EvmRevertError } from "../evm/txSender.js";
import { btcInboundMsat, canReceiveRgb } from "../lightning/policy.js";
import { errMsg } from "../log.js";
import { isRlnError } from "../rln/client.js";
import type { Transfer } from "../rln/types.js";
import { isRgbAssetId } from "./assets.js";
import { FlowError, type FlowDeps } from "./deps.js";

/** The x402 authorization that paid for a request (decoded from the PAYMENT-SIGNATURE header). */
export interface PaymentRef {
  asset: Address;
  payer: Address;
  nonce: Hex;
  validBefore: number;
  amount: bigint;
}

export interface InRequest {
  asset: string;
  amount: bigint;
  recipient: Address;
  rail: Rail;
}

const EXPIRY_GRACE_SEC = 600;

function newDepositId(): Hex {
  return `0x${randomBytes(32).toString("hex")}`;
}

/** Run an RLN call that needs colorable UTXOs, creating them once if RLN reports none. */
export async function withUtxos<T>(d: FlowDeps, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!isRlnError(e, "NoAvailableUtxos", "InsufficientAllocationSlots")) throw e;
    d.log.info("creating colorable UTXOs", { reason: e.rlnName });
    d.leaseGuard();
    await d.rln.createutxos({ up_to: true, num: d.rules.bitcoin.createUtxosNum, size: null, fee_rate: d.rules.bitcoin.feeRate, skip_sync: false });
    d.bitcoinSideChanged("createutxos");
    return await fn();
  }
}

/** Validation done before the client pays (so a request that cannot be served is never charged). */
export async function precheckIn(d: FlowDeps, req: InRequest): Promise<void> {
  if (!isAddress(req.recipient, { strict: false })) throw new FlowError("recipient must be an EVM address");
  if (req.amount > U64_MAX) throw new FlowError("amount exceeds u64");
  if (req.rail !== "onchain" && req.rail !== "lightning") throw new FlowError("rail must be onchain or lightning");
  const mirror = d.registry.mirrorAssetId();
  if (req.asset === mirror) throw new FlowError("the USDC mirror asset is redeemed with POST /v1/rgb-to-usdc, not bridged");
  if (req.asset === BTC_ASSET_ID) {
    if (req.rail === "onchain" && !d.rawTx) throw new FlowError("on-chain BTC deposits are disabled (no raw transaction source configured)", 503);
    if (req.rail === "lightning") {
      const { channels } = await d.rln.listchannels();
      if (btcInboundMsat(channels) < req.amount * 1000n) throw new FlowError("not enough inbound Lightning liquidity for this amount", 409);
    }
    return;
  }
  if (!isRgbAssetId(req.asset)) throw new FlowError('asset must be an RGB asset id ("rgb:...") or "btc"');
  const known = await d.rln.listassets({ filter_asset_schemas: ["Nia", "Uda", "Cfa", "Ifa"] });
  if ((known.uda ?? []).some((a) => a.asset_id === req.asset)) throw new FlowError("non-fungible (UDA) assets cannot be bridged");
  if (req.rail === "lightning") {
    const { channels } = await d.rln.listchannels();
    if (!canReceiveRgb(channels, req.asset, req.amount, d.rules.lightning.htlcMinMsat))
      throw new FlowError(
        `no usable ${req.asset} channel can receive this amount with ${d.rules.lightning.htlcMinMsat} msat attached (HTLC_MIN_MSAT); use rail "onchain"`,
        409,
      );
  }
}

/** Flow A: create the deposit and its Bitcoin-side invoice. Called after x402 verification. */
export async function createInDeposit(d: FlowDeps, req: InRequest, pay: PaymentRef): Promise<DepositRow> {
  await precheckIn(d, req);
  d.leaseGuard();
  const id = newDepositId();
  const now = d.nowSec();
  const expiresAt = now + d.rules.deposits.expirySec;
  let invoice: string;
  let recipientId: string | null = null;
  let paymentHash: string | null = null;
  let btcAddress: string | null = null;

  if (req.asset === BTC_ASSET_ID && req.rail === "onchain") {
    btcAddress = (await d.rln.address()).address;
    invoice = btcAddress;
  } else if (req.asset === BTC_ASSET_ID) {
    invoice = (await d.rln.lninvoice({ amt_msat: req.amount * 1000n, expiry_sec: d.rules.deposits.expirySec, description: `rgb402 deposit ${id.slice(2, 18)}` })).invoice;
    paymentHash = (await d.rln.decodelninvoice({ invoice })).payment_hash;
  } else if (req.rail === "onchain") {
    const invoiceFor = (assetId: string | null) =>
      withUtxos(d, () =>
        d.rln.rgbinvoice({
          min_confirmations: d.rules.bitcoin.minConfirmations,
          asset_id: assetId,
          assignment: { type: "Fungible", value: req.amount },
          expiration_timestamp: expiresAt,
          witness: d.rules.bitcoin.rgbInvoiceWitness,
          transport_endpoints: [d.infra.rln.proxyEndpoint],
        }),
      );
    let res;
    try {
      res = await invoiceFor(req.asset);
    } catch (e) {
      // RGB only lets a wallet name an asset it already knows in an invoice. The first deposit of
      // an asset therefore gets an invoice without an asset id; watchDeposits still accepts only a
      // transfer of req.asset for this recipient id (any other asset fails the deposit).
      if (!isRlnError(e, "UnknownContractId")) throw e;
      res = await invoiceFor(null);
    }
    invoice = res.invoice;
    recipientId = res.recipient_id;
  } else {
    invoice = (
      await d.rln.lninvoice({
        amt_msat: d.rules.lightning.htlcMinMsat,
        expiry_sec: d.rules.deposits.expirySec,
        asset_id: req.asset,
        asset_amount: req.amount,
        description: `rgb402 deposit ${id.slice(2, 18)}`,
      })
    ).invoice;
    paymentHash = (await d.rln.decodelninvoice({ invoice })).payment_hash;
  }

  const row = d.store.insertDeposit({
    id,
    flow: "in",
    asset: req.asset,
    rail: req.rail,
    amount: req.amount.toString(),
    recipient: getAddress(req.recipient),
    state: "awaiting_payment",
    invoice,
    recipient_id: recipientId,
    payment_hash: paymentHash,
    btc_address: btcAddress,
    expires_at: expiresAt,
    fee_status: "pending",
    fee_payer: pay.payer,
    fee_asset: pay.asset,
    fee_amount: pay.amount.toString(),
    fee_nonce: pay.nonce,
    fee_valid_before: pay.validBefore,
    fee_tx: null,
    received_amount: null,
    btc_txid: null,
    btc_vout: null,
    rgb_txid: null,
    rgb_transfer_idx: null,
    confirmations: null,
    token: null,
    mint_tx: null,
    error: null,
  });
  d.bitcoinSideChanged("deposit.invoice");
  return row;
}

export async function precheckRgbToUsdc(d: FlowDeps, req: { amount: bigint; recipient: Address }): Promise<string> {
  if (!isAddress(req.recipient, { strict: false })) throw new FlowError("recipient must be an EVM address");
  if (req.amount > U64_MAX) throw new FlowError("amount exceeds u64");
  const mirror = d.registry.mirrorAssetId();
  if (!mirror) throw new FlowError("the USDC mirror asset has not been issued yet (nothing to redeem)", 409);
  const usdc = d.registry.usdc;
  if (!usdc) throw new FlowError("USDC not loaded", 503);
  const balance = await d.port.publicClient.readContract({ address: usdc.address, abi: tokenAbi, functionName: "balanceOf", args: [d.port.account] });
  const owed = d.store
    .listDeposits(["awaiting_payment", "received", "minting"], "AND flow = 'rgb_to_usdc'")
    .reduce((s, r) => s + BigInt(r.received_amount ?? r.amount), 0n);
  if (balance < owed + req.amount) throw new FlowError("bridge USDC reserve cannot cover this redemption right now", 409);
  return mirror;
}

/** Flow D: RGB invoice for the USDC mirror; USDC is paid out on Base when it arrives. */
export async function createRgbToUsdcDeposit(d: FlowDeps, req: { amount: bigint; recipient: Address }, pay: PaymentRef): Promise<DepositRow> {
  const mirror = await precheckRgbToUsdc(d, req);
  d.leaseGuard();
  const id = newDepositId();
  const expiresAt = d.nowSec() + d.rules.deposits.expirySec;
  const res = await withUtxos(d, () =>
    d.rln.rgbinvoice({
      min_confirmations: d.rules.bitcoin.minConfirmations,
      asset_id: mirror,
      assignment: { type: "Fungible", value: req.amount },
      expiration_timestamp: expiresAt,
      witness: d.rules.bitcoin.rgbInvoiceWitness,
      transport_endpoints: [d.infra.rln.proxyEndpoint],
    }),
  );
  const row = d.store.insertDeposit({
    id,
    flow: "rgb_to_usdc",
    asset: mirror,
    rail: "onchain",
    amount: req.amount.toString(),
    recipient: getAddress(req.recipient),
    state: "awaiting_payment",
    invoice: res.invoice,
    recipient_id: res.recipient_id,
    payment_hash: null,
    btc_address: null,
    expires_at: expiresAt,
    fee_status: "pending",
    fee_payer: pay.payer,
    fee_asset: pay.asset,
    fee_amount: pay.amount.toString(),
    fee_nonce: pay.nonce,
    fee_valid_before: pay.validBefore,
    fee_tx: null,
    received_amount: null,
    btc_txid: null,
    btc_vout: null,
    rgb_txid: null,
    rgb_transfer_idx: null,
    confirmations: null,
    token: null,
    mint_tx: null,
    error: null,
  });
  d.bitcoinSideChanged("deposit.invoice");
  return row;
}

function fungibleSum(assignments: Transfer["assignments"]): bigint {
  return assignments.reduce((s, a) => (a.type === "Fungible" ? s + big(a.value) : s), 0n);
}

/** awaiting_payment -> received, by polling RLN. */
export async function watchDeposits(d: FlowDeps): Promise<void> {
  const rows = d.store.listDeposits(["awaiting_payment"]);
  if (rows.length === 0) return;
  const now = d.nowSec();

  for (const r of rows) {
    if (r.fee_status === "failed") d.store.transitionDeposit(r.id, "failed", { error: "x402 fee was not settled" });
  }
  const active = d.store.listDeposits(["awaiting_payment"], "AND fee_status = 'settled'");

  const onchainRgb = active.filter((r) => r.recipient_id);
  if (onchainRgb.length > 0) {
    await d.rln.refreshtransfers({ filter: [], skip_sync: false });
    const { transfers } = await d.rln.listtransfers({ asset_filter: { type: "AnyOrNone" } });
    const byRecipient = new Map<string, Transfer>();
    for (const t of transfers) if (t.recipient_id && (t.kind === "ReceiveBlind" || t.kind === "ReceiveWitness")) byRecipient.set(t.recipient_id, t);
    for (const r of onchainRgb) {
      const t = byRecipient.get(r.recipient_id!);
      if (t?.status === "Settled") {
        const scoped = await d.rln.listtransfers({ asset_filter: { type: "Id", value: r.asset } });
        if (!scoped.transfers.some((x) => x.recipient_id === r.recipient_id)) {
          d.store.transitionDeposit(r.id, "failed", { error: "received transfer is not for the invoiced asset" });
          continue;
        }
        const received = fungibleSum(t.assignments);
        if (received <= 0n) {
          d.store.transitionDeposit(r.id, "failed", { error: "received transfer carries no fungible amount" });
          continue;
        }
        d.store.transitionDeposit(r.id, "received", {
          received_amount: received.toString(),
          rgb_txid: t.txid ?? null,
          rgb_transfer_idx: small(t.idx),
          confirmations: d.rules.bitcoin.minConfirmations,
        });
        d.bitcoinSideChanged("deposit.received");
      } else if (t?.status === "Failed") {
        d.store.transitionDeposit(r.id, "failed", { error: "RGB transfer failed" });
      } else if (!t || t.status === "WaitingCounterparty") {
        if (now > r.expires_at + EXPIRY_GRACE_SEC) d.store.transitionDeposit(r.id, "failed", { error: "invoice expired unpaid" });
      } else if (t.txid && r.rgb_txid !== t.txid) {
        d.store.patchDeposit(r.id, { rgb_txid: t.txid });
      }
    }
  }

  for (const r of active.filter((x) => x.payment_hash)) {
    // invoicestatus gives the lifecycle (incl. Expired); getpayment gives the amounts and asset.
    const { status } = await d.rln.invoicestatus({ invoice: r.invoice! });
    if (status === "Pending") continue;
    if (status === "Expired" || status === "Failed") {
      d.store.transitionDeposit(r.id, "failed", { error: status === "Expired" ? "invoice expired unpaid" : "Lightning payment failed" });
      continue;
    }
    let payment;
    try {
      payment = (await d.rln.getpayment({ payment_hash: r.payment_hash! })).payment;
    } catch (e) {
      if (isRlnError(e, "PaymentNotFound")) {
        if (now > r.expires_at + EXPIRY_GRACE_SEC) d.store.transitionDeposit(r.id, "failed", { error: "invoice expired unpaid" });
        continue;
      }
      throw e;
    }
    if (!payment.inbound) continue;
    if (payment.status === "Succeeded") {
      let received: bigint;
      if (r.asset === BTC_ASSET_ID) {
        received = big(payment.amt_msat) / 1000n;
      } else {
        if (payment.asset_id !== r.asset) {
          d.store.transitionDeposit(r.id, "failed", { error: `Lightning payment carried asset ${payment.asset_id ?? "none"}` });
          continue;
        }
        received = big(payment.asset_amount);
      }
      if (received <= 0n) {
        d.store.transitionDeposit(r.id, "failed", { error: "Lightning payment carried no amount" });
        continue;
      }
      d.store.transitionDeposit(r.id, "received", { received_amount: received.toString(), confirmations: 0 });
      d.bitcoinSideChanged("deposit.received");
    } else if (payment.status === "Failed" || now > r.expires_at + EXPIRY_GRACE_SEC) {
      d.store.transitionDeposit(r.id, "failed", { error: payment.status === "Failed" ? "Lightning payment failed" : "invoice expired unpaid" });
    }
  }

  // Attribution runs for every live address, including ones whose fee is still settling: an
  // incoming transaction is inspected once (btc_seen), so it must not be skipped for a deposit
  // that becomes active a moment later. Only fee-settled deposits advance to "received".
  const btcOnchain = d.store.listDeposits(["awaiting_payment"], "AND btc_address IS NOT NULL AND fee_status != 'failed'");
  if (btcOnchain.length > 0) await watchBtcOnchain(d, btcOnchain, now);
}

/**
 * On-chain BTC deposits. RLN lists incoming wallet transactions but not the address they paid, so
 * raw transactions are fetched from the RawTxSource and verified against RLN's txid (the txid is
 * recomputed from the bytes), then outputs are matched to deposit address scripts.
 */
async function watchBtcOnchain(d: FlowDeps, rows: DepositRow[], now: number): Promise<void> {
  if (!d.rawTx) return;
  const network = d.network();
  const scripts = new Map<string, DepositRow>();
  for (const r of rows) {
    const s = addressToScript(r.btc_address!, network);
    if (s.ok) scripts.set(s.scriptPubKey.toString("hex"), r);
  }
  const [{ transactions }, info] = await Promise.all([d.rln.listtransactions({ skip_sync: false }), d.rln.networkinfo()]);
  const height = small(info.height);
  const incoming = transactions.filter((t) => t.transaction_type === "Incoming");

  for (const t of incoming) {
    if (d.store.isBtcTxSeen(t.txid)) continue;
    let tx;
    try {
      tx = await d.rawTx.getVerifiedTx(t.txid);
    } catch (e) {
      d.log.warn("could not fetch incoming transaction", { txid: t.txid, err: errMsg(e) });
      continue;
    }
    const perDeposit = new Map<string, { row: DepositRow; value: bigint; vout: number }>();
    for (const o of tx.outputs) {
      const row = scripts.get(o.scriptPubKey.toString("hex"));
      if (!row || row.btc_txid) continue;
      const cur = perDeposit.get(row.id);
      perDeposit.set(row.id, { row, value: (cur?.value ?? 0n) + o.value, vout: cur?.vout ?? o.vout });
    }
    if (big(t.received) <= 0n && perDeposit.size > 0) continue;
    for (const { row, value, vout } of perDeposit.values()) {
      d.store.patchDeposit(row.id, { btc_txid: t.txid, btc_vout: vout, received_amount: value.toString(), confirmations: 0 });
    }
    d.store.markBtcTxSeen(t.txid);
  }

  const byTxid = new Map(incoming.map((t) => [t.txid, t]));
  for (const r0 of rows) {
    const r = d.store.getDeposit(r0.id)!;
    if (!r.btc_txid) {
      if (r.fee_status === "settled" && now > r.expires_at + EXPIRY_GRACE_SEC) d.store.transitionDeposit(r.id, "failed", { error: "address expired unpaid" });
      continue;
    }
    const t = byTxid.get(r.btc_txid);
    const confHeight = t?.confirmation_time ? small(t.confirmation_time.height) : null;
    const confs = confHeight === null ? 0 : height - confHeight + 1;
    if (confs !== r.confirmations) d.store.patchDeposit(r.id, { confirmations: confs });
    if (confs >= d.rules.bitcoin.minConfirmations && r.fee_status === "settled") {
      d.store.transitionDeposit(r.id, "received", { confirmations: confs });
      d.bitcoinSideChanged("deposit.received");
    }
  }
}

/** received -> minting -> minted (flow A: mint wrapped token; flow D: transfer USDC). */
export async function processReceivedDeposits(d: FlowDeps): Promise<void> {
  for (const r of d.store.listDeposits(["received", "minting"])) {
    try {
      await settleDeposit(d, r);
    } catch (e) {
      if (e instanceof EvmPendingError) continue;
      d.log.error("deposit payout step failed; will retry", { id: r.id, err: errMsg(e) });
      d.store.patchDeposit(r.id, { error: errMsg(e).slice(0, 500) });
    }
  }
}

async function settleDeposit(d: FlowDeps, r: DepositRow): Promise<void> {
  const amount = BigInt(r.received_amount ?? "0");
  if (amount <= 0n) {
    d.store.transitionDeposit(r.id, "failed", { error: "no received amount" });
    return;
  }
  const pc = d.port.publicClient;
  if (r.flow === "in") {
    const token = r.token ? getAddress(r.token) : await d.registry.ensureToken(r.asset);
    if (r.state === "received") r = d.store.transitionDeposit(r.id, "minting", { token, error: null });
    const data = encodeFunctionData({ abi: tokenAbi, functionName: "mint", args: [getAddress(r.recipient), amount, r.id as Hex] });
    try {
      const res = await d.sender.send(`mint:${r.id}`, { to: token, data });
      if (res.status !== "success") {
        // A mined revert burns this idempotency key; estimation-time reverts never reach here.
        d.store.transitionDeposit(r.id, "failed", { mint_tx: res.hash, error: `mint transaction reverted on chain (${res.hash})` });
        return;
      }
      d.store.transitionDeposit(r.id, "minted", { mint_tx: res.hash, error: null });
    } catch (e) {
      if (e instanceof EvmRevertError && e.errorName === "DepositAlreadyProcessed") {
        const done = await pc.readContract({ address: token, abi: tokenAbi, functionName: "depositProcessed", args: [r.id as Hex] });
        if (done) {
          const prior = await d.sender.lookup(`mint:${r.id}`);
          d.store.transitionDeposit(r.id, "minted", { mint_tx: prior?.hash ?? "already-processed", error: null });
          return;
        }
      }
      throw e;
    }
    return;
  }
  // flow D: pay USDC 1:1 (mirror precision == USDC decimals)
  const usdc = d.registry.usdc;
  if (!usdc) throw new Error("USDC not loaded");
  if (r.state === "received") r = d.store.transitionDeposit(r.id, "minting", { token: usdc.address, error: null });
  const data = encodeFunctionData({ abi: tokenAbi, functionName: "transfer", args: [getAddress(r.recipient), amount] });
  const res = await d.sender.send(`usdc-payout:${r.id}`, { to: usdc.address, data });
  if (res.status !== "success") {
    d.store.transitionDeposit(r.id, "failed", { mint_tx: res.hash, error: `USDC transfer reverted on chain (${res.hash})` });
    return;
  }
  d.store.transitionDeposit(r.id, "minted", { mint_tx: res.hash, error: null });
}

