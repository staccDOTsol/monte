import { createHash } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { canonicalJson } from "../json.js";
import {
  DEPOSIT_TRANSITIONS,
  WITHDRAWAL_TRANSITIONS,
  planTransition,
  type DepositState,
  type WithdrawalState,
} from "./machine.js";
import { MIGRATIONS } from "./schema.js";

export const ZERO_ROOT = `0x${"00".repeat(32)}` as const;

export type DepositFlow = "in" | "rgb_to_usdc";
export type Rail = "onchain" | "lightning";
export type FeeStatus = "pending" | "settled" | "failed";
export type WithdrawalSource = "event" | "x402" | "usdc";
export type FundingStatus = "n/a" | "pending" | "settled" | "failed";
export type Route = "rgb_onchain" | "rgb_lightning" | "btc_onchain" | "btc_lightning";

export interface DepositRow {
  id: string;
  flow: DepositFlow;
  asset: string;
  rail: Rail;
  amount: string;
  recipient: string;
  state: DepositState;
  invoice: string | null;
  recipient_id: string | null;
  payment_hash: string | null;
  btc_address: string | null;
  expires_at: number;
  fee_status: FeeStatus;
  fee_payer: string | null;
  fee_asset: string | null;
  fee_amount: string | null;
  fee_nonce: string | null;
  fee_valid_before: number | null;
  fee_tx: string | null;
  received_amount: string | null;
  btc_txid: string | null;
  btc_vout: number | null;
  rgb_txid: string | null;
  rgb_transfer_idx: number | null;
  confirmations: number | null;
  token: string | null;
  mint_tx: string | null;
  error: string | null;
  /** Re-deposit row only: the failed deposit whose late Bitcoin-side payment it mints. */
  late_of?: string | null;
  /** Failed deposit only: the re-deposit row created when its payment arrived late. */
  late_redeposit?: string | null;
  created_at: number;
  updated_at: number;
}

export type RefundStatus = "none" | "pending" | "refunded" | "failed";
export type RefundKind = "mint" | "transfer";

export interface WithdrawalRow {
  id: string;
  source: WithdrawalSource;
  asset: string;
  token: string | null;
  amount: string;
  fee: string;
  destination: string;
  route: Route | null;
  state: WithdrawalState;
  from_address: string | null;
  funding_status: FundingStatus;
  x402_nonce: string | null;
  x402_valid_before: number | null;
  funding_tx: string | null;
  burn_tx: string | null;
  burn_block: number | null;
  burn_log_index: number | null;
  pay_ref: string | null;
  pay_attempts: number;
  pay_started_at: number | null;
  pay_snapshot: string | null;
  btc_txid: string | null;
  rgb_txid: string | null;
  payment_hash: string | null;
  payment_preimage: string | null;
  inflate_txid: string | null;
  error: string | null;
  /** Set once a failed withdrawal is classified: "none" (nothing was taken) or a refund. */
  refund_status?: RefundStatus | null;
  refund_kind?: RefundKind | null;
  refund_amount?: string | null;
  /** Fresh depositId used to re-mint burned tokens (never an id the user chose). */
  refund_deposit_id?: string | null;
  refund_tx?: string | null;
  created_at: number;
  updated_at: number;
}

export interface AssetRow {
  rgb_asset_id: string;
  token: string | null;
  name: string;
  symbol: string;
  decimals: number;
  schema: string;
  deploy_tx: string | null;
  created_at: number;
  updated_at: number;
}

export interface JournalRow {
  seq: number;
  prev_root: string;
  event_hash: string;
  root: string;
  event: string;
  created_at: number;
}

export interface CheckpointRow {
  seq: number;
  journal_seq: number;
  root: string;
  tx_hash: string | null;
  status: "pending" | "confirmed";
  created_at: number;
  updated_at: number;
}

export interface EvmTxRow {
  key: string;
  nonce: number | null;
  raw: string | null;
  hash: string | null;
  status: "signed" | "sent" | "confirmed" | "reverted" | "dropped";
  block: number | null;
  error: string | null;
  created_at: number;
  updated_at: number;
}

export interface SettlementRow {
  id: string;
  asset: string;
  payer: string;
  nonce: string;
  amount: string;
  status: "settling" | "settled" | "failed";
  tx_hash: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
}

