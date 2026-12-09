import { mkdirSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { createPublicClient, defineChain, http, type Chain, type PublicClient } from "viem";
import { anvil, baseSepolia } from "viem/chains";
import type { BridgeContext } from "../core/bridge.js";
import { LocalDirBackupStore } from "../core/backup/store.js";
import { EsploraRawTxSource } from "../core/btc/esplora.js";
import { Store } from "../core/db/store.js";
import type { EvmPort } from "../core/evm/port.js";
import type { Logger } from "../core/log.js";
import { RlnClient } from "../core/rln/client.js";
import type { StandaloneSettings } from "./env.js";
import { STANDALONE_KEY_PATHS, type KeyProvider } from "./keys.js";

function chainFor(chainId: number, rpcUrl: string): Chain {
  if (chainId === baseSepolia.id) return baseSepolia;
  if (chainId === anvil.id) return anvil;
  return defineChain({ id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
}

/** Wire the standalone service: SQLite on the data volume, RLN REST, viem, TEE keys. */
export async function buildStandaloneContext(s: StandaloneSettings, keys: KeyProvider, log: Logger): Promise<BridgeContext> {
  mkdirSync(s.dataDir, { recursive: true });
  const store = new Store(join(s.dataDir, "bridge.sqlite"));

  const account = await keys.evmAccount(STANDALONE_KEY_PATHS.evm);
  const rlnPassword = Buffer.from(await keys.key(STANDALONE_KEY_PATHS.rlnPassword)).toString("hex");
  const backupKey = await keys.key(STANDALONE_KEY_PATHS.backup);

  const chain = chainFor(s.rules.chain.chainId, s.evmRpcUrl);
  const publicClient = createPublicClient({ chain, transport: http(s.evmRpcUrl, { retryCount: 3 }) }) as PublicClient;
  const rpcChainId = await publicClient.getChainId();
  if (rpcChainId !== s.rules.chain.chainId) throw new Error(`EVM_RPC_URL is chain ${rpcChainId}, params say ${s.rules.chain.chainId}`);
  const evm: EvmPort = {
    chainId: s.rules.chain.chainId,
    account: account.address,
    publicClient,
    signTransaction: (tx) => account.signTransaction(tx),
  };
  log.info("bridge EVM address", { address: account.address });

  const backupFilesDir = s.rlnBackupDirLocal;
  return {
    rules: s.rules,
    infra: s.infra,
    log,
    store,
    rln: new RlnClient({ baseUrl: s.rlnUrl, token: s.rlnToken }),
    rlnBackupFiles: {
      read: (name) => readFile(join(backupFilesDir, basename(name))),
      remove: (name) => unlink(join(backupFilesDir, basename(name))),
    },
    evm,
    backupStore: new LocalDirBackupStore(s.backupDir),
    secrets: { rlnPassword, backupKey },
    attestation: keys.attestation,
    rawTxSource: s.infra.esploraUrl ? new EsploraRawTxSource(s.infra.esploraUrl) : undefined,
    upstreamFacilitator: s.infra.facilitator.kind === "url" ? new HTTPFacilitatorClient({ url: s.infra.facilitator.url }) : undefined,
    contractsDir: s.contractsDir,
  };
}

