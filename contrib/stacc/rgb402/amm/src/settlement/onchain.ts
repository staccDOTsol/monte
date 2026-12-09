// On-chain RGB settlement: deposit-to-TEE then payout. The TEE issues an RGB
// invoice, watches its own node until the incoming transfer is Settled, the
// engine executes against current pool state inside the user's bound, and the
// payout (or refund) goes out with sendrgb. Safe because the payout rule is
// the attested code itself. Also wraps the RLN asset issuance calls the
// liquidity tokens need (IFA LP shares / curve tokens, UDA positions).
import { EngineError } from "../pools/kinds.js";
import { BTC, type AssetId } from "../pools/types.js";
import { toRlnQty } from "./lightning.js";
import { RlnError, type Assignment, type RlnApi, type RlnTransfer } from "./rln/types.js";

export interface OnchainOptions {
  minConfirmations: number;
  feeRate: number;
  /** RGB transport endpoints (proxy) put into the TEE's invoices */
  transportEndpoints: string[];
  /** invoice the user gives us must stay valid at least this long */
  minDestinationValiditySec: number;
}

export interface DecodedDestination {
  recipientId: string;
  assetId: string | null;
  expiresAtSec: number | null;
  transportEndpoints: string[];
}

export type ReceiveStatus = { status: "none" } | { status: "pending" } | { status: "failed" } | { status: "settled"; amount: bigint };

function assignmentAmount(a: Assignment): bigint {
  return a.type === "Fungible" ? BigInt(a.value) : a.type === "NonFungible" ? 1n : 0n;
}

export class OnchainAdapter {
  private refreshedAt = -Infinity;

  constructor(
    private rln: RlnApi,
    readonly opts: OnchainOptions,
  ) {}

  assertRgb(asset: AssetId, what: string): void {
    if (asset === BTC) {
      throw new EngineError("UNSUPPORTED", `${what}: on-chain BTC deposits/payouts are not supported; settle BTC legs over Lightning`, 422);
    }
  }

  async createInvoice(
    assetId: string,
    expected: bigint | null,
    nonFungible: boolean,
    expiresAtSec: number,
  ): Promise<{ invoice: string; recipientId: string; batchTransferIdx: number }> {
    const assignment: Assignment | null = nonFungible
      ? { type: "NonFungible" }
      : expected === null
        ? null
        : { type: "Fungible", value: toRlnQty(expected, "amount") };
    const r = await this.withUtxos(() =>
      this.rln.rgbinvoice({
        min_confirmations: this.opts.minConfirmations,
        asset_id: assetId,
        assignment,
        expiration_timestamp: expiresAtSec,
        witness: false,
        transport_endpoints: this.opts.transportEndpoints,
      }),
    );
    return { invoice: r.invoice, recipientId: r.recipient_id, batchTransferIdx: r.batch_transfer_idx };
  }

  /** Validate a user-supplied destination invoice. `assetId` null skips the asset check (blank invoice for a UDA not yet issued). */
  async decodeDestination(invoice: unknown, assetId: string | null, nowSec: number, minValiditySec = this.opts.minDestinationValiditySec): Promise<DecodedDestination> {
    if (typeof invoice !== "string" || invoice.length < 10 || invoice.length > 2048) {
      throw new EngineError("BAD_INVOICE", "destination must be an RGB invoice string");
    }
    let d;
    try {
      d = await this.rln.decodergbinvoice({ invoice });
    } catch (e) {
      throw new EngineError("BAD_INVOICE", `cannot decode RGB invoice: ${(e as Error).message}`);
    }
    if (assetId !== null && d.asset_id && d.asset_id !== assetId) {
      throw new EngineError("BAD_INVOICE", `invoice is for ${d.asset_id}, expected ${assetId}`);
    }
    const exp = d.expiration_timestamp ?? null;
    if (exp !== null && exp < nowSec + minValiditySec) {
      throw new EngineError("BAD_INVOICE", `invoice expires too soon (needs >= ${minValiditySec}s validity)`);
    }
    return { recipientId: d.recipient_id, assetId: d.asset_id ?? null, expiresAtSec: exp, transportEndpoints: d.transport_endpoints };
  }

  /** Call once per worker tick before checking receives. */
  async refresh(nowMs: number, minIntervalMs = 0): Promise<void> {
    if (nowMs - this.refreshedAt < minIntervalMs) return;
    this.refreshedAt = nowMs;
    try {
      await this.rln.refreshtransfers({ asset_id: null, filter: [], skip_sync: false });
    } catch {
      /* refresh is best effort; listtransfers still reports current status */
    }
  }

  async transfers(assetId: string): Promise<RlnTransfer[]> {
    return (await this.rln.listtransfers({ asset_filter: { type: "Id", value: assetId } })).transfers;
  }

  async checkReceive(assetId: string, recipientId: string): Promise<ReceiveStatus> {
    const ts = (await this.transfers(assetId)).filter(
      (t) => (t.kind === "ReceiveBlind" || t.kind === "ReceiveWitness") && t.recipient_id === recipientId,
    );
    if (ts.length === 0) return { status: "none" };
    const settled = ts.filter((t) => t.status === "Settled");
    if (settled.length > 0) {
      const amount = settled.flatMap((t) => t.assignments).reduce((x, a) => x + assignmentAmount(a), 0n);
      return { status: "settled", amount };
    }
    if (ts.every((t) => t.status === "Failed")) return { status: "failed" };
    return { status: "pending" };
  }

