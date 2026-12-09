// In-memory RGB Lightning Node for tests. Models the TEE's own node (maker,
// invoice issuer, payer) plus knobs that play the counterparties: an outside
// wallet paying an invoice, a taker node accepting a swapstring, swaps
// failing, sends failing or timing out after taking effect.
import { createHash, randomBytes } from "node:crypto";
import type { Clock } from "../../util/lane.js";
import {
  RlnError,
  type AssetBalance,
  type Channel,
  type DecodeRgbInvoiceResponse,
  type IssueAssetIfaRequest,
  type IssueAssetUdaRequest,
  type IssuedAsset,
  type InflateRequest,
  type MakerExecuteRequest,
  type MakerInitRequest,
  type MakerInitResponse,
  type RgbInvoiceRequest,
  type RgbInvoiceResponse,
  type RlnApi,
  type RlnSwap,
  type RlnTransfer,
  type SendRgbRequest,
  type SwapStatus,
} from "./types.js";

interface FakeAsset {
  schema: "Ifa" | "Uda" | "Nia";
  ticker: string;
  name: string;
  details: string | null;
  precision: number;
  settled: number;
  inflationRemaining: number;
  issued: number;
}

interface FakeSwap {
  swap: RlnSwap;
  secret: string;
  swapstring: string;
  takers: Set<string>;
}

interface Invoice {
  recipientId: string;
  assetId: string | null;
  amount: number | null;
  nonFungible: boolean;
  expiresAt: number; // unix seconds
  batchTransferIdx: number;
  ours: boolean;
}

export interface SendRecord {
  txid: string;
  assetId: string;
  recipientId: string;
  amount: number | null;
  nonFungible: boolean;
}

export class FakeRln implements RlnApi {
  readonly pubkey = "02" + "ab".repeat(32);
  assets = new Map<string, FakeAsset>();
  invoices = new Map<string, Invoice>();
  transfers = new Map<string, RlnTransfer[]>();
  swaps = new Map<string, FakeSwap>();
  sends: SendRecord[] = [];
  inflations: { assetId: string; amount: number; txid: string }[] = [];
  channels: Channel[] = [];
  calls: { endpoint: string; body: unknown }[] = [];

  /** "auto": makerexecute completes the swap immediately; "manual": test resolves it */
  swapMode: "auto" | "manual" = "auto";
  /** next N sendrgb calls throw a definite (non-ambiguous) error */
  failSends = 0;
  /** next sendrgb takes effect, then throws an ambiguous transport error */
  ambiguousNextSend = false;
  /** next makerexecute takes effect, then throws an ambiguous transport error */
  ambiguousNextExecute = false;
  /** next makerinit throws */
  failNextMakerInit = false;
  /** next inflate throws a definite error */
  failNextInflate = false;
  /** when false, rgbinvoice for external assets the node has never seen still works (real RLN allows it) */
  private nextIdx = 1;

  constructor(private clock: Clock) {}

  private now(): number {
    return Math.floor(this.clock.nowMs() / 1000);
  }
  private id(prefix: string): string {
    return `${prefix}${this.nextIdx++}`;
  }
  private log(endpoint: string, body: unknown): void {
    this.calls.push({ endpoint, body });
  }

  // ---- test controls -------------------------------------------------------

  /** Register an RGB asset the node holds (pool assets created elsewhere). */
  addAsset(assetId: string, settled = 0, schema: FakeAsset["schema"] = "Nia"): void {
    this.assets.set(assetId, {
      schema,
      ticker: "EXT",
      name: assetId,
      details: null,
      precision: 0,
      settled,
      inflationRemaining: 0,
      issued: settled,
    });
  }

  balanceOf(assetId: string): number {
    return this.assets.get(assetId)?.settled ?? 0;
  }

