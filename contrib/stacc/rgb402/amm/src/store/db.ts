// Crash-safe persistence on node:sqlite. Every engine state transition is one
// IMMEDIATE transaction that writes the new pool/reservation/op/payout rows and
// appends to the hash-chained event log together, so after a crash the store
// is always at a transition boundary.
import { DatabaseSync } from "node:sqlite";
import { canonicalJson, sha256Hex } from "../util/canonical.js";
import type {
  DepositLeg,
  EngineEvent,
  Op,
  Payout,
  PoolRecord,
  PositionRecord,
  Reservation,
} from "../pools/types.js";

// bigint-preserving JSON for storage columns
export function encode(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? { $n: x.toString(10) } : x));
}
export function decode<T>(s: string): T {
  return JSON.parse(s, (_k, x) => {
    if (x && typeof x === "object" && !Array.isArray(x) && typeof x.$n === "string" && Object.keys(x).length === 1) {
      return BigInt(x.$n);
    }
    return x;
  }) as T;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pools (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, asset_a TEXT NOT NULL, asset_b TEXT,
  params_json TEXT NOT NULL, state_json TEXT NOT NULL, version INTEGER NOT NULL,
  share_asset_id TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY, pool_id TEXT NOT NULL, seq INTEGER NOT NULL, status TEXT NOT NULL,
  request_json TEXT NOT NULL, quote_json TEXT NOT NULL, priced_at_sec INTEGER NOT NULL, created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL, rln_expires_at INTEGER NOT NULL, payment_hash TEXT UNIQUE,
  swapstring TEXT, payment_secret TEXT, taker_pubkey TEXT, reason TEXT, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS reservations_open ON reservations(pool_id, status, seq);
CREATE TABLE IF NOT EXISTS ops (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, pool_id TEXT NOT NULL, status TEXT NOT NULL,
  args_json TEXT NOT NULL, legs_json TEXT NOT NULL, result_json TEXT, claim_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, reason TEXT);
CREATE INDEX IF NOT EXISTS ops_status ON ops(status);
CREATE TABLE IF NOT EXISTS payouts (
  id TEXT PRIMARY KEY, op_id TEXT NOT NULL, purpose TEXT NOT NULL, asset_id TEXT NOT NULL,
  amount TEXT NOT NULL, invoice TEXT NOT NULL, recipient_id TEXT,
  non_fungible INTEGER NOT NULL, status TEXT NOT NULL, txid TEXT,
  attempts INTEGER NOT NULL, last_error TEXT, next_attempt_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS payouts_status ON payouts(status);
CREATE TABLE IF NOT EXISTS positions (
  id TEXT PRIMARY KEY, pool_id TEXT NOT NULL, uda_asset_id TEXT UNIQUE, tick_lower INTEGER NOT NULL,
  tick_upper INTEGER NOT NULL, liquidity TEXT NOT NULL, status TEXT NOT NULL, open_op_id TEXT NOT NULL,
  close_op_id TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, type TEXT NOT NULL, pool_id TEXT,
  payload_json TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
`;

export function genesisHash(scope: string): string {
  return sha256Hex(`rgb402/amm/eventlog/v1:${scope}`);
}

/** hash_n = sha256(prev_hash_hex || JCS({seq, ts, type, poolId, payload})) */
export function eventHash(prevHash: string, e: Pick<EngineEvent, "seq" | "ts" | "type" | "poolId" | "payload">): string {
  return sha256Hex(prevHash + canonicalJson({ seq: e.seq, ts: e.ts, type: e.type, poolId: e.poolId, payload: e.payload }));
}

type Row = Record<string, any>;

export class Store {
  readonly db: DatabaseSync;
  private inTx = false;
  private head: { seq: number; hash: string };

  constructor(
    path: string,
    readonly scope: string,
  ) {
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    const s = this.db.prepare("SELECT value FROM meta WHERE key = 'scope'").get() as Row | undefined;
    if (!s) this.db.prepare("INSERT INTO meta(key, value) VALUES ('scope', ?)").run(scope);
    else if (s.value !== scope) throw new Error(`store belongs to scope ${s.value}, not ${scope}`);
    const last = this.db.prepare("SELECT seq, hash FROM events ORDER BY seq DESC LIMIT 1").get() as Row | undefined;
    this.head = last ? { seq: Number(last.seq), hash: String(last.hash) } : { seq: 0, hash: genesisHash(scope) };
  }

  close(): void {
    this.db.close();
  }

  /** Run `fn` atomically. Nested calls join the outer transaction. */
  tx<T>(fn: () => T): T {
    if (this.inTx) return fn();
    const headBefore = { ...this.head };
    this.db.exec("BEGIN IMMEDIATE");
    this.inTx = true;
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      this.head = headBefore;
      throw e;
    } finally {
      this.inTx = false;
    }
  }

  // ---- event log -----------------------------------------------------------

  appendEvent(ts: number, type: string, poolId: string | null, payload: Record<string, unknown>): EngineEvent {
    if (!this.inTx) throw new Error("appendEvent outside transaction");
    const seq = this.head.seq + 1;
    const prevHash = this.head.hash;
    const hash = eventHash(prevHash, { seq, ts, type, poolId, payload });
    this.db
      .prepare("INSERT INTO events(seq, ts, type, pool_id, payload_json, prev_hash, hash) VALUES (?,?,?,?,?,?,?)")
      .run(seq, ts, type, poolId, canonicalJson(payload), prevHash, hash);
    this.head = { seq, hash };
    return { seq, ts, type, poolId, payload, prevHash, hash };
  }

  eventHead(): { seq: number; hash: string } {
    return { ...this.head };
  }

  events(fromSeq = 1, limit = 1000): EngineEvent[] {
    const rows = this.db
      .prepare("SELECT * FROM events WHERE seq >= ? ORDER BY seq LIMIT ?")
      .all(fromSeq, limit) as Row[];
    return rows.map((r) => ({
      seq: Number(r.seq),
      ts: Number(r.ts),
      type: String(r.type),
      poolId: r.pool_id === null ? null : String(r.pool_id),
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      prevHash: String(r.prev_hash),
      hash: String(r.hash),
    }));
  }

  /** Recompute the whole chain; returns the first bad seq or null. */
  verifyEventChain(): number | null {
    let prev = genesisHash(this.scope);
    let expectSeq = 1;
    for (const r of this.db.prepare("SELECT * FROM events ORDER BY seq").iterate() as Iterable<Row>) {
      const seq = Number(r.seq);
      if (seq !== expectSeq || r.prev_hash !== prev) return seq;
      const h = eventHash(prev, {
        seq,
        ts: Number(r.ts),
        type: String(r.type),
        poolId: r.pool_id === null ? null : String(r.pool_id),
        payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      });
      if (h !== r.hash) return seq;
      prev = h;
      expectSeq++;
    }
    return null;
  }

  // ---- pools ---------------------------------------------------------------

  putPool(p: PoolRecord): void {
    this.db
      .prepare(
        `INSERT INTO pools(id, kind, asset_a, asset_b, params_json, state_json, version, share_asset_id, status, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json, version = excluded.version, asset_b = excluded.asset_b,
           share_asset_id = excluded.share_asset_id, status = excluded.status`,
      )
      .run(p.id, p.kind, p.assetA, p.assetB, encode(p.params), encode(p.state), p.version, p.shareAssetId, p.status, p.createdAt);
  }

  loadPools(): PoolRecord[] {
    return (this.db.prepare("SELECT * FROM pools ORDER BY id").all() as Row[]).map((r) => ({
      id: String(r.id),
      kind: r.kind,
      assetA: String(r.asset_a),
      assetB: r.asset_b === null ? null : String(r.asset_b),
      params: decode(String(r.params_json)),
      state: decode(String(r.state_json)),
      version: Number(r.version),
      shareAssetId: r.share_asset_id === null ? null : String(r.share_asset_id),
      status: r.status,
      createdAt: Number(r.created_at),
    }));
  }

  // ---- reservations --------------------------------------------------------

  putReservation(r: Reservation): void {
    this.db
      .prepare(
        `INSERT INTO reservations(id, pool_id, seq, status, request_json, quote_json, priced_at_sec, created_at, expires_at,
           rln_expires_at, payment_hash, swapstring, payment_secret, taker_pubkey, reason, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, payment_hash = excluded.payment_hash,
           swapstring = excluded.swapstring, payment_secret = excluded.payment_secret,
           taker_pubkey = excluded.taker_pubkey, reason = excluded.reason, updated_at = excluded.updated_at`,
      )
      .run(
        r.id, r.poolId, r.seq, r.status, encode(r.request), encode(r.quote), r.pricedAtSec, r.createdAt, r.expiresAt,
        r.rlnExpiresAt, r.paymentHash, r.swapstring, r.paymentSecret, r.takerPubkey, r.reason, r.updatedAt,
      );
  }

  private rowToReservation(r: Row): Reservation {
    return {
      id: String(r.id),
      poolId: String(r.pool_id),
      seq: Number(r.seq),
      status: r.status,
      request: decode(String(r.request_json)),
      quote: decode(String(r.quote_json)),
      pricedAtSec: Number(r.priced_at_sec),
      createdAt: Number(r.created_at),
      expiresAt: Number(r.expires_at),
      rlnExpiresAt: Number(r.rln_expires_at),
      paymentHash: r.payment_hash ?? null,
      swapstring: r.swapstring ?? null,
      paymentSecret: r.payment_secret ?? null,
      takerPubkey: r.taker_pubkey ?? null,
      reason: r.reason ?? null,
      updatedAt: Number(r.updated_at),
    };
  }

  getReservation(id: string): Reservation | null {
    const r = this.db.prepare("SELECT * FROM reservations WHERE id = ?").get(id) as Row | undefined;
    return r ? this.rowToReservation(r) : null;
  }

  openReservations(): Reservation[] {
    return (
      this.db
        .prepare("SELECT * FROM reservations WHERE status IN ('initializing','reserved','executing') ORDER BY pool_id, seq")
        .all() as Row[]
    ).map((r) => this.rowToReservation(r));
  }

  maxReservationSeq(poolId: string): number {
    const r = this.db.prepare("SELECT MAX(seq) AS m FROM reservations WHERE pool_id = ?").get(poolId) as Row;
    return r.m === null ? 0 : Number(r.m);
  }

  // ---- ops -----------------------------------------------------------------

  putOp(o: Op): void {
    this.db
      .prepare(
        `INSERT INTO ops(id, kind, pool_id, status, args_json, legs_json, result_json, claim_hash, created_at, expires_at, updated_at, reason)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, args_json = excluded.args_json,
           legs_json = excluded.legs_json, result_json = excluded.result_json,
           updated_at = excluded.updated_at, reason = excluded.reason`,
      )
      .run(
        o.id, o.kind, o.poolId, o.status, encode(o.args), encode(o.legs), o.result === null ? null : encode(o.result),
        o.claimHash, o.createdAt, o.expiresAt, o.updatedAt, o.reason,
      );
  }

  private rowToOp(r: Row): Op {
    return {
      id: String(r.id),
      kind: r.kind,
      poolId: String(r.pool_id),
      status: r.status,
      args: decode(String(r.args_json)),
      legs: decode<DepositLeg[]>(String(r.legs_json)),
      result: r.result_json === null ? null : decode(String(r.result_json)),
      claimHash: String(r.claim_hash),
      createdAt: Number(r.created_at),
      expiresAt: Number(r.expires_at),
      updatedAt: Number(r.updated_at),
      reason: r.reason ?? null,
    };
  }

  getOp(id: string): Op | null {
    const r = this.db.prepare("SELECT * FROM ops WHERE id = ?").get(id) as Row | undefined;
    return r ? this.rowToOp(r) : null;
  }

  opsByStatus(status: Op["status"]): Op[] {
    return (this.db.prepare("SELECT * FROM ops WHERE status = ? ORDER BY created_at, id").all(status) as Row[]).map((r) =>
      this.rowToOp(r),
    );
  }

  // ---- payouts -------------------------------------------------------------

  putPayout(p: Payout): void {
    this.db
      .prepare(
        `INSERT INTO payouts(id, op_id, purpose, asset_id, amount, invoice, recipient_id, non_fungible,
           status, txid, attempts, last_error, next_attempt_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, txid = excluded.txid,
           attempts = excluded.attempts, last_error = excluded.last_error, invoice = excluded.invoice,
           recipient_id = excluded.recipient_id, asset_id = excluded.asset_id,
           next_attempt_at = excluded.next_attempt_at, updated_at = excluded.updated_at`,
      )
      .run(
        p.id, p.opId, p.purpose, p.assetId, p.amount.toString(10), p.invoice, p.recipientId,
        p.nonFungible ? 1 : 0, p.status, p.txid, p.attempts, p.lastError, p.nextAttemptAt, p.createdAt, p.updatedAt,
      );
  }

  private rowToPayout(r: Row): Payout {
    return {
      id: String(r.id),
      opId: String(r.op_id),
      purpose: String(r.purpose),
      assetId: String(r.asset_id),
      amount: BigInt(String(r.amount)),
      invoice: String(r.invoice),
      recipientId: r.recipient_id ?? null,
      nonFungible: Number(r.non_fungible) === 1,
      status: r.status,
      txid: r.txid ?? null,
      attempts: Number(r.attempts),
      lastError: r.last_error ?? null,
      nextAttemptAt: Number(r.next_attempt_at),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  getPayout(id: string): Payout | null {
    const r = this.db.prepare("SELECT * FROM payouts WHERE id = ?").get(id) as Row | undefined;
    return r ? this.rowToPayout(r) : null;
  }

  payoutsByStatus(...statuses: Payout["status"][]): Payout[] {
    const q = `SELECT * FROM payouts WHERE status IN (${statuses.map(() => "?").join(",")}) ORDER BY created_at, id`;
    return (this.db.prepare(q).all(...statuses) as Row[]).map((r) => this.rowToPayout(r));
  }

  pendingPayoutTotal(assetId: string): bigint {
    const rows = this.db
      .prepare("SELECT amount FROM payouts WHERE asset_id = ? AND status IN ('pending','sending')")
      .all(assetId) as Row[];
    return rows.reduce((x, r) => x + BigInt(String(r.amount)), 0n);
  }

  payoutsForOp(opId: string): Payout[] {
    return (this.db.prepare("SELECT * FROM payouts WHERE op_id = ? ORDER BY id").all(opId) as Row[]).map((r) =>
      this.rowToPayout(r),
    );
  }

  // ---- positions (UDA asset id -> CLMM position) ----------------------------

  putPosition(p: PositionRecord): void {
    this.db
      .prepare(
        `INSERT INTO positions(id, pool_id, uda_asset_id, tick_lower, tick_upper, liquidity, status, open_op_id, close_op_id, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET uda_asset_id = excluded.uda_asset_id, liquidity = excluded.liquidity,
           status = excluded.status, close_op_id = excluded.close_op_id`,
      )
      .run(
        p.id, p.poolId, p.udaAssetId, p.tickLowerIndex, p.tickUpperIndex, p.liquidity.toString(10), p.status,
        p.openOpId, p.closeOpId, p.createdAt,
      );
  }

  private rowToPosition(r: Row): PositionRecord {
    return {
      id: String(r.id),
      poolId: String(r.pool_id),
      udaAssetId: r.uda_asset_id ?? null,
      tickLowerIndex: Number(r.tick_lower),
      tickUpperIndex: Number(r.tick_upper),
      liquidity: BigInt(String(r.liquidity)),
      status: r.status,
      openOpId: String(r.open_op_id),
      closeOpId: r.close_op_id ?? null,
      createdAt: Number(r.created_at),
    };
  }

  getPosition(id: string): PositionRecord | null {
    const r = this.db.prepare("SELECT * FROM positions WHERE id = ?").get(id) as Row | undefined;
    return r ? this.rowToPosition(r) : null;
  }

  positionByUda(udaAssetId: string): PositionRecord | null {
    const r = this.db.prepare("SELECT * FROM positions WHERE uda_asset_id = ?").get(udaAssetId) as Row | undefined;
    return r ? this.rowToPosition(r) : null;
  }

  positionsByStatus(status: PositionRecord["status"]): PositionRecord[] {
    return (this.db.prepare("SELECT * FROM positions WHERE status = ? ORDER BY created_at, id").all(status) as Row[]).map(
      (r) => this.rowToPosition(r),
    );
  }

  // ---- meta / backup -------------------------------------------------------

  getMeta(key: string): string | null {
    const r = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as Row | undefined;
    return r ? String(r.value) : null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  /** Whole-database snapshot for the host's backup hook. */
  snapshot(): Uint8Array {
    return this.db.serialize();
  }
}

