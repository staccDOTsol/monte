// The pool engine that runs inside the TEE. Everything it needs is injected
// (store, policy-gated RLN client, clock, lease phase, event sink): no env
// reads and no key derivation here. One instance per covenant.
//
// Concurrency model
//   * Every mutation of a pool runs in that pool's lane (strict serialization).
//   * Lightning quotes are fixed-quantity RLN maker swaps, so a quote reserves
//     pool state: reservations form an ordered pending chain per pool and each
//     is priced on top of the ones ahead of it (no liquidity is promised twice,
//     no trade escapes the price impact of an earlier one).
//   * Only the head of the chain may execute. A reservation that expires or
//     fails releases, and every later (necessarily unexecuted) reservation that
//     was priced on top of it is invalidated, so no settled trade was ever
//     priced on an unresolved basis.
//   * Deposit-settled ops (on-chain swaps, liquidity) run only when the chain
//     is empty; while one waits, new reservations are refused (no starvation).
//   * Crash safety: each transition is one SQLite transaction with the event
//     log append; RLN calls with side effects are write-ahead (state persisted
//     before the call) and reconciled from RLN after an ambiguous failure.

import { MathError } from "../util/bigint.js";
import { canonicalJson, sha256Hex } from "../util/canonical.js";
import { newClaimToken, checkClaimToken, newId } from "../util/ids.js";
import { Lanes, type Clock } from "../util/lane.js";
import type { Store } from "../store/db.js";
import { CurveRegistry } from "../math/curve/types.js";
import type { ClmmEngine } from "../math/clmm/engine.js";
import { cpmmDeposit, cpmmWithdraw, type CpmmState } from "../math/cpmm.js";
import {
  EngineError,
  initialPoolState,
  issuanceFor,
  normalizeDefinition,
  poolIdOf,
  poolSummary,
  priceTrade,
  validateAssetId,
  type KindDeps,
  type TradeOutcome,
} from "../pools/kinds.js";
import {
  type AssetId,
  type DepositLeg,
  type EngineEvent,
  type Op,
  type OpKind,
  type Payout,
  type PoolRecord,
  type PoolState,
  type PositionRecord,
  type Reservation,
  type TradeQuote,
  type TradeRequest,
} from "../pools/types.js";
import { LightningSwapAdapter } from "../settlement/lightning.js";
import { OnchainAdapter, type OnchainOptions } from "../settlement/onchain.js";
import type { RlnApi } from "../settlement/rln/types.js";

export type LeasePhase = "active" | "grace" | "wind-down";

export interface EngineConfig {
  /** how long a Lightning quote holds pool state before execute */
  reservationTtlMs: number;
  /** RLN makerinit timeout_sec (>= reservation TTL + execution time) */
  rlnSwapTimeoutSec: number;
  /** max reservations chained on one pool */
  maxPendingPerPool: number;
  /** how long a deposit invoice stays open */
  depositTtlMs: number;
  /** keep watching expired invoices for late deposits (refunded) this long */
  lateDepositGraceMs: number;
  maxPayoutAttempts: number;
  payoutRetryMs: number;
  /** IFA float top-up batch (LP shares, coins): one inflate per batch, not per deposit */
  floatBatch: bigint;
  /** IFA inflation rights granted at issuance */
  ifaInflationAllowance: bigint;
  /** reject reservations our channels cannot route (HTLC_MIN_MSAT aware) */
  checkChannels: boolean;
  onchain: OnchainOptions;
}

export function defaultEngineConfig(over: Partial<EngineConfig> = {}): EngineConfig {
  return {
    reservationTtlMs: 30_000,
    rlnSwapTimeoutSec: 120,
    maxPendingPerPool: 4,
    depositTtlMs: 2 * 3600_000,
    lateDepositGraceMs: 7 * 86_400_000,
    maxPayoutAttempts: 20,
    payoutRetryMs: 30_000,
    floatBatch: 1_000_000_000n,
    ifaInflationAllowance: BigInt(Number.MAX_SAFE_INTEGER) - 1_000_000n,
    checkChannels: true,
    onchain: {
      minConfirmations: 1,
      feeRate: 5,
      transportEndpoints: ["rpc://127.0.0.1:3000/json-rpc"],
      minDestinationValiditySec: 4 * 3600,
    },
    ...over,
  };
}

export interface EngineDeps {
  /** covenant hash: binds the store and the event log genesis */
  scope: string;
  store: Store;
  rln: RlnApi;
  clock: Clock;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
  phase?: () => LeasePhase;
  /** called after each committed event (the covenant module forwards to the host chain) */
  onEvent?: (e: EngineEvent) => void;
  config?: Partial<EngineConfig>;
  curves?: CurveRegistry;
  clmm?: ClmmEngine[];
}

const HEX66 = /^0[23][0-9a-fA-F]{64}$/;

export class PoolEngine {
  readonly store: Store;
  readonly cfg: EngineConfig;
  readonly lightning: LightningSwapAdapter;
  readonly onchain: OnchainAdapter;
  readonly kinds: KindDeps;
  private readonly clock: Clock;
  private readonly log: (msg: string, meta?: Record<string, unknown>) => void;
  private readonly phase: () => LeasePhase;
  private readonly lanes = new Lanes();
  private pools = new Map<string, PoolRecord>();
  private pending = new Map<string, Reservation[]>();
  /** pools with a deposit-settled op waiting for the reservation chain to drain */
  private barrier = new Map<string, Set<string>>();
  private forward: EngineEvent[] = [];
  private ticking = false;

  constructor(private deps: EngineDeps) {
    this.store = deps.store;
    this.clock = deps.clock;
    this.cfg = defaultEngineConfig(deps.config);
    this.log = deps.log ?? (() => {});
    this.phase = deps.phase ?? (() => "active");
    this.lightning = new LightningSwapAdapter(deps.rln, { checkChannels: this.cfg.checkChannels });
    this.onchain = new OnchainAdapter(deps.rln, this.cfg.onchain);
    this.kinds = {
      curves: deps.curves ?? new CurveRegistry(),
      clmm: new Map((deps.clmm ?? []).map((e) => [e.id, e])),
    };
    if (deps.store.scope !== deps.scope) throw new Error("store scope mismatch");
    this.recover();
  }

  private now(): number {
    return this.clock.nowMs();
  }
  private nowSec(): number {
    return Math.floor(this.clock.nowMs() / 1000);
  }

  // ---------------------------------------------------------------------------
  // transactions + events

  private commit<T>(fn: () => T): T {
    const r = this.store.tx(fn);
    const fw = this.forward;
    this.forward = [];
    for (const e of fw) {
      try {
        this.deps.onEvent?.(e);
      } catch (err) {
        this.log("event sink failed", { seq: e.seq, err: String(err) });
      }
    }
    return r;
  }

  private ev(type: string, poolId: string | null, payload: Record<string, unknown>): void {
    const e = this.store.appendEvent(this.now(), type, poolId, payload);
    this.forward.push(e);
  }

