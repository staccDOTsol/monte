import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HTTPFacilitatorClient } from "@x402/core/server";
import type { Hono } from "hono";
import type { Address, Hex, PublicClient, TransactionSerializableEIP1559 } from "viem";
import { big } from "./core/amount.js";
import { createApp } from "./core/api/app.js";
import type { AttestationProvider } from "./core/attestation.js";
import { LocalDirBackupStore } from "./core/backup/store.js";
import { Bridge } from "./core/bridge.js";
import { EsploraRawTxSource } from "./core/btc/esplora.js";
import { ConfigError, parseBridgeInfra, parseBridgeRules, type BridgeRules } from "./core/config.js";
import { Store } from "./core/db/store.js";
import type { EvmPort } from "./core/evm/port.js";
import { createLogger, errMsg, type Logger } from "./core/log.js";
import { RlnError, RlnTransportError } from "./core/rln/client.js";
import type { RlnApi } from "./core/rln/types.js";
import { computeCodeHash } from "./module.js";

/**
 * Adapter from the rgb402 host's policy-gated RLN client (/host/src/rln.ts GatedRln: `read(path,
 * body)` for free calls, `act(path, body, actions)` for value-moving calls) to the bridge core's
 * RlnApi. Every value-moving call is described to the host's policy gate as Actions
 * (kind, asset, amount, destination) so the covenant ruleset can approve or deny it.
 *
 * Lifecycle calls (init, unlock, lock, backup) are host-managed and refused here: when mounted by
 * the host, the bridge must not run its own RLN lifecycle or backup cycle.
 */

export interface HostAction {
  kind: string;
  asset?: string;
  amount?: bigint;
  destination?: string;
  fn?: string;
}

export interface HostGatedRln {
  read<T = unknown>(path: string, body?: unknown): Promise<T>;
  act<T = unknown>(path: string, body: unknown, actions: HostAction[]): Promise<T>;
  /** Set by the host when its RLN client serializes bigints losslessly (host/src/json.ts). */
  readonly lossless?: boolean;
  /** Same gate with every response integer decoded as bigint (the bridge's convention). */
  withInts?(ints: "safe" | "bigint"): HostGatedRln;
}

/** A plain-JSON host client: bigints must become safe numbers on the way in. */
function toPlain(value: unknown): unknown {
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`value ${value} exceeds the host RLN client's JSON number range`);
    return Number(value);
  }
  if (Array.isArray(value)) return value.map(toPlain);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toPlain(v)]));
  return value;
}

const hostManaged = (name: string) => async (): Promise<never> => {
  throw new Error(`RLN ${name} is managed by the host, not by the bridge covenant`);
};

/**
 * Host errors -> the bridge's error types, so the bridge's recovery logic (isRlnError checks,
 * "outcome unknown" handling for transport failures) works unchanged in hosted mode:
 *  - host RlnError(path, status, { error, name }) -> RlnError(status, name, error)
 *  - policy denials -> RlnError(403, "PolicyDenied" | "PolicyWindowLimit")
 *  - fetch failures / timeouts -> RlnTransportError (the call may or may not have reached RLN)
 */
export function mapHostError(path: string, e: unknown): Error {
  if (e instanceof RlnError || e instanceof RlnTransportError) return e;
  const err = e as { name?: string; message?: string; status?: unknown; body?: { error?: unknown; name?: unknown }; constructor?: { name?: string } };
  const msg = err?.message ?? String(e);
  if (err?.name === "PolicyDenied" || err?.constructor?.name === "PolicyDenied") {
    return new RlnError(403, /window limit/.test(msg) ? "PolicyWindowLimit" : "PolicyDenied", `policy: ${msg}`, `/${path}`);
  }
  if (typeof err?.status === "number" && err.body && typeof err.body === "object") {
    const name = typeof err.body.name === "string" ? err.body.name : "Unknown";
    const text = typeof err.body.error === "string" ? err.body.error : msg;
    return new RlnError(err.status, name, text, `/${path}`);
  }
  if (/not a free call|not allowed for covenants|requires .* actions|managed by the host/.test(msg)) return new RlnError(403, "HostRefused", msg, `/${path}`);
  if (err?.name === "TypeError" || err?.name === "TimeoutError" || err?.name === "AbortError" || /fetch failed|ECONNREFUSED/.test(msg)) return new RlnTransportError(`/${path}`, e);
  return e instanceof Error ? e : new Error(msg);
}

