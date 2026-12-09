import {
  createPublicClient,
  decodeFunctionData,
  defineChain,
  encodeFunctionData,
  getAddress,
  http,
  isAddressEqual,
  keccak256,
  parseAbi,
  slice,
  toFunctionSelector,
  type Abi,
  type AbiFunction,
  type Address,
  type Hex,
  type Log,
  type PublicClient,
  type TransactionReceipt,
  type TransactionSerializable,
} from "viem";
import type { LocalAccount } from "viem/accounts";
import type { EvmInfra } from "./infra.js";
import type { Action } from "./policy.js";

// Base (EVM) side of a covenant. The covenant's EVM key (derived from its hash)
// never leaves the host: modules get a GatedBase, and every transaction that
// key signs, whether through write() or through a module-built raw transaction
// (signTransaction, used by the bridge's exactly-once sender that persists the
// signed bytes before broadcasting), is decoded and passed through the policy
// gate first:
//   - calldata to a contract   -> base.call { destination: contract, fn, amount?, tags }
//   - native value transferred -> base.transfer { asset: "eth", amount: wei, destination }
// Function names come from the host's own signature table below (not from a
// module-supplied ABI), so a module cannot relabel a selector to pass a rule.

// Every state-changing function of the rgb402 contracts (contracts/abi) and the
// ERC-20 / EIP-3009 / ERC-2612 surface of USDC. `amountArg` is the argument
// index that carries a token amount, charged against maxPerTx / window.
const SIGNATURES: Array<[string, number?]> = [
  // RGB402Factory
  ["function acceptBridge()"],
  ["function cancelBridgeProposal()"],
  ["function checkpoint(uint64 seq, bytes32 root)"],
  ["function deployToken(string rgbAssetId, string name, string symbol, uint8 decimals)"],
  ["function proposeBridge(address next)"],
  ["function renewLease(bytes32 id, uint64 until)"],
  // RGB402Token
  ["function mint(address to, uint256 amount, bytes32 depositId)", 1],
  ["function bridgeBurn(uint256 amount, bytes32 outId, string destination)", 0],
  ["function burnToBitcoin(uint256 amount, string destination)", 0],
  // ERC-20 / EIP-3009 / ERC-2612 (RGB402Token, USDC, MockUSDC)
  ["function approve(address spender, uint256 value)", 1],
  ["function transfer(address to, uint256 value)", 1],
  ["function transferFrom(address from, address to, uint256 value)", 2],
  ["function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)", 2],
  ["function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)", 2],
  ["function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)", 2],
  ["function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)", 2],
  ["function cancelAuthorization(address authorizer, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)"],
  ["function cancelAuthorization(address authorizer, bytes32 nonce, bytes signature)"],
  ["function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)", 2],
  ["function permit(address owner, address spender, uint256 value, uint256 deadline, bytes signature)", 2],
];

interface KnownFn {
  abi: AbiFunction;
  amountArg?: number;
}
const BY_SELECTOR = new Map<Hex, KnownFn>(
  SIGNATURES.map(([sig, amountArg]) => {
    const abi = parseAbi([sig] as unknown as readonly string[])[0] as AbiFunction;
    return [toFunctionSelector(abi), { abi, amountArg }];
  }),
);

const factoryReads = parseAbi(["function tokenOf(string rgbAssetId) view returns (address)"]);
const tokenReads = parseAbi(["function factory() view returns (address)", "function rgbAssetId() view returns (string)"]);

