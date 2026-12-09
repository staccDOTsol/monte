import { describe, expect, it } from "vitest";
import { ConfigError, parseBridgeRules } from "../src/core/config.js";
import { bridgeCovenantModule, computeCodeHash } from "../src/module.js";
import { covenantKeyPath, STANDALONE_KEY_PATHS } from "../src/standalone/keys.js";
import { paramsFromEnv } from "../src/standalone/env.js";
import { FACTORY } from "./helpers.js";
import { rlnApiFromHostGate } from "../src/hosted.js";

describe("covenant module packaging", () => {
  it("exposes kind, params schema and a stable code hash over core/", () => {
    expect(bridgeCovenantModule.kind).toBe("bridge");
    expect(bridgeCovenantModule.paramsSchema.required).toEqual(["chain"]);
    const h1 = computeCodeHash();
    expect(h1).toMatch(/^0x[0-9a-f]{64}$/);
    expect(computeCodeHash()).toBe(h1);
  });

  it("derives covenant-scoped key paths; standalone keeps the rgb402/* paths", () => {
    expect(covenantKeyPath(`0x${"ab".repeat(32)}`, "evm")).toBe(`rgb402/covenant/${"ab".repeat(32)}/evm`);
    expect(() => covenantKeyPath("0x12", "backup")).toThrow();
    expect(STANDALONE_KEY_PATHS).toEqual({ evm: "rgb402/evm", rlnPassword: "rgb402/rln-password", backup: "rgb402/backup" });
  });

  it("env params and covenant params parse to the same rules", () => {
    const fromEnv = parseBridgeRules(paramsFromEnv({ CHAIN_ID: "84532", FACTORY_ADDRESS: FACTORY, FEE_OUT_BPS: "25", FEE_TOKEN_FEES_JSON: '{"btc":"15"}' }));
    const fromJson = parseBridgeRules({ chain: { chainId: 84532, factory: FACTORY }, pricing: { outFeeBps: "25", tokenFees: { btc: "15" } } });
    expect(fromEnv).toEqual(fromJson);
  });

  it("validates the ruleset", () => {
    expect(() => parseBridgeRules({ chain: { chainId: 84532 } })).toThrow(ConfigError);
    expect(() => parseBridgeRules({ chain: { chainId: 84532, factory: FACTORY }, mirror: { ticker: "usdc.rgb402" } })).toThrow(/ticker/);
    expect(() => parseBridgeRules({ chain: { chainId: 84532, factory: FACTORY }, lightning: { htlcMinMsat: "1000" } })).toThrow(/HTLC/);
    expect(parseBridgeRules({ chain: { chainId: 84532, factory: FACTORY } }).mirror).toMatchObject({ name: "USDC.rgb402", ticker: "USDCR" });
  });
});

describe("hosted mode: RlnApi over the host's policy-gated RLN", () => {
  it("describes value-moving calls as policy actions and refuses host-managed lifecycle calls", async () => {
    const seen: Array<{ path: string; body: unknown; actions?: unknown[] }> = [];
    const gate = {
      read: async (path: string, body?: unknown) => {
        seen.push({ path, body });
        if (path === "decodelninvoice") return { amt_msat: 3_000_000, asset_id: "rgb:a", asset_amount: 10 };
        return {} as never;
      },
      act: async (path: string, body: unknown, actions: unknown[]) => {
        seen.push({ path, body, actions });
        return { txid: "t" } as never;
      },
    };
    const rln = rlnApiFromHostGate(gate as never);
    await rln.sendrgb({
      donation: false,
      fee_rate: 5,
      min_confirmations: 1,
      expiration_timestamp: 1n,
      recipient_map: { "rgb:a": [{ recipient_id: "utxob:x", assignment: { type: "Fungible", value: 700n }, transport_endpoints: [] }] },
    });
    expect(seen[0]).toMatchObject({ path: "sendrgb", actions: [{ kind: "rln.sendrgb", asset: "rgb:a", amount: 700n, destination: "utxob:x" }] });
    expect((seen[0]!.body as { expiration_timestamp: unknown }).expiration_timestamp).toBe(1); // bigint -> safe number for the host client
    await rln.sendpayment({ invoice: "lnbcrt1..." });
    expect(seen.at(-1)).toMatchObject({ path: "sendpayment", actions: [{ kind: "rln.sendpayment", asset: "rgb:a", amount: 10n }] });
    await rln.sendbtc({ amount: 5000n, address: "bcrt1q...", fee_rate: 5, skip_sync: false });
    expect(seen.at(-1)).toMatchObject({ actions: [{ kind: "rln.sendbtc", asset: "btc", amount: 5000n, destination: "bcrt1q..." }] });
    await expect(rln.init({ password: "x" })).rejects.toThrow(/host/);
    await expect(rln.backup({ backup_path: "/b", password: "x" })).rejects.toThrow(/host/);
    await expect(rln.sendbtc({ amount: 2n ** 60n, address: "a", fee_rate: 1, skip_sync: false })).rejects.toThrow(/range/);
  });
});