export function rlnApiFromHostGate(gate: HostGatedRln, opts: { mapErrors?: boolean } = {}): RlnApi {
  const lossless = gate.lossless === true;
  const conv = (body: unknown) => (body === undefined ? undefined : lossless ? body : toPlain(body));
  const wrap = async <T>(path: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      throw opts.mapErrors ? mapHostError(path, e) : e;
    }
  };
  const read = async <T>(path: string, body?: unknown): Promise<T> => wrap(path, () => gate.read<T>(path, conv(body)));
  const act = async <T>(path: string, body: unknown, actions: HostAction[]): Promise<T> => wrap(path, async () => gate.act<T>(path, conv(body), actions));
  return {
    init: hostManaged("init"),
    unlock: hostManaged("unlock"),
    lock: hostManaged("lock"),
    backup: hostManaged("backup"),
    nodeinfo: () => read("nodeinfo"),
    networkinfo: () => read("networkinfo"),
    address: () => read("address"),
    btcbalance: (req) => read("btcbalance", req),
    assetbalance: (req) => read("assetbalance", req),
    listassets: (req) => read("listassets", req),
    assetmetadata: (req) => read("assetmetadata", req),
    createutxos: (req) => read("createutxos", req),
    rgbinvoice: (req) => read("rgbinvoice", req),
    decodergbinvoice: (req) => read("decodergbinvoice", req),
    decodelninvoice: (req) => read("decodelninvoice", req),
    invoicestatus: (req) => read("invoicestatus", req),
    listtransfers: (req) => read("listtransfers", req),
    refreshtransfers: (req) => read("refreshtransfers", req),
    lninvoice: (req) => read("lninvoice", req),
    getpayment: (req) => read("getpayment", req),
    listpayments: () => read("listpayments"),
    listchannels: () => read("listchannels"),
    listtransactions: (req) => read("listtransactions", req),
    listunspents: (req) => read("listunspents", req),
    sendrgb: (req) =>
      act("sendrgb", req, Object.entries(req.recipient_map).flatMap(([asset, recipients]) =>
        recipients.map((r) => ({
          kind: "rln.sendrgb",
          asset,
          amount: r.assignment.type === "Fungible" ? big(r.assignment.value) : undefined,
          destination: r.recipient_id,
        })),
      )),
    sendbtc: (req) => act("sendbtc", req, [{ kind: "rln.sendbtc", asset: "btc", amount: big(req.amount), destination: req.address }]),
    sendpayment: async (req) => {
      const inv = await read<{ amt_msat?: number | bigint | null; asset_id?: string | null; asset_amount?: number | bigint | null }>("decodelninvoice", { invoice: req.invoice });
      const assetId = req.asset_id ?? inv.asset_id ?? undefined;
      const amount = assetId ? big(req.asset_amount ?? inv.asset_amount) : big(req.amt_msat ?? inv.amt_msat) / 1000n;
      return act("sendpayment", req, [{ kind: "rln.sendpayment", asset: assetId ?? "btc", amount, destination: req.invoice }]);
    },
    issueassetifa: (req) => act("issueassetifa", req, [{ kind: "rln.issue", asset: req.ticker, amount: req.amounts.reduce<bigint>((s, a) => s + big(a), 0n) }]),
    inflate: (req) => act("inflate", req, [{ kind: "rln.inflate", asset: req.asset_id, amount: req.inflation_amounts.reduce<bigint>((s, a) => s + big(a), 0n) }]),
  };
}

// ---------------------------------------------------------------------------------------------
// The bridge as a host covenant module (kind "bridge"), against host/src/module.ts.
// ---------------------------------------------------------------------------------------------