  /** An invoice owned by a user wallet (payout or refund destination). */
  userInvoice(assetId: string | null, opts: { expiresInSec?: number; nonFungible?: boolean } = {}): string {
    const rid = `bcrt:utxob:user${this.nextIdx++}`;
    const exp = this.now() + (opts.expiresInSec ?? 86_400);
    this.invoices.set(rid, {
      recipientId: rid,
      assetId,
      amount: null,
      nonFungible: !!opts.nonFungible,
      expiresAt: exp,
      batchTransferIdx: -1,
      ours: false,
    });
    return `rgb:${assetId ? assetId.replace(/^rgb:/, "") : "~"}/~/${rid}?expiry=${exp}`;
  }

  /** An outside wallet pays one of the node's invoices (RGB on-chain). */
  externalPay(invoice: string, amount: number, opts: { settle?: boolean; assetId?: string } = {}): void {
    const rid = this.recipientIdOf(invoice);
    const inv = this.invoices.get(rid);
    if (!inv || !inv.ours) throw new Error(`fake: not our invoice ${invoice}`);
    const assetId = opts.assetId ?? inv.assetId;
    if (!assetId) throw new Error("fake: externalPay needs an asset id for blank invoices");
    const list = this.transfers.get(assetId) ?? [];
    list.push({
      idx: this.nextIdx++,
      created_at: this.now(),
      updated_at: this.now(),
      status: opts.settle === false ? "WaitingConfirmations" : "Settled",
      requested_assignment: inv.amount === null ? null : { type: "Fungible", value: inv.amount },
      assignments: inv.nonFungible ? [{ type: "NonFungible" }] : [{ type: "Fungible", value: amount }],
      kind: "ReceiveBlind",
      recipient_id: rid,
      txid: randomBytes(32).toString("hex"),
    });
    this.transfers.set(assetId, list);
    if (opts.settle !== false) this.credit(assetId, inv.nonFungible ? 1 : amount);
  }

  /** Confirm every pending incoming transfer. */
  settleAll(): void {
    for (const [assetId, list] of this.transfers) {
      for (const t of list) {
        if (t.kind === "ReceiveBlind" && t.status !== "Settled" && t.status !== "Failed") {
          t.status = "Settled";
          t.updated_at = this.now();
          const v = t.assignments[0];
          this.credit(assetId, v && v.type === "Fungible" ? v.value : 1);
        }
      }
    }
  }

  private credit(assetId: string, amount: number): void {
    const a = this.assets.get(assetId);
    if (a) a.settled += amount;
    else this.addAsset(assetId, amount);
  }

  /** The taker's node calls /taker with the swapstring. */
  takerAccept(swapstring: string, takerPubkey: string): void {
    for (const s of this.swaps.values()) {
      if (s.swapstring === swapstring) {
        s.takers.add(takerPubkey);
        return;
      }
    }
    throw new Error("fake: unknown swapstring");
  }

  resolveSwap(paymentHash: string, status: SwapStatus): void {
    const s = this.swaps.get(paymentHash);
    if (!s) throw new Error("fake: unknown swap");
    s.swap.status = status;
    if (status === "Succeeded" || status === "Failed") s.swap.completed_at = this.now();
  }

  recipientIdOf(invoice: string): string {
    const m = /\/((?:[a-z]+:)?utxob:[A-Za-z0-9\-_]+|(?:[a-z]+:)?wvout:[A-Za-z0-9\-_]+)(?:\?|$)/.exec(invoice);
    if (!m) throw new RlnError("decodergbinvoice", 400, "invalid invoice", false);
    return m[1]!;
  }

  // ---- RlnApi --------------------------------------------------------------

  async nodeinfo(): Promise<{ pubkey: string }> {
    return { pubkey: this.pubkey };
  }

  async listchannels(): Promise<{ channels: Channel[] }> {
    return { channels: this.channels.map((c) => ({ ...c })) };
  }

  async assetbalance(req: { asset_id: string }): Promise<AssetBalance> {
    const a = this.assets.get(req.asset_id);
    const s = a?.settled ?? 0;
    const off = this.channels.filter((c) => c.asset_id === req.asset_id);
    return {
      settled: s,
      future: s,
      spendable: s,
      offchain_outbound: off.reduce((x, c) => x + (c.asset_local_amount ?? 0), 0),
      offchain_inbound: off.reduce((x, c) => x + (c.asset_remote_amount ?? 0), 0),
    };
  }

