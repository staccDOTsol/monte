import type { RawTxSource } from "../btc/esplora.js";
import type { BridgeInfra, BridgeRules } from "../config.js";
import type { Store } from "../db/store.js";
import type { EvmPort } from "../evm/port.js";
import type { TxSender } from "../evm/txSender.js";
import type { Logger } from "../log.js";
import type { BitcoinNetwork, RlnApi } from "../rln/types.js";
import type { AssetRegistry } from "./assets.js";

/** Everything the flow processors need. Built once by Bridge; tests build it with mocks. */
export interface FlowDeps {
  store: Store;
  rln: RlnApi;
  rules: BridgeRules;
  infra: BridgeInfra;
  log: Logger;
  port: EvmPort;
  sender: TxSender;
  registry: AssetRegistry;
  /** Request a backup + checkpoint cycle after a Bitcoin-side state change. */
  bitcoinSideChanged: (reason: string) => void;
  /**
   * Anchor the journal head on Base right now (checkpoint). Called after a payout intent is
   * persisted and before the Bitcoin-side call, so a disk rolled back to before the intent is
   * detected instead of paying twice.
   */
  anchorNow: () => Promise<void>;
  network: () => BitcoinNetwork;
  nowSec: () => number;
  leaseGuard: () => void;
  rawTx?: RawTxSource;
}

export class FlowError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 402 | 409 | 503 = 400,
  ) {
    super(message);
    this.name = "FlowError";
  }
}