/** The parts of the host's CovenantContext the bridge uses (structural, so no host import). */
export interface HostCovenantContext {
  id: string;
  params: unknown;
  rln: HostGatedRln;
  base?: {
    readonly address: Address;
    readonly chainId: number;
    readonly publicClient: unknown;
    signTransaction(tx: TransactionSerializableEIP1559): Promise<Hex>;
  };
  infra: {
    codeVersion: string;
    publicUrl: string;
    bitcoin: { network: string; syncMode: string; indexerUrl: string; proxyEndpoint: string; esploraUrl?: string };
    evm?: { chainId: number; rpcUrl: string; factory?: Address; factoryDeployBlock?: string; usdc?: Address };
    x402: { facilitatorUrl: string };
  };
  dataDir: string;
  kv: { get<T>(k: string): T | undefined; set(k: string, v: unknown): void };
  commit(event: Record<string, unknown>): { seq: number; root: string };
  phase(): "active" | "grace" | "wind-down";
  log(msg: string): void;
  deriveKey(purpose: string): Promise<Uint8Array>;
  rlnBackup(): Promise<Uint8Array>;
  attestation: { mode: "tee" | "dev"; getQuote(rd: Uint8Array): Promise<{ quote: string; event_log?: string } | null>; info(): Promise<Record<string, unknown> | null> };
}

const here = dirname(fileURLToPath(import.meta.url));
const PLACEHOLDER_FACTORY = "0x0000000000000000000000000000000000000001";
const KV_FACTORY = "bridge.factory";

/**
 * Covenant params are the bridge ruleset (core/config.ts BridgeRules) except where things are:
 * chain.factory, the USDC address and the factory deploy block come from the host's attested infra
 * (FACTORY_ADDRESS, USDC_ADDRESS, FACTORY_DEPLOY_BLOCK). The factory cannot be a ruleset param: it
 * is deployed with bridge = this covenant's key, which is a function of the ruleset hash.
 * chain.chainId and chain.usdc may be pinned in the ruleset; the host's values must then match.
 */
export function parseHostedParams(params: unknown): Record<string, unknown> {
  if (!params || typeof params !== "object" || Array.isArray(params)) throw new ConfigError("bridge params must be an object");
  const p = params as Record<string, unknown>;
  const chain = (p.chain ?? {}) as Record<string, unknown>;
  if (typeof chain !== "object" || Array.isArray(chain)) throw new ConfigError("chain must be an object");
  if (chain.factory !== undefined) throw new ConfigError("chain.factory is host infra (FACTORY_ADDRESS), not a ruleset param: the factory is deployed after the covenant, with bridge = its key");
  if (chain.factoryDeployBlock !== undefined) throw new ConfigError("chain.factoryDeployBlock is host infra (FACTORY_DEPLOY_BLOCK)");
  // Validate everything else now (with placeholder chain values), so a bad ruleset is refused before it is paid for.
  parseBridgeRules({ ...p, chain: { ...chain, chainId: chain.chainId ?? 31337, factory: PLACEHOLDER_FACTORY, usdc: chain.usdc ?? PLACEHOLDER_FACTORY } });
  return p;
}

/** Ruleset params + host infra -> BridgeRules. */
export function hostedRules(params: unknown, infra: HostCovenantContext["infra"]): BridgeRules {
  const p = parseHostedParams(params);
  const evm = infra.evm;
  if (!evm) throw new ConfigError("host has no EVM chain configured (CHAIN_ID, EVM_RPC_URL)");
  if (!evm.factory) throw new ConfigError("host has no FACTORY_ADDRESS yet");
  const chain = (p.chain ?? {}) as Record<string, unknown>;
  if (chain.chainId !== undefined && Number(chain.chainId) !== evm.chainId) throw new ConfigError(`ruleset pins chain ${chain.chainId}, host is on ${evm.chainId}`);
  const usdc = (chain.usdc as string | undefined) ?? evm.usdc;
  if (chain.usdc !== undefined && evm.usdc && String(chain.usdc).toLowerCase() !== evm.usdc.toLowerCase()) throw new ConfigError("ruleset pins a different USDC than the host's USDC_ADDRESS");
  return parseBridgeRules({ ...p, chain: { ...chain, chainId: evm.chainId, factory: evm.factory, usdc, factoryDeployBlock: evm.factoryDeployBlock } });
}