  async makerinit(req: MakerInitRequest): Promise<MakerInitResponse> {
    this.log("makerinit", req);
    if (this.failNextMakerInit) {
      this.failNextMakerInit = false;
      throw new RlnError("makerinit", 400, "fake makerinit failure", false);
    }
    for (const q of [req.qty_from, req.qty_to]) {
      if (!Number.isSafeInteger(q) || q <= 0) throw new RlnError("makerinit", 400, "invalid qty", false);
    }
    const secret = randomBytes(32).toString("hex");
    const hash = createHash("sha256").update(Buffer.from(secret, "hex")).digest("hex");
    const expiry = this.now() + req.timeout_sec;
    const swapstring = `${req.qty_from}/${req.from_asset ?? "btc"}/${req.qty_to}/${req.to_asset ?? "btc"}/${expiry}/${hash}`;
    this.swaps.set(hash, {
      secret,
      swapstring,
      takers: new Set(),
      swap: {
        qty_from: req.qty_from,
        qty_to: req.qty_to,
        from_asset: req.from_asset,
        to_asset: req.to_asset,
        payment_hash: hash,
        status: "Waiting",
        requested_at: this.now(),
        expires_at: expiry,
      },
    });
    return { payment_hash: hash, payment_secret: secret, swapstring };
  }

  async makerexecute(req: MakerExecuteRequest): Promise<Record<string, never>> {
    this.log("makerexecute", { swapstring: req.swapstring, taker_pubkey: req.taker_pubkey });
    const s = [...this.swaps.values()].find((x) => x.swapstring === req.swapstring);
    if (!s) throw new RlnError("makerexecute", 400, "unknown swap", false);
    if (s.secret !== req.payment_secret) throw new RlnError("makerexecute", 400, "bad payment secret", false);
    if (s.swap.status !== "Waiting") throw new RlnError("makerexecute", 400, `swap is ${s.swap.status}`, false);
    if (this.now() > s.swap.expires_at) {
      s.swap.status = "Expired";
      throw new RlnError("makerexecute", 400, "swap expired", false);
    }
    if (!s.takers.has(req.taker_pubkey)) throw new RlnError("makerexecute", 400, "taker has not accepted the swap", false);
    s.swap.status = "Pending";
    s.swap.initiated_at = this.now();
    if (this.swapMode === "auto") {
      s.swap.status = "Succeeded";
      s.swap.completed_at = this.now();
    }
    if (this.ambiguousNextExecute) {
      this.ambiguousNextExecute = false;
      throw new RlnError("makerexecute", null, "socket hang up", true);
    }
    return {};
  }

  async getswap(req: { payment_hash: string; taker: boolean }): Promise<{ swap: RlnSwap }> {
    const s = this.swaps.get(req.payment_hash);
    if (!s) throw new RlnError("getswap", 400, "swap not found", false);
    if (s.swap.status === "Waiting" && this.now() > s.swap.expires_at) s.swap.status = "Expired";
    return { swap: { ...s.swap } };
  }

  async rgbinvoice(req: RgbInvoiceRequest): Promise<RgbInvoiceResponse> {
    this.log("rgbinvoice", req);
    const rid = `bcrt:utxob:tee${this.nextIdx++}`;
    const amount = req.assignment && req.assignment.type === "Fungible" ? req.assignment.value : null;
    const inv: Invoice = {
      recipientId: rid,
      assetId: req.asset_id ?? null,
      amount,
      nonFungible: req.assignment?.type === "NonFungible",
      expiresAt: req.expiration_timestamp,
      batchTransferIdx: this.nextIdx++,
      ours: true,
    };
    this.invoices.set(rid, inv);
    const asset = req.asset_id ? req.asset_id.replace(/^rgb:/, "") : "~";
    return {
      recipient_id: rid,
      invoice: `rgb:${asset}/${amount ?? "~"}/${rid}?expiry=${req.expiration_timestamp}`,
      expiration_timestamp: req.expiration_timestamp,
      batch_transfer_idx: inv.batchTransferIdx,
    };
  }

