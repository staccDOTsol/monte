import { describe, expect, it } from "vitest";
import { ConfigError } from "../src/core/config.js";
import { RlnError, RlnTransportError, isRlnError } from "../src/core/rln/client.js";
import { bridgeHostModule, hostedCodeHash, hostedRules, mapHostError, parseHostedParams, rlnApiFromHostGate, type HostCovenantContext } from "../src/hosted.js";

const FACTORY = "0x00000000000000000000000000000000000000fA";
const USDC = "0x00000000000000000000000000000000000000Ec";

function infra(over: Partial<HostCovenantContext["infra"]> = {}): HostCovenantContext["infra"] {
  return {
    codeVersion: "test",
    publicUrl: "http://127.0.0.1:4020",
    bitcoin: { network: "regtest", syncMode: "BlockSync", indexerUrl: "127.0.0.1:50001", proxyEndpoint: "rpc://127.0.0.1:3000/json-rpc" },
    evm: { chainId: 31337, rpcUrl: "http://127.0.0.1:8545", factory: FACTORY as `0x${string}`, usdc: USDC as `0x${string}`, factoryDeployBlock: "7" },
    x402: { facilitatorUrl: "self" },
    ...over,
  };
}

describe("hosted params: the factory is host infra, everything else is the hashed ruleset", () => {
  it("refuses a factory in the ruleset (it is deployed after the covenant, with bridge = its key)", () => {
    expect(() => parseHostedParams({ chain: { factory: FACTORY } })).toThrow(/host infra/);
    expect(() => parseHostedParams({ chain: { factoryDeployBlock: "1" } })).toThrow(ConfigError);
    expect(() => parseHostedParams({ lightning: { htlcMinMsat: "1000" } })).toThrow(/HTLC/);
    expect(parseHostedParams({ chain: { confirmations: 0 } })).toEqual({ chain: { confirmations: 0 } });
  });

  it("merges host infra into the rules and enforces ruleset pins", () => {
    const r = hostedRules({ chain: { confirmations: 0 }, pricing: { outFeeBps: "25" } }, infra());
    expect(r.chain).toMatchObject({ chainId: 31337, confirmations: 0, factoryDeployBlock: 7n });
    expect(r.chain.factory.toLowerCase()).toBe(FACTORY.toLowerCase());
    expect(r.chain.usdc.toLowerCase()).toBe(USDC.toLowerCase());
    expect(r.pricing.outFeeBps).toBe(25n);
    expect(() => hostedRules({ chain: { chainId: 84532 } }, infra())).toThrow(/pins chain/);
    expect(() => hostedRules({}, infra({ evm: { chainId: 31337, rpcUrl: "x" } }))).toThrow(/FACTORY_ADDRESS/);
  });

  it("has a code hash covering core plus the adapter, in the host's format", () => {
    expect(hostedCodeHash()).toMatch(/^[0-9a-f]{64}$/);
    expect(bridgeHostModule().codeHash).toBe(hostedCodeHash());
  });
});

describe("hosted RLN: lossless JSON and error mapping", () => {
  it("passes bigints through untouched when the host gate is lossless", async () => {
    const seen: unknown[] = [];
    const gate = {
      lossless: true,
      read: async () => ({}) as never,
      act: async (_p: string, body: unknown) => {
        seen.push(body);
        return { txid: "t" } as never;
      },
    };
    const rln = rlnApiFromHostGate(gate);
    await rln.sendbtc({ amount: 2n ** 60n, address: "bcrt1q", fee_rate: 1, skip_sync: false });
    expect((seen[0] as { amount: bigint }).amount).toBe(2n ** 60n);
  });

  it("maps host errors to the bridge's error types so recovery logic applies", async () => {
    class PolicyDenied extends Error {
      override name = "PolicyDenied";
    }
    const hostRlnError = Object.assign(new Error("RLN rgbinvoice 403"), { status: 403, body: { error: "no utxos", name: "NoAvailableUtxos" } });
    expect(isRlnError(mapHostError("rgbinvoice", hostRlnError), "NoAvailableUtxos")).toBe(true);
    expect(isRlnError(mapHostError("sendrgb", new PolicyDenied("rule 0 rejects: window limit")), "PolicyWindowLimit")).toBe(true);
    expect(isRlnError(mapHostError("sendrgb", new PolicyDenied("no rule allows this action")), "PolicyDenied")).toBe(true);
    expect(mapHostError("sendrgb", new TypeError("fetch failed"))).toBeInstanceOf(RlnTransportError);

    const gate = {
      lossless: true,
      read: async () => {
        throw hostRlnError;
      },
      act: async () => {
        throw new PolicyDenied("no rule allows this action");
      },
    };
    const rln = rlnApiFromHostGate(gate, { mapErrors: true });
    await expect(rln.rgbinvoice({ min_confirmations: 1, expiration_timestamp: 1, witness: false, transport_endpoints: [] })).rejects.toBeInstanceOf(RlnError);
    await expect(rln.sendbtc({ amount: 1n, address: "a", fee_rate: 1, skip_sync: false })).rejects.toMatchObject({ rlnName: "PolicyDenied", status: 403 });
  });
});

describe("hosted module lifecycle", () => {
  it("waits for a factory instead of failing, and says what to do", async () => {
    const m = bridgeHostModule();
    const logs: string[] = [];
    const ctx = {
      id: "ab".repeat(32),
      params: { chain: { confirmations: 0 } },
      rln: { read: async () => ({}), act: async () => ({}) },
      base: { address: "0x1111111111111111111111111111111111111111", chainId: 31337, publicClient: {}, signTransaction: async () => "0x" },
      infra: infra({ evm: { chainId: 31337, rpcUrl: "http://127.0.0.1:1" } }),
      dataDir: "/tmp/unused",
      kv: { get: () => undefined, set: () => undefined },
      commit: () => ({ seq: 1, root: "00" }),
      phase: () => "active" as const,
      log: (s: string) => logs.push(s),
      deriveKey: async () => new Uint8Array(32),
      rlnBackup: async () => new Uint8Array(),
      attestation: { mode: "dev" as const, getQuote: async () => null, info: async () => null },
    } as unknown as HostCovenantContext;
    await m.init(ctx);
    expect(m.status(ctx)).toMatchObject({ state: "awaiting_factory" });
    expect(logs.join("\n")).toMatch(/BRIDGE_ADDRESS=0x1111111111111111111111111111111111111111/);
    const app = new (await import("hono")).Hono();
    m.routes(app as never, ctx);
    const res = await app.fetch(new Request("http://x/v1/assets"));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "bridge awaiting_factory" });
  });
});