/** Code identity of the hosted bridge: core/ plus this adapter and module.ts. */
export function hostedCodeHash(): string {
  const h = createHash("sha256");
  h.update(computeCodeHash(join(here, "core")).slice(2));
  for (const f of ["hosted", "module"]) {
    const p = existsSync(join(here, `${f}.ts`)) ? join(here, `${f}.ts`) : join(here, `${f}.js`);
    h.update("\0");
    h.update(createHash("sha256").update(readFileSync(p)).digest("hex"));
  }
  return h.digest("hex");
}

type Instance = {
  state: "awaiting_factory" | "refused" | "running" | "stopped";
  reason?: string;
  bridge?: Bridge;
  app?: { fetch(req: Request): Response | Promise<Response> };
  store?: Store;
};

function hostLogger(ctx: HostCovenantContext, scope = "bridge"): Logger {
  return createLogger(scope, (process.env.LOG_LEVEL as "debug" | "info" | "warn" | "error" | undefined) ?? "info", (line) => ctx.log(line));
}

/**
 * RLN backups through the host: the bridge's StateSync runs lock -> backup -> unlock -> read file
 * under its exclusive RLN gate. Hosted, lock/unlock are no-ops, backup asks the host for the
 * archive (host-owned lock/backup/unlock with the host's unlock settings) and the "file" is held
 * in memory until StateSync seals and stores it.
 */
function hostedBackupBridge(ctx: HostCovenantContext, rln: RlnApi) {
  const files = new Map<string, Uint8Array>();
  const api: RlnApi = {
    ...rln,
    lock: async () => undefined,
    unlock: async () => undefined,
    backup: async (req) => {
      files.set(basename(req.backup_path), await ctx.rlnBackup());
    },
  };
  return {
    rln: api,
    files: {
      read: async (name: string) => {
        const f = files.get(basename(name));
        if (!f) throw new Error(`no host backup ${name}`);
        return f;
      },
      remove: async (name: string) => {
        files.delete(basename(name));
      },
    },
  };
}

