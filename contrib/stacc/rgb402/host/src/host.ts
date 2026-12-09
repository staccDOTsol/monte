import { mkdirSync } from "node:fs";
import { Hono } from "hono";
import { DstackClient } from "@phala/dstack-sdk";
import { privateKeyToAccount } from "viem/accounts";
import type { PublicClient } from "viem";
import { HostGatedBase, publicClientFor } from "./base.js";
import { canonicalize, sha256Hex } from "./canonical.js";
import { attestedInfra, moduleInfra, type HostInfra } from "./infra.js";
import { jsonSafe } from "./json.js";
import { covenantKeys, moduleKey, type KeyProvider } from "./keys.js";
import type { CovenantAttestation, CovenantContext, CovenantModule } from "./module.js";
import { authorize, type Action, type LeasePhase } from "./policy.js";
import { GatedRln, RlnProcess, type ChainEnv } from "./rln.js";
import { covenantHash, parseRuleset, type Ruleset } from "./ruleset.js";
import type { Store } from "./store.js";

export interface HostConfig {
  rlnBin: string;
  dataDir: string;
  chain: ChainEnv;
  apiPortBase: number;
  peerPortBase: number;
  pricePerHourUsd: number;
  codeVersion: string;
  tickMs?: number;
}

interface Running {
  module: CovenantModule;
  proc: RlnProcess;
  ctx: CovenantContext;
  app?: Hono;
  state: "starting" | "running" | "error";
  error?: string;
  ticking: boolean;
  lastTickError?: string;
  nextInitRetry?: number;
}

export class PolicyDenied extends Error {
  override name = "PolicyDenied";
}

export class Host {
  private running = new Map<string, Running>();
  private ticker?: NodeJS.Timeout;
  private publicClient?: PublicClient;
  // Extra fields committed in the attested statement (e.g. the x402 facilitator signer).
  attestedExtras: Record<string, unknown> = {};

  constructor(
    readonly cfg: HostConfig,
    readonly store: Store,
    readonly keys: KeyProvider,
    readonly modules: Map<string, CovenantModule>,
    readonly infra?: HostInfra,
  ) {
    if (infra?.evm) this.publicClient = publicClientFor(infra.evm);
  }

  phase(id: string, nowS = Date.now() / 1000): LeasePhase {
    const c = this.store.getCovenant(id);
    if (!c) throw new Error("unknown covenant");
    if (nowS < c.leaseUntil) return "active";
    if (nowS < c.leaseUntil + c.ruleset.lease.graceSeconds) return "grace";
    return "wind-down";
  }

  hashOf(ruleset: Ruleset): { module: CovenantModule; hash: string } {
    const module = this.modules.get(ruleset.kind);
    if (!module) throw new Error(`unknown covenant kind ${ruleset.kind}`);
    module.paramsSchema.parse(ruleset.params);
    return { module, hash: covenantHash(ruleset, module.codeHash) };
  }

  // Create (or resume) a covenant. Identity, keys and RLN wallet all derive
  // from the ruleset hash, so the same ruleset always maps to the same custody.
  async create(input: unknown, leaseSeconds: number): Promise<string> {
    const ruleset = parseRuleset(input);
    const { hash } = this.hashOf(ruleset);
    const existing = this.store.getCovenant(hash);
    if (existing) {
      await this.boot(hash);
      return hash;
    }
    const k = await covenantKeys(this.keys, hash);
    const { apiPort, peerPort } = this.store.nextPorts(this.cfg.apiPortBase, this.cfg.peerPortBase);
    this.store.putCovenant({
      id: hash, kind: ruleset.kind, ruleset, evmAddress: k.evmAddress, rlnPubkey: null,
      apiPort, peerPort, leaseUntil: Math.floor(Date.now() / 1000) + leaseSeconds, createdAt: Math.floor(Date.now() / 1000),
    });
    this.store.append(hash, { type: "covenant.create", kind: ruleset.kind, leaseSeconds });
    await this.boot(hash);
    return hash;
  }

  extend(id: string, seconds: number): number {
    const c = this.store.getCovenant(id);
    if (!c) throw new Error("unknown covenant");
    const base = Math.max(c.leaseUntil, Math.floor(Date.now() / 1000));
    c.leaseUntil = base + seconds;
    this.store.putCovenant(c);
    this.store.append(id, { type: "lease.extend", seconds, leaseUntil: c.leaseUntil });
    return c.leaseUntil;
  }

  private attestationFor(): CovenantAttestation {
    if (this.keys.mode !== "tee") return { mode: "dev", getQuote: async () => null, info: async () => null };
    const client = new DstackClient(process.env.DSTACK_SIMULATOR_ENDPOINT);
    return {
      mode: "tee",
      getQuote: async (rd) => {
        const q = await client.getQuote(Buffer.from(rd));
        return { quote: q.quote, event_log: q.event_log };
      },
      info: async () => (await client.info()) as unknown as Record<string, unknown>,
    };
  }

