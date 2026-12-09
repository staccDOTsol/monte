import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  keccak256,
  parseTransaction,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { factoryAbi, tokenAbi } from "../src/core/evm/abi.js";

const ZERO32 = `0x${"00".repeat(32)}` as Hex;

/**
 * In-memory stand-in for Base: enough of the factory, the tokens and USDC to exercise the bridge's
 * boot sequence (freshness anchor, lease, token deployment, mints) through its real EvmTxSender.
 */
export class FakeChain {
  readonly chainId = 84532;
  block = 100n;
  nonce = 0;
  failNextBroadcast = false;
  broadcasts: Hex[] = [];
  factory: Address;
  usdc: Address;
  bridge: Address;
  stateSeq = 0n;
  stateRoot: Hex = ZERO32;
  instanceId: Hex = ZERO32;
  leaseExpiry = 0n;
  tokens = new Map<string, Address>();
  tokenMeta = new Map<string, { name: string; symbol: string; decimals: number; supply: bigint }>();
  minted = new Map<Hex, { to: Address; amount: bigint }>();
  usedAuthorizations = new Set<string>();
  usdcReceived = 0n;
  receipts = new Map<Hex, Record<string, unknown>>();
  calls: string[] = [];

  constructor(opts: { factory: Address; usdc: Address; bridge: Address }) {
    this.factory = getAddress(opts.factory);
    this.usdc = getAddress(opts.usdc);
    this.bridge = getAddress(opts.bridge);
  }

  now(): bigint {
    return BigInt(Math.floor(Date.now() / 1000));
  }

  private read(address: Address, fn: string, args: readonly unknown[]): unknown {
    const a = getAddress(address);
    if (a === this.factory) {
      switch (fn) {
        case "bridge":
          return this.bridge;
        case "stateSeq":
          return this.stateSeq;
        case "stateRoot":
          return this.stateRoot;
        case "instanceId":
          return this.instanceId;
        case "leaseExpiry":
          return this.leaseExpiry;
        case "tokenOf":
          return this.tokens.get(args[0] as string) ?? zeroAddress;
      }
    }
    if (a === this.usdc) {
      switch (fn) {
        case "name":
          return "USDC";
        case "symbol":
          return "USDC";
        case "version":
          return "2";
        case "decimals":
          return 6;
        case "balanceOf":
          return getAddress(args[0] as Address) === this.bridge ? this.usdcReceived : 10n ** 12n;
        case "authorizationState":
          return this.usedAuthorizations.has(`${(args[0] as string).toLowerCase()}:${(args[1] as string).toLowerCase()}`);
      }
    }
    const meta = this.tokenMeta.get(a);
    if (meta) {
      switch (fn) {
        case "name":
          return meta.name;
        case "symbol":
          return meta.symbol;
        case "decimals":
          return meta.decimals;
        case "totalSupply":
          return meta.supply;
        case "depositProcessed":
          return this.minted.has(args[0] as Hex);
      }
    }
    throw new Error(`FakeChain: unsupported read ${a}.${fn}`);
  }

