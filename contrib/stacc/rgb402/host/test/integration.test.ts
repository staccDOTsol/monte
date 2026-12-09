import { describe, expect, it } from "vitest";
import { encodeFunctionData, parseAbi, parseTransaction, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { decodeCall, HostGatedBase } from "../src/base.js";
import { parseJsonLossless, stringifyJsonLossless } from "../src/json.js";
import { authorize, MemoryLedger, type Action } from "../src/policy.js";
import { parseRuleset, type Ruleset } from "../src/ruleset.js";
import { Host, PolicyDenied } from "../src/host.js";
import { Store } from "../src/store.js";
import { DevKeys } from "../src/keys.js";
import { attestedInfra, infraFromEnv, moduleInfra } from "../src/infra.js";

const FACTORY = "0x00000000000000000000000000000000000000fa" as const;
const TOKEN = "0x00000000000000000000000000000000000000b1" as const;
const OTHER = "0x00000000000000000000000000000000000000b2" as const;
const tokenAbi = parseAbi([
  "function mint(address to, uint256 amount, bytes32 depositId)",
  "function setBridge(address)",
  "function factory() view returns (address)",
  "function rgbAssetId() view returns (string)",
]);

const bridgeRules: Ruleset = parseRuleset({
  kind: "bridge",
  version: 1,
  name: "test bridge",
  params: {},
  policy: {
    rules: [
      { action: "base.call", contracts: [{ address: "$factory", functions: ["deployToken", "checkpoint", "renewLease"] }, { address: "$factoryTokens", functions: ["mint", "bridgeBurn"] }] },
    ],
  },
  lease: { graceSeconds: 60, exitActions: [] },
});

describe("lossless JSON for RLN", () => {
  it("keeps safe integers as numbers and turns larger ones into bigints", () => {
    const v = parseJsonLossless('{"a":1,"b":18446744073709551615,"c":1.5,"d":[9007199254740993]}') as Record<string, unknown>;
    expect(v.a).toBe(1);
    expect(v.b).toBe(18446744073709551615n);
    expect(v.c).toBe(1.5);
    expect((v.d as unknown[])[0]).toBe(9007199254740993n);
  });
  it("bigint mode turns every integer literal into a bigint", () => {
    expect(parseJsonLossless('{"a":1,"c":1.5}', "bigint")).toEqual({ a: 1n, c: 1.5 });
  });
  it("writes bigints as raw JSON numbers", () => {
    expect(stringifyJsonLossless({ amount: 18446744073709551615n, n: 2 })).toBe('{"amount":18446744073709551615,"n":2}');
  });
});

describe("Base transactions are decoded for the policy gate", () => {
  it("names known functions from the host's own signature table and extracts amounts", () => {
    const data = encodeFunctionData({ abi: tokenAbi, functionName: "mint", args: [OTHER, 700n, `0x${"11".repeat(32)}`] });
    expect(decodeCall(TOKEN, data, 0n)).toEqual([{ kind: "base.call", destination: "0x00000000000000000000000000000000000000B1", fn: "mint", amount: 700n }]);
  });
  it("labels unknown selectors by selector, and native value as base.transfer", () => {
    const data = encodeFunctionData({ abi: tokenAbi, functionName: "setBridge", args: [OTHER] });
    const [call, value] = decodeCall(TOKEN, data, 5n);
    expect(call).toMatchObject({ kind: "base.call", fn: data.slice(0, 10) });
    expect(value).toMatchObject({ kind: "base.transfer", asset: "eth", amount: 5n });
  });
  it("matches symbolic contracts only through host-resolved tags", () => {
    const l = new MemoryLedger();
    const mint: Action = { kind: "base.call", destination: TOKEN, fn: "mint", amount: 1n };
    expect(authorize("c", bridgeRules, mint, l, "active").ok).toBe(false);
    expect(authorize("c", bridgeRules, { ...mint, tags: ["$factoryTokens"] }, l, "active").ok).toBe(true);
    expect(authorize("c", bridgeRules, { ...mint, tags: ["$factory"] }, l, "active").ok).toBe(false);
    expect(authorize("c", bridgeRules, { kind: "base.call", destination: FACTORY, fn: "checkpoint", tags: ["$factory"] }, l, "active").ok).toBe(true);
  });
});

describe("HostGatedBase", () => {
  const account = privateKeyToAccount(`0x${"42".repeat(32)}`);
  // A fake chain: TOKEN is a token of FACTORY, OTHER is not.
  const pc = {
    readContract: async ({ address, functionName, args }: { address: string; functionName: string; args?: unknown[] }) => {
      const a = address.toLowerCase();
      if (functionName === "factory") {
        if (a === TOKEN || a === OTHER) return FACTORY;
        throw new Error("no code");
      }
      if (functionName === "rgbAssetId") return a === TOKEN ? "rgb:token" : "rgb:other";
      if (functionName === "tokenOf") return args?.[0] === "rgb:token" ? TOKEN : "0x0000000000000000000000000000000000000000";
      throw new Error(functionName);
    },
  } as unknown as PublicClient;
  const gateFor = (seen: Action[]) => (a: Action) => {
    seen.push(a);
    const d = authorize("c", bridgeRules, a, new MemoryLedger(), "active");
    if (!d.ok) throw new PolicyDenied(d.reason);
  };
  const tx = (to: `0x${string}`, fn: "mint" | "setBridge", chainId = 31337) => ({
    type: "eip1559" as const,
    chainId,
    nonce: 0,
    to,
    data: fn === "mint" ? encodeFunctionData({ abi: tokenAbi, functionName: "mint", args: [OTHER, 1n, `0x${"11".repeat(32)}`] }) : encodeFunctionData({ abi: tokenAbi, functionName: "setBridge", args: [OTHER] }),
    gas: 100_000n,
    maxFeePerGas: 1n,
    maxPriorityFeePerGas: 1n,
  });

  it("signs a raw transaction only after the gate allows its decoded call", async () => {
    const seen: Action[] = [];
    const base = new HostGatedBase(account, pc, { chainId: 31337, rpcUrl: "x", factory: FACTORY }, gateFor(seen));
    const raw = await base.signTransaction(tx(TOKEN, "mint"));
    expect(parseTransaction(raw).to?.toLowerCase()).toBe(TOKEN);
    expect(seen[0]).toMatchObject({ kind: "base.call", fn: "mint", tags: ["$factoryTokens"] });
  });

  it("refuses calls the ruleset does not list, tokens the factory does not own, and other chains", async () => {
    const base = new HostGatedBase(account, pc, { chainId: 31337, rpcUrl: "x", factory: FACTORY }, gateFor([]));
    await expect(base.signTransaction(tx(TOKEN, "setBridge"))).rejects.toBeInstanceOf(PolicyDenied);
    await expect(base.signTransaction(tx(OTHER, "mint"))).rejects.toBeInstanceOf(PolicyDenied);
    await expect(base.signTransaction(tx(TOKEN, "mint", 1))).rejects.toThrow(/chain/);
  });
});

describe("host infra", () => {
  it("is read from env, attested without credentials, and frozen for modules", () => {
    const h = infraFromEnv({ CHAIN_ID: "31337", EVM_RPC_URL: "http://127.0.0.1:8550", FACTORY_ADDRESS: FACTORY, BITCOIND_PASS: "secret", X402_FACILITATOR_URL: "self" });
    expect(h.evm?.chainId).toBe(31337);
    expect(h.evm?.factory?.toLowerCase()).toBe(FACTORY);
    expect(h.x402).toEqual({ facilitatorUrl: "self", network: "eip155:31337" });
    expect(JSON.stringify(attestedInfra(h))).not.toContain("secret");
    const m = moduleInfra(h);
    expect(JSON.stringify(m)).not.toContain("secret");
    expect(Object.isFrozen(m)).toBe(true);
  });
});

describe("host ticks", () => {
  it("never overlaps ticks for one covenant", async () => {
    const store = new Store(":memory:");
    const host = new Host(
      { rlnBin: "x", dataDir: "/tmp", chain: infraFromEnv({}).chain, apiPortBase: 1, peerPortBase: 1, pricePerHourUsd: 0, codeVersion: "t" },
      store,
      new DevKeys("test-seed-0123456789"),
      new Map(),
    );
    let running = 0;
    let maxConcurrent = 0;
    let calls = 0;
    const module = {
      kind: "k",
      codeHash: "00".repeat(32),
      paramsSchema: { parse: (x: unknown) => x },
      init: async () => {},
      routes: () => {},
      onTick: async () => {
        calls++;
        running++;
        maxConcurrent = Math.max(maxConcurrent, running);
        await new Promise((r) => setTimeout(r, 50));
        running--;
      },
    };
    (host as unknown as { running: Map<string, unknown> }).running.set("c1", { module, proc: { stop() {} }, ctx: { log() {} }, state: "running", ticking: false });
    await Promise.all([host.tickAll(), host.tickAll(), host.tickAll()]);
    expect(calls).toBe(1);
    expect(maxConcurrent).toBe(1);
    await host.tickAll();
    expect(calls).toBe(2);
  });
});

