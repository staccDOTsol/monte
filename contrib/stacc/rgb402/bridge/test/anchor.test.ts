import { decodeFunctionData, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { CheckpointManager } from "../src/core/anchor/checkpoint.js";
import { LeaseError, LeaseManager } from "../src/core/anchor/lease.js";
import { Store } from "../src/core/db/store.js";
import { factoryAbi } from "../src/core/evm/abi.js";
import type { EvmPort } from "../src/core/evm/port.js";
import type { EvmTxSender } from "../src/core/evm/txSender.js";
import { silentLogger } from "../src/core/log.js";
import { BRIDGE, FACTORY, FakeSender, fakePublicClient } from "./helpers.js";

function port(read: (fn: string) => unknown): EvmPort {
  return { chainId: 84532, account: BRIDGE, publicClient: fakePublicClient({ read }), signTransaction: async () => "0x" };
}

function storeWithJournal(n: number): Store {
  const s = new Store(":memory:");
  for (let i = 0; i < n; i++) s.appendJournal({ type: "test", i });
  return s;
}

describe("freshness anchor: checkpoint(seq, root) and rollback detection", () => {
  it("anchors the journal head with seq = stateSeq + 1 and confirms it", async () => {
    const store = storeWithJournal(3);
    const sender = new FakeSender();
    const cm = new CheckpointManager(store, port((fn) => (fn === "stateSeq" ? 0n : `0x${"00".repeat(32)}`)), sender as unknown as EvmTxSender, FACTORY, silentLogger);
    const res = await cm.checkpoint();
    expect(res?.seq).toBe(1);
    const call = decodeFunctionData({ abi: factoryAbi, data: sender.sent[0]!.data as Hex });
    expect(call.functionName).toBe("checkpoint");
    expect(call.args).toEqual([1n, store.journalHead().root]);
    expect(store.latestCheckpoint()).toMatchObject({ seq: 1, status: "confirmed", journal_seq: 3 });
    // nothing new in the journal: no new checkpoint
    expect(await cm.checkpoint()).toBeUndefined();
  });

  it("refuses to start when the local seq is behind the chain (stale or rolled-back disk)", async () => {
    const store = storeWithJournal(2);
    store.insertCheckpoint(1, 2, store.journalHead().root);
    store.confirmCheckpoint(1, "0xa");
    const cm = new CheckpointManager(store, port((fn) => (fn === "stateSeq" ? 2n : `0x${"11".repeat(32)}`)), new FakeSender() as unknown as EvmTxSender, FACTORY, silentLogger);
    const v = await cm.verifyFreshness();
    expect(v).toMatchObject({ ok: false, reason: "rollback_detected", localSeq: 1, chainSeq: 2 });
  });

  it("detects a fork (same seq, different root) and journal tampering", async () => {
    const store = storeWithJournal(2);
    store.insertCheckpoint(1, 2, store.journalHead().root);
    const cm = new CheckpointManager(store, port((fn) => (fn === "stateSeq" ? 1n : `0x${"22".repeat(32)}`)), new FakeSender() as unknown as EvmTxSender, FACTORY, silentLogger);
    expect(await cm.verifyFreshness()).toMatchObject({ ok: false, reason: "fork_detected" });

    const root = store.journalHead().root;
    const ok = new CheckpointManager(store, port((fn) => (fn === "stateSeq" ? 1n : root)), new FakeSender() as unknown as EvmTxSender, FACTORY, silentLogger);
    expect(await ok.verifyFreshness()).toMatchObject({ ok: true });
    store.db.prepare("UPDATE journal SET event = '{}' WHERE seq = 1").run();
    expect(await ok.verifyFreshness()).toMatchObject({ ok: false, reason: "journal_corrupt" });
  });

  it("accepts a checkpoint persisted locally but not yet mined (resubmitted under the same key)", async () => {
    const store = storeWithJournal(1);
    store.insertCheckpoint(1, 1, store.journalHead().root);
    const sender = new FakeSender();
    const cm = new CheckpointManager(store, port((fn) => (fn === "stateSeq" ? 0n : `0x${"00".repeat(32)}`)), sender as unknown as EvmTxSender, FACTORY, silentLogger);
    expect(await cm.verifyFreshness()).toMatchObject({ ok: true, pending: true });
    await cm.checkpoint();
    expect(sender.sent[0]!.key).toBe(`checkpoint:1:${store.journalHead().root}`);
    expect(store.latestCheckpoint()!.status).toBe("confirmed");
  });

  it("serializes concurrent checkpoint calls", async () => {
    const store = storeWithJournal(1);
    const sender = new FakeSender();
    const cm = new CheckpointManager(store, port(() => 0n), sender as unknown as EvmTxSender, FACTORY, silentLogger);
    store.appendJournal({ type: "x" });
    await Promise.all([cm.checkpoint(), cm.checkpoint(), cm.checkpoint()]);
    expect(store.latestCheckpoint()!.seq).toBe(1);
    expect(sender.sent).toHaveLength(1);
  });
});

describe("single-instance lease: renewLease(instanceId, until)", () => {
  const OPTS = { durationSec: 180, renewSec: 45, safetySec: 30 };

  it("acquires a free lease and guards actions with it", async () => {
    let holder = `0x${"00".repeat(32)}`;
    let expiry = 0n;
    const sender = new FakeSender();
    const lm = new LeaseManager(
      port((fn) => (fn === "instanceId" ? holder : expiry)),
      sender as unknown as EvmTxSender,
      FACTORY,
      OPTS,
      silentLogger,
      `0x${"ab".repeat(32)}`,
    );
    expect(() => lm.assertValid()).toThrow(LeaseError);
    sender.fail = (key) => {
      if (key.startsWith("lease:")) {
        holder = lm.instanceId;
        expiry = BigInt(key.split(":")[2]!);
      }
      return undefined;
    };
    await lm.tick(true);
    expect(lm.status).toBe("held");
    expect(() => lm.assertValid()).not.toThrow();
    const call = decodeFunctionData({ abi: factoryAbi, data: sender.sent[0]!.data as Hex });
    expect(call.functionName).toBe("renewLease");
    expect(call.args[0]).toBe(lm.instanceId);
  });

  it("waits (and refuses to act) while another instance holds an unexpired lease", async () => {
    const other = `0x${"cd".repeat(32)}`;
    const sender = new FakeSender();
    const lm = new LeaseManager(
      port((fn) => (fn === "instanceId" ? other : BigInt(Math.floor(Date.now() / 1000) + 120))),
      sender as unknown as EvmTxSender,
      FACTORY,
      OPTS,
      silentLogger,
    );
    await lm.tick(true);
    expect(lm.status).toBe("held_by_other");
    expect(sender.sent).toHaveLength(0);
    expect(() => lm.assertValid()).toThrow(LeaseError);
  });
});