  private apply(to: Address, data: Hex): { ok: boolean; logs: unknown[] } {
    const a = getAddress(to);
    if (a === this.factory) {
      const call = decodeFunctionData({ abi: factoryAbi, data });
      this.calls.push(call.functionName);
      if (call.functionName === "renewLease") {
        const [id, until] = call.args as [Hex, bigint];
        if (this.instanceId !== id && this.now() < this.leaseExpiry) return { ok: false, logs: [] };
        this.instanceId = id;
        this.leaseExpiry = until;
        return { ok: true, logs: [] };
      }
      if (call.functionName === "checkpoint") {
        const [seq, root] = call.args as [bigint, Hex];
        if (seq !== this.stateSeq + 1n) return { ok: false, logs: [] };
        this.stateSeq = seq;
        this.stateRoot = root;
        return { ok: true, logs: [] };
      }
      if (call.functionName === "deployToken") {
        const [id, name, symbol, decimals] = call.args as [string, string, string, number];
        const token = getAddress(`0x${keccak256(toHex(id)).slice(26)}`);
        this.tokens.set(id, token);
        this.tokenMeta.set(token, { name, symbol, decimals, supply: 0n });
        const topics = encodeEventTopics({ abi: factoryAbi, eventName: "TokenDeployed", args: { rgbAssetIdHash: keccak256(toHex(id)), token } });
        return { ok: true, logs: [{ address: this.factory, topics, data: encodeAbiParameters([{ type: "string" }], [id]) }] };
      }
    }
    if (a === this.usdc) {
      const call = decodeFunctionData({ abi: tokenAbi, data });
      this.calls.push(`usdc.${call.functionName}`);
      if (call.functionName === "transferWithAuthorization") {
        const [from, to2, value, , , nonce] = call.args as unknown as [Address, Address, bigint, bigint, bigint, Hex];
        const key = `${from.toLowerCase()}:${nonce.toLowerCase()}`;
        if (this.usedAuthorizations.has(key)) return { ok: false, logs: [] };
        this.usedAuthorizations.add(key);
        if (getAddress(to2) === this.bridge) this.usdcReceived += value;
        return {
          ok: true,
          logs: [
            { address: this.usdc, topics: encodeEventTopics({ abi: tokenAbi, eventName: "Transfer", args: { from, to: to2 } }), data: encodeAbiParameters([{ type: "uint256" }], [value]) },
            { address: this.usdc, topics: encodeEventTopics({ abi: tokenAbi, eventName: "AuthorizationUsed", args: { authorizer: from, nonce } }), data: "0x" },
          ],
        };
      }
    }
    const meta = this.tokenMeta.get(a);
    if (meta) {
      const call = decodeFunctionData({ abi: tokenAbi, data });
      this.calls.push(call.functionName);
      if (call.functionName === "mint") {
        const [to2, amount, depositId] = call.args as [Address, bigint, Hex];
        if (this.minted.has(depositId)) return { ok: false, logs: [] };
        this.minted.set(depositId, { to: to2, amount });
        meta.supply += amount;
        return { ok: true, logs: [] };
      }
    }
    throw new Error(`FakeChain: unsupported call to ${a}`);
  }

  client(): PublicClient {
    const self = this;
    return {
      getChainId: async () => self.chainId,
      getBlockNumber: async () => self.block,
      getBlock: async () => ({ number: self.block, timestamp: self.now() }),
      readContract: async (p: { address: Address; functionName: string; args?: readonly unknown[] }) => self.read(p.address, p.functionName, p.args ?? []),
      estimateGas: async () => 100_000n,
      estimateFeesPerGas: async () => ({ maxFeePerGas: 1_000_000n, maxPriorityFeePerGas: 1_000n }),
      getTransactionCount: async () => self.nonce,
      getLogs: async () => [],
      sendRawTransaction: async ({ serializedTransaction }: { serializedTransaction: Hex }) => {
        const hash = keccak256(serializedTransaction);
        if (self.receipts.has(hash)) return hash;
        if (self.failNextBroadcast) {
          self.failNextBroadcast = false;
          throw new Error("network down");
        }
        self.broadcasts.push(serializedTransaction);
        const tx = parseTransaction(serializedTransaction);
        if (tx.nonce !== self.nonce) throw new Error(`nonce too low/high: ${tx.nonce} vs ${self.nonce}`);
        self.nonce++;
        self.block++;
        const { ok, logs } = self.apply(tx.to!, tx.data!);
        self.receipts.set(hash, {
          transactionHash: hash,
          status: ok ? "success" : "reverted",
          blockNumber: self.block,
          logs: logs.map((l, i) => ({ ...(l as object), blockNumber: self.block, transactionHash: hash, logIndex: i, blockHash: ZERO32, transactionIndex: 0, removed: false })),
        });
        return hash;
      },
      waitForTransactionReceipt: async ({ hash }: { hash: Hex }) => {
        const r = self.receipts.get(hash);
        if (!r) throw new Error("timeout waiting for receipt");
        return r;
      },
      getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
        const r = self.receipts.get(hash);
        if (!r) throw new Error("receipt not found");
        return r;
      },
      getTransaction: async ({ hash }: { hash: Hex }) => {
        const r = self.receipts.get(hash);
        return r ? { hash, blockNumber: r.blockNumber } : undefined;
      },
    } as unknown as PublicClient;
  }
}