type Patch<T> = Partial<Omit<T, "id" | "state" | "created_at" | "updated_at">>;

function sha256Hex(data: Uint8Array | string): string {
  return `0x${createHash("sha256").update(data).digest("hex")}`;
}

/** Root of the hash chain after appending an event: sha256(prev_root || sha256(canonical(event))). */
export function chainRoot(prevRoot: string, eventHash: string): string {
  return sha256Hex(Buffer.concat([Buffer.from(prevRoot.slice(2), "hex"), Buffer.from(eventHash.slice(2), "hex")]));
}

export function eventHash(event: unknown): string {
  return sha256Hex(canonicalJson(event));
}

const DEPOSIT_COLUMNS = new Set<string>([
  "flow", "asset", "rail", "amount", "recipient", "invoice", "recipient_id", "payment_hash", "btc_address", "expires_at",
  "fee_status", "fee_payer", "fee_asset", "fee_amount", "fee_nonce", "fee_valid_before", "fee_tx", "received_amount",
  "btc_txid", "btc_vout", "rgb_txid", "rgb_transfer_idx", "confirmations", "token", "mint_tx", "error",
  "late_of", "late_redeposit",
]);
const WITHDRAWAL_COLUMNS = new Set<string>([
  "source", "asset", "token", "amount", "fee", "destination", "route", "from_address", "funding_status", "x402_nonce",
  "x402_valid_before", "funding_tx", "burn_tx", "burn_block", "burn_log_index", "pay_ref", "pay_attempts", "pay_started_at",
  "pay_snapshot", "btc_txid", "rgb_txid", "payment_hash", "payment_preimage", "inflate_txid", "error",
  "refund_status", "refund_kind", "refund_amount", "refund_deposit_id", "refund_tx",
]);

/**
 * All persistent state. Every write to deposits/withdrawals happens in one SQLite transaction
 * together with a journal append, so the hash chain covers every state transition.
 */
export class Store {
  readonly db: DatabaseSync;
  private readonly now: () => number;

  constructor(pathOrDb: string | DatabaseSync, now: () => number = () => Math.floor(Date.now() / 1000)) {
    this.db = typeof pathOrDb === "string" ? new DatabaseSync(pathOrDb) : pathOrDb;
    this.now = now;
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");
    const row = this.db.prepare("SELECT version FROM schema_version").get() as { version: number } | undefined;
    let version = row?.version ?? 0;
    if (!row) this.db.prepare("INSERT INTO schema_version (version) VALUES (0)").run();
    while (version < MIGRATIONS.length) {
      this.tx(() => {
        this.db.exec(MIGRATIONS[version]!);
        this.db.prepare("UPDATE schema_version SET version = ?").run(version + 1);
      });
      version++;
    }
  }

