import { encodeFunctionData, type Hex } from "viem";
import type { Store } from "../db/store.js";
import { factoryAbi } from "../evm/abi.js";
import type { EvmPort } from "../evm/port.js";
import type { TxSender } from "../evm/txSender.js";
import type { Logger } from "../log.js";

export type FreshnessVerdict =
  | { ok: true; localSeq: number; chainSeq: number; pending: boolean }
  | { ok: false; reason: "rollback_detected" | "fork_detected" | "journal_corrupt" | "inconsistent"; detail: string; localSeq: number; chainSeq: number };

/**
 * Freshness anchor on Base: `checkpoint(seq, root)` with seq == stateSeq + 1. The local database
 * keeps a hash chain over every state transition (Store.appendJournal) and a table of checkpoints;
 * each checkpoint commits the journal head root. A disk restored from an older snapshot has a
 * checkpoint seq below the on-chain stateSeq, which is detected at boot and refuses startup.
 */
export class CheckpointManager {
  lastVerdict: FreshnessVerdict | undefined;
  chainSeq = 0;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: Store,
    private readonly port: EvmPort,
    private readonly sender: TxSender,
    private readonly factory: Hex,
    private readonly log: Logger,
  ) {}

  async readChain(): Promise<{ seq: number; root: Hex }> {
    const pc = this.port.publicClient;
    const [seq, root] = await Promise.all([
      pc.readContract({ address: this.factory, abi: factoryAbi, functionName: "stateSeq" }),
      pc.readContract({ address: this.factory, abi: factoryAbi, functionName: "stateRoot" }),
    ]);
    this.chainSeq = Number(seq);
    return { seq: Number(seq), root };
  }

  /** Boot-time comparison of local state with the on-chain anchor. */
  async verifyFreshness(): Promise<FreshnessVerdict> {
    const chain = await this.readChain();
    const latest = this.store.latestCheckpoint();
    const localSeq = latest?.seq ?? 0;
    const broken = this.store.verifyJournal();
    let verdict: FreshnessVerdict;
    if (broken !== null) {
      verdict = { ok: false, reason: "journal_corrupt", detail: `hash chain broken at seq ${broken}`, localSeq, chainSeq: chain.seq };
    } else if (localSeq < chain.seq) {
      verdict = {
        ok: false,
        reason: "rollback_detected",
        detail: `local checkpoint seq ${localSeq} < on-chain stateSeq ${chain.seq}: this disk is stale or was rolled back`,
        localSeq,
        chainSeq: chain.seq,
      };
    } else if (localSeq === chain.seq) {
      if (latest && latest.root.toLowerCase() !== chain.root.toLowerCase()) {
        verdict = { ok: false, reason: "fork_detected", detail: `root at seq ${localSeq} differs from on-chain stateRoot`, localSeq, chainSeq: chain.seq };
      } else {
        if (latest && latest.status === "pending") this.store.confirmCheckpoint(latest.seq, latest.tx_hash ?? "unknown");
        verdict = { ok: true, localSeq, chainSeq: chain.seq, pending: false };
      }
    } else if (localSeq === chain.seq + 1 && latest?.status === "pending") {
      // Persisted locally, transaction not mined before the restart: resubmitted by the next checkpoint().
      verdict = { ok: true, localSeq, chainSeq: chain.seq, pending: true };
    } else {
      verdict = { ok: false, reason: "inconsistent", detail: `local seq ${localSeq} vs on-chain ${chain.seq}`, localSeq, chainSeq: chain.seq };
    }
    this.lastVerdict = verdict;
    return verdict;
  }

  /**
   * Anchor the current journal head. Idempotent: a pending checkpoint is resubmitted under the same
   * transaction key; a new one is only created when the journal advanced past the last checkpoint.
   */
  async checkpoint(): Promise<{ seq: number; root: string; tx: string } | undefined> {
    const run = this.tail.then(() => this.checkpointOnce());
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async checkpointOnce(): Promise<{ seq: number; root: string; tx: string } | undefined> {
    let cp = this.store.latestCheckpoint();
    if (!cp || cp.status === "confirmed") {
      const head = this.store.journalHead();
      if (cp && head.seq <= cp.journal_seq) return undefined;
      if (head.seq === 0) return undefined;
      cp = this.store.insertCheckpoint((cp?.seq ?? 0) + 1, head.seq, head.root);
    }
    const data = encodeFunctionData({ abi: factoryAbi, functionName: "checkpoint", args: [BigInt(cp.seq), cp.root as Hex] });
    const res = await this.sender.send(`checkpoint:${cp.seq}:${cp.root}`, { to: this.factory, data });
    if (res.status !== "success") {
      const chain = await this.readChain();
      throw new Error(`checkpoint ${cp.seq} reverted (on-chain stateSeq ${chain.seq})`);
    }
    this.store.confirmCheckpoint(cp.seq, res.hash);
    this.chainSeq = cp.seq;
    this.log.info("state checkpoint anchored", { seq: cp.seq, root: cp.root, journalSeq: cp.journal_seq, tx: res.hash });
    return { seq: cp.seq, root: cp.root, tx: res.hash };
  }
}

