import { hkdfSync } from "node:crypto";
import { DstackClient } from "@phala/dstack-sdk";
import { privateKeyToAccount } from "viem/accounts";
import { bytesToHex, type Hex } from "viem";

export interface KeyProvider {
  readonly mode: "tee" | "dev";
  derive(path: string): Promise<Uint8Array>;
}

// Inside the CVM: keys come from the dstack KMS, bound to the app identity.
export class DstackKeys implements KeyProvider {
  readonly mode = "tee" as const;
  constructor(private client = new DstackClient(process.env.DSTACK_SIMULATOR_ENDPOINT)) {}
  async derive(path: string): Promise<Uint8Array> {
    const res = await this.client.getKey(path, "rgb402");
    return res.key.slice(0, 32);
  }
}

// Local development only. Anyone with DEV_SEED has every key.
export class DevKeys implements KeyProvider {
  readonly mode = "dev" as const;
  constructor(private seed: string) {
    if (seed.length < 16) throw new Error("DEV_SEED too short");
    console.warn("[rgb402] INSECURE DEV MODE: keys derived from DEV_SEED, not a TEE");
  }
  async derive(path: string): Promise<Uint8Array> {
    return new Uint8Array(hkdfSync("sha256", this.seed, "rgb402", path, 32));
  }
}

export function keyProviderFromEnv(env = process.env): KeyProvider {
  if (env.DSTACK_SIMULATOR_ENDPOINT || env.RGB402_TEE === "1") return new DstackKeys();
  if (env.DEV_SEED) return new DevKeys(env.DEV_SEED);
  throw new Error("no key source: run in dstack, set DSTACK_SIMULATOR_ENDPOINT, or set DEV_SEED");
}

export interface CovenantKeys {
  evmPrivateKey: Hex;
  evmAddress: Hex;
  rlnPassword: string;
  backupKey: Uint8Array;
}

// Keys are a pure function of the covenant hash: rgb402/covenant/<hash>/<purpose>.
export async function covenantKeys(kp: KeyProvider, hash: string): Promise<CovenantKeys> {
  const base = `rgb402/covenant/${hash}`;
  const [evm, rln, backup] = await Promise.all([
    kp.derive(`${base}/evm`),
    kp.derive(`${base}/rln-password`),
    kp.derive(`${base}/backup`),
  ]);
  const evmPrivateKey = bytesToHex(evm);
  return {
    evmPrivateKey,
    evmAddress: privateKeyToAccount(evmPrivateKey).address,
    rlnPassword: Buffer.from(rln).toString("hex"),
    backupKey: backup,
  };
}

// Host-level keys (not tied to a covenant): rgb402/host/<purpose>.
// "facilitator" pays gas to settle x402 payments when the host self-facilitates
// (local chains, and rgb402 wrapped tokens anywhere). Its address is attested.
export async function hostKey(kp: KeyProvider, purpose: "facilitator"): Promise<Hex> {
  return bytesToHex(await kp.derive(`rgb402/host/${purpose}`));
}

// Module-scoped secrets: rgb402/covenant/<hash>/module/<purpose>. Disjoint from
// the evm / rln-password / backup paths above, so a module can never obtain the
// covenant's EVM key or RLN password through ctx.deriveKey.
export async function moduleKey(kp: KeyProvider, hash: string, purpose: string): Promise<Uint8Array> {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(purpose)) throw new Error(`invalid key purpose ${purpose}`);
  return kp.derive(`rgb402/covenant/${hash}/module/${purpose}`);
}

