import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { FacilitatorClient } from "@x402/core/server";
import type { Hono } from "hono";
import { createApp } from "./core/api/app.js";
import type { AttestationProvider } from "./core/attestation.js";
import type { RlnBackupFiles } from "./core/backup/coordinator.js";
import type { BackupStore } from "./core/backup/store.js";
import { Bridge } from "./core/bridge.js";
import type { RawTxSource } from "./core/btc/esplora.js";
import { bridgeParamsSchema, parseBridgeInfra, parseBridgeRules } from "./core/config.js";
import { Store } from "./core/db/store.js";
import type { EvmPort } from "./core/evm/port.js";
import type { Logger } from "./core/log.js";
import type { RlnApi } from "./core/rln/types.js";

/**
 * The bridge packaged as covenant kind "bridge" for the rgb402 host (/host, CovenantModule:
 * kind, codeHash, paramsSchema, init(ctx), routes(app, ctx), onTick(ctx), onStop(ctx)).
 *
 * Two entry points:
 *  - bridgeCovenantModule (below) takes a BridgeCovenantContext: everything the bridge core needs,
 *    already wired (used by tests and by any embedder that builds its own context).
 *  - bridgeHostModule() in src/hosted.ts is what the host mounts. It maps the host's
 *    CovenantContext onto this one:
 *      covenantHash <- ctx.id; params <- ctx.params (factory, USDC, deploy block from ctx.infra)
 *      rln          <- rlnApiFromHostGate(ctx.rln): lossless JSON, every value-moving call a policy
 *                      Action, host errors mapped to RlnError / RlnTransportError
 *      evm          <- ctx.base: signTransaction is decoded and policy-gated by the host; the signed
 *                      bytes are persisted before broadcast by EvmTxSender (exactly once)
 *      backups      <- ctx.rlnBackup(): the host locks, backs up and unlocks RLN with its own settings
 *      storageDir   <- ctx.dataDir; keys <- ctx.deriveKey (module namespace; the EVM key never leaves the host)
 *    Freshness on Base: the bridge is the single owner of the factory lease (renewLease) and the
 *    checkpoint sequence (checkpoint(seq, root)); the host never writes to the factory.
 */
export interface BridgeCovenantContext {
  covenantHash: string;
  /** Ruleset params (hashed into covenantHash); validated against paramsSchema. */
  params: unknown;
  /** Where things are (RLN unlock settings, proxy endpoint, facilitator URL, ...). */
  infra: unknown;
  log: Logger;
  /** 32 bytes derived by the host at rgb402/covenant/<covenantHash>/<purpose>. */
  deriveKey(purpose: "rln-password" | "backup"): Promise<Uint8Array>;
  /** Base wallet whose key the host derived at rgb402/covenant/<covenantHash>/evm. */
  evm: EvmPort;
  rln: RlnApi;
  rlnBackupFiles: RlnBackupFiles;
  /** Persistent per-covenant directory (encrypted volume). */
  storageDir: string;
  backupStore: BackupStore;
  attestation: AttestationProvider;
  upstreamFacilitator?: FacilitatorClient;
  rawTxSource?: RawTxSource;
}

const here = dirname(fileURLToPath(import.meta.url));

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p));
    else if (/\.(js|mjs|ts)$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out.sort();
}

/**
 * sha256 over the bridge core code (every file under core/, path-ordered):
 * H( for each file: relpath 0x00 sha256(file) 0x0a ). Computed from what is actually loaded
 * (dist/core in production, src/core under tsx).
 */
export function computeCodeHash(coreDir = join(here, "core")): string {
  const h = createHash("sha256");
  for (const f of listFiles(coreDir)) {
    h.update(relative(coreDir, f).split("\\").join("/"));
    h.update("\0");
    h.update(createHash("sha256").update(readFileSync(f)).digest("hex"));
    h.update("\n");
  }
  return `0x${h.digest("hex")}`;
}

const bridges = new WeakMap<BridgeCovenantContext, Bridge>();

export const bridgeCovenantModule = {
  kind: "bridge" as const,
  get codeHash(): string {
    return computeCodeHash();
  },
  paramsSchema: bridgeParamsSchema,

  async init(ctx: BridgeCovenantContext): Promise<void> {
    const rules = parseBridgeRules(ctx.params);
    const infra = parseBridgeInfra(ctx.infra);
    const [pw, backupKey] = await Promise.all([ctx.deriveKey("rln-password"), ctx.deriveKey("backup")]);
    const bridge = new Bridge({
      rules,
      infra,
      log: ctx.log,
      store: new Store(join(ctx.storageDir, "bridge.sqlite")),
      rln: ctx.rln,
      rlnBackupFiles: ctx.rlnBackupFiles,
      evm: ctx.evm,
      backupStore: ctx.backupStore,
      secrets: { rlnPassword: Buffer.from(pw).toString("hex"), backupKey },
      attestation: ctx.attestation,
      rawTxSource: ctx.rawTxSource,
      upstreamFacilitator: ctx.upstreamFacilitator,
    });
    await bridge.init();
    bridges.set(ctx, bridge);
  },

  routes(app: Hono, ctx: BridgeCovenantContext): void {
    const bridge = bridges.get(ctx);
    if (!bridge) throw new Error("bridge covenant not initialized");
    app.route("/", createApp(bridge) as unknown as Hono);
  },

  async onTick(ctx: BridgeCovenantContext): Promise<void> {
    await bridges.get(ctx)?.tick();
  },
};

export default bridgeCovenantModule;

