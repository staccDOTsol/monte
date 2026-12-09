import { createHash } from "node:crypto";
import type { BridgeInfra } from "../config.js";
import { seal } from "../backup/crypto.js";
import type { BackupStore } from "../backup/store.js";
import type { Store } from "../db/store.js";
import { errMsg, type Logger } from "../log.js";
import { isRlnError } from "./client.js";
import type { NodeInfoResponse, RlnApi, UnlockRequest } from "./types.js";

export type NodeStatus = "unknown" | "ready" | "locked" | "uninitialized" | "state_missing" | "unreachable";

export function buildUnlockRequest(infra: BridgeInfra, password: string): UnlockRequest {
  const u = infra.rln.unlock;
  return {
    password,
    ldk_chain_sync:
      u.chainSync.mode === "BlockSync"
        ? {
            mode: "BlockSync",
            config: {
              bitcoind_rpc_username: u.chainSync.bitcoindRpcUsername,
              bitcoind_rpc_password: u.chainSync.bitcoindRpcPassword,
              bitcoind_rpc_host: u.chainSync.bitcoindRpcHost,
              bitcoind_rpc_port: u.chainSync.bitcoindRpcPort,
            },
          }
        : { mode: "TransactionSync", config: { indexer_url: u.chainSync.indexerUrl } },
    indexer_url: u.indexerUrl,
    announce_addresses: u.announceAddresses,
    announce_alias: u.announceAlias ?? null,
  };
}

const META_SEALED_MNEMONIC = "rln.mnemonic.sealed";

/**
 * First boot: init (TEE-derived password), seal the returned mnemonic with the TEE backup key and
 * store it on the data volume (and in the backup store), then unlock. Later boots: unlock only.
 * If this bridge initialized a node before but RLN now reports NotInitialized, the RLN volume was
 * lost: the bridge refuses to re-init (a fresh wallet would orphan the custodied RGB state) and
 * reports state_missing until the node is restored from a sealed backup.
 */
export class RlnLifecycle {
  status: NodeStatus = "unknown";
  lastError: string | undefined;
  nodeInfo: NodeInfoResponse | undefined;

  constructor(
    private readonly rln: RlnApi,
    private readonly store: Store,
    private readonly backupStore: BackupStore,
    private readonly secrets: { rlnPassword: string; backupKey: Uint8Array },
    private readonly unlockRequest: UnlockRequest,
    private readonly log: Logger,
    private readonly onBitcoinSideChange: (reason: string) => void,
  ) {}

  hasInitialized(): boolean {
    return this.store.getMeta(META_SEALED_MNEMONIC) !== undefined;
  }

  /** Make sure the node is initialized and unlocked. Returns true when ready. */
  async ensureReady(): Promise<boolean> {
    try {
      this.nodeInfo = await this.rln.nodeinfo();
      this.status = "ready";
      this.lastError = undefined;
      return true;
    } catch (e) {
      if (!isRlnError(e)) {
        this.status = "unreachable";
        this.lastError = errMsg(e);
        return false;
      }
      if (!isRlnError(e, "LockedNode", "NotInitialized")) {
        this.lastError = errMsg(e);
        return false;
      }
    }
    try {
      await this.rln.unlock(this.unlockRequest);
    } catch (e) {
      if (isRlnError(e, "NotInitialized")) {
        if (this.hasInitialized()) {
          this.status = "state_missing";
          this.lastError = "RLN reports NotInitialized but this bridge initialized it before: restore from a sealed backup";
          this.log.error(this.lastError);
          return false;
        }
        await this.initialize();
        await this.rln.unlock(this.unlockRequest);
      } else if (!isRlnError(e, "AlreadyUnlocked")) {
        this.status = "locked";
        this.lastError = errMsg(e);
        this.log.error("RLN unlock failed", { err: this.lastError });
        return false;
      }
    }
    this.nodeInfo = await this.rln.nodeinfo();
    this.status = "ready";
    this.lastError = undefined;
    this.log.info("RLN unlocked", { pubkey: this.nodeInfo.pubkey });
    return true;
  }

  private async initialize(): Promise<void> {
    this.log.info("initializing RLN wallet (first boot)");
    const { mnemonic } = await this.rln.init({ password: this.secrets.rlnPassword });
    const sealed = seal(this.secrets.backupKey, "rln-mnemonic", Buffer.from(mnemonic, "utf8"));
    const digest = createHash("sha256").update(sealed).digest("hex");
    this.store.tx(() => {
      this.store.setMeta(META_SEALED_MNEMONIC, sealed.toString("base64"));
      this.store.appendJournal({ type: "rln.init", sealed_mnemonic_sha256: digest });
    });
    await this.backupStore.put("rln/mnemonic.sealed", sealed);
    this.onBitcoinSideChange("rln.init");
  }
}

