import {
  BaseError,
  ContractFunctionRevertedError,
  decodeErrorResult,
  keccak256,
  type Abi,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import type { Store } from "../db/store.js";
import { errMsg, type Logger } from "../log.js";
import type { EvmPort } from "./port.js";

export class EvmRevertError extends Error {
  constructor(
    message: string,
    readonly errorName: string | undefined,
    readonly args: readonly unknown[] | undefined,
  ) {
    super(message);
    this.name = "EvmRevertError";
  }
}

/** The transaction was broadcast but is not mined yet; call send() again later with the same key. */
export class EvmPendingError extends Error {
  constructor(
    readonly key: string,
    readonly hash: Hex,
  ) {
    super(`transaction ${key} (${hash}) pending`);
    this.name = "EvmPendingError";
  }
}

export interface SendResult {
  hash: Hex;
  status: "success" | "reverted";
  blockNumber: bigint;
  receipt: TransactionReceipt;
}

/** What the bridge needs to write to Base: exactly-once sends keyed by an idempotency key. */
export interface TxSender {
  send(key: string, call: { to: Address; data: Hex; value?: bigint }, opts?: { requireLease?: boolean }): Promise<SendResult>;
  lookup(key: string): Promise<SendResult | undefined>;
}

/** Async mutex so only one transaction is signed and broadcast at a time (nonce safety). */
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

/** Extract a custom error name from a viem error, decoding against the given ABIs. */
export function revertInfo(e: unknown, abis: readonly Abi[]): { name?: string; args?: readonly unknown[]; message: string } {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName) {
      return { name: revert.data.errorName, args: revert.data.args, message: e.shortMessage };
    }
    const raw = e.walk((x) => typeof (x as { data?: unknown }).data === "string" && ((x as { data: string }).data as string).startsWith("0x"));
    const data = (raw as { data?: Hex } | null)?.data;
    if (data && data.length >= 10) {
      for (const abi of abis) {
        try {
          const d = decodeErrorResult({ abi, data });
          return { name: d.errorName, args: d.args, message: e.shortMessage };
        } catch {
          // try next abi
        }
      }
    }
    return { message: e.shortMessage };
  }
  return { message: errMsg(e) };
}

/**
 * Exactly-once Base transactions. Every transaction has a caller-chosen idempotency key. The
 * signed raw transaction is persisted before it is broadcast; a restart rebroadcasts the same raw
 * transaction (same nonce), so a key can never execute twice. If the nonce was consumed by a
 * different transaction the stored one can never be mined and a fresh one is signed.
 */
export class EvmTxSender implements TxSender {
  private readonly mutex = new Mutex();

  constructor(
    private readonly store: Store,
    private readonly port: EvmPort,
    private readonly log: Logger,
    private readonly opts: { leaseGuard: () => void; abis: readonly Abi[]; receiptTimeoutMs?: number },
  ) {}

  /** Look up a previous result for `key` without sending anything. */
  async lookup(key: string): Promise<SendResult | undefined> {
    const row = this.store.getEvmTx(key);
    if (!row?.hash) return undefined;
    try {
      const receipt = await this.port.publicClient.getTransactionReceipt({ hash: row.hash as Hex });
      return { hash: receipt.transactionHash, status: receipt.status, blockNumber: receipt.blockNumber, receipt };
    } catch {
      return undefined;
    }
  }

  async send(
    key: string,
    call: { to: Address; data: Hex; value?: bigint },
    opts: { requireLease?: boolean } = {},
  ): Promise<SendResult> {
    return this.mutex.run(async () => {
      const pc = this.port.publicClient;
      const existing = this.store.getEvmTx(key);

      if (existing?.hash && existing.raw) {
        const receipt = await pc.getTransactionReceipt({ hash: existing.hash as Hex }).catch(() => undefined);
        if (receipt) return this.finish(key, existing.nonce, existing.raw, receipt);
        const minedNonce = await pc.getTransactionCount({ address: this.port.account, blockTag: "latest" });
        if (existing.nonce !== null && minedNonce > existing.nonce) {
          // The nonce is used. Before concluding ours was dropped, make sure our own transaction is
          // not simply mined with a receipt the node has not indexed yet (re-signing would double execute).
          const ours = await pc.getTransaction({ hash: existing.hash as Hex }).catch(() => undefined);
          if (ours?.blockNumber) {
            const r = await pc.waitForTransactionReceipt({ hash: existing.hash as Hex, timeout: 30_000 });
            return this.finish(key, existing.nonce, existing.raw, r);
          }
          if (ours) throw new EvmPendingError(key, existing.hash as Hex);
          // Nonce consumed by another transaction: ours can never be mined. Re-sign below.
          this.log.warn("stored transaction dropped (nonce consumed); re-signing", { key, hash: existing.hash, nonce: existing.nonce });
          this.store.putEvmTx({ ...existing, status: "dropped", error: "nonce consumed by another transaction" });
        } else {
          if (opts.requireLease !== false) this.opts.leaseGuard();
          await pc.sendRawTransaction({ serializedTransaction: existing.raw as Hex }).catch((e) => {
            this.log.debug("rebroadcast", { key, err: errMsg(e) });
          });
          this.store.putEvmTx({ ...existing, status: "sent" });
          return this.wait(key, existing.nonce, existing.raw, existing.hash as Hex);
        }
      }

      if (opts.requireLease !== false) this.opts.leaseGuard();
      let gas: bigint;
      try {
        gas = await pc.estimateGas({ account: this.port.account, to: call.to, data: call.data, value: call.value ?? 0n });
      } catch (e) {
        const info = revertInfo(e, this.opts.abis);
        throw new EvmRevertError(`${key}: ${info.name ?? info.message}`, info.name, info.args);
      }
      const fees = await pc.estimateFeesPerGas();
      const nonce = await pc.getTransactionCount({ address: this.port.account, blockTag: "pending" });
      const raw = await this.port.signTransaction({
        type: "eip1559",
        chainId: this.port.chainId,
        nonce,
        to: call.to,
        data: call.data,
        value: call.value ?? 0n,
        gas: (gas * 12n) / 10n + 10_000n,
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
      const hash = keccak256(raw);
      // Persist before broadcast: from here on the key is bound to this nonce.
      this.store.putEvmTx({ key, nonce, raw, hash, status: "signed", block: null, error: null });
      await pc.sendRawTransaction({ serializedTransaction: raw });
      this.store.putEvmTx({ key, nonce, raw, hash, status: "sent", block: null, error: null });
      this.log.info("sent transaction", { key, hash, nonce });
      return this.wait(key, nonce, raw, hash);
    });
  }

  private async wait(key: string, nonce: number | null, raw: string, hash: Hex): Promise<SendResult> {
    try {
      const receipt = await this.port.publicClient.waitForTransactionReceipt({ hash, timeout: this.opts.receiptTimeoutMs ?? 90_000 });
      return this.finish(key, nonce, raw, receipt);
    } catch (e) {
      this.log.warn("receipt not available yet", { key, hash, err: errMsg(e) });
      throw new EvmPendingError(key, hash);
    }
  }

  private finish(key: string, nonce: number | null, raw: string, receipt: TransactionReceipt): SendResult {
    this.store.putEvmTx({
      key,
      nonce,
      raw,
      hash: receipt.transactionHash,
      status: receipt.status === "success" ? "confirmed" : "reverted",
      block: Number(receipt.blockNumber),
      error: receipt.status === "success" ? null : "reverted",
    });
    return { hash: receipt.transactionHash, status: receipt.status, blockNumber: receipt.blockNumber, receipt };
  }
}