  async boot(id: string): Promise<void> {
    if (this.running.has(id)) return;
    const row = this.store.getCovenant(id);
    if (!row) throw new Error("unknown covenant");
    const { module, hash } = this.hashOf(row.ruleset);
    if (hash !== id) throw new Error(`covenant ${id} no longer verifies (code or rules changed, now ${hash})`);
    const k = await covenantKeys(this.keys, id);
    const covDir = `${this.cfg.dataDir}/covenants/${id}`;
    const dataDir = `${covDir}/module`;
    mkdirSync(dataDir, { recursive: true });
    const proc = new RlnProcess(this.cfg.rlnBin, covDir, row.apiPort, row.peerPort, this.cfg.chain);
    proc.start();
    await proc.waitUp();
    const { mnemonic, pubkey } = await proc.initAndUnlock(k.rlnPassword);
    if (mnemonic) this.store.seal(id, "rln-mnemonic", k.backupKey, mnemonic);
    if (row.rlnPubkey !== pubkey) {
      row.rlnPubkey = pubkey;
      this.store.putCovenant(row);
    }
    const gate = (a: Action) => {
      const d = authorize(id, row.ruleset, a, this.store, this.phase(id));
      if (!d.ok) {
        this.store.append(id, { type: "policy.deny", reason: d.reason, action: jsonSafe(a) as Record<string, unknown> });
        throw new PolicyDenied(d.reason);
      }
      this.store.append(id, { type: "policy.allow", rule: d.ruleIndex, action: jsonSafe(a) as Record<string, unknown> });
    };
    const base =
      this.infra?.evm && this.publicClient
        ? new HostGatedBase(privateKeyToAccount(k.evmPrivateKey), this.publicClient, this.infra.evm, gate)
        : undefined;
    const tag = `[${row.kind}:${id.slice(0, 8)}]`;
    const ctx: CovenantContext = {
      id,
      ruleset: row.ruleset,
      params: row.ruleset.params,
      rln: new GatedRln(proc.client, gate),
      base,
      infra: this.infra ? moduleInfra(this.infra) : moduleInfraFallback(this.cfg),
      dataDir,
      kv: { get: (key) => this.store.kvGet(id, key), set: (key, v) => this.store.kvSet(id, key, v) },
      commit: (event) => this.store.append(id, jsonSafe(event) as Record<string, unknown>),
      phase: () => this.phase(id),
      log: (m) => console.log(`${tag} ${m}`),
      deriveKey: (purpose) => moduleKey(this.keys, id, purpose),
      rlnBackup: () => proc.backup(k.rlnPassword),
      attestation: this.attestationFor(),
    };
    const r: Running = { module, proc, ctx, state: "starting", ticking: false };
    this.running.set(id, r);
    await this.initModule(r);
  }

  private async initModule(r: Running): Promise<void> {
    try {
      await r.module.init(r.ctx);
      const app = new Hono();
      r.module.routes(app, r.ctx);
      r.app = app;
      r.state = "running";
      r.error = undefined;
    } catch (e) {
      r.state = "error";
      r.error = (e as Error).message;
      r.nextInitRetry = Date.now() + 30_000;
      r.ctx.log(`init failed (retrying in 30s): ${r.error}`);
    }
  }

  async bootAll(): Promise<void> {
    for (const c of this.store.listCovenants()) {
      try {
        await this.boot(c.id);
      } catch (e) {
        console.error(`[host] covenant ${c.id.slice(0, 8)} failed to boot: ${(e as Error).message}`);
      }
    }
  }

  // One pass over every covenant: modules with onTick run it, never overlapping
  // for the same covenant (a slow tick makes the next interval skip it).
  async tickAll(): Promise<void> {
    const now = Date.now();
    await Promise.all(
      [...this.running.values()].map(async (r) => {
        if (r.ticking) return;
        r.ticking = true;
        try {
          if (r.state === "error" && (r.nextInitRetry ?? 0) <= now) await this.initModule(r);
          if (r.state !== "running" || !r.module.onTick) return;
          await r.module.onTick(r.ctx);
          r.lastTickError = undefined;
        } catch (e) {
          r.lastTickError = (e as Error).message;
          r.ctx.log(`tick failed: ${r.lastTickError}`);
        } finally {
          r.ticking = false;
        }
      }),
    );
  }

  startTicker(ms = this.cfg.tickMs ?? 2_000): void {
    if (this.ticker) return;
    this.ticker = setInterval(() => void this.tickAll(), ms);
  }