  /** Run fn inside one SQLite transaction (nested calls join the outer transaction). */
  private depth = 0;
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.db.exec("BEGIN IMMEDIATE");
    this.depth++;
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    } finally {
      this.depth--;
    }
  }

  close(): void {
    this.db.close();
  }

  // ---------------------------------------------------------------- meta

  getMeta(key: string): string | undefined {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  // ---------------------------------------------------------------- journal

  journalHead(): { seq: number; root: string } {
    const row = this.db.prepare("SELECT seq, root FROM journal ORDER BY seq DESC LIMIT 1").get() as { seq: number; root: string } | undefined;
    return row ?? { seq: 0, root: ZERO_ROOT };
  }

  /** Append an event to the hash chain. Call inside tx() together with the change it records. */
  appendJournal(event: Record<string, unknown>): JournalRow {
    return this.tx(() => {
      const head = this.journalHead();
      const ev = { ...event, seq: head.seq + 1 };
      const evHash = eventHash(ev);
      const root = chainRoot(head.root, evHash);
      const row: JournalRow = { seq: head.seq + 1, prev_root: head.root, event_hash: evHash, root, event: canonicalJson(ev), created_at: this.now() };
      this.db
        .prepare("INSERT INTO journal (seq, prev_root, event_hash, root, event, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(row.seq, row.prev_root, row.event_hash, row.root, row.event, row.created_at);
      return row;
    });
  }

  /** Recompute the whole chain; returns the first broken seq or null if intact. */
  verifyJournal(): number | null {
    let prev = ZERO_ROOT as string;
    const rows = this.db.prepare("SELECT * FROM journal ORDER BY seq ASC").all() as unknown as JournalRow[];
    let expectedSeq = 1;
    for (const r of rows) {
      if (r.seq !== expectedSeq || r.prev_root !== prev) return r.seq;
      const h = sha256Hex(r.event);
      if (h !== r.event_hash || chainRoot(prev, h) !== r.root) return r.seq;
      prev = r.root;
      expectedSeq++;
    }
    return null;
  }

  // ---------------------------------------------------------------- generic row helpers

  private insertRow(table: string, row: Record<string, unknown>): void {
    const cols = Object.keys(row);
    const sql = `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
    this.db.prepare(sql).run(...cols.map((c) => toSql(row[c])));
  }

  private updateRow(table: string, id: string, patch: Record<string, unknown>, allowed: Set<string>): void {
    const cols = Object.keys(patch).filter((c) => patch[c] !== undefined);
    for (const c of cols) if (!allowed.has(c) && c !== "state") throw new Error(`unknown column ${table}.${c}`);
    const sets = [...cols.map((c) => `${c} = ?`), "updated_at = ?"];
    this.db.prepare(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = ?`).run(...cols.map((c) => toSql(patch[c])), this.now(), id);
  }

  // ---------------------------------------------------------------- deposits

  insertDeposit(row: Omit<DepositRow, "created_at" | "updated_at">): DepositRow {
    return this.tx(() => {
      const now = this.now();
      const full: DepositRow = { ...row, created_at: now, updated_at: now };
      this.insertRow("deposits", full as unknown as Record<string, unknown>);
      this.appendJournal({ type: "deposit.create", id: row.id, state: row.state, row: stripTimes(full) });
      return full;
    });
  }

  getDeposit(id: string): DepositRow | undefined {
    return this.db.prepare("SELECT * FROM deposits WHERE id = ?").get(id) as DepositRow | undefined;
  }

  findDeposit(column: "recipient_id" | "payment_hash" | "btc_address", value: string): DepositRow | undefined {
    return this.db.prepare(`SELECT * FROM deposits WHERE ${column} = ?`).get(value) as DepositRow | undefined;
  }

  findDepositByFeeAuth(asset: string, payer: string, nonce: string): DepositRow | undefined {
    return this.db.prepare("SELECT * FROM deposits WHERE fee_asset = ? AND fee_payer = ? AND fee_nonce = ?").get(asset, payer, nonce) as
      | DepositRow
      | undefined;
  }

  listDeposits(states: DepositState[], extraWhere = "", ...params: SQLInputValue[]): DepositRow[] {
    const sql = `SELECT * FROM deposits WHERE state IN (${states.map(() => "?").join(", ")}) ${extraWhere} ORDER BY created_at ASC`;
    return this.db.prepare(sql).all(...states, ...params) as unknown as DepositRow[];
  }

  /** Apply a state transition (and optional field patch) atomically with its journal entry. */
  transitionDeposit(id: string, to: DepositState, patch: Patch<DepositRow> = {}): DepositRow {
    return this.tx(() => {
      const cur = this.getDeposit(id);
      if (!cur) throw new Error(`deposit ${id} not found`);
      const plan = planTransition(DEPOSIT_TRANSITIONS, "deposit", id, cur.state, to);
      if (plan === "noop") return cur;
      this.updateRow("deposits", id, { ...patch, state: to }, DEPOSIT_COLUMNS);
      this.appendJournal({ type: "deposit.transition", id, from: cur.state, to, patch: clean(patch) });
      return this.getDeposit(id)!;
    });
  }

  /** Update non-state fields (journaled). */
  patchDeposit(id: string, patch: Patch<DepositRow>): DepositRow {
    return this.tx(() => {
      const cur = this.getDeposit(id);
      if (!cur) throw new Error(`deposit ${id} not found`);
      const changed = diff(cur as unknown as Record<string, unknown>, patch as Record<string, unknown>);
      if (Object.keys(changed).length === 0) return cur;
      this.updateRow("deposits", id, changed, DEPOSIT_COLUMNS);
      this.appendJournal({ type: "deposit.patch", id, state: cur.state, patch: clean(changed) });
      return this.getDeposit(id)!;
    });
  }

  // ---------------------------------------------------------------- withdrawals

  /** Insert unless a row with this id exists. Returns [row, created]. */
  insertWithdrawal(row: Omit<WithdrawalRow, "created_at" | "updated_at">): [WithdrawalRow, boolean] {
    return this.tx(() => {
      const existing = this.getWithdrawal(row.id);
      if (existing) return [existing, false];
      const now = this.now();
      const full: WithdrawalRow = { ...row, created_at: now, updated_at: now };
      this.insertRow("withdrawals", full as unknown as Record<string, unknown>);
      this.appendJournal({ type: "withdrawal.create", id: row.id, state: row.state, row: stripTimes(full) });
      return [full, true];
    });
  }

  getWithdrawal(id: string): WithdrawalRow | undefined {
    return this.db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(id) as WithdrawalRow | undefined;
  }

  findWithdrawalByAuth(token: string, payer: string, nonce: string): WithdrawalRow | undefined {
    return this.db.prepare("SELECT * FROM withdrawals WHERE token = ? AND from_address = ? AND x402_nonce = ?").get(token, payer, nonce) as
      | WithdrawalRow
      | undefined;
  }

  listWithdrawals(states: WithdrawalState[], extraWhere = "", ...params: SQLInputValue[]): WithdrawalRow[] {
    const sql = `SELECT * FROM withdrawals WHERE state IN (${states.map(() => "?").join(", ")}) ${extraWhere} ORDER BY created_at ASC`;
    return this.db.prepare(sql).all(...states, ...params) as unknown as WithdrawalRow[];
  }

  transitionWithdrawal(id: string, to: WithdrawalState, patch: Patch<WithdrawalRow> = {}): WithdrawalRow {
    return this.tx(() => {
      const cur = this.getWithdrawal(id);
      if (!cur) throw new Error(`withdrawal ${id} not found`);
      const plan = planTransition(WITHDRAWAL_TRANSITIONS, "withdrawal", id, cur.state, to);
      if (plan === "noop") return cur;
      this.updateRow("withdrawals", id, { ...patch, state: to }, WITHDRAWAL_COLUMNS);
      this.appendJournal({ type: "withdrawal.transition", id, from: cur.state, to, patch: clean(patch) });
      return this.getWithdrawal(id)!;
    });
  }

  patchWithdrawal(id: string, patch: Patch<WithdrawalRow>): WithdrawalRow {
    return this.tx(() => {
      const cur = this.getWithdrawal(id);
      if (!cur) throw new Error(`withdrawal ${id} not found`);
      const changed = diff(cur as unknown as Record<string, unknown>, patch as Record<string, unknown>);
      if (Object.keys(changed).length === 0) return cur;
      this.updateRow("withdrawals", id, changed, WITHDRAWAL_COLUMNS);
      this.appendJournal({ type: "withdrawal.patch", id, state: cur.state, patch: clean(changed) });
      return this.getWithdrawal(id)!;
    });
  }

  // ---------------------------------------------------------------- assets

  upsertAsset(row: Omit<AssetRow, "created_at" | "updated_at">): AssetRow {
    return this.tx(() => {
      const now = this.now();
      const cur = this.getAsset(row.rgb_asset_id);
      if (cur) {
        this.db
          .prepare("UPDATE assets SET token = ?, name = ?, symbol = ?, decimals = ?, schema = ?, deploy_tx = ?, updated_at = ? WHERE rgb_asset_id = ?")
          .run(row.token, row.name, row.symbol, row.decimals, row.schema, row.deploy_tx, now, row.rgb_asset_id);
      } else {
        this.insertRow("assets", { ...row, created_at: now, updated_at: now });
      }
      this.appendJournal({ type: "asset.upsert", row: { ...row } });
      return this.getAsset(row.rgb_asset_id)!;
    });
  }

  getAsset(rgbAssetId: string): AssetRow | undefined {
    return this.db.prepare("SELECT * FROM assets WHERE rgb_asset_id = ?").get(rgbAssetId) as AssetRow | undefined;
  }

  getAssetByToken(token: string): AssetRow | undefined {
    return this.db.prepare("SELECT * FROM assets WHERE lower(token) = lower(?)").get(token) as AssetRow | undefined;
  }

  listAssets(): AssetRow[] {
    return this.db.prepare("SELECT * FROM assets ORDER BY created_at ASC").all() as unknown as AssetRow[];
  }

  // ---------------------------------------------------------------- checkpoints and backups

  latestCheckpoint(): CheckpointRow | undefined {
    return this.db.prepare("SELECT * FROM checkpoints ORDER BY seq DESC LIMIT 1").get() as CheckpointRow | undefined;
  }

  insertCheckpoint(seq: number, journalSeq: number, root: string): CheckpointRow {
    const now = this.now();
    this.db
      .prepare("INSERT INTO checkpoints (seq, journal_seq, root, tx_hash, status, created_at, updated_at) VALUES (?, ?, ?, NULL, 'pending', ?, ?)")
      .run(seq, journalSeq, root, now, now);
    return this.latestCheckpoint()!;
  }

  confirmCheckpoint(seq: number, txHash: string): void {
    this.db.prepare("UPDATE checkpoints SET status = 'confirmed', tx_hash = ?, updated_at = ? WHERE seq = ?").run(txHash, this.now(), seq);
  }

  recordBackup(journalSeq: number, sha256: string, location: string, size: number): void {
    this.db
      .prepare("INSERT INTO backups (journal_seq, sha256, location, size, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(journalSeq, sha256, location, size, this.now());
  }

  latestBackup(): { journal_seq: number; sha256: string; location: string; created_at: number } | undefined {
    return this.db.prepare("SELECT journal_seq, sha256, location, created_at FROM backups ORDER BY id DESC LIMIT 1").get() as
      | { journal_seq: number; sha256: string; location: string; created_at: number }
      | undefined;
  }

  // ---------------------------------------------------------------- evm txs

  getEvmTx(key: string): EvmTxRow | undefined {
    return this.db.prepare("SELECT * FROM evm_txs WHERE key = ?").get(key) as EvmTxRow | undefined;
  }

  putEvmTx(row: Omit<EvmTxRow, "created_at" | "updated_at">): void {
    const now = this.now();
    this.db
      .prepare(
        `INSERT INTO evm_txs (key, nonce, raw, hash, status, block, error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET nonce = excluded.nonce, raw = excluded.raw, hash = excluded.hash, status = excluded.status,
           block = excluded.block, error = excluded.error, updated_at = excluded.updated_at`,
      )
      .run(row.key, row.nonce, row.raw, row.hash, row.status, row.block, row.error, now, now);
  }

  pendingEvmTxs(): EvmTxRow[] {
    return this.db.prepare("SELECT * FROM evm_txs WHERE status IN ('signed', 'sent') ORDER BY nonce ASC").all() as unknown as EvmTxRow[];
  }

  // ---------------------------------------------------------------- x402 settlements

  getSettlement(id: string): SettlementRow | undefined {
    return this.db.prepare("SELECT * FROM x402_settlements WHERE id = ?").get(id) as SettlementRow | undefined;
  }

  putSettlement(row: Omit<SettlementRow, "created_at" | "updated_at">): void {
    const now = this.now();
    this.db
      .prepare(
        `INSERT INTO x402_settlements (id, asset, payer, nonce, amount, status, tx_hash, error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, tx_hash = excluded.tx_hash, error = excluded.error, updated_at = excluded.updated_at`,
      )
      .run(row.id, row.asset, row.payer, row.nonce, row.amount, row.status, row.tx_hash, row.error, now, now);
  }

  // ---------------------------------------------------------------- btc attribution cache

  isBtcTxSeen(txid: string): boolean {
    return this.db.prepare("SELECT 1 FROM btc_seen WHERE txid = ?").get(txid) !== undefined;
  }

  markBtcTxSeen(txid: string): void {
    this.db.prepare("INSERT OR IGNORE INTO btc_seen (txid, created_at) VALUES (?, ?)").run(txid, this.now());
  }
}

function toSql(v: unknown): SQLInputValue {
  if (v === undefined || v === null) return null;
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number" || typeof v === "string") return v;
  if (v instanceof Uint8Array) return v;
  return JSON.stringify(v);
}

function stripTimes<T extends { created_at: number; updated_at: number }>(row: T): Omit<T, "created_at" | "updated_at"> {
  const { created_at: _c, updated_at: _u, ...rest } = row;
  return rest;
}

function clean(patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) out[k] = v;
  return out;
}

function diff(cur: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (cur[k] !== v) out[k] = v;
  }
  return out;
}