  // ---------------------------------------------------------------------------
  // startup recovery

  private recover(): void {
    for (const p of this.store.loadPools()) this.pools.set(p.id, p);
    const open = this.store.openReservations();
    const stale: Reservation[] = [];
    for (const r of open) {
      if (r.status === "initializing") {
        // crashed between persisting the reservation and makerinit answering:
        // the client never got a swapstring, and the maker never executes on its own.
        stale.push(r);
        continue;
      }
      const list = this.pending.get(r.poolId) ?? [];
      list.push(r);
      this.pending.set(r.poolId, list);
    }
    for (const list of this.pending.values()) list.sort((a, b) => a.seq - b.seq);
    if (stale.length) {
      this.commit(() => {
        for (const r of stale) {
          const rr = { ...r, status: "released" as const, reason: "recovered: makerinit outcome unknown", updatedAt: this.now() };
          this.store.putReservation(rr);
          this.ev("swap.released", r.poolId, { reservationId: r.id, reason: rr.reason });
        }
      });
      // later reservations of the same pool were priced on top of these
      for (const r of stale) this.invalidateAfter(r.poolId, r.seq, `basis reservation ${r.id} released`);
    }
  }

  // ---------------------------------------------------------------------------
  // pools

  async createPool(raw: Record<string, unknown>): Promise<PoolRecord> {
    const def = normalizeDefinition(raw, this.kinds);
    const id = poolIdOf(def);
    return this.lanes.run(`pool:${id}`, async () => {
      let pool = this.pools.get(id);
      if (!pool) {
        const iss = issuanceFor({ id, kind: def.kind, params: def.params });
        pool = {
          id,
          kind: def.kind,
          assetA: def.assetA,
          assetB: def.assetB,
          params: def.params,
          state: initialPoolState(def, this.kinds, this.nowSec()),
          version: 0,
          shareAssetId: null,
          status: iss ? "pending_issuance" : "active",
          createdAt: this.now(),
        };
        const rec = pool;
        this.commit(() => {
          this.store.putPool(rec);
          this.ev("pool.created", id, { kind: rec.kind, assetA: rec.assetA, assetB: rec.assetB, params: rec.params, state: rec.state });
        });
        this.pools.set(id, rec);
      }
      if (pool.status === "pending_issuance") {
        try {
          await this.ensureIssuanceLocked(id);
        } catch (e) {
          this.log("token issuance deferred to tick", { poolId: id, err: String(e) });
        }
      }
      return this.pools.get(id)!;
    });
  }

  /** Issue the pool's token (IFA LP shares / coin, or NIA launch token). Idempotent across crashes. */
  private async ensureIssuanceLocked(poolId: string): Promise<void> {
    const pool = this.pools.get(poolId)!;
    if (pool.status !== "pending_issuance") return;
    const iss = issuanceFor(pool)!;
    const schema = iss.schema === "ifa" ? "Ifa" : "Nia";
    let assetId = await this.onchain.findByName(schema, iss.name);
    if (!assetId) {
      assetId =
        iss.schema === "ifa"
          ? await this.onchain.issueIfa(iss.ticker, iss.name, iss.precision, iss.initial, this.cfg.ifaInflationAllowance)
          : await this.onchain.issueNia(iss.ticker, iss.name, iss.precision, iss.initial);
    }
    const next: PoolRecord = {
      ...pool,
      shareAssetId: assetId,
      assetB: pool.kind === "cpmm" || pool.kind === "clmm" ? pool.assetB : assetId,
      status: "active",
      version: pool.version + 1,
    };
    this.commit(() => {
      this.store.putPool(next);
      this.ev("pool.token_issued", poolId, { assetId, schema: iss.schema, ticker: iss.ticker, name: iss.name, initial: iss.initial, float: iss.float });
    });
    this.pools.set(poolId, next);
  }

