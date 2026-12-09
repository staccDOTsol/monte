import { createHash, randomBytes } from "node:crypto";
import type { CheckpointManager } from "../anchor/checkpoint.js";
import type { Store } from "../db/store.js";
import { errMsg, type Logger } from "../log.js";
import { isRlnError } from "../rln/client.js";
import type { GatedRln } from "../rln/gate.js";
import type { UnlockRequest } from "../rln/types.js";
import { seal } from "./crypto.js";
import type { BackupStore } from "./store.js";

/** Access to the directory RLN writes /backup files into (a volume shared with the bridge). */
export interface RlnBackupFiles {
  read(name: string): Promise<Uint8Array>;
  remove(name: string): Promise<void>;
}

/**
 * After every Bitcoin-side state change: RLN /backup (which RLN only allows while the node is
 * locked, so this is lock -> backup -> unlock under an exclusive gate), seal the archive with the
 * TEE backup key, store it, journal its digest, then anchor the journal head on Base with
 * checkpoint(seq, root). Requests arriving while a cycle runs are coalesced into the next cycle,
 * so every change is covered by a backup and a checkpoint that both happen after it.
 */
export class StateSync {
  private dirty = false;
  private reasons = new Set<string>();
  private running: Promise<void> | undefined;
  private timer: NodeJS.Timeout | undefined;
  lastBackupAt: number | undefined;
  lastCheckpointAt: number | undefined;
  lastError: string | undefined;

  constructor(
    private readonly deps: {
      gated: GatedRln;
      files: RlnBackupFiles;
      backupDirInRln: string;
      password: string;
      unlockRequest: UnlockRequest;
      backupKey: Uint8Array;
      backupStore: BackupStore;
      store: Store;
      checkpoints: CheckpointManager | undefined;
      leaseGuard: () => void;
      debounceMs: number;
      log: Logger;
    },
  ) {}

  get pending(): boolean {
    return this.dirty;
  }

  /** A lock -> backup -> unlock (+ checkpoint) cycle is running right now (RLN may be locked). */
  get busy(): boolean {
    return this.running !== undefined;
  }

  /** Mark Bitcoin-side state as changed; a backup + checkpoint cycle will follow. */
  request(reason: string): void {
    this.dirty = true;
    this.reasons.add(reason);
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush().catch(() => undefined);
    }, this.deps.debounceMs);
    this.timer.unref?.();
  }

  /** Run a cycle now if one is due (also called from the worker tick as a retry path). */
  async flush(): Promise<void> {
    if (this.running) return this.running;
    if (!this.dirty) return;
    this.running = this.cycle().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async cycle(): Promise<void> {
    const { log } = this.deps;
    const reasons = [...this.reasons];
    this.dirty = false;
    this.reasons.clear();
    try {
      this.deps.leaseGuard();
      await this.backupOnce(reasons);
      if (this.deps.checkpoints) {
        await this.deps.checkpoints.checkpoint();
        this.lastCheckpointAt = Date.now();
      }
      this.lastError = undefined;
    } catch (e) {
      this.lastError = errMsg(e);
      log.error("backup/checkpoint cycle failed; will retry", { err: this.lastError, reasons });
      this.dirty = true;
      for (const r of reasons) this.reasons.add(r);
      throw e;
    }
  }

  private async backupOnce(reasons: string[]): Promise<void> {
    const { gated, files, backupDirInRln, password, unlockRequest, backupKey, backupStore, store, log } = this.deps;
    const name = `rgb402-${Date.now()}-${randomBytes(4).toString("hex")}.rlnbackup`;
    const pathInRln = `${backupDirInRln.replace(/\/+$/, "")}/${name}`;

    const archive = await gated.exclusive(async (raw) => {
      try {
        await raw.lock();
      } catch (e) {
        if (!isRlnError(e, "LockedNode")) throw e;
      }
      try {
        await raw.backup({ backup_path: pathInRln, password });
      } finally {
        try {
          await raw.unlock(unlockRequest);
        } catch (e) {
          if (!isRlnError(e, "AlreadyUnlocked")) {
            log.error("RLN unlock after backup failed", { err: errMsg(e) });
            throw e;
          }
        }
      }
      return files.read(name);
    });
    await files.remove(name).catch((e) => log.warn("could not remove plaintext RLN backup file", { name, err: errMsg(e) }));

    const sealed = seal(backupKey, "rln-backup", archive);
    const digest = createHash("sha256").update(sealed).digest("hex");
    const head = store.journalHead();
    const key = `rln/${String(head.seq + 1).padStart(10, "0")}-${digest.slice(0, 16)}.rlnbackup.sealed`;
    const { location } = await backupStore.put(key, sealed);
    store.tx(() => {
      const j = store.appendJournal({ type: "rln.backup", sha256: digest, key, size: sealed.length, reasons });
      store.recordBackup(j.seq, digest, location, sealed.length);
    });
    this.lastBackupAt = Date.now();
    log.info("RLN backup sealed and stored", { key, size: sealed.length, reasons });
  }
}