// Decode a call into what the policy gate sees (tags are resolved separately).
export function decodeCall(to: Address | null | undefined, data: Hex | undefined, value: bigint | undefined): Action[] {
  const actions: Action[] = [];
  const hasData = data !== undefined && data !== "0x" && data.length > 2;
  if (!to) {
    actions.push({ kind: "base.call", destination: "create", fn: "create" });
  } else if (hasData) {
    const selector = (data.length >= 10 ? slice(data, 0, 4) : data) as Hex;
    const known = BY_SELECTOR.get(selector.toLowerCase() as Hex);
    if (!known) {
      actions.push({ kind: "base.call", destination: getAddress(to), fn: selector.toLowerCase() });
    } else {
      let amount: bigint | undefined;
      try {
        const { args } = decodeFunctionData({ abi: [known.abi] as Abi, data });
        const v = known.amountArg === undefined ? undefined : (args as readonly unknown[] | undefined)?.[known.amountArg];
        if (typeof v === "bigint") amount = v;
      } catch {
        // malformed calldata: the name still gates it; the contract will revert
      }
      actions.push({ kind: "base.call", destination: getAddress(to), fn: known.abi.name, ...(amount !== undefined ? { amount } : {}) });
    }
  }
  if ((value ?? 0n) > 0n) actions.push({ kind: "base.transfer", asset: "eth", amount: value, destination: to ? getAddress(to) : "create" });
  if (actions.length === 0) actions.push({ kind: "base.transfer", asset: "eth", amount: 0n, destination: to ? getAddress(to) : "create" });
  return actions;
}

// Resolves "$factory", "$usdc", "$factoryTokens" for a destination address.
export class ContractTags {
  private tokens = new Map<string, { ok: boolean; at: number }>();
  constructor(private infra: EvmInfra, private pc: Pick<PublicClient, "readContract">) {}
  async of(address: string | undefined): Promise<string[]> {
    if (!address || !address.startsWith("0x")) return [];
    const tags: string[] = [];
    if (this.infra.factory && isAddressEqual(address as Address, this.infra.factory)) tags.push("$factory");
    if (this.infra.usdc && isAddressEqual(address as Address, this.infra.usdc)) tags.push("$usdc");
    if (this.infra.factory && (await this.isFactoryToken(address as Address))) tags.push("$factoryTokens");
    return tags;
  }
  private async isFactoryToken(token: Address): Promise<boolean> {
    const key = token.toLowerCase();
    const hit = this.tokens.get(key);
    if (hit && (hit.ok || Date.now() - hit.at < 5_000)) return hit.ok;
    let ok = false;
    try {
      const factory = (await this.pc.readContract({ address: token, abi: tokenReads, functionName: "factory" })) as Address;
      if (isAddressEqual(factory, this.infra.factory!)) {
        const id = (await this.pc.readContract({ address: token, abi: tokenReads, functionName: "rgbAssetId" })) as string;
        const registered = (await this.pc.readContract({ address: this.infra.factory!, abi: factoryReads, functionName: "tokenOf", args: [id] })) as Address;
        ok = isAddressEqual(registered, token);
      }
    } catch {
      ok = false; // not a contract, or not an RGB402Token
    }
    this.tokens.set(key, { ok, at: Date.now() });
    return ok;
  }
}