export function bridgeHostModule() {
  const instances = new Map<string, Instance>();
  const codeHash = hostedCodeHash();

  async function start(ctx: HostCovenantContext): Promise<Instance> {
    const log = hostLogger(ctx);
    const evm = ctx.infra.evm;
    if (!ctx.base || !evm) return { state: "awaiting_factory", reason: "host has no EVM chain configured (CHAIN_ID, EVM_RPC_URL)" };
    if (!evm.factory) {
      return { state: "awaiting_factory", reason: `deploy RGB402Factory with BRIDGE_ADDRESS=${ctx.base.address}, then set FACTORY_ADDRESS on the host and restart it` };
    }
    // A covenant binds to the first factory it is configured with; swapping factories under live
    // wrapped tokens would strand their holders, so a different FACTORY_ADDRESS later is refused.
    const bound = ctx.kv.get<string>(KV_FACTORY);
    if (bound && bound.toLowerCase() !== evm.factory.toLowerCase()) {
      return { state: "refused", reason: `covenant is bound to factory ${bound}; host FACTORY_ADDRESS is ${evm.factory}` };
    }
    const rules = hostedRules(ctx.params, ctx.infra);
    const infra = parseBridgeInfra({
      codeVersion: ctx.infra.codeVersion,
      publicUrl: `${ctx.infra.publicUrl}/c/${ctx.id}`,
      rln: {
        // Unlock is host-managed; the bridge never sends these. TransactionSync keeps bitcoind
        // credentials (which modules never receive) out of the bridge entirely.
        unlock: { chainSync: { mode: "TransactionSync", indexerUrl: ctx.infra.bitcoin.indexerUrl }, indexerUrl: ctx.infra.bitcoin.indexerUrl },
        proxyEndpoint: ctx.infra.bitcoin.proxyEndpoint,
        backupDirInRln: "/host-managed",
      },
      esploraUrl: ctx.infra.bitcoin.esploraUrl,
      facilitator: ctx.infra.x402.facilitatorUrl === "self" ? "self" : ctx.infra.x402.facilitatorUrl,
      pollIntervalMs: 2000,
    });
    mkdirSync(ctx.dataDir, { recursive: true });
    const store = new Store(join(ctx.dataDir, "bridge.sqlite"));
    const gated = typeof ctx.rln.withInts === "function" ? ctx.rln.withInts("bigint") : ctx.rln;
    const backup = hostedBackupBridge(ctx, rlnApiFromHostGate(gated, { mapErrors: true }));
    const base = ctx.base;
    const port: EvmPort = {
      chainId: base.chainId,
      account: base.address,
      publicClient: base.publicClient as PublicClient,
      signTransaction: (tx) => base.signTransaction(tx),
    };
    const attestation: AttestationProvider = {
      mode: ctx.attestation.mode,
      getQuote: (rd) => ctx.attestation.getQuote(rd),
      info: () => ctx.attestation.info(),
    };
    const bridge = new Bridge({
      rules,
      infra,
      log,
      store,
      rln: backup.rln,
      rlnBackupFiles: backup.files,
      evm: port,
      backupStore: new LocalDirBackupStore(join(ctx.dataDir, "backups")),
      secrets: { rlnPassword: "host-managed", backupKey: await ctx.deriveKey("backup") },
      attestation,
      rawTxSource: infra.esploraUrl ? new EsploraRawTxSource(infra.esploraUrl) : undefined,
      upstreamFacilitator: infra.facilitator.kind === "url" ? new HTTPFacilitatorClient({ url: infra.facilitator.url }) : undefined,
    });
    try {
      await bridge.init();
    } catch (e) {
      store.close();
      throw e;
    }
    const h = bridge.health();
    if (h.refused) {
      store.close();
      return { state: "refused", reason: `${h.refused.reason}: ${h.refused.detail}` };
    }
    if (!bound) {
      ctx.kv.set(KV_FACTORY, evm.factory);
      ctx.commit({ type: "bridge.factory.bound", factory: evm.factory, chainId: evm.chainId });
    }
    return { state: "running", bridge, store, app: createApp(bridge) };
  }

  return {
    kind: "bridge" as const,
    codeHash,
    paramsSchema: { parse: (p: unknown) => parseHostedParams(p) },

    async init(ctx: HostCovenantContext): Promise<void> {
      const inst = await start(ctx);
      instances.set(ctx.id, inst);
      ctx.log(`bridge ${inst.state}${inst.reason ? `: ${inst.reason}` : ""}`);
    },

    routes(app: Hono, ctx: HostCovenantContext): void {
      app.all("*", async (c) => {
        const inst = instances.get(ctx.id);
        if (!inst?.app) {
          return c.json({ error: `bridge ${inst?.state ?? "starting"}`, reason: inst?.reason ?? null, bridge_address: ctx.base?.address ?? null }, 503);
        }
        return inst.app.fetch(c.req.raw);
      });
    },

    async onTick(ctx: HostCovenantContext): Promise<void> {
      await instances.get(ctx.id)?.bridge?.tick();
    },

    async onStop(ctx: HostCovenantContext): Promise<void> {
      const inst = instances.get(ctx.id);
      if (!inst?.bridge) return;
      await inst.bridge.stop().catch((e) => ctx.log(`bridge stop: ${errMsg(e)}`));
      inst.store?.close();
      inst.state = "stopped";
    },

    status(ctx: HostCovenantContext): unknown {
      const inst = instances.get(ctx.id);
      if (!inst) return { state: "starting" };
      return { state: inst.state, reason: inst.reason ?? null, health: inst.bridge?.health() ?? null };
    },
  };
}