  listPools(): PoolRecord[] {
    return [...this.pools.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  getPool(id: string): PoolRecord {
    const p = this.pools.get(id);
    if (!p) throw new EngineError("POOL_NOT_FOUND", `pool ${id} not found`, 404);
    return p;
  }

  summary(id: string): Record<string, unknown> {
    const pool = this.getPool(id);
    return {
      ...poolSummary(pool, this.kinds),
      pendingReservations: (this.pending.get(id) ?? []).length,
      depositOpsWaiting: this.barrier.get(id)?.size ?? 0,
    };
  }

  private floatAssets(): Set<string> {
    const s = new Set<string>();
    for (const p of this.pools.values()) {
      if (p.shareAssetId && issuanceFor(p)?.float) s.add(p.shareAssetId);
    }
    return s;
  }

  // ---------------------------------------------------------------------------
  // pricing

  /** Committed state with every pending reservation applied, in chain order. */
  private viewState(pool: PoolRecord): PoolState {
    let state = pool.state;
    for (const r of this.pending.get(pool.id) ?? []) {
      state = priceTrade(pool, state, r.request, this.kinds, r.pricedAtSec).next;
    }
    return state;
  }

  private toQuote(pool: PoolRecord, out: TradeOutcome): TradeQuote {
    return { ...out.quote, basisVersion: pool.version, basisPending: (this.pending.get(pool.id) ?? []).length };
  }

  /** Indicative quote against the pool including every in-flight reservation. Locks nothing. */
  quote(req: TradeRequest): TradeQuote {
    const pool = this.activePool(req.poolId);
    return this.toQuote(pool, priceTrade(pool, this.viewState(pool), req, this.kinds, this.nowSec()));
  }

  private activePool(id: string): PoolRecord {
    const pool = this.getPool(id);
    if (pool.status !== "active") throw new EngineError("POOL_NOT_READY", "pool token issuance pending", 409);
    return pool;
  }

  private requireActiveLease(what: string): void {
    const ph = this.phase();
    if (ph !== "active") throw new EngineError("LEASE_NOT_ACTIVE", `${what} refused: covenant lease is ${ph} (exits only)`, 403);
  }

  // ---------------------------------------------------------------------------
  // Lightning (atomic) settlement: makerinit -> taker -> makerexecute

  async reserve(req: TradeRequest): Promise<Reservation> {
    this.requireActiveLease("new swap");
    return this.lanes.run(`pool:${req.poolId}`, async () => {
      const pool = this.activePool(req.poolId);
      const chain = this.pending.get(pool.id) ?? [];
      if ((this.barrier.get(pool.id)?.size ?? 0) > 0) {
        throw new EngineError("POOL_BUSY", "a settled deposit is waiting for this pool; retry shortly", 409);
      }
      if (chain.length >= this.cfg.maxPendingPerPool) {
        throw new EngineError("POOL_BUSY", "too many in-flight quotes on this pool; retry shortly", 409);
      }
      const pricedAtSec = this.nowSec();
      const out = priceTrade(pool, this.viewState(pool), req, this.kinds, pricedAtSec);
      const quote = this.toQuote(pool, out);
      await this.lightning.preflight(quote.assetIn, quote.amountIn, quote.assetOut, quote.amountOut);
      const now = this.now();
      const res: Reservation = {
        id: newId("swp"),
        poolId: pool.id,
        seq: Math.max(this.store.maxReservationSeq(pool.id), chain.at(-1)?.seq ?? 0) + 1,
        status: "initializing",
        request: req,
        quote,
        pricedAtSec,
        createdAt: now,
        expiresAt: now + this.cfg.reservationTtlMs,
        rlnExpiresAt: now + this.cfg.rlnSwapTimeoutSec * 1000,
        paymentHash: null,
        swapstring: null,
        paymentSecret: null,
        takerPubkey: null,
        reason: null,
        updatedAt: now,
      };
      this.commit(() => {
        this.store.putReservation(res);
        this.ev("swap.reserved", pool.id, {
          reservationId: res.id,
          seq: res.seq,
          assetIn: quote.assetIn,
          assetOut: quote.assetOut,
          amountIn: quote.amountIn,
          amountOut: quote.amountOut,
          expiresAt: res.expiresAt,
        });
      });
      chain.push(res);
      this.pending.set(pool.id, chain);
      let init;
      try {
        init = await this.lightning.open(quote.assetIn, quote.amountIn, quote.assetOut, quote.amountOut, this.cfg.rlnSwapTimeoutSec);
      } catch (e) {
        this.releaseLocked(res, `makerinit failed: ${(e as Error).message}`);
        throw new EngineError("RLN_MAKERINIT_FAILED", (e as Error).message, 502);
      }
      const ready: Reservation = {
        ...res,
        status: "reserved",
        paymentHash: init.paymentHash,
        swapstring: init.swapstring,
        paymentSecret: init.paymentSecret,
        updatedAt: this.now(),
      };
      this.commit(() => {
        this.store.putReservation(ready);
        this.ev("swap.offered", pool.id, { reservationId: res.id, paymentHash: init.paymentHash });
      });
      this.replacePending(ready);
      return ready;
    });
  }

  private replacePending(r: Reservation): void {
    const list = this.pending.get(r.poolId) ?? [];
    const i = list.findIndex((x) => x.id === r.id);
    if (i >= 0) list[i] = r;
  }

  getReservation(id: string): Reservation {
    const r = this.store.getReservation(id);
    if (!r) throw new EngineError("NOT_FOUND", `swap ${id} not found`, 404);
    return r;
  }

  async execute(id: string, takerPubkey: string): Promise<Reservation> {
    if (typeof takerPubkey !== "string" || !HEX66.test(takerPubkey)) {
      throw new EngineError("BAD_PUBKEY", "takerPubkey must be a 33-byte compressed pubkey (hex)");
    }
    const r0 = this.getReservation(id);
    return this.lanes.run(`pool:${r0.poolId}`, async () => {
      const chain = this.pending.get(r0.poolId) ?? [];
      const r = chain.find((x) => x.id === id);
      if (!r) {
        const cur = this.getReservation(id);
        throw new EngineError("NOT_EXECUTABLE", `swap is ${cur.status}${cur.reason ? `: ${cur.reason}` : ""}`, 410);
      }
      if (r.status === "executing") {
        if (r.takerPubkey !== takerPubkey) throw new EngineError("TAKER_MISMATCH", "swap is executing for another taker", 409);
        // idempotent retry: only re-send if the node still has it waiting
        const st = await this.lightning.status(r.paymentHash!);
        if (st === "succeeded") return this.commitReservationLocked(r);
        if (st === "failed" || st === "expired") return this.releaseLocked(r, `swap ${st}`);
        return r;
      }
      if (r.status !== "reserved") throw new EngineError("NOT_EXECUTABLE", `swap is ${r.status}`, 409);
      if (this.now() >= r.expiresAt) {
        this.releaseLocked(r, "quote expired before execute");
        throw new EngineError("EXPIRED", "quote expired", 410);
      }
      if (chain[0]?.id !== r.id) {
        throw new EngineError("NOT_HEAD", "an earlier quote on this pool is still settling; retry shortly", 409);
      }
      // write-ahead: once makerexecute may have run, only RLN's verdict can release this reservation
      const executing: Reservation = { ...r, status: "executing", takerPubkey, updatedAt: this.now() };
      this.commit(() => {
        this.store.putReservation(executing);
        this.ev("swap.executing", r.poolId, { reservationId: r.id, takerPubkey });
      });
      this.replacePending(executing);
      let sent: "sent" | "ambiguous";
      try {
        sent = await this.lightning.execute(r.swapstring!, r.paymentSecret!, takerPubkey);
      } catch (e) {
        // definite rejection (taker has not accepted, policy denied, ...): not executed, retry allowed until expiry
        const back: Reservation = { ...executing, status: "reserved", takerPubkey: null, updatedAt: this.now() };
        this.commit(() => {
          this.store.putReservation(back);
          this.ev("swap.execute_rejected", r.poolId, { reservationId: r.id, error: (e as Error).message.slice(0, 200) });
        });
        this.replacePending(back);
        throw new EngineError("RLN_MAKEREXECUTE_REJECTED", (e as Error).message, 502);
      }
      if (sent === "ambiguous") this.log("makerexecute ambiguous; RLN status decides", { reservationId: r.id });
      const st = await this.lightning.status(r.paymentHash!);
      if (st === "succeeded") return this.commitReservationLocked(executing);
      if (st === "failed" || st === "expired") return this.releaseLocked(executing, `swap ${st}`);
      return executing;
    });
  }

  /** Commit the head reservation after RLN reported Succeeded. Runs in the pool lane. */
  private commitReservationLocked(r: Reservation): Reservation {
    const chain = this.pending.get(r.poolId) ?? [];
    if (chain[0]?.id !== r.id) throw new Error(`invariant: committing non-head reservation ${r.id}`);
    const pool = this.pools.get(r.poolId)!;
    const out = priceTrade(pool, pool.state, r.request, this.kinds, r.pricedAtSec);
    if (out.quote.amountIn !== r.quote.amountIn || out.quote.amountOut !== r.quote.amountOut) {
      // deterministic math on an unchanged basis cannot diverge; refuse to guess
      this.log("CRITICAL: settled swap re-prices differently; leaving reservation executing", { reservationId: r.id });
      throw new Error(`invariant: reservation ${r.id} re-priced differently`);
    }
    const nextPool: PoolRecord = { ...pool, state: out.next, version: pool.version + 1 };
    const settled: Reservation = { ...r, status: "settled", updatedAt: this.now() };
    this.commit(() => {
      this.store.putPool(nextPool);
      this.store.putReservation(settled);
      this.ev("swap.settled", r.poolId, {
        reservationId: r.id,
        settlement: "lightning",
        paymentHash: r.paymentHash,
        assetIn: r.quote.assetIn,
        assetOut: r.quote.assetOut,
        amountIn: r.quote.amountIn,
        amountOut: r.quote.amountOut,
        fee: r.quote.fee,
        version: nextPool.version,
      });
      for (const e of out.events) this.ev(e.type, r.poolId, e.payload);
    });
    this.pools.set(pool.id, nextPool);
    chain.shift();
    return settled;
  }

  /** Release a reservation and invalidate everything priced on top of it. Runs in the pool lane. */
  private releaseLocked(r: Reservation, reason: string): Reservation {
    const released: Reservation = { ...r, status: "released", reason, updatedAt: this.now() };
    this.commit(() => {
      this.store.putReservation(released);
      this.ev("swap.released", r.poolId, { reservationId: r.id, reason });
    });
    const chain = this.pending.get(r.poolId) ?? [];
    const i = chain.findIndex((x) => x.id === r.id);
    if (i >= 0) chain.splice(i, 1);
    this.invalidateAfter(r.poolId, r.seq, `basis reservation ${r.id} released`);
    return released;
  }

  private invalidateAfter(poolId: string, seq: number, reason: string): void {
    const chain = this.pending.get(poolId) ?? [];
    const later = chain.filter((x) => x.seq > seq);
    if (later.length === 0) return;
    for (const x of later) {
      if (x.status === "executing") throw new Error(`invariant: executing reservation ${x.id} behind released ${seq}`);
    }
    this.commit(() => {
      for (const x of later) {
        this.store.putReservation({ ...x, status: "invalidated", reason, updatedAt: this.now() });
        this.ev("swap.invalidated", poolId, { reservationId: x.id, reason });
      }
    });
    this.pending.set(
      poolId,
      chain.filter((x) => x.seq <= seq),
    );
  }

  private async advanceReservations(poolId: string): Promise<void> {
    await this.lanes.run(`pool:${poolId}`, async () => {
      const chain = this.pending.get(poolId) ?? [];
      const head = chain[0];
      if (head && head.status === "executing") {
        const st = await this.lightning.status(head.paymentHash!);
        if (st === "succeeded") this.commitReservationLocked(head);
        else if (st === "failed" || st === "expired") this.releaseLocked(head, `swap ${st}`);
      }
      for (const r of [...(this.pending.get(poolId) ?? [])]) {
        const live = (this.pending.get(poolId) ?? []).find((x) => x.id === r.id);
        if (!live) continue;
        if ((live.status === "reserved" || live.status === "initializing") && this.now() >= live.expiresAt) {
          this.releaseLocked(live, "quote expired");
        }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Deposit-to-TEE ops (on-chain RGB): swap, CPMM add/remove

  private async validateDest(invoice: unknown, assetId: AssetId | null, what: string): Promise<string> {
    if (assetId !== null) this.onchain.assertRgb(assetId, what);
    const d = await this.onchain.decodeDestination(invoice, assetId, this.nowSec());
    void d;
    return invoice as string;
  }

  private async openOp(
    kind: OpKind,
    pool: PoolRecord,
    args: Record<string, unknown>,
    legs: { assetId: AssetId; expected: bigint; nonFungible: boolean; refundInvoice: string }[],
  ): Promise<{ op: Op; claimToken: string }> {
    const now = this.now();
    const expiresAt = now + this.cfg.depositTtlMs;
    const built: DepositLeg[] = [];
    for (const l of legs) {
      this.onchain.assertRgb(l.assetId, "deposit");
      const inv = await this.onchain.createInvoice(l.assetId, l.nonFungible ? null : l.expected, l.nonFungible, Math.floor(expiresAt / 1000));
      built.push({
        assetId: l.assetId,
        expected: l.expected,
        nonFungible: l.nonFungible,
        refundInvoice: l.refundInvoice,
        invoice: inv.invoice,
        recipientId: inv.recipientId,
        batchTransferIdx: inv.batchTransferIdx,
        received: null,
        settledAt: null,
        refunded: false,
      });
    }
    const claim = newClaimToken();
    const op: Op = {
      id: newId("op"),
      kind,
      poolId: pool.id,
      status: "awaiting_deposit",
      args,
      legs: built,
      result: null,
      claimHash: claim.hash,
      createdAt: now,
      expiresAt,
      updatedAt: now,
      reason: null,
    };
    this.commit(() => {
      this.store.putOp(op);
      this.ev("op.opened", pool.id, {
        opId: op.id,
        kind,
        legs: built.map((l) => ({ assetId: l.assetId, expected: l.expected, recipientId: l.recipientId })),
        expiresAt,
      });
    });
    return { op, claimToken: claim.token };
  }

  async openSwap(input: {
    poolId: string;
    assetIn: AssetId;
    assetOut: AssetId;
    amountIn: bigint;
    minAmountOut: bigint;
    payoutInvoice: unknown;
    refundInvoice: unknown;
  }): Promise<{ op: Op; claimToken: string; quote: TradeQuote }> {
    this.requireActiveLease("new swap");
    const pool = this.activePool(input.poolId);
    const req: TradeRequest = {
      poolId: pool.id,
      assetIn: validateAssetId(input.assetIn, "assetIn"),
      assetOut: validateAssetId(input.assetOut, "assetOut"),
      exactIn: true,
      amount: input.amountIn,
      limit: input.minAmountOut,
    };
    // indicative only: on-chain deposits execute at the price when they settle, within minAmountOut
    const quote = this.quote(req);
    const payout = await this.validateDest(input.payoutInvoice, req.assetOut, "payout");
    const refund = await this.validateDest(input.refundInvoice, req.assetIn, "refund");
    const r = await this.openOp(
      "swap",
      pool,
      { assetIn: req.assetIn, assetOut: req.assetOut, minAmountOut: req.limit, payoutInvoice: payout },
      [{ assetId: req.assetIn, expected: req.amount, nonFungible: false, refundInvoice: refund }],
    );
    return { ...r, quote };
  }

  async openCpmmAdd(input: {
    poolId: string;
    amountA: bigint;
    amountB: bigint;
    minLp: bigint;
    lpInvoice: unknown;
    refundInvoiceA: unknown;
    refundInvoiceB: unknown;
  }): Promise<{ op: Op; claimToken: string }> {
    this.requireActiveLease("liquidity add");
    const pool = this.activePool(input.poolId);
    if (pool.kind !== "cpmm") throw new EngineError("UNSUPPORTED", "liquidity add by amounts is for cpmm pools");
    if (input.amountA <= 0n || input.amountB <= 0n) throw new EngineError("BAD_AMOUNT", "amounts must be > 0");
    const lpInv = await this.validateDest(input.lpInvoice, pool.shareAssetId, "LP shares");
    const refA = await this.validateDest(input.refundInvoiceA, pool.assetA, "refund A");
    const refB = await this.validateDest(input.refundInvoiceB, pool.assetB, "refund B");
    return this.openOp("cpmm_add", pool, { minLp: input.minLp, lpInvoice: lpInv }, [
      { assetId: pool.assetA, expected: input.amountA, nonFungible: false, refundInvoice: refA },
      { assetId: pool.assetB!, expected: input.amountB, nonFungible: false, refundInvoice: refB },
    ]);
  }

  async openCpmmRemove(input: {
    poolId: string;
    lpAmount: bigint;
    minA: bigint;
    minB: bigint;
    payoutInvoiceA: unknown;
    payoutInvoiceB: unknown;
    refundInvoice: unknown;
  }): Promise<{ op: Op; claimToken: string }> {
    // exits stay open in every lease phase
    const pool = this.activePool(input.poolId);
    if (pool.kind !== "cpmm") throw new EngineError("UNSUPPORTED", "liquidity remove by LP shares is for cpmm pools");
    if (input.lpAmount <= 0n) throw new EngineError("BAD_AMOUNT", "lpAmount must be > 0");
    const outA = await this.validateDest(input.payoutInvoiceA, pool.assetA, "payout A");
    const outB = await this.validateDest(input.payoutInvoiceB, pool.assetB, "payout B");
    const ref = await this.validateDest(input.refundInvoice, pool.shareAssetId, "LP refund");
    return this.openOp(
      "cpmm_remove",
      pool,
      { minA: input.minA, minB: input.minB, payoutInvoiceA: outA, payoutInvoiceB: outB },
      [{ assetId: pool.shareAssetId!, expected: input.lpAmount, nonFungible: false, refundInvoice: ref }],
    );
  }

  // ---- CLMM positions: one UDA per position, issued by the TEE --------------------

  private clmmOf(pool: PoolRecord): { eng: ClmmEngine; params: unknown } {
    if (pool.params.kind !== "clmm") throw new EngineError("UNSUPPORTED", "not a clmm pool");
    const eng = this.kinds.clmm.get(pool.params.engineId);
    if (!eng) throw new EngineError("CLMM_BASE_PENDING", "CLMM math base not installed", 501);
    return { eng, params: eng.parseParams(pool.params.math) };
  }

  async openClmmPosition(input: {
    poolId: string;
    tickLower: number;
    tickUpper: number;
    amountA: bigint;
    amountB: bigint;
    minLiquidity: bigint;
    udaInvoice: unknown;
    refundInvoiceA: unknown;
    refundInvoiceB: unknown;
  }): Promise<{ op: Op; claimToken: string }> {
    this.requireActiveLease("position open");
    const pool = this.activePool(input.poolId);
    this.clmmOf(pool);
    if (!Number.isInteger(input.tickLower) || !Number.isInteger(input.tickUpper) || input.tickLower >= input.tickUpper) {
      throw new EngineError("BAD_RANGE", "tickLower < tickUpper (integers) required");
    }
    if (input.amountA <= 0n && input.amountB <= 0n) throw new EngineError("BAD_AMOUNT", "deposit at least one token");
    // the UDA does not exist yet: the LP gives a blank (asset-less) invoice
    const uda = await this.validateDest(input.udaInvoice, null, "position UDA");
    const legs: { assetId: AssetId; expected: bigint; nonFungible: boolean; refundInvoice: string }[] = [];
    if (input.amountA > 0n) legs.push({ assetId: pool.assetA, expected: input.amountA, nonFungible: false, refundInvoice: await this.validateDest(input.refundInvoiceA, pool.assetA, "refund A") });
    if (input.amountB > 0n) legs.push({ assetId: pool.assetB!, expected: input.amountB, nonFungible: false, refundInvoice: await this.validateDest(input.refundInvoiceB, pool.assetB, "refund B") });
    return this.openOp(
      "clmm_open",
      pool,
      { tickLower: input.tickLower, tickUpper: input.tickUpper, minLiquidity: input.minLiquidity, udaInvoice: uda },
      legs,
    );
  }

  /** The LP returns the position's UDA to a TEE invoice; principal + fees are paid out. */
  async closeClmmPosition(input: {
    positionAssetId: string;
    minA: bigint;
    minB: bigint;
    payoutInvoiceA: unknown;
    payoutInvoiceB: unknown;
    refundInvoice: unknown;
  }): Promise<{ op: Op; claimToken: string; position: PositionRecord }> {
    const pos = this.store.positionByUda(String(input.positionAssetId));
    if (!pos) throw new EngineError("POSITION_NOT_FOUND", "no position for that UDA asset id", 404);
    if (pos.status !== "open") throw new EngineError("POSITION_NOT_OPEN", `position is ${pos.status}`, 409);
    const pool = this.activePool(pos.poolId);
    const outA = await this.validateDest(input.payoutInvoiceA, pool.assetA, "payout A");
    const outB = await this.validateDest(input.payoutInvoiceB, pool.assetB, "payout B");
    const ref = await this.validateDest(input.refundInvoice, pos.udaAssetId, "UDA refund");
    const r = await this.openOp(
      "clmm_close",
      pool,
      { positionId: pos.id, minA: input.minA, minB: input.minB, payoutInvoiceA: outA, payoutInvoiceB: outB },
      [{ assetId: pos.udaAssetId!, expected: 1n, nonFungible: true, refundInvoice: ref }],
    );
    return { ...r, position: pos };
  }

  positionByUda(udaAssetId: string): PositionRecord {
    const p = this.store.positionByUda(udaAssetId);
    if (!p) throw new EngineError("POSITION_NOT_FOUND", "no position for that UDA asset id", 404);
    return p;
  }

  /** Issue the UDA for each newly opened position, record UDA id -> position, queue its delivery. */
  private async issuePositionUdas(): Promise<void> {
    for (const pos of this.store.positionsByStatus("issuing")) {
      await this.lanes.run(`uda:${pos.id}`, async () => {
        const cur = this.store.getPosition(pos.id)!;
        if (cur.status !== "issuing") return;
        const op = this.store.getOp(cur.openOpId)!;
        const name = `rgb402 pos ${cur.id}`;
        let udaId = await this.onchain.findUdaByName(name);
        if (!udaId) {
          const details = canonicalJson({
            covenant: this.deps.scope,
            pool: cur.poolId,
            position: cur.id,
            tickLower: cur.tickLowerIndex,
            tickUpper: cur.tickUpperIndex,
            liquidity: cur.liquidity,
          });
          udaId = await this.onchain.issueUda("RGBPOS", name, details);
        }
        const next: PositionRecord = { ...cur, udaAssetId: udaId, status: "open" };
        const payout = this.newPayout(op.id, "position_uda", udaId, 1n, op.args.udaInvoice as string, true);
        this.commit(() => {
          this.store.putPosition(next);
          this.store.putPayout(payout);
          this.ev("position.uda_issued", cur.poolId, { positionId: cur.id, udaAssetId: udaId, tickLower: cur.tickLowerIndex, tickUpper: cur.tickUpperIndex, liquidity: cur.liquidity });
        });
      });
    }
  }

  getOp(id: string): Op {
    const o = this.store.getOp(id);
    if (!o) throw new EngineError("NOT_FOUND", `op ${id} not found`, 404);
    return o;
  }

  opView(id: string): Record<string, unknown> {
    const op = this.getOp(id);
    return {
      id: op.id,
      kind: op.kind,
      poolId: op.poolId,
      status: op.status,
      reason: op.reason,
      expiresAt: op.expiresAt,
      legs: op.legs.map((l) => ({
        assetId: l.assetId,
        expected: l.expected,
        invoice: l.invoice,
        received: l.received,
        refunded: l.refunded,
      })),
      result: op.result,
      payouts: this.store.payoutsForOp(id).map((p) => ({
        id: p.id,
        purpose: p.purpose,
        assetId: p.assetId,
        amount: p.amount,
        status: p.status,
        txid: p.txid,
        lastError: p.lastError,
      })),
    };
  }

  /** A failed payout (e.g. expired destination invoice) can be redirected by the op's claim-token holder. */
  async setPayoutDestination(opId: string, payoutId: string, claimToken: unknown, invoice: unknown): Promise<Payout> {
    const op = this.getOp(opId);
    if (!checkClaimToken(claimToken, op.claimHash)) throw new EngineError("FORBIDDEN", "bad claim token", 403);
    return this.lanes.run("payouts", async () => {
      const p = this.store.getPayout(payoutId);
      if (!p || p.opId !== opId) throw new EngineError("NOT_FOUND", "payout not found", 404);
      if (p.status !== "failed" && p.status !== "pending") throw new EngineError("NOT_REDIRECTABLE", `payout is ${p.status}`, 409);
      const pool = this.pools.get(op.poolId);
      const assetCheck = p.nonFungible && pool?.kind === "clmm" ? null : p.assetId;
      const inv = await this.validateDest(invoice, assetCheck, "payout");
      const next: Payout = { ...p, invoice: inv, recipientId: null, status: "pending", attempts: 0, lastError: null, nextAttemptAt: 0, updatedAt: this.now() };
      this.commit(() => {
        this.store.putPayout(next);
        this.ev("payout.redirected", op.poolId, { payoutId, opId });
      });
      return next;
    });
  }

  private newPayout(opId: string, purpose: string, assetId: AssetId, amount: bigint, invoice: string, nonFungible = false): Payout {
    const now = this.now();
    return {
      id: newId("pay"),
      opId,
      purpose,
      assetId,
      amount,
      invoice,
      recipientId: null,
      nonFungible,
      status: "pending",
      txid: null,
      attempts: 0,
      lastError: null,
      nextAttemptAt: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  /** Poll an open op's deposits; execute or refund. */
  private async advanceOp(op0: Op): Promise<void> {
    let op = op0;
    const legs = op.legs.map((l) => ({ ...l }));
    const arrived: DepositLeg[] = [];
    for (const l of legs) {
      if (l.settledAt !== null) continue;
      const st = await this.onchain.checkReceive(l.assetId, l.recipientId);
      if (st.status === "settled") {
        l.received = st.amount;
        l.settledAt = this.now();
        arrived.push(l);
      }
    }
    if (arrived.length) {
      op = { ...op, legs, updatedAt: this.now() };
      const o = op;
      this.commit(() => {
        this.store.putOp(o);
        for (const l of arrived) this.ev("op.deposit_settled", o.poolId, { opId: o.id, assetId: l.assetId, received: l.received });
      });
    }
    if (op.status === "awaiting_deposit") {
      if (op.legs.every((l) => l.received !== null)) {
        await this.lanes.run(`pool:${op.poolId}`, () => this.executeOpLocked(op.id));
      } else if (this.now() >= op.expiresAt) {
        await this.lanes.run(`pool:${op.poolId}`, () => this.expireOpLocked(op.id));
      }
    } else if (op.status === "expired" || op.status === "refunding" || op.status === "refunded") {
      // late deposits after expiry are refunded, never kept
      const late = op.legs.filter((l) => l.received !== null && !l.refunded);
      if (late.length) await this.lanes.run(`pool:${op.poolId}`, () => this.refundLegsLocked(op.id, "late deposit after expiry"));
    }
  }

  private expireOpLocked(opId: string): void {
    const op = this.store.getOp(opId)!;
    if (op.status !== "awaiting_deposit") return;
    this.barrier.get(op.poolId)?.delete(opId);
    if (op.legs.some((l) => l.received !== null)) {
      this.refundLegsLocked(opId, "deposit incomplete at expiry");
      return;
    }
    const next: Op = { ...op, status: "expired", reason: "no deposit before expiry", updatedAt: this.now() };
    this.commit(() => {
      this.store.putOp(next);
      this.ev("op.expired", op.poolId, { opId });
    });
  }

  private refundLegsLocked(opId: string, reason: string): void {
    const op = this.store.getOp(opId)!;
    const legs = op.legs.map((l) => ({ ...l }));
    const payouts: Payout[] = [];
    for (const l of legs) {
      if (l.received !== null && l.received > 0n && !l.refunded) {
        payouts.push(this.newPayout(op.id, "refund", l.assetId, l.received, l.refundInvoice, l.nonFungible));
        l.refunded = true;
      }
    }
    const next: Op = { ...op, legs, status: "refunding", reason, updatedAt: this.now() };
    this.commit(() => {
      this.store.putOp(next);
      for (const p of payouts) this.store.putPayout(p);
      this.ev("op.refund", op.poolId, { opId, reason, refunds: payouts.map((p) => ({ assetId: p.assetId, amount: p.amount })) });
    });
  }

  private executeOpLocked(opId: string): void {
    const op = this.store.getOp(opId)!;
    if (op.status !== "awaiting_deposit") return;
    const pool = this.pools.get(op.poolId)!;
    if ((this.pending.get(pool.id) ?? []).length > 0) {
      // wait for in-flight Lightning quotes; refuse new ones meanwhile
      const b = this.barrier.get(pool.id) ?? new Set<string>();
      b.add(opId);
      this.barrier.set(pool.id, b);
      return;
    }
    this.barrier.get(pool.id)?.delete(opId);
    let outcome: ReturnType<PoolEngine["computeOp"]>;
    try {
      outcome = this.computeOp(pool, op);
    } catch (e) {
      const reason = e instanceof EngineError || e instanceof MathError ? `${e instanceof EngineError ? e.code : (e as MathError).code}: ${e.message}` : String(e);
      if (!(e instanceof EngineError || e instanceof MathError)) this.log("op execution error, refunding", { opId, err: reason });
      this.refundLegsLocked(opId, reason);
      return;
    }
    const nextPool: PoolRecord = { ...pool, state: outcome.next, version: pool.version + 1 };
    const nextOp: Op = { ...op, status: "executed", result: outcome.result, updatedAt: this.now() };
    this.commit(() => {
      this.store.putPool(nextPool);
      this.store.putOp(nextOp);
      for (const p of outcome.payouts) this.store.putPayout(p);
      for (const pos of outcome.positions ?? []) this.store.putPosition(pos);
      this.ev(`op.executed`, pool.id, { opId, kind: op.kind, result: outcome.result, version: nextPool.version });
      for (const e of outcome.events) this.ev(e.type, pool.id, e.payload);
    });
    this.pools.set(pool.id, nextPool);
  }

  /** Pure-ish: compute the state transition and payouts for a fully funded op, or throw to refund. */
  private computeOp(pool: PoolRecord, op: Op): {
    next: PoolState;
    payouts: Payout[];
    result: Record<string, unknown>;
    events: { type: string; payload: Record<string, unknown> }[];
    positions?: PositionRecord[];
  } {
    const a = op.args;
    switch (op.kind) {
      case "swap": {
        const leg = op.legs[0]!;
        const req: TradeRequest = {
          poolId: pool.id,
          assetIn: a.assetIn as AssetId,
          assetOut: a.assetOut as AssetId,
          exactIn: true,
          amount: leg.received!,
          limit: a.minAmountOut as bigint,
        };
        const out = priceTrade(pool, pool.state, req, this.kinds, this.nowSec());
        return {
          next: out.next,
          payouts: [this.newPayout(op.id, "swap", req.assetOut, out.quote.amountOut, a.payoutInvoice as string)],
          result: { amountIn: out.quote.amountIn, amountOut: out.quote.amountOut, fee: out.quote.fee, feeAsset: out.quote.feeAsset },
          events: out.events,
        };
      }
      case "cpmm_add": {
        const [la, lb] = op.legs as [DepositLeg, DepositLeg];
        const r = cpmmDeposit(pool.state as CpmmState, la.received!, lb.received!);
        if (r.lpToUser < (a.minLp as bigint)) throw new EngineError("SLIPPAGE", `LP ${r.lpToUser} < minLp ${a.minLp}`);
        const payouts = [this.newPayout(op.id, "lp_shares", pool.shareAssetId!, r.lpToUser, a.lpInvoice as string)];
        if (r.refund0 > 0n) payouts.push(this.newPayout(op.id, "excess_refund", pool.assetA, r.refund0, la.refundInvoice));
        if (r.refund1 > 0n) payouts.push(this.newPayout(op.id, "excess_refund", pool.assetB!, r.refund1, lb.refundInvoice));
        return {
          next: r.next,
          payouts,
          result: { lpMinted: r.lpToUser, usedA: r.used0, usedB: r.used1, refundA: r.refund0, refundB: r.refund1, initial: r.initial },
          events: [],
        };
      }
      case "cpmm_remove": {
        const leg = op.legs[0]!;
        const r = cpmmWithdraw(pool.state as CpmmState, leg.received!);
        if (r.out0 < (a.minA as bigint) || r.out1 < (a.minB as bigint)) {
          throw new EngineError("SLIPPAGE", `withdraw ${r.out0}/${r.out1} below minimums`);
        }
        // the returned shares stay in the TEE treasury float: retired from the ledger supply (RLN has no burn)
        return {
          next: r.next,
          payouts: [
            this.newPayout(op.id, "withdraw", pool.assetA, r.out0, a.payoutInvoiceA as string),
            this.newPayout(op.id, "withdraw", pool.assetB!, r.out1, a.payoutInvoiceB as string),
          ],
          result: { lpRetired: leg.received, outA: r.out0, outB: r.out1 },
          events: [],
        };
      }
      case "clmm_open": {
        const { eng, params } = this.clmmOf(pool);
        const recA = op.legs.find((l) => l.assetId === pool.assetA)?.received ?? 0n;
        const recB = op.legs.find((l) => l.assetId === pool.assetB)?.received ?? 0n;
        const lo = a.tickLower as number;
        const hi = a.tickUpper as number;
        const liquidity = eng.maxLiquidityForAmounts(pool.state, params, lo, hi, recA, recB);
        if (liquidity <= 0n || liquidity < (a.minLiquidity as bigint)) {
          throw new EngineError("SLIPPAGE", `liquidity ${liquidity} < minLiquidity ${a.minLiquidity}`);
        }
        const positionId = `p${newId("").slice(1, 17)}`;
        const r = eng.openPosition(pool.state, params, positionId, lo, hi, liquidity);
        if (r.amountA > recA || r.amountB > recB) throw new Error("invariant: CLMM base asked for more than deposited");
        const payouts: Payout[] = [];
        const legA = op.legs.find((l) => l.assetId === pool.assetA);
        const legB = op.legs.find((l) => l.assetId === pool.assetB);
        if (legA && recA > r.amountA) payouts.push(this.newPayout(op.id, "excess_refund", pool.assetA, recA - r.amountA, legA.refundInvoice));
        if (legB && recB > r.amountB) payouts.push(this.newPayout(op.id, "excess_refund", pool.assetB!, recB - r.amountB, legB.refundInvoice));
        return {
          next: r.next as PoolState,
          payouts,
          result: { positionId, liquidity, usedA: r.amountA, usedB: r.amountB },
          events: [],
          positions: [
            {
              id: positionId,
              poolId: pool.id,
              udaAssetId: null,
              tickLowerIndex: lo,
              tickUpperIndex: hi,
              liquidity,
              status: "issuing",
              openOpId: op.id,
              closeOpId: null,
              createdAt: this.now(),
            },
          ],
        };
      }
      case "clmm_close": {
        const { eng, params } = this.clmmOf(pool);
        const pos = this.store.getPosition(a.positionId as string);
        if (!pos || pos.status !== "open") throw new EngineError("POSITION_NOT_OPEN", "position is not open");
        const r = eng.closePosition(pool.state, params, pos.id);
        const outA = r.principalA + r.feesA;
        const outB = r.principalB + r.feesB;
        if (outA < (a.minA as bigint) || outB < (a.minB as bigint)) throw new EngineError("SLIPPAGE", `close ${outA}/${outB} below minimums`);
        const payouts: Payout[] = [];
        if (outA > 0n) payouts.push(this.newPayout(op.id, "position_close", pool.assetA, outA, a.payoutInvoiceA as string));
        if (outB > 0n) payouts.push(this.newPayout(op.id, "position_close", pool.assetB!, outB, a.payoutInvoiceB as string));
        return {
          next: r.next as PoolState,
          payouts,
          // the returned UDA stays with the TEE: retired, its id keeps mapping to the closed position
          result: { positionId: pos.id, udaAssetId: pos.udaAssetId, principalA: r.principalA, principalB: r.principalB, feesA: r.feesA, feesB: r.feesB },
          events: [],
          positions: [{ ...pos, status: "closed", liquidity: 0n, closeOpId: op.id }],
        };
      }
      default:
        throw new EngineError("UNSUPPORTED", `op kind ${op.kind} not supported by this engine build`);
    }
  }

  // ---------------------------------------------------------------------------
  // payouts and the IFA treasury float

  /** Batched IFA inflation: top the float up when queued payouts exceed what the treasury holds. */
  private async topUpFloats(): Promise<void> {
    for (const assetId of this.floatAssets()) {
      const need = this.store.pendingPayoutTotal(assetId);
      if (need === 0n) continue;
      const bal = await this.onchain.balance(assetId);
      // `future` counts unconfirmed inflations, so an in-flight batch is not repeated
      if (bal.future >= need) continue;
      const amount = need - bal.future > this.cfg.floatBatch ? need - bal.future : this.cfg.floatBatch;
      const pool = [...this.pools.values()].find((p) => p.shareAssetId === assetId);
      const r = await this.onchain.inflate(assetId, amount);
      this.commit(() => {
        this.ev("float.inflate", pool?.id ?? null, { assetId, amount, txid: r === "ambiguous" ? null : r.txid, ambiguous: r === "ambiguous" });
      });
    }
  }

  private async processPayouts(): Promise<void> {
    await this.lanes.run("payouts", async () => {
      const floats = this.floatAssets();
      for (const p0 of this.store.payoutsByStatus("pending", "sending")) {
        if (p0.nextAttemptAt > this.now()) continue;
        try {
          await this.processPayout(p0, floats);
        } catch (e) {
          this.log("payout processing error", { payoutId: p0.id, err: String(e) });
        }
      }
    });
  }

  private async processPayout(p0: Payout, floats: Set<string>): Promise<void> {
    let p = p0;
    const dest = await this.onchain.decodeDestination(p.invoice, null, this.nowSec(), 0).catch(() => null);
    if (!dest) {
      this.failPayout(p, "destination invoice cannot be decoded", true);
      return;
    }
    if (p.status === "sending") {
      // a previous send was ambiguous or the process crashed mid-send: ask RLN before re-sending
      const found = await this.onchain.findSend(p.assetId, dest.recipientId);
      if (found) {
        this.markSent(p, found.txid);
        return;
      }
    }
    if (floats.has(p.assetId)) {
      const bal = await this.onchain.balance(p.assetId);
      if (bal.spendable < p.amount) return; // wait for the batched inflation to confirm
    }
    p = { ...p, status: "sending", recipientId: dest.recipientId, attempts: p.attempts + 1, updatedAt: this.now() };
    const sending = p;
    this.commit(() => this.store.putPayout(sending));
    let r: "ambiguous" | { txid: string };
    try {
      r = await this.onchain.send(p.assetId, dest, p.amount, p.nonFungible, this.nowSec() + 86_400);
    } catch (e) {
      this.failPayout(p, (e as Error).message, false);
      return;
    }
    if (r === "ambiguous") return; // stays "sending"; reconciled next tick via findSend
    this.markSent(p, r.txid);
  }

  private markSent(p: Payout, txid: string | null): void {
    const next: Payout = { ...p, status: "sent", txid, lastError: null, updatedAt: this.now() };
    this.commit(() => {
      this.store.putPayout(next);
      this.ev("payout.sent", null, { payoutId: p.id, opId: p.opId, assetId: p.assetId, amount: p.amount, txid });
    });
  }

  private failPayout(p: Payout, error: string, permanent: boolean): void {
    const dead = permanent || p.attempts >= this.cfg.maxPayoutAttempts;
    const next: Payout = {
      ...p,
      status: dead ? "failed" : "pending",
      lastError: error.slice(0, 300),
      nextAttemptAt: this.now() + this.cfg.payoutRetryMs * Math.min(2 ** Math.max(0, p.attempts - 1), 64),
      updatedAt: this.now(),
    };
    this.commit(() => {
      this.store.putPayout(next);
      if (dead) this.ev("payout.failed", null, { payoutId: p.id, opId: p.opId, error: next.lastError });
    });
  }

  private finalizeOps(): void {
    for (const status of ["executed", "refunding"] as const) {
      for (const op of this.store.opsByStatus(status)) {
        const ps = this.store.payoutsForOp(op.id);
        if (op.kind === "clmm_open" && status === "executed" && !ps.some((p) => p.purpose === "position_uda")) continue;
        if (ps.length > 0 && ps.every((p) => p.status === "sent")) {
          const next: Op = { ...op, status: status === "executed" ? "completed" : "refunded", updatedAt: this.now() };
          this.commit(() => {
            this.store.putOp(next);
            this.ev(`op.${next.status}`, op.poolId, { opId: op.id });
          });
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // worker

  /** One pass of the settlement worker. Safe to call concurrently (re-entrant calls no-op). */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const p of [...this.pools.values()]) {
        if (p.status === "pending_issuance") {
          await this.lanes.run(`pool:${p.id}`, () => this.ensureIssuanceLocked(p.id)).catch((e) => this.log("issuance retry failed", { poolId: p.id, err: String(e) }));
        }
      }
      for (const poolId of [...this.pending.keys()]) await this.advanceReservations(poolId);
      await this.onchain.refresh(this.now());
      const watch = [
        ...this.store.opsByStatus("awaiting_deposit"),
        ...this.store.opsByStatus("expired").filter((o) => this.now() < o.expiresAt + this.cfg.lateDepositGraceMs),
      ];
      for (const op of watch) {
        try {
          await this.advanceOp(op);
        } catch (e) {
          this.log("op advance failed", { opId: op.id, err: String(e) });
        }
      }
      await this.issuePositionUdas().catch((e) => this.log("UDA issuance failed", { err: String(e) }));
      await this.topUpFloats().catch((e) => this.log("float top-up failed", { err: String(e) }));
      await this.processPayouts();
      this.finalizeOps();
    } finally {
      this.ticking = false;
    }
  }

  // ---------------------------------------------------------------------------
  // state root (for attestation report_data and the host checkpoint)

  stateRoot(): Record<string, unknown> {
    const head = this.store.eventHead();
    const pools = this.listPools().map((p) => ({
      id: p.id,
      kind: p.kind,
      assetA: p.assetA,
      assetB: p.assetB,
      shareAssetId: p.shareAssetId,
      version: p.version,
      state: p.state,
    }));
    const stateDigest = sha256Hex(canonicalJson(pools));
    return {
      scope: this.deps.scope,
      seq: head.seq,
      eventHead: head.hash,
      stateDigest,
      // 64 bytes for a TDX quote: event-log head || pool-state digest
      reportData: head.hash + stateDigest,
      pools: pools.map((p) => ({ id: p.id, version: p.version })),
    };
  }

  /** Engine-wide pending-chain introspection for tests and status pages. */
  pendingFor(poolId: string): Reservation[] {
    return [...(this.pending.get(poolId) ?? [])];
  }

  positions(): PositionRecord[] {
    return [
      ...this.store.positionsByStatus("issuing"),
      ...this.store.positionsByStatus("open"),
      ...this.store.positionsByStatus("closing"),
    ];
  }
}

