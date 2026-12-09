import { DatabaseSync } from "node:sqlite";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { canonicalize, sha256Hex } from "./canonical.js";
import type { SpendLedger } from "./policy.js";
import type { Ruleset } from "./ruleset.js";

export interface CovenantRow {
  id: string; // = covenantHash
  kind: string;
  ruleset: Ruleset;
  evmAddress: string;
  rlnPubkey: string | null;
  apiPort: number;
  peerPort: number;
  leaseUntil: number; // unix seconds
  createdAt: number;
}

// All host state in one SQLite file. Every mutation appends to a hash-chained
// log; (seq, root) is what gets checkpointed on Base and put into attestation.
export class Store implements SpendLedger {
  readonly db: DatabaseSync;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS covenants (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, ruleset TEXT NOT NULL, evm_address TEXT NOT NULL,
        rln_pubkey TEXT, api_port INTEGER NOT NULL, peer_port INTEGER NOT NULL,
        lease_until INTEGER NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sealed (covenant_id TEXT NOT NULL, name TEXT NOT NULL, blob BLOB NOT NULL,
        PRIMARY KEY (covenant_id, name));
      CREATE TABLE IF NOT EXISTS spend (covenant_id TEXT NOT NULL, rule INTEGER NOT NULL, at_ms INTEGER NOT NULL, amount TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS spend_idx ON spend (covenant_id, rule, at_ms);
      CREATE TABLE IF NOT EXISTS log (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, covenant_id TEXT, event TEXT NOT NULL, root TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS kv (covenant_id TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (covenant_id, k));
      CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, covenant_id TEXT, kind TEXT NOT NULL, detail TEXT NOT NULL, at INTEGER NOT NULL);
    `);
  }

  // ---- covenants
  putCovenant(c: CovenantRow): void {
    this.db
      .prepare(`INSERT INTO covenants VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET rln_pubkey=excluded.rln_pubkey, lease_until=excluded.lease_until`)
      .run(c.id, c.kind, JSON.stringify(c.ruleset), c.evmAddress, c.rlnPubkey, c.apiPort, c.peerPort, c.leaseUntil, c.createdAt);
  }
  getCovenant(id: string): CovenantRow | undefined {
    const r = this.db.prepare("SELECT * FROM covenants WHERE id = ?").get(id) as any;
    return r && this.row(r);
  }
  listCovenants(): CovenantRow[] {
    return (this.db.prepare("SELECT * FROM covenants ORDER BY created_at").all() as any[]).map((r) => this.row(r));
  }
  nextPorts(apiBase: number, peerBase: number): { apiPort: number; peerPort: number } {
    const r = this.db.prepare("SELECT MAX(api_port) a, MAX(peer_port) p FROM covenants").get() as any;
    return { apiPort: (r?.a ?? apiBase - 1) + 1, peerPort: (r?.p ?? peerBase - 1) + 1 };
  }
  private row(r: any): CovenantRow {
    return {
      id: r.id, kind: r.kind, ruleset: JSON.parse(r.ruleset), evmAddress: r.evm_address, rlnPubkey: r.rln_pubkey,
      apiPort: r.api_port, peerPort: r.peer_port, leaseUntil: r.lease_until, createdAt: r.created_at,
    };
  }

  // ---- sealed secrets (AES-256-GCM under a TEE-derived key)
  seal(covenantId: string, name: string, key: Uint8Array, plaintext: string): void {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", key, iv);
    const ct = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
    const blob = Buffer.concat([iv, c.getAuthTag(), ct]);
    this.db.prepare("INSERT OR REPLACE INTO sealed VALUES (?,?,?)").run(covenantId, name, blob);
  }
  unseal(covenantId: string, name: string, key: Uint8Array): string | undefined {
    const r = this.db.prepare("SELECT blob FROM sealed WHERE covenant_id = ? AND name = ?").get(covenantId, name) as any;
    if (!r) return undefined;
    const b = Buffer.from(r.blob);
    const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  }

  // ---- spend ledger for the policy gate
  spentSince(covenantId: string, rule: number, sinceMs: number): bigint {
    const rows = this.db
      .prepare("SELECT amount FROM spend WHERE covenant_id = ? AND rule = ? AND at_ms >= ?")
      .all(covenantId, rule, sinceMs) as { amount: string }[];
    return rows.reduce((s, r) => s + BigInt(r.amount), 0n);
  }
  record(covenantId: string, rule: number, atMs: number, amount: bigint): void {
    this.db.prepare("INSERT INTO spend VALUES (?,?,?,?)").run(covenantId, rule, atMs, amount.toString());
  }

  // ---- module key/value
  kvGet<T>(covenantId: string, k: string): T | undefined {
    const r = this.db.prepare("SELECT v FROM kv WHERE covenant_id = ? AND k = ?").get(covenantId, k) as any;
    return r ? (JSON.parse(r.v) as T) : undefined;
  }
  kvSet(covenantId: string, k: string, v: unknown): void {
    this.db.prepare("INSERT OR REPLACE INTO kv VALUES (?,?,?)").run(covenantId, k, JSON.stringify(v));
  }

  // ---- payments (x402 receipts, replay protection)
  recordPayment(id: string, covenantId: string | null, kind: string, detail: unknown): boolean {
    const r = this.db
      .prepare("INSERT OR IGNORE INTO payments VALUES (?,?,?,?,?)")
      .run(id, covenantId, kind, JSON.stringify(detail), Math.floor(Date.now() / 1000));
    return r.changes === 1;
  }

  // ---- hash-chained event log
  head(): { seq: number; root: string } {
    const r = this.db.prepare("SELECT seq, root FROM log ORDER BY seq DESC LIMIT 1").get() as any;
    return r ? { seq: r.seq, root: r.root } : { seq: 0, root: "0".repeat(64) };
  }
  append(covenantId: string | null, event: Record<string, unknown>): { seq: number; root: string } {
    const prev = this.head();
    const seq = prev.seq + 1;
    const body = canonicalize({ seq, covenantId, event });
    const root = sha256Hex(prev.root + body);
    this.db.prepare("INSERT INTO log VALUES (?,?,?,?,?)").run(seq, Math.floor(Date.now() / 1000), covenantId, body, root);
    return { seq, root };
  }
}