  /** Did a send to `recipientId` already happen (idempotency after an ambiguous sendrgb)? */
  async findSend(assetId: string, recipientId: string): Promise<{ txid: string | null } | null> {
    const t = (await this.transfers(assetId)).find((x) => x.kind === "Send" && x.recipient_id === recipientId && x.status !== "Failed");
    return t ? { txid: t.txid ?? null } : null;
  }

  async send(
    assetId: string,
    dest: { recipientId: string; transportEndpoints: string[] },
    amount: bigint,
    nonFungible: boolean,
    expiresAtSec: number,
  ): Promise<"ambiguous" | { txid: string }> {
    try {
      const r = await this.rln.sendrgb({
        donation: false,
        fee_rate: this.opts.feeRate,
        min_confirmations: this.opts.minConfirmations,
        expiration_timestamp: expiresAtSec,
        recipient_map: {
          [assetId]: [
            {
              recipient_id: dest.recipientId,
              assignment: nonFungible ? { type: "NonFungible" } : { type: "Fungible", value: toRlnQty(amount, "amount") },
              transport_endpoints: dest.transportEndpoints.length ? dest.transportEndpoints : this.opts.transportEndpoints,
            },
          ],
        },
      });
      return { txid: r.txid };
    } catch (e) {
      if (e instanceof RlnError && e.ambiguous) return "ambiguous";
      throw e;
    }
  }

  // ---- issuance -------------------------------------------------------------

  async findIfaByName(name: string): Promise<string | null> {
    const r = await this.rln.listassets({ filter_asset_schemas: ["Ifa"] });
    return (r.ifa ?? []).find((a) => a.name === name)?.asset_id ?? null;
  }

  async findByName(schema: "Ifa" | "Nia" | "Uda", name: string): Promise<string | null> {
    const r = await this.rln.listassets({ filter_asset_schemas: [schema] });
    const list = schema === "Ifa" ? r.ifa : schema === "Nia" ? r.nia : r.uda;
    return (list ?? []).find((a) => a.name === name)?.asset_id ?? null;
  }

  /**
   * Issuance and blinded receives need colorable UTXOs, which a fresh covenant wallet does not
   * have: on RLN's NoAvailableUtxos, create them once (spending the covenant's BTC float) and retry.
   */
  private async withUtxos<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      const create = this.rln.createutxos;
      if (!(e instanceof RlnError) || e.ambiguous || !create || !/NoAvailableUtxos|No uncolored UTXOs|InsufficientAllocationSlots/.test(e.message)) throw e;
      await create.call(this.rln, { up_to: true, num: 5, size: null, fee_rate: this.opts.feeRate, skip_sync: false });
      return await fn();
    }
  }

  async issueNia(ticker: string, name: string, precision: number, amount: bigint): Promise<string> {
    const r = await this.withUtxos(() => this.rln.issueassetnia({ amounts: [toRlnQty(amount, "supply")], ticker, name, precision }));
    return r.asset.asset_id;
  }

  async balance(assetId: string): Promise<{ spendable: bigint; future: bigint; settled: bigint }> {
    const b = await this.rln.assetbalance({ asset_id: assetId });
    return { spendable: BigInt(b.spendable), future: BigInt(b.future), settled: BigInt(b.settled) };
  }

  async findUdaByName(name: string): Promise<string | null> {
    const r = await this.rln.listassets({ filter_asset_schemas: ["Uda"] });
    return (r.uda ?? []).find((a) => a.name === name)?.asset_id ?? null;
  }

  async issueIfa(ticker: string, name: string, precision: number, initial: bigint, inflationAllowance: bigint): Promise<string> {
    const r = await this.withUtxos(() =>
      this.rln.issueassetifa({
        amounts: [toRlnQty(initial, "initial supply")],
        inflation_amounts: [toRlnQty(inflationAllowance, "inflation allowance")],
        ticker,
        name,
        precision,
      }),
    );
    return r.asset.asset_id;
  }

  async issueUda(ticker: string, name: string, details: string): Promise<string> {
    const r = await this.rln.issueassetuda({
      ticker,
      name,
      details,
      precision: 0,
      media_file_digest: null,
      attachments_file_digests: [],
    });
    return r.asset.asset_id;
  }

  async inflate(assetId: string, amount: bigint): Promise<"ambiguous" | { txid: string }> {
    try {
      const r = await this.rln.inflate({
        asset_id: assetId,
        inflation_amounts: [toRlnQty(amount, "inflation")],
        fee_rate: this.opts.feeRate,
        min_confirmations: this.opts.minConfirmations,
      });
      return { txid: r.txid };
    } catch (e) {
      if (e instanceof RlnError && e.ambiguous) return "ambiguous";
      throw e;
    }
  }

  async inflationTxids(assetId: string): Promise<{ txid: string; amount: bigint }[]> {
    return (await this.transfers(assetId))
      .filter((t) => t.kind === "Inflation" && t.txid)
      .map((t) => ({ txid: t.txid as string, amount: t.assignments.reduce((x, a) => x + assignmentAmount(a), 0n) }));
  }
}

