import { randomBytes } from "node:crypto";
import { encodeFunctionData, type Hex } from "viem";
import { factoryAbi } from "../evm/abi.js";
import type { EvmPort } from "../evm/port.js";
import { EvmPendingError, type TxSender } from "../evm/txSender.js";
import { errMsg, type Logger } from "../log.js";

export class LeaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LeaseError";
  }
}

export type LeaseStatus = "acquiring" | "held" | "held_by_other" | "error";

/**
 * Single-instance lease on the factory (`renewLease(id, until)`). Every instance shares the bridge
 * key, so the contract cannot tell clones apart; the lease is how honest instances coordinate. A
 * fresh random instanceId is generated per process, so a restarted or cloned instance must wait
 * for the previous lease to expire. Nothing on either chain is signed without a valid lease.
 */
export class LeaseManager {
  readonly instanceId: Hex;
  private validUntil = 0n;
  private lastBlockTs = 0n;
  private lastBlockSeenMs = 0;
  private nextRenewAtMs = 0;
  status: LeaseStatus = "acquiring";
  lastError: string | undefined;
  holder: { id: Hex; until: bigint } | undefined;

  constructor(
    private readonly port: EvmPort,
    private readonly sender: TxSender,
    private readonly factory: Hex,
    private readonly opts: { durationSec: number; renewSec: number; safetySec: number },
    private readonly log: Logger,
    instanceId?: Hex,
  ) {
    this.instanceId = instanceId ?? (`0x${randomBytes(32).toString("hex")}` as Hex);
  }

  /** Conservative "now" on chain time: the later of the local clock and the last block time plus elapsed. */
  nowSec(): bigint {
    const local = BigInt(Math.floor(Date.now() / 1000));
    const fromBlock = this.lastBlockTs === 0n ? 0n : this.lastBlockTs + BigInt(Math.floor((performance.now() - this.lastBlockSeenMs) / 1000));
    return local > fromBlock ? local : fromBlock;
  }

  get expiresAt(): bigint {
    return this.validUntil;
  }

  isValid(): boolean {
    return this.status === "held" && this.nowSec() + BigInt(this.opts.safetySec) < this.validUntil;
  }

  /** Throws unless this instance holds a lease that stays valid for at least the safety margin. */
  assertValid(): void {
    if (!this.isValid()) throw new LeaseError(`no valid lease (status ${this.status}, until ${this.validUntil}, now ${this.nowSec()})`);
  }

  private async observeBlock(): Promise<bigint> {
    const block = await this.port.publicClient.getBlock({ blockTag: "latest" });
    this.lastBlockTs = block.timestamp;
    this.lastBlockSeenMs = performance.now();
    return block.timestamp;
  }

  /** Acquire or renew when due. Safe to call on every tick. */
  async tick(force = false): Promise<void> {
    if (!force && performance.now() < this.nextRenewAtMs) return;
    try {
      const pc = this.port.publicClient;
      const blockTs = await this.observeBlock();
      const [holderId, expiry] = await Promise.all([
        pc.readContract({ address: this.factory, abi: factoryAbi, functionName: "instanceId" }),
        pc.readContract({ address: this.factory, abi: factoryAbi, functionName: "leaseExpiry" }),
      ]);
      this.holder = { id: holderId, until: expiry };
      const ours = holderId.toLowerCase() === this.instanceId.toLowerCase();
      if (!ours && blockTs < expiry) {
        this.status = "held_by_other";
        this.validUntil = 0n;
        this.nextRenewAtMs = performance.now() + Math.min(this.opts.renewSec * 1000, Number(expiry - blockTs) * 1000 + 1000);
        this.log.warn("lease held by another instance; waiting", { holder: holderId, until: expiry.toString() });
        return;
      }
      if (ours && expiry > this.validUntil) this.validUntil = expiry;
      const until = blockTs + BigInt(this.opts.durationSec);
      const data = encodeFunctionData({ abi: factoryAbi, functionName: "renewLease", args: [this.instanceId, until] });
      const res = await this.sender.send(`lease:${this.instanceId}:${until}`, { to: this.factory, data }, { requireLease: false });
      if (res.status !== "success") throw new Error(`renewLease reverted (${res.hash})`);
      const confirmed = await pc.readContract({ address: this.factory, abi: factoryAbi, functionName: "instanceId" });
      if (confirmed.toLowerCase() !== this.instanceId.toLowerCase()) throw new Error("lease taken by another instance");
      this.validUntil = until;
      this.status = "held";
      this.lastError = undefined;
      this.nextRenewAtMs = performance.now() + this.opts.renewSec * 1000;
    } catch (e) {
      this.lastError = errMsg(e);
      if (!(e instanceof EvmPendingError)) this.log.error("lease renewal failed", { err: this.lastError });
      if (!this.isValid()) this.status = this.status === "held_by_other" ? "held_by_other" : "error";
      this.nextRenewAtMs = performance.now() + 5_000;
    }
  }

  /** Release on shutdown so a successor does not wait for expiry. */
  async release(): Promise<void> {
    if (this.status !== "held") return;
    try {
      const now = await this.observeBlock();
      const data = encodeFunctionData({ abi: factoryAbi, functionName: "renewLease", args: [this.instanceId, now] });
      await this.sender.send(`lease-release:${this.instanceId}`, { to: this.factory, data }, { requireLease: false });
    } catch (e) {
      this.log.warn("lease release failed", { err: errMsg(e) });
    }
    this.status = "acquiring";
    this.validUntil = 0n;
  }
}