  isTicking(id: string): boolean {
    return this.running.get(id)?.ticking ?? false;
  }

  async dispatch(id: string, req: Request): Promise<Response> {
    const r = this.running.get(id);
    if (!r) return Response.json({ error: "covenant not running" }, { status: 404 });
    if (!r.app) return Response.json({ error: `covenant ${r.state}`, detail: r.error ?? null }, { status: 503 });
    const url = new URL(req.url);
    url.pathname = url.pathname.replace(`/c/${id}`, "") || "/";
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
    return r.app.fetch(new Request(url, { method: req.method, headers: req.headers, body }));
  }

  // Where to send operating funds: BTC for UTXOs and on-chain fees, ETH for gas.
  async funding(id: string): Promise<{ btc_address: string | null; evm_address: string } | undefined> {
    const c = this.store.getCovenant(id);
    const r = this.running.get(id);
    if (!c) return undefined;
    const btc = r ? await r.ctx.rln.read<{ address: string }>("address").then((a) => a.address).catch(() => null) : null;
    return { btc_address: btc, evm_address: c.evmAddress };
  }

  describe(id: string) {
    const c = this.store.getCovenant(id);
    if (!c) return undefined;
    const r = this.running.get(id);
    let status: unknown = null;
    try {
      status = r && r.state === "running" && r.module.status ? jsonSafe(r.module.status(r.ctx)) : null;
    } catch (e) {
      status = { error: (e as Error).message };
    }
    return {
      id: c.id, kind: c.kind, ruleset: c.ruleset, code_hash: this.modules.get(c.kind)?.codeHash ?? null,
      evm_address: c.evmAddress, rln_pubkey: c.rlnPubkey, rln_peer: c.rlnPubkey ? `${c.rlnPubkey}@127.0.0.1:${c.peerPort}` : null,
      lease_until: c.leaseUntil, phase: this.phase(id),
      runtime: r ? { state: r.state, error: r.error ?? null, last_tick_error: r.lastTickError ?? null, module: status } : { state: "stopped" },
    };
  }

  // report_data commits to the host code version, the host's infra settings,
  // every live covenant's identity and the state chain head. Anyone can
  // recompute it from /attestation: report_data = sha256(JCS(statement)).
  async attestation() {
    const head = this.store.head();
    const statement = {
      host_code_version: this.cfg.codeVersion,
      key_mode: this.keys.mode,
      infra: this.infra ? attestedInfra(this.infra) : null,
      ...this.attestedExtras,
      covenants: this.store.listCovenants().map((c) => ({
        id: c.id, kind: c.kind, code_hash: this.modules.get(c.kind)?.codeHash ?? null, evm_address: c.evmAddress, rln_pubkey: c.rlnPubkey,
      })),
      state: head,
    };
    const reportData = sha256Hex(canonicalize(statement));
    if (this.keys.mode !== "tee") return { mode: "dev", warning: "DEV_SEED keys, no TEE: report_data is not bound to any hardware quote", statement, report_data: reportData, quote: null };
    const client = new DstackClient(process.env.DSTACK_SIMULATOR_ENDPOINT);
    const [quote, info] = await Promise.all([client.getQuote(Buffer.from(reportData, "hex")), client.info()]);
    return {
      mode: "tee", statement, report_data: reportData, quote: quote.quote, event_log: quote.event_log,
      app_id: info.app_id, compose_hash: info.compose_hash, instance_id: info.instance_id,
    };
  }

  // Graceful stop: no new ticks, wait for running ones, let modules release
  // what they hold (the bridge releases its factory lease), then stop RLN.
  async stopAll(timeoutMs = 20_000): Promise<void> {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = undefined;
    const end = Date.now() + timeoutMs;
    while ([...this.running.values()].some((r) => r.ticking) && Date.now() < end) await new Promise((res) => setTimeout(res, 100));
    await Promise.all(
      [...this.running.values()].map(async (r) => {
        if (r.state === "running" && r.module.onStop) {
          await Promise.race([r.module.onStop(r.ctx), new Promise((res) => setTimeout(res, Math.max(0, end - Date.now())))]).catch((e) =>
            r.ctx.log(`stop failed: ${(e as Error).message}`),
          );
        }
      }),
    );
    for (const r of this.running.values()) r.proc.stop();
  }
}

function moduleInfraFallback(cfg: HostConfig) {
  return Object.freeze({
    codeVersion: cfg.codeVersion,
    publicUrl: "http://127.0.0.1:4020",
    bitcoin: { network: cfg.chain.network, syncMode: cfg.chain.syncMode, indexerUrl: cfg.chain.indexerUrl, proxyEndpoint: cfg.chain.proxyEndpoint },
    x402: { facilitatorUrl: "https://x402.org/facilitator" },
  });
}

