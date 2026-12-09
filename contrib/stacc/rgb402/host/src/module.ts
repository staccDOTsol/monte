import type { Hono } from "hono";
import type { GatedBase } from "./base.js";
import type { ModuleInfra } from "./infra.js";
import type { GatedRln } from "./rln.js";
import type { Ruleset } from "./ruleset.js";
import type { LeasePhase } from "./policy.js";

export type { GatedBase } from "./base.js";
export type { ModuleInfra } from "./infra.js";

// Anything with zod's parse(): zod schemas, or a module's own validator.
export interface ParamsSchema {
  parse(input: unknown): unknown;
}

export interface CovenantAttestation {
  readonly mode: "tee" | "dev";
  // TDX quote over 64 bytes of report data (dstack), or null in dev mode.
  getQuote(reportData: Uint8Array): Promise<{ quote: string; event_log?: string } | null>;
  info(): Promise<Record<string, unknown> | null>;
}

export interface CovenantContext {
  id: string; // covenantHash
  ruleset: Ruleset;
  params: unknown; // validated against the module's paramsSchema
  rln: GatedRln;
  // Present when the host has an EVM chain configured (CHAIN_ID + EVM_RPC_URL).
  base?: GatedBase;
  // Host-level settings (attested). Never read process.env in a module.
  infra: ModuleInfra;
  // Private, persistent per-covenant directory: DATA_DIR/covenants/<id>/module.
  dataDir: string;
  kv: { get<T>(k: string): T | undefined; set(k: string, v: unknown): void };
  // append a state transition to the host's hash chain (feeds attestation)
  commit(event: Record<string, unknown>): { seq: number; root: string };
  // Rental lease phase (x402 lease on the host): active -> grace -> wind-down.
  phase(): LeasePhase;
  log(msg: string): void;
  // 32 bytes at rgb402/covenant/<id>/module/<purpose>. The covenant's EVM key and
  // RLN password live outside this namespace and are never handed out.
  deriveKey(purpose: string): Promise<Uint8Array>;
  // Host-owned RLN maintenance: lock -> /backup -> unlock (the host's unlock
  // settings), returning the archive RLN encrypted with the covenant's password.
  rlnBackup(): Promise<Uint8Array>;
  attestation: CovenantAttestation;
}

// A covenant kind. Its codeHash is baked at build time and folded into every
// covenantHash of that kind, so changing module code also changes identity.
//
// Lifecycle, as driven by host/src/host.ts:
//   init(ctx) -> routes(app, ctx) -> onTick(ctx) every TICK_MS (never overlapping
//   for one covenant) -> onStop(ctx) on shutdown.
//
// Ownership of Base-side freshness (documented decision): the host never writes
// to a module's contracts. A module that anchors state on Base (the bridge:
// factory.renewLease and factory.checkpoint(seq, root)) is the single owner of
// that lease and that seq, signing through ctx.base. The host contributes the
// rental phase (ctx.phase(), enforced by the policy gate) and commits its own
// event chain head in the attestation report_data, not on chain, so nothing
// else ever races a module on the factory's checkpoint sequence.
export interface CovenantModule {
  kind: string;
  codeHash: string;
  paramsSchema: ParamsSchema;
  init(ctx: CovenantContext): Promise<void>;
  routes(app: Hono, ctx: CovenantContext): void; // mounted under /c/:id
  onTick?(ctx: CovenantContext): Promise<void>;
  onStop?(ctx: CovenantContext): Promise<void>;
  // Free, read-only status for GET /covenants/:id (e.g. "awaiting factory").
  status?(ctx: CovenantContext): unknown;
}

