import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseBridgeInfra, parseBridgeRules, type BridgeInfra, type BridgeRules } from "../core/config.js";

/**
 * The ONLY place that reads process.env. Produces the same plain-JSON params/infra objects a
 * covenant host would pass, then parses them with the core parsers.
 */

export interface StandaloneSettings {
  rules: BridgeRules;
  infra: BridgeInfra;
  /** Raw params JSON (what would be hashed into a covenant). */
  params: Record<string, unknown>;
  port: number;
  host: string;
  dataDir: string;
  backupDir: string;
  rlnUrl: string;
  rlnToken?: string;
  /** Bridge-side path of the volume RLN writes /backup files into. */
  rlnBackupDirLocal: string;
  evmRpcUrl: string;
  contractsDir?: string;
  dstackSocket: string;
  dstackSimulatorEndpoint?: string;
  devSeed?: string;
  logLevel: "debug" | "info" | "warn" | "error";
}

type Env = Record<string, string | undefined>;

function opt(env: Env, k: string): string | undefined {
  const v = env[k];
  return v === undefined || v.trim() === "" ? undefined : v.trim();
}

function packageVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    for (const p of [join(here, "..", "..", "package.json"), join(here, "..", "package.json")]) {
      try {
        return (JSON.parse(readFileSync(p, "utf8")) as { version: string }).version;
      } catch {
        // next
      }
    }
  } catch {
    // ignore
  }
  return "0.0.0";
}

function prune(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined) continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const inner = prune(v as Record<string, unknown>);
      if (Object.keys(inner).length > 0) out[k] = inner;
    } else out[k] = v;
  }
  return out;
}

export function paramsFromEnv(env: Env): Record<string, unknown> {
  const fromJson = opt(env, "BRIDGE_PARAMS_JSON");
  if (fromJson) return JSON.parse(fromJson) as Record<string, unknown>;
  const tokenFees = opt(env, "FEE_TOKEN_FEES_JSON");
  const tokenDefault = opt(env, "FEE_TOKEN_DEFAULT");
  return prune({
    chain: {
      chainId: opt(env, "CHAIN_ID"),
      factory: opt(env, "FACTORY_ADDRESS"),
      usdc: opt(env, "USDC_ADDRESS"),
      confirmations: opt(env, "BASE_CONFIRMATIONS"),
      factoryDeployBlock: opt(env, "FACTORY_DEPLOY_BLOCK"),
      logChunk: opt(env, "LOG_CHUNK"),
    },
    bitcoin: {
      minConfirmations: opt(env, "BTC_MIN_CONFIRMATIONS"),
      feeRate: opt(env, "BTC_FEE_RATE"),
      witnessAmountSat: opt(env, "WITNESS_AMOUNT_SAT"),
      rgbInvoiceWitness: opt(env, "RGB_INVOICE_WITNESS"),
      createUtxosNum: opt(env, "CREATE_UTXOS_NUM"),
    },
    deposits: { expirySec: opt(env, "DEPOSIT_EXPIRY_SEC") },
    pricing: {
      inFeeUsdc: opt(env, "FEE_IN_USDC"),
      rgbToUsdcFeeUsdc: opt(env, "FEE_RGB_TO_USDC_USDC"),
      usdcToRgbFeeUsdc: opt(env, "FEE_USDC_TO_RGB_USDC"),
      usdcToRgbFeeBps: opt(env, "FEE_USDC_TO_RGB_BPS"),
      outFeeBps: opt(env, "FEE_OUT_BPS"),
      outFeeMin: opt(env, "FEE_OUT_MIN"),
      tokenFees: tokenFees ? (JSON.parse(tokenFees) as Record<string, string>) : undefined,
      tokenFeeDefault: tokenDefault === "none" ? null : tokenDefault,
    },
    mirror: { name: opt(env, "MIRROR_NAME"), ticker: opt(env, "MIRROR_TICKER"), inflationCap: opt(env, "MIRROR_INFLATION_CAP") },
    btcToken: { name: opt(env, "BTC_TOKEN_NAME"), symbol: opt(env, "BTC_TOKEN_SYMBOL") },
    lightning: {
      htlcMinMsat: opt(env, "LN_HTLC_MIN_MSAT"),
      maxRgbPayoutMsat: opt(env, "LN_MAX_RGB_PAYOUT_MSAT"),
      maxPaymentAttempts: opt(env, "LN_MAX_PAYMENT_ATTEMPTS"),
    },
    anchor: {
      leaseDurationSec: opt(env, "LEASE_DURATION_SEC"),
      leaseRenewSec: opt(env, "LEASE_RENEW_SEC"),
      leaseSafetySec: opt(env, "LEASE_SAFETY_SEC"),
      checkpoints: opt(env, "CHECKPOINTS_ENABLED"),
    },
    x402: { maxTimeoutSeconds: opt(env, "X402_MAX_TIMEOUT_SEC"), minValiditySec: opt(env, "X402_MIN_VALIDITY_SEC") },
    reconcileGraceSec: opt(env, "RECONCILE_GRACE_SEC"),
    backupDebounceMs: opt(env, "BACKUP_DEBOUNCE_MS"),
  });
}

