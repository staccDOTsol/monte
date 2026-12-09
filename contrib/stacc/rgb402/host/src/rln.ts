import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { parseJsonLossless, stringifyJsonLossless, type IntMode } from "./json.js";
import type { Action } from "./policy.js";

export interface ChainEnv {
  network: "regtest" | "signet" | "testnet" | "testnet4";
  // BlockSync follows a bitcoind; TransactionSync needs only the indexer.
  syncMode: "BlockSync" | "TransactionSync";
  bitcoindHost: string;
  bitcoindPort: number;
  bitcoindUser: string;
  bitcoindPass: string;
  indexerUrl: string;
  proxyEndpoint: string;
}

export class RlnError extends Error {
  constructor(readonly path: string, readonly status: number, readonly body: unknown) {
    super(`RLN ${path} ${status}: ${stringifyJsonLossless(body)}`);
  }
  // RLN errors are { error, code, name }; name is the APIError variant ("NoAvailableUtxos", ...).
  get rlnName(): string {
    const b = this.body as { name?: unknown } | undefined;
    return typeof b?.name === "string" ? b.name : "Unknown";
  }
}

// Raw loopback client. Never handed to modules directly: modules get a
// GatedRln, which runs every side-effecting call through the policy gate.
// JSON is lossless both ways (see json.ts): u64 amounts never pass through a double.
export class RlnClient {
  constructor(readonly baseUrl: string, readonly ints: IntMode = "safe") {}
  withInts(ints: IntMode): RlnClient {
    return ints === this.ints ? this : new RlnClient(this.baseUrl, ints);
  }
  private async call<T>(method: "GET" | "POST", path: string, body?: unknown, timeoutMs = 300_000): Promise<T> {
    const res = await fetch(`${this.baseUrl}/${path}`, {
      method,
      headers: method === "POST" ? { "content-type": "application/json" } : {},
      body: method === "POST" ? stringifyJsonLossless(body ?? {}) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json: unknown = {};
    if (text.length > 0) {
      try {
        json = parseJsonLossless(text, this.ints);
      } catch {
        json = { error: text.slice(0, 500) };
      }
    }
    if (!res.ok || (json && typeof json === "object" && "error" in json)) throw new RlnError(path, res.status, json);
    return json as T;
  }
  post<T = any>(path: string, body: unknown = {}, timeoutMs?: number): Promise<T> {
    return this.call<T>("POST", path, body, timeoutMs);
  }
  get<T = any>(path: string): Promise<T> {
    return this.call<T>("GET", path);
  }
}

// Read-only and receive-side calls a module may make freely.
const FREE = new Set([
  "nodeinfo", "networkinfo", "listchannels", "listpeers", "listpayments", "listswaps",
  "address", "btcbalance", "assetbalance", "listassets", "assetmetadata", "listtransfers",
  "listtransactions", "listunspents", "refreshtransfers", "rgbinvoice", "lninvoice",
  "invoicestatus", "getpayment", "getswap", "decodelninvoice", "decodergbinvoice",
  "decodeswapstring", "getassetmedia", "getchannelid", "createutxos", "connectpeer", "sync",
  "estimatefee",
]);
const GET_PATHS = new Set(["nodeinfo", "networkinfo", "listchannels", "listpeers", "listpayments", "listswaps"]);

// Calls that move value or change custody; each needs an Action the gate approves.
const GATED: Record<string, Action["kind"]> = {
  sendrgb: "rln.sendrgb",
  sendbtc: "rln.sendbtc",
  sendpayment: "rln.sendpayment",
  keysend: "rln.keysend",
  openchannel: "rln.openchannel",
  closechannel: "rln.closechannel",
  issueassetnia: "rln.issue",
  issueassetcfa: "rln.issue",
  issueassetuda: "rln.issue",
  issueassetifa: "rln.issue",
  inflate: "rln.inflate",
  makerinit: "rln.swap.maker",
  makerexecute: "rln.swap.maker",
  taker: "rln.swap.taker",
};

export type Authorizer = (action: Action) => void; // throws when denied

export class GatedRln {
  // Tells adapters (bridge/src/hosted.ts) that bigints may be passed through as-is.
  readonly lossless = true;
  constructor(private raw: RlnClient, private authorize: Authorizer) {}
  // Same gate, different integer decoding ("bigint": every integer literal is a bigint).
  withInts(ints: IntMode): GatedRln {
    return new GatedRln(this.raw.withInts(ints), this.authorize);
  }
  read<T = any>(path: string, body?: unknown): Promise<T> {
    if (!FREE.has(path)) return Promise.reject(new Error(`RLN call ${path} is not a free call`));
    return GET_PATHS.has(path) ? this.raw.get<T>(path) : this.raw.post<T>(path, body);
  }
  // `actions` describes every value movement the call causes; all must pass.
  act<T = any>(path: string, body: unknown, actions: Action[]): Promise<T> {
    const kind = GATED[path];
    if (!kind) return Promise.reject(new Error(`RLN call ${path} is not allowed for covenants`));
    if (actions.length === 0 || actions.some((a) => a.kind !== kind)) return Promise.reject(new Error(`RLN ${path} requires ${kind} actions`));
    try {
      for (const a of actions) this.authorize(a);
    } catch (e) {
      return Promise.reject(e);
    }
    return this.raw.post<T>(path, body);
  }
}

// One RLN daemon per covenant, loopback only.
export class RlnProcess {
  private child?: ChildProcess;
  readonly client: RlnClient;
  private unlockBody: unknown;
  constructor(
    private bin: string,
    private dataDir: string,
    readonly apiPort: number,
    readonly peerPort: number,
    private chain: ChainEnv,
  ) {
    this.client = new RlnClient(`http://127.0.0.1:${apiPort}`);
  }

  start(): void {
    mkdirSync(this.dataDir, { recursive: true });
    const log = openSync(join(this.dataDir, "rln.stdout.log"), "a");
    this.child = spawn(
      this.bin,
      [join(this.dataDir, "node"), "--daemon-listening-port", String(this.apiPort), "--ldk-peer-listening-port", String(this.peerPort), "--network", this.chain.network, "--disable-authentication"],
      { stdio: ["ignore", log, log] },
    );
    closeSync(log);
  }

  async waitUp(timeoutMs = 30_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      try {
        await fetch(`${this.client.baseUrl}/nodeinfo`);
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    throw new Error(`RLN on ${this.apiPort} did not come up`);
  }

  private unlockRequest(password: string) {
    return {
      password,
      ldk_chain_sync:
        this.chain.syncMode === "TransactionSync"
          ? { mode: "TransactionSync", config: { indexer_url: this.chain.indexerUrl } }
          : {
              mode: "BlockSync",
              config: {
                bitcoind_rpc_username: this.chain.bitcoindUser,
                bitcoind_rpc_password: this.chain.bitcoindPass,
                bitcoind_rpc_host: this.chain.bitcoindHost,
                bitcoind_rpc_port: this.chain.bitcoindPort,
              },
            },
      indexer_url: this.chain.indexerUrl,
      announce_addresses: [],
      announce_alias: null,
    };
  }

  // init is idempotent from our side: an already-initialized node is fine.
  async initAndUnlock(password: string): Promise<{ mnemonic?: string; pubkey: string }> {
    let mnemonic: string | undefined;
    try {
      mnemonic = (await this.client.post<{ mnemonic: string }>("init", { password })).mnemonic;
    } catch (e) {
      if (!(e instanceof RlnError) || !JSON.stringify(e.body).includes("AlreadyInitialized")) throw e;
    }
    this.unlockBody = this.unlockRequest(password);
    await this.unlock();
    const info = await this.client.get<{ pubkey: string }>("nodeinfo");
    return { mnemonic, pubkey: info.pubkey };
  }

  private async unlock(): Promise<void> {
    try {
      await this.client.post("unlock", this.unlockBody, 600_000);
    } catch (e) {
      if (!(e instanceof RlnError) || !JSON.stringify(e.body).includes("AlreadyUnlocked")) throw e;
    }
  }

  // Host-owned maintenance: RLN only writes /backup while locked, so this is
  // lock -> backup -> unlock with the host's own unlock settings (a module can
  // never change the indexer or sync mode). Returns the archive bytes, which RLN
  // encrypts with the covenant's RLN password; the plaintext file is removed.
  async backup(password: string): Promise<Uint8Array> {
    if (!this.unlockBody) throw new Error("RLN not unlocked by the host yet");
    const dir = join(this.dataDir, "backup-tmp");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `rln-${Date.now()}.backup`);
    try {
      await this.client.post("lock", {}, 300_000);
    } catch (e) {
      if (!(e instanceof RlnError) || !JSON.stringify(e.body).includes("LockedNode")) throw e;
    }
    try {
      await this.client.post("backup", { backup_path: path, password }, 600_000);
    } finally {
      await this.unlock();
    }
    try {
      return readFileSync(path);
    } finally {
      rmSync(path, { force: true });
    }
  }

  stop(): void {
    this.child?.kill("SIGTERM");
  }
}

