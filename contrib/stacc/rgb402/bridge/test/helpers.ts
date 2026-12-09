import { getAddress, type PublicClient } from "viem";
import { parseBridgeInfra, parseBridgeRules, type BridgeInfra, type BridgeRules } from "../src/core/config.js";
import { Store } from "../src/core/db/store.js";
import type { EvmPort } from "../src/core/evm/port.js";
import type { EvmTxSender, SendResult } from "../src/core/evm/txSender.js";
import { AssetRegistry } from "../src/core/flows/assets.js";
import type { FlowDeps } from "../src/core/flows/deps.js";
import { silentLogger } from "../src/core/log.js";
import { RlnError } from "../src/core/rln/client.js";
import type { RlnApi } from "../src/core/rln/types.js";

export const FACTORY = getAddress("0x00000000000000000000000000000000000000fa");
export const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const;
export const BRIDGE = "0x1111111111111111111111111111111111111111" as const;
export const TOKEN_BTC = "0x2222222222222222222222222222222222222222" as const;
export const TOKEN_RGB = "0x3333333333333333333333333333333333333333" as const;
export const ASSET = "rgb:CJkb4YZw-jRiz2sk-~PARPio-wtVYI1c-XAEYCqO-wTfvRZ8";

export function rules(overrides: Record<string, unknown> = {}): BridgeRules {
  return parseBridgeRules({ chain: { chainId: 84532, factory: FACTORY, confirmations: 0 }, reconcileGraceSec: 600, ...overrides });
}

export function infra(): BridgeInfra {
  return parseBridgeInfra({
    codeVersion: "test",
    rln: {
      unlock: {
        chainSync: { mode: "BlockSync", bitcoindRpcUsername: "user", bitcoindRpcPassword: "password", bitcoindRpcHost: "bitcoind", bitcoindRpcPort: 18443 },
        indexerUrl: "electrs:50001",
      },
      proxyEndpoint: "rpc://proxy:3000/json-rpc",
    },
    facilitator: "self",
  });
}

/** RLN mock: every method throws unless overridden. */
export function mockRln(impl: Partial<RlnApi>): RlnApi & { calls: string[] } {
  const calls: string[] = [];
  return new Proxy({ calls } as unknown as RlnApi & { calls: string[] }, {
    get(target, prop: string) {
      if (prop === "calls") return calls;
      const fn = (impl as Record<string, unknown>)[prop];
      return async (...args: unknown[]) => {
        calls.push(prop);
        if (typeof fn !== "function") throw new Error(`mock RLN: unexpected call ${prop}`);
        return (fn as (...a: unknown[]) => unknown)(...args);
      };
    },
  });
}

export function rlnError(name: string, status = 403): RlnError {
  return new RlnError(status, name, name, "/mock");
}

/** Fake viem public client: readContract dispatches to a handler by function name. */
export function fakePublicClient(handlers: {
  read?: (fn: string, args: readonly unknown[], address: string) => unknown;
  blockNumber?: bigint;
  logs?: unknown[];
  receipts?: Record<string, unknown>;
}): PublicClient {
  return {
    readContract: async (p: { functionName: string; args?: readonly unknown[]; address: string }) => {
      if (!handlers.read) throw new Error("no read handler");
      return handlers.read(p.functionName, p.args ?? [], p.address);
    },
    getBlockNumber: async () => handlers.blockNumber ?? 100n,
    getBlock: async () => ({ timestamp: BigInt(Math.floor(Date.now() / 1000)) }),
    getLogs: async () => handlers.logs ?? [],
    getTransactionReceipt: async ({ hash }: { hash: string }) => {
      const r = handlers.receipts?.[hash];
      if (!r) throw new Error("receipt not found");
      return r;
    },
  } as unknown as PublicClient;
}

export class FakeSender {
  sent: Array<{ key: string; to: string; data: string }> = [];
  results = new Map<string, SendResult>();
  fail?: (key: string) => Error | undefined;
  async send(key: string, call: { to: string; data: string }): Promise<SendResult> {
    const prior = this.results.get(key);
    if (prior) return prior;
    const err = this.fail?.(key);
    if (err) throw err;
    this.sent.push({ key, to: call.to, data: call.data });
    const hash = `0x${(this.sent.length).toString(16).padStart(64, "0")}` as `0x${string}`;
    const res = { hash, status: "success", blockNumber: 10n, receipt: { logs: [], transactionHash: hash, status: "success", blockNumber: 10n } } as unknown as SendResult;
    this.results.set(key, res);
    return res;
  }
  async lookup(key: string): Promise<SendResult | undefined> {
    return this.results.get(key);
  }
}

export function flowDeps(opts: { rln: RlnApi; publicClient?: PublicClient; sender?: FakeSender; rules?: BridgeRules; now?: () => number }): FlowDeps & {
  changes: string[];
  anchors: number;
  sender: FakeSender;
} {
  const store = new Store(":memory:");
  const r = opts.rules ?? rules();
  const port: EvmPort = { chainId: 84532, account: BRIDGE, publicClient: opts.publicClient ?? fakePublicClient({}), signTransaction: async () => "0x" };
  const sender = opts.sender ?? new FakeSender();
  const registry = new AssetRegistry(store, port, sender as unknown as EvmTxSender, opts.rln, r, silentLogger);
  registry.usdc = { address: USDC, name: "USDC", version: "2", decimals: 6, symbol: "USDC" };
  const deps = {
    store,
    rln: opts.rln,
    rules: r,
    infra: infra(),
    log: silentLogger,
    port,
    sender: sender as unknown as EvmTxSender,
    registry,
    changes: [] as string[],
    anchors: 0,
    bitcoinSideChanged: (reason: string) => deps.changes.push(reason),
    anchorNow: async () => {
      deps.anchors++;
    },
    network: () => "Regtest" as const,
    nowSec: opts.now ?? (() => Math.floor(Date.now() / 1000)),
    leaseGuard: () => {},
  };
  return deps as unknown as FlowDeps & { changes: string[]; anchors: number; sender: FakeSender };
}

