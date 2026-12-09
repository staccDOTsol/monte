import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { DstackClient } from "@phala/dstack-sdk";
import { toViemAccountSecure } from "@phala/dstack-sdk/viem";
import { privateKeyToAccount, type LocalAccount } from "viem/accounts";
import type { AttestationProvider } from "../core/attestation.js";
import type { Logger } from "../core/log.js";

/**
 * Key derivation inside the TEE. This is the only module that talks to the dstack guest agent for
 * keys; the bridge core receives derived material through its context.
 *
 *  1. /var/run/dstack.sock present  -> real TDX CVM (Phala Cloud / dstack)
 *  2. DSTACK_SIMULATOR_ENDPOINT set -> dstack simulator (local development)
 *  3. DEV_SEED set                  -> INSECURE DEV MODE: HMAC-SHA256(DEV_SEED, path), no attestation
 */
export interface KeyProvider {
  readonly mode: "tee" | "simulator" | "dev";
  /** 32 bytes of key material for `path`. */
  key(path: string): Promise<Uint8Array>;
  evmAccount(path: string): Promise<LocalAccount>;
  attestation: AttestationProvider;
}

export const STANDALONE_KEY_PATHS = {
  evm: "rgb402/evm",
  rlnPassword: "rgb402/rln-password",
  backup: "rgb402/backup",
} as const;

/** Key paths for a covenant mounted by the host: rgb402/covenant/<covenantHash>/<purpose>. */
export function covenantKeyPath(covenantHash: string, purpose: "evm" | "rln-password" | "backup"): string {
  if (!/^(0x)?[0-9a-f]{64}$/i.test(covenantHash)) throw new Error("covenantHash must be 32 bytes hex");
  return `rgb402/covenant/${covenantHash.replace(/^0x/i, "").toLowerCase()}/${purpose}`;
}

class DstackKeyProvider implements KeyProvider {
  readonly attestation: AttestationProvider;
  constructor(
    readonly mode: "tee" | "simulator",
    private readonly client: DstackClient,
  ) {
    this.attestation = {
      mode,
      getQuote: async (reportData) => {
        const q = await client.getQuote(Buffer.from(reportData));
        return { quote: q.quote, event_log: q.event_log };
      },
      info: async () => (await client.info()) as unknown as Record<string, unknown>,
    };
  }
  async key(path: string): Promise<Uint8Array> {
    const k = await this.client.getKey(path);
    if (k.key.length < 32) throw new Error(`dstack returned a ${k.key.length}-byte key for ${path}`);
    return k.key.slice(0, 32);
  }
  async evmAccount(path: string): Promise<LocalAccount> {
    return toViemAccountSecure(await this.client.getKey(path));
  }
}

class DevSeedKeyProvider implements KeyProvider {
  readonly mode = "dev" as const;
  readonly attestation: AttestationProvider = { mode: "dev", getQuote: async () => null, info: async () => null };
  constructor(private readonly seed: string) {}
  async key(path: string): Promise<Uint8Array> {
    return createHmac("sha256", this.seed).update(`rgb402-dev:${path}`).digest();
  }
  async evmAccount(path: string): Promise<LocalAccount> {
    return privateKeyToAccount(`0x${Buffer.from(await this.key(path)).toString("hex")}`);
  }
}

export async function createKeyProvider(opts: { socketPath: string; simulatorEndpoint?: string; devSeed?: string; log: Logger }): Promise<KeyProvider> {
  if (existsSync(opts.socketPath)) {
    const client = new DstackClient(opts.socketPath);
    opts.log.info("key source: dstack guest agent (TDX)", { socket: opts.socketPath });
    return new DstackKeyProvider("tee", client);
  }
  if (opts.simulatorEndpoint) {
    const client = new DstackClient(opts.simulatorEndpoint);
    opts.log.warn("key source: dstack SIMULATOR (no real TEE guarantees)", { endpoint: opts.simulatorEndpoint });
    return new DstackKeyProvider("simulator", client);
  }
  if (opts.devSeed) {
    if (opts.devSeed.length < 16) throw new Error("DEV_SEED must be at least 16 characters");
    for (let i = 0; i < 3; i++) opts.log.error("INSECURE DEV MODE: keys derived from DEV_SEED, no TEE, no attestation. Never use with real funds.");
    return new DevSeedKeyProvider(opts.devSeed);
  }
  throw new Error(`no key source: ${opts.socketPath} not found, DSTACK_SIMULATOR_ENDPOINT and DEV_SEED unset`);
}