class Mutex {
  private tail: Promise<void> = Promise.resolve();
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((r) => (release = r));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

export interface ContractCall {
  address: Address;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
}

// The interface modules see (host/src/module.ts re-exports it).
export interface GatedBase {
  readonly address: Address;
  readonly chainId: number;
  // Reads and broadcasting of already-signed transactions only: it holds no key.
  readonly publicClient: PublicClient;
  read<T = unknown>(args: ContractCall): Promise<T>;
  getLogs(args: Parameters<PublicClient["getLogs"]>[0]): Promise<Log[]>;
  getTransactionReceipt(hash: Hex): Promise<TransactionReceipt>;
  waitForReceipt(hash: Hex, timeoutMs?: number): Promise<TransactionReceipt>;
  nonce(blockTag?: "pending" | "latest"): Promise<number>;
  // What the policy gate will be asked about for this transaction.
  describe(tx: { to?: Address | null; data?: Hex; value?: bigint }): Promise<Action[]>;
  // Gated. The bytes can be persisted and broadcast later (exactly-once senders).
  signTransaction(tx: TransactionSerializable): Promise<Hex>;
  sendRawTransaction(raw: Hex): Promise<Hex>;
  // Gated convenience: encode, estimate, take the next nonce (serialized per covenant), sign, broadcast.
  write(args: ContractCall & { value?: bigint }): Promise<Hex>;
  // Run fn while holding this covenant's nonce lock (the same lock write() uses).
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
}

export function publicClientFor(evm: EvmInfra): PublicClient {
  const chain = defineChain({
    id: evm.chainId,
    name: `chain-${evm.chainId}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [evm.rpcUrl] } },
  });
  return createPublicClient({ chain, transport: http(evm.rpcUrl, { retryCount: 2 }) }) as PublicClient;
}

export class HostGatedBase implements GatedBase {
  readonly address: Address;
  readonly chainId: number;
  private mutex = new Mutex();
  private tags: ContractTags;

  constructor(
    private account: LocalAccount,
    readonly publicClient: PublicClient,
    infra: EvmInfra,
    private gate: (a: Action) => void,
  ) {
    this.address = account.address;
    this.chainId = infra.chainId;
    this.tags = new ContractTags(infra, publicClient);
  }

  read<T = unknown>(args: ContractCall): Promise<T> {
    return this.publicClient.readContract(args as never) as Promise<T>;
  }
  getLogs(args: Parameters<PublicClient["getLogs"]>[0]): Promise<Log[]> {
    return this.publicClient.getLogs(args) as Promise<Log[]>;
  }
  getTransactionReceipt(hash: Hex): Promise<TransactionReceipt> {
    return this.publicClient.getTransactionReceipt({ hash });
  }
  waitForReceipt(hash: Hex, timeoutMs = 90_000): Promise<TransactionReceipt> {
    return this.publicClient.waitForTransactionReceipt({ hash, timeout: timeoutMs });
  }
  nonce(blockTag: "pending" | "latest" = "pending"): Promise<number> {
    return this.publicClient.getTransactionCount({ address: this.address, blockTag });
  }
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.mutex.run(fn);
  }

  async describe(tx: { to?: Address | null; data?: Hex; value?: bigint }): Promise<Action[]> {
    const actions = decodeCall(tx.to, tx.data, tx.value);
    for (const a of actions) if (a.kind === "base.call") a.tags = await this.tags.of(a.destination);
    return actions;
  }

  async signTransaction(tx: TransactionSerializable): Promise<Hex> {
    if (tx.chainId !== this.chainId) throw new Error(`refusing to sign for chain ${tx.chainId}: covenant is bound to chain ${this.chainId}`);
    const actions = await this.describe({ to: tx.to ?? null, data: tx.data, value: tx.value });
    for (const a of actions) this.gate(a); // throws PolicyDenied
    return this.account.signTransaction(tx);
  }

  sendRawTransaction(raw: Hex): Promise<Hex> {
    return this.publicClient.sendRawTransaction({ serializedTransaction: raw });
  }

  write(args: ContractCall & { value?: bigint }): Promise<Hex> {
    const data = encodeFunctionData({ abi: args.abi as Abi, functionName: args.functionName, args: args.args as unknown[] });
    return this.mutex.run(async () => {
      const pc = this.publicClient;
      const gas = await pc.estimateGas({ account: this.address, to: args.address, data, value: args.value ?? 0n });
      const fees = await pc.estimateFeesPerGas();
      const nonce = await this.nonce("pending");
      const raw = await this.signTransaction({
        type: "eip1559",
        chainId: this.chainId,
        nonce,
        to: args.address,
        data,
        value: args.value ?? 0n,
        gas: (gas * 12n) / 10n + 10_000n,
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
      const hash = await this.sendRawTransaction(raw);
      if (hash.toLowerCase() !== keccak256(raw).toLowerCase()) throw new Error("node returned an unexpected transaction hash");
      return hash;
    });
  }
}