  async decodergbinvoice(req: { invoice: string }): Promise<DecodeRgbInvoiceResponse> {
    const rid = this.recipientIdOf(req.invoice);
    const inv = this.invoices.get(rid);
    const m = /^rgb:([^/]+)\//.exec(req.invoice);
    const assetPart = m?.[1] && m[1] !== "~" ? `rgb:${m[1]}` : null;
    const exp = /expiry=(\d+)/.exec(req.invoice);
    return {
      recipient_id: rid,
      recipient_type: "Blind",
      asset_id: inv?.assetId ?? assetPart,
      assignment: inv?.nonFungible ? { type: "NonFungible" } : inv?.amount ? { type: "Fungible", value: inv.amount } : { type: "Any" },
      network: "Regtest",
      expiration_timestamp: exp ? Number(exp[1]) : (inv?.expiresAt ?? null),
      transport_endpoints: ["rpc://127.0.0.1:3000/json-rpc"],
    };
  }

  async refreshtransfers(): Promise<unknown> {
    return { transfers: {} };
  }

  async listtransfers(req: { asset_filter: { type: "Id"; value: string } }): Promise<{ transfers: RlnTransfer[] }> {
    return { transfers: (this.transfers.get(req.asset_filter.value) ?? []).map((t) => ({ ...t })) };
  }

  async sendrgb(req: SendRgbRequest): Promise<{ txid: string }> {
    this.log("sendrgb", req);
    if (this.failSends > 0) {
      this.failSends--;
      throw new RlnError("sendrgb", 400, "fake send failure", false);
    }
    // validate everything before mutating, like a single transaction
    for (const [assetId, recipients] of Object.entries(req.recipient_map)) {
      const a = this.assets.get(assetId);
      const need = recipients.reduce((x, r) => x + (r.assignment.type === "Fungible" ? r.assignment.value : 1), 0);
      if (!a || a.settled < need) throw new RlnError("sendrgb", 400, `InsufficientAssignments for ${assetId}`, false);
      for (const r of recipients) {
        const inv = this.invoices.get(r.recipient_id);
        if (inv && inv.expiresAt < this.now()) throw new RlnError("sendrgb", 400, "InvoiceExpired", false);
      }
    }
    const txid = randomBytes(32).toString("hex");
    for (const [assetId, recipients] of Object.entries(req.recipient_map)) {
      const a = this.assets.get(assetId)!;
      for (const r of recipients) {
        const amt = r.assignment.type === "Fungible" ? r.assignment.value : null;
        a.settled -= amt ?? 1;
        this.sends.push({ txid, assetId, recipientId: r.recipient_id, amount: amt, nonFungible: amt === null });
        const list = this.transfers.get(assetId) ?? [];
        list.push({
          idx: this.nextIdx++,
          created_at: this.now(),
          updated_at: this.now(),
          status: "WaitingCounterparty",
          assignments: [r.assignment],
          kind: "Send",
          recipient_id: r.recipient_id,
          txid,
        });
        this.transfers.set(assetId, list);
      }
    }
    if (this.ambiguousNextSend) {
      this.ambiguousNextSend = false;
      throw new RlnError("sendrgb", null, "ETIMEDOUT", true);
    }
    return { txid };
  }

  async issueassetifa(req: IssueAssetIfaRequest): Promise<{ asset: IssuedAsset }> {
    this.log("issueassetifa", req);
    const id = `rgb:ifa${this.nextIdx++}-${randomBytes(6).toString("hex")}`;
    const issued = req.amounts.reduce((x, y) => x + y, 0);
    this.assets.set(id, {
      schema: "Ifa",
      ticker: req.ticker,
      name: req.name,
      details: null,
      precision: req.precision,
      settled: issued,
      inflationRemaining: req.inflation_amounts.reduce((x, y) => x + y, 0),
      issued,
    });
    this.maybeDrop("issueassetifa");
    return { asset: { asset_id: id, ticker: req.ticker, name: req.name, precision: req.precision } };
  }