export function infraFromEnv(env: Env): Record<string, unknown> {
  const mode = opt(env, "LDK_CHAIN_SYNC") ?? "BlockSync";
  return prune({
    codeVersion: opt(env, "CODE_VERSION") ?? `${packageVersion()}${opt(env, "GIT_COMMIT") ? `+${opt(env, "GIT_COMMIT")}` : ""}`,
    publicUrl: opt(env, "PUBLIC_URL"),
    rln: {
      unlock: {
        chainSync:
          mode === "TransactionSync"
            ? { mode, indexerUrl: opt(env, "LDK_INDEXER_URL") ?? opt(env, "INDEXER_URL") }
            : {
                mode,
                bitcoindRpcUsername: opt(env, "BITCOIND_RPC_USERNAME"),
                bitcoindRpcPassword: opt(env, "BITCOIND_RPC_PASSWORD"),
                bitcoindRpcHost: opt(env, "BITCOIND_RPC_HOST"),
                bitcoindRpcPort: opt(env, "BITCOIND_RPC_PORT"),
              },
        indexerUrl: opt(env, "INDEXER_URL"),
        announceAddresses: opt(env, "ANNOUNCE_ADDRESSES")?.split(",").map((s) => s.trim()).filter(Boolean),
        announceAlias: opt(env, "ANNOUNCE_ALIAS"),
      },
      proxyEndpoint: opt(env, "RGB_PROXY_ENDPOINT"),
      backupDirInRln: opt(env, "RLN_BACKUP_DIR_IN_RLN"),
    },
    esploraUrl: opt(env, "ESPLORA_URL"),
    facilitator: opt(env, "FACILITATOR_URL"),
    pollIntervalMs: opt(env, "POLL_INTERVAL_MS"),
  });
}

export function loadSettings(env: Env = process.env): StandaloneSettings {
  const params = paramsFromEnv(env);
  const rules = parseBridgeRules(params);
  const infra = parseBridgeInfra(infraFromEnv(env));
  const dataDir = resolve(opt(env, "DATA_DIR") ?? "./data");
  const evmRpcUrl = opt(env, "EVM_RPC_URL");
  if (!evmRpcUrl) throw new Error("EVM_RPC_URL is required");
  const level = (opt(env, "LOG_LEVEL") ?? "info") as StandaloneSettings["logLevel"];
  return {
    rules,
    infra,
    params,
    port: Number(opt(env, "PORT") ?? 8402),
    host: opt(env, "HOST") ?? "0.0.0.0",
    dataDir,
    backupDir: resolve(opt(env, "BACKUP_DIR") ?? join(dataDir, "backups")),
    rlnUrl: opt(env, "RLN_URL") ?? "http://127.0.0.1:3101",
    rlnToken: opt(env, "RLN_TOKEN"),
    rlnBackupDirLocal: resolve(opt(env, "RLN_BACKUP_DIR") ?? "/rln-backup"),
    evmRpcUrl,
    contractsDir: opt(env, "CONTRACTS_DIR"),
    dstackSocket: opt(env, "DSTACK_SOCKET") ?? "/var/run/dstack.sock",
    dstackSimulatorEndpoint: opt(env, "DSTACK_SIMULATOR_ENDPOINT"),
    devSeed: opt(env, "DEV_SEED"),
    logLevel: ["debug", "info", "warn", "error"].includes(level) ? level : "info",
  };
}

