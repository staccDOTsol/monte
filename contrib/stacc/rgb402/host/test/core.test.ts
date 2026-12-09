import { describe, expect, it } from "vitest";
import { canonicalize } from "../src/canonical.js";
import { covenantHash, parseRuleset, type Ruleset } from "../src/ruleset.js";
import { DevKeys, covenantKeys } from "../src/keys.js";
import { authorize, MemoryLedger } from "../src/policy.js";

const CODE = "ab".repeat(32);

const vault: Ruleset = parseRuleset({
  kind: "vault",
  version: 1,
  name: "demo vault",
  params: { owner: "0x00000000000000000000000000000000000000aa" },
  policy: {
    rules: [
      { action: "rln.sendbtc", assets: ["btc"], destinations: { allow: ["bcrt1qowner"] }, maxPerTx: "50000", window: { seconds: 3600, max: "80000" } },
      { action: "rln.sendrgb", destinations: { prefix: ["utxob:"] }, maxPerTx: "1000" },
      { action: "base.call", contracts: [{ address: "0x00000000000000000000000000000000000000f1", functions: ["mint"] }] },
    ],
  },
  lease: { graceSeconds: 600, exitActions: ["rln.sendbtc"] },
});

describe("canonicalize", () => {
  it("sorts keys and strips whitespace", () => {
    expect(canonicalize({ b: 1, a: [true, null, "x"], c: { z: 1, y: 2 } })).toBe('{"a":[true,null,"x"],"b":1,"c":{"y":2,"z":1}}');
  });
  it("is key-order independent", () => {
    expect(canonicalize({ x: 1, y: 2 })).toBe(canonicalize({ y: 2, x: 1 }));
  });
  it("rejects bigint and non-finite numbers", () => {
    expect(() => canonicalize({ a: 1n })).toThrow();
    expect(() => canonicalize({ a: Infinity })).toThrow();
  });
});

describe("covenant identity", () => {
  it("hash changes when any rule changes", () => {
    const h1 = covenantHash(vault, CODE);
    const edited = structuredClone(vault);
    edited.policy.rules[0]!.maxPerTx = "50001";
    expect(covenantHash(edited, CODE)).not.toBe(h1);
  });
  it("hash changes when module code changes", () => {
    expect(covenantHash(vault, "cd".repeat(32))).not.toBe(covenantHash(vault, CODE));
  });
  it("keys follow the hash: same rules same keys, changed rules new keys", async () => {
    const kp = new DevKeys("test-seed-0123456789");
    const h1 = covenantHash(vault, CODE);
    const edited = structuredClone(vault);
    edited.name = "demo vault 2";
    const h2 = covenantHash(edited, CODE);
    const [a, b, c] = await Promise.all([covenantKeys(kp, h1), covenantKeys(kp, h1), covenantKeys(kp, h2)]);
    expect(a.evmAddress).toBe(b.evmAddress);
    expect(a.rlnPassword).toBe(b.rlnPassword);
    expect(c.evmAddress).not.toBe(a.evmAddress);
    expect(c.rlnPassword).not.toBe(a.rlnPassword);
  });
  it("rejects unknown fields so nothing unhashed can steer behaviour", () => {
    expect(() => parseRuleset({ ...vault, admin: "0xdead" })).toThrow();
  });
});

describe("policy gate", () => {
  const id = "cov1";
  it("denies anything not listed", () => {
    const d = authorize(id, vault, { kind: "rln.closechannel" }, new MemoryLedger(), "active");
    expect(d.ok).toBe(false);
  });
  it("allows an allowlisted destination within limits", () => {
    const d = authorize(id, vault, { kind: "rln.sendbtc", asset: "btc", amount: 40000n, destination: "bcrt1qowner" }, new MemoryLedger(), "active");
    expect(d).toEqual({ ok: true, ruleIndex: 0 });
  });
  it("denies a non-allowlisted destination", () => {
    const d = authorize(id, vault, { kind: "rln.sendbtc", asset: "btc", amount: 1n, destination: "bcrt1qthief" }, new MemoryLedger(), "active");
    expect(d.ok).toBe(false);
  });
  it("enforces maxPerTx", () => {
    const d = authorize(id, vault, { kind: "rln.sendbtc", asset: "btc", amount: 50001n, destination: "bcrt1qowner" }, new MemoryLedger(), "active");
    expect(d.ok).toBe(false);
  });
  it("enforces the rolling window", () => {
    const l = new MemoryLedger();
    const send = (amt: bigint, t: number) => authorize(id, vault, { kind: "rln.sendbtc", asset: "btc", amount: amt, destination: "bcrt1qowner" }, l, "active", t);
    expect(send(50000n, 0).ok).toBe(true);
    expect(send(30000n, 1000).ok).toBe(true);
    expect(send(1n, 2000).ok).toBe(false);
    expect(send(50000n, 3_600_001).ok).toBe(true);
  });
  it("matches destination prefixes", () => {
    const l = new MemoryLedger();
    expect(authorize(id, vault, { kind: "rln.sendrgb", asset: "rgb:x", amount: 10n, destination: "utxob:abc" }, l, "active").ok).toBe(true);
    expect(authorize(id, vault, { kind: "rln.sendrgb", asset: "rgb:x", amount: 10n, destination: "bc1q" }, l, "active").ok).toBe(false);
  });
  it("gates base.call by contract and function", () => {
    const l = new MemoryLedger();
    const ok = authorize(id, vault, { kind: "base.call", destination: "0x00000000000000000000000000000000000000F1", fn: "mint" }, l, "active");
    const badFn = authorize(id, vault, { kind: "base.call", destination: "0x00000000000000000000000000000000000000f1", fn: "setBridge" }, l, "active");
    const badTo = authorize(id, vault, { kind: "base.call", destination: "0x00000000000000000000000000000000000000f2", fn: "mint" }, l, "active");
    expect([ok.ok, badFn.ok, badTo.ok]).toEqual([true, false, false]);
  });
  it("wind-down only allows declared exit actions", () => {
    const l = new MemoryLedger();
    expect(authorize(id, vault, { kind: "rln.sendrgb", asset: "rgb:x", amount: 1n, destination: "utxob:a" }, l, "wind-down").ok).toBe(false);
    expect(authorize(id, vault, { kind: "rln.sendbtc", asset: "btc", amount: 1n, destination: "bcrt1qowner" }, l, "wind-down").ok).toBe(true);
  });
});