  async issueassetnia(req: { amounts: number[]; ticker: string; name: string; precision: number }): Promise<{ asset: IssuedAsset }> {
    this.log("issueassetnia", req);
    const id = `rgb:nia${this.nextIdx++}-${randomBytes(6).toString("hex")}`;
    const issued = req.amounts.reduce((x, y) => x + y, 0);
    this.assets.set(id, {
      schema: "Nia",
      ticker: req.ticker,
      name: req.name,
      details: null,
      precision: req.precision,
      settled: issued,
      inflationRemaining: 0,
      issued,
    });
    this.maybeDrop("issueassetnia");
    return { asset: { asset_id: id, ticker: req.ticker, name: req.name, precision: req.precision } };
  }

  async issueassetuda(req: IssueAssetUdaRequest): Promise<{ asset: IssuedAsset }> {
    this.log("issueassetuda", req);
    const id = `rgb:uda${this.nextIdx++}-${randomBytes(6).toString("hex")}`;
    this.assets.set(id, {
      schema: "Uda",
      ticker: req.ticker,
      name: req.name,
      details: req.details ?? null,
      precision: req.precision,
      settled: 1,
      inflationRemaining: 0,
      issued: 1,
    });
    this.maybeDrop("issueassetuda");
    return { asset: { asset_id: id, ticker: req.ticker, name: req.name, details: req.details ?? null, precision: req.precision } };
  }

  async listassets(req: { filter_asset_schemas: ("Nia" | "Uda" | "Cfa" | "Ifa")[] }): Promise<{
    ifa?: IssuedAsset[] | null;
    uda?: IssuedAsset[] | null;
    nia?: IssuedAsset[] | null;
  }> {
    const pick = (schema: FakeAsset["schema"]) =>
      [...this.assets.entries()]
        .filter(([, a]) => a.schema === schema)
        .map(([id, a]) => ({ asset_id: id, ticker: a.ticker, name: a.name, details: a.details, precision: a.precision }));
    const want = new Set(req.filter_asset_schemas);
    return {
      ifa: want.has("Ifa") ? pick("Ifa") : null,
      uda: want.has("Uda") ? pick("Uda") : null,
      nia: want.has("Nia") ? pick("Nia") : null,
    };
  }

  /** Simulates a crash window: issue (or inflate) on the node without the caller learning the result. */
  dropNextResponse = new Set<string>();

  async inflate(req: InflateRequest): Promise<{ txid: string }> {
    this.log("inflate", req);
    if (this.failNextInflate) {
      this.failNextInflate = false;
      throw new RlnError("inflate", 400, "fake inflate failure", false);
    }
    const a = this.assets.get(req.asset_id);
    const amt = req.inflation_amounts.reduce((x, y) => x + y, 0);
    if (!a || a.schema !== "Ifa") throw new RlnError("inflate", 400, "not an IFA asset", false);
    if (a.inflationRemaining < amt) throw new RlnError("inflate", 400, "InsufficientInflationRights", false);
    a.inflationRemaining -= amt;
    a.settled += amt;
    a.issued += amt;
    const txid = randomBytes(32).toString("hex");
    this.inflations.push({ assetId: req.asset_id, amount: amt, txid });
    const list = this.transfers.get(req.asset_id) ?? [];
    list.push({
      idx: this.nextIdx++,
      created_at: this.now(),
      updated_at: this.now(),
      status: "Settled",
      assignments: [{ type: "Fungible", value: amt }],
      kind: "Inflation",
      txid,
    });
    this.transfers.set(req.asset_id, list);
    this.maybeDrop("inflate");
    return { txid };
  }

  private maybeDrop(endpoint: string): void {
    if (this.dropNextResponse.delete(endpoint)) throw new RlnError(endpoint, null, "connection reset", true);
  }
}

