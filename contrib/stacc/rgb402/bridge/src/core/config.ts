import { getAddress, isAddress, type Address } from "viem";

/**
 * Configuration is split in two:
 *
 *  - BridgeRules: the covenant ruleset parameters. They define what the bridge will and will not do
 *    (prices, confirmation depths, lightning policy, asset naming). When mounted as a covenant these
 *    are part of the hashed ruleset, so changing them changes the covenant hash and its keys.
 *  - BridgeInfra: where things are (RLN URL, unlock settings, RPC, facilitator URL, dirs). Supplied by
 *    the host or the standalone env loader; not part of the ruleset.
 *
 * Nothing in core/ reads process.env. Both objects are built by parse functions from plain JSON.
 */

export interface BridgeRules {
  chain: {
    chainId: number;
    factory: Address;
    usdc: Address;
    /** Blocks to wait before acting on a Base event (BridgeOut). */
    confirmations: number;
    /** First block to scan for factory/token logs. */
    factoryDeployBlock: bigint;
    /** Max block range per eth_getLogs. */
    logChunk: bigint;
  };
  bitcoin: {
    /** Confirmations required for on-chain RGB and BTC deposits (rgbinvoice min_confirmations). */
    minConfirmations: number;
    /** sat/vB for sendrgb, sendbtc, createutxos, inflate. */
    feeRate: number;
    /** Sats attached to witness RGB recipients when paying a witness invoice. */
    witnessAmountSat: number;
    /** Use witness (true) or blinded-UTXO (false) receive for on-chain RGB deposit invoices. */
    rgbInvoiceWitness: boolean;
    /** UTXOs to create when RLN reports NoAvailableUtxos. */
    createUtxosNum: number;
  };
  deposits: {
    /** Lifetime of deposit invoices / addresses in seconds. */
    expirySec: number;
  };
  pricing: {
    /** Flow A fee (POST /v1/in), USDC base units. */
    inFeeUsdc: bigint;
    /** Flow D fee (POST /v1/rgb-to-usdc), USDC base units. */
    rgbToUsdcFeeUsdc: bigint;
    /** Flow C fee (POST /v1/usdc-to-rgb): fixed USDC base units plus bps of the amount. */
    usdcToRgbFeeUsdc: bigint;
    usdcToRgbFeeBps: bigint;
    /** Flow B2 fee (POST /v1/out), in the wrapped token itself: max(min, ceil(amount * bps / 10000)). */
    outFeeBps: bigint;
    outFeeMin: bigint;
    /**
     * Fee for the fee-only endpoints (A and D) when paid with an rgb402 wrapped token instead of USDC,
     * per rgbAssetId ("btc" for wrapped BTC), in that token's base units. There is no price oracle:
     * these are ruleset constants.
     */
    tokenFees: Record<string, bigint>;
    /** Fee for wrapped tokens not listed in tokenFees; null means unlisted tokens are not accepted. */
    tokenFeeDefault: bigint | null;
  };
  mirror: {
    /** RGB IFA asset that mirrors USDC held by the bridge (flows C and D). */
    name: string;
    ticker: string;
    /** Inflation rights created at issuance (max supply beyond the first issuance). */
    inflationCap: bigint;
  };
  btcToken: { name: string; symbol: string };
  lightning: {
    /** RLN refuses RGB Lightning invoices below this (HTLC_MIN_MSAT, verified on regtest). */
    htlcMinMsat: bigint;
    /** Max sats (msat) the bridge attaches to an RGB Lightning payout. Invoices asking more are refused. */
    maxRgbPayoutMsat: bigint;
    /** Attempts for a Lightning payout before the withdrawal fails (each attempt only after the previous Failed). */
    maxPaymentAttempts: number;
  };
  anchor: {
    leaseDurationSec: number;
    leaseRenewSec: number;
    leaseSafetySec: number;
    checkpoints: boolean;
  };
  x402: {
    maxTimeoutSeconds: number;
    /** Self-facilitator: minimum remaining validity of an EIP-3009 authorization at verify time. */
    minValiditySec: number;
  };
  /** Seconds a "paying" withdrawal with no RLN trace must age before it is retried. */
  reconcileGraceSec: number;
  /** Debounce for the backup + checkpoint cycle after Bitcoin-side changes. */
  backupDebounceMs: number;
}

export interface BridgeInfra {
  codeVersion: string;
  /** Public base URL used in x402 resource descriptors. Optional; request URL is used otherwise. */
  publicUrl?: string;
  rln: {
    unlock: {
      chainSync:
        | { mode: "BlockSync"; bitcoindRpcUsername: string; bitcoindRpcPassword: string; bitcoindRpcHost: string; bitcoindRpcPort: number }
        | { mode: "TransactionSync"; indexerUrl: string };
      indexerUrl: string;
      announceAddresses: string[];
      announceAlias?: string;
    };
    /** RGB proxy transport endpoint placed in invoices (rpc://host:port/json-rpc). */
    proxyEndpoint: string;
    /** Directory where RLN writes /backup files, as a path inside the RLN container. */
    backupDirInRln: string;
  };
  /** Esplora base URL, used only to fetch raw transactions for on-chain BTC deposit attribution. */
  esploraUrl?: string;
  /** x402 facilitator for USDC payments: a URL, or "self" (local chains only). */
  facilitator: { kind: "url"; url: string } | { kind: "self" };
  pollIntervalMs: number;
}

export const BASE_SEPOLIA_CHAIN_ID = 84532;
export const BASE_SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as Address;
export const DEFAULT_FACILITATOR_URL = "https://x402.org/facilitator";
export const HTLC_MIN_MSAT = 3_000_000n;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

type Json = Record<string, unknown>;

function obj(v: unknown, path: string): Json {
  if (v === undefined || v === null) return {};
  if (typeof v !== "object" || Array.isArray(v)) throw new ConfigError(`${path} must be an object`);
  return v as Json;
}
function int(v: unknown, def: number | undefined, path: string, min = 0): number {
  if (v === undefined || v === null || v === "") {
    if (def === undefined) throw new ConfigError(`${path} is required`);
    return def;
  }
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min) throw new ConfigError(`${path} must be an integer >= ${min}`);
  return n;
}
function bigu(v: unknown, def: bigint | undefined, path: string): bigint {
  if (v === undefined || v === null || v === "") {
    if (def === undefined) throw new ConfigError(`${path} is required`);
    return def;
  }
  const s = typeof v === "bigint" ? v.toString() : typeof v === "number" && Number.isSafeInteger(v) ? String(v) : v;
  if (typeof s !== "string" || !/^\d+$/.test(s)) throw new ConfigError(`${path} must be a non-negative integer string`);
  return BigInt(s);
}
function str(v: unknown, def: string | undefined, path: string): string {
  if (v === undefined || v === null || v === "") {
    if (def === undefined) throw new ConfigError(`${path} is required`);
    return def;
  }
  if (typeof v !== "string") throw new ConfigError(`${path} must be a string`);
  return v;
}
function bool(v: unknown, def: boolean, path: string): boolean {
  if (v === undefined || v === null || v === "") return def;
  if (typeof v === "boolean") return v;
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  throw new ConfigError(`${path} must be a boolean`);
}
function addr(v: unknown, def: Address | undefined, path: string): Address {
  const s = str(v, def, path);
  if (!isAddress(s, { strict: false })) throw new ConfigError(`${path} must be an EVM address`);
  return getAddress(s);
}

/** Parse covenant ruleset params (plain JSON; bigints as decimal strings) into BridgeRules. */
export function parseBridgeRules(input: unknown): BridgeRules {
  const p = obj(input, "params");
  const chain = obj(p.chain, "chain");
  const chainId = int(chain.chainId, BASE_SEPOLIA_CHAIN_ID, "chain.chainId", 1);
  const bitcoin = obj(p.bitcoin, "bitcoin");
  const deposits = obj(p.deposits, "deposits");
  const pricing = obj(p.pricing, "pricing");
  const mirror = obj(p.mirror, "mirror");
  const btcToken = obj(p.btcToken, "btcToken");
  const lightning = obj(p.lightning, "lightning");
  const anchor = obj(p.anchor, "anchor");
  const x402 = obj(p.x402, "x402");

  const tokenFeesIn = obj(pricing.tokenFees ?? { btc: "20" }, "pricing.tokenFees");
  const tokenFees: Record<string, bigint> = {};
  for (const [k, v] of Object.entries(tokenFeesIn)) tokenFees[k] = bigu(v, undefined, `pricing.tokenFees.${k}`);

  const rules: BridgeRules = {
    chain: {
      chainId,
      factory: addr(chain.factory, undefined, "chain.factory"),
      usdc: addr(chain.usdc, chainId === BASE_SEPOLIA_CHAIN_ID ? BASE_SEPOLIA_USDC : undefined, "chain.usdc"),
      confirmations: int(chain.confirmations, 2, "chain.confirmations"),
      factoryDeployBlock: bigu(chain.factoryDeployBlock, 0n, "chain.factoryDeployBlock"),
      logChunk: bigu(chain.logChunk, 2000n, "chain.logChunk"),
    },
    bitcoin: {
      minConfirmations: int(bitcoin.minConfirmations, 1, "bitcoin.minConfirmations", 1),
      feeRate: int(bitcoin.feeRate, 5, "bitcoin.feeRate", 1),
      witnessAmountSat: int(bitcoin.witnessAmountSat, 1000, "bitcoin.witnessAmountSat", 330),
      rgbInvoiceWitness: bool(bitcoin.rgbInvoiceWitness, false, "bitcoin.rgbInvoiceWitness"),
      createUtxosNum: int(bitcoin.createUtxosNum, 5, "bitcoin.createUtxosNum", 1),
    },
    deposits: { expirySec: int(deposits.expirySec, 3600, "deposits.expirySec", 60) },
    pricing: {
      inFeeUsdc: bigu(pricing.inFeeUsdc, 10_000n, "pricing.inFeeUsdc"),
      rgbToUsdcFeeUsdc: bigu(pricing.rgbToUsdcFeeUsdc, 10_000n, "pricing.rgbToUsdcFeeUsdc"),
      usdcToRgbFeeUsdc: bigu(pricing.usdcToRgbFeeUsdc, 10_000n, "pricing.usdcToRgbFeeUsdc"),
      usdcToRgbFeeBps: bigu(pricing.usdcToRgbFeeBps, 0n, "pricing.usdcToRgbFeeBps"),
      outFeeBps: bigu(pricing.outFeeBps, 10n, "pricing.outFeeBps"),
      outFeeMin: bigu(pricing.outFeeMin, 1n, "pricing.outFeeMin"),
      tokenFees,
      tokenFeeDefault: pricing.tokenFeeDefault === null ? null : bigu(pricing.tokenFeeDefault, 1n, "pricing.tokenFeeDefault"),
    },
    mirror: {
      name: str(mirror.name, "USDC.rgb402", "mirror.name"),
      ticker: str(mirror.ticker, "USDCR", "mirror.ticker"),
      inflationCap: bigu(mirror.inflationCap, 1_000_000_000_000_000n, "mirror.inflationCap"),
    },
    btcToken: { name: str(btcToken.name, "Bitcoin", "btcToken.name"), symbol: str(btcToken.symbol, "BTC", "btcToken.symbol") },
    lightning: {
      htlcMinMsat: bigu(lightning.htlcMinMsat, HTLC_MIN_MSAT, "lightning.htlcMinMsat"),
      maxRgbPayoutMsat: bigu(lightning.maxRgbPayoutMsat, HTLC_MIN_MSAT, "lightning.maxRgbPayoutMsat"),
      maxPaymentAttempts: int(lightning.maxPaymentAttempts, 3, "lightning.maxPaymentAttempts", 1),
    },
    anchor: {
      leaseDurationSec: int(anchor.leaseDurationSec, 180, "anchor.leaseDurationSec", 30),
      leaseRenewSec: int(anchor.leaseRenewSec, 45, "anchor.leaseRenewSec", 5),
      leaseSafetySec: int(anchor.leaseSafetySec, 30, "anchor.leaseSafetySec", 1),
      checkpoints: bool(anchor.checkpoints, true, "anchor.checkpoints"),
    },
    x402: {
      maxTimeoutSeconds: int(x402.maxTimeoutSeconds, 300, "x402.maxTimeoutSeconds", 30),
      minValiditySec: int(x402.minValiditySec, 30, "x402.minValiditySec", 5),
    },
    reconcileGraceSec: int(p.reconcileGraceSec, 600, "reconcileGraceSec", 0),
    backupDebounceMs: int(p.backupDebounceMs, 1500, "backupDebounceMs", 0),
  };

  if (!/^[A-Z][A-Z0-9]{0,7}$/.test(rules.mirror.ticker)) throw new ConfigError("mirror.ticker must be 1-8 uppercase alphanumerics (RGB ticker rules)");
  if (rules.mirror.name.length < 1 || rules.mirror.name.length > 40) throw new ConfigError("mirror.name must be 1-40 chars");
  if (Buffer.byteLength(rules.btcToken.name) > 31) throw new ConfigError("btcToken.name must be at most 31 bytes (EIP-712 short string)");
  if (rules.lightning.htlcMinMsat < HTLC_MIN_MSAT) throw new ConfigError(`lightning.htlcMinMsat cannot be below RLN HTLC_MIN_MSAT (${HTLC_MIN_MSAT})`);
  if (rules.lightning.maxRgbPayoutMsat < rules.lightning.htlcMinMsat) throw new ConfigError("lightning.maxRgbPayoutMsat must be >= htlcMinMsat");
  if (rules.anchor.leaseRenewSec + rules.anchor.leaseSafetySec >= rules.anchor.leaseDurationSec)
    throw new ConfigError("anchor: leaseRenewSec + leaseSafetySec must be < leaseDurationSec");
  return rules;
}

/** Parse infrastructure settings (from the host, or from env in standalone mode). */
export function parseBridgeInfra(input: unknown): BridgeInfra {
  const p = obj(input, "infra");
  const rln = obj(p.rln, "rln");
  const unlock = obj(rln.unlock, "rln.unlock");
  const cs = obj(unlock.chainSync, "rln.unlock.chainSync");
  const mode = str(cs.mode, "BlockSync", "rln.unlock.chainSync.mode");
  const chainSync: BridgeInfra["rln"]["unlock"]["chainSync"] =
    mode === "BlockSync"
      ? {
          mode,
          bitcoindRpcUsername: str(cs.bitcoindRpcUsername, undefined, "rln.unlock.chainSync.bitcoindRpcUsername"),
          bitcoindRpcPassword: str(cs.bitcoindRpcPassword, undefined, "rln.unlock.chainSync.bitcoindRpcPassword"),
          bitcoindRpcHost: str(cs.bitcoindRpcHost, undefined, "rln.unlock.chainSync.bitcoindRpcHost"),
          bitcoindRpcPort: int(cs.bitcoindRpcPort, undefined, "rln.unlock.chainSync.bitcoindRpcPort", 1),
        }
      : mode === "TransactionSync"
        ? { mode, indexerUrl: str(cs.indexerUrl, undefined, "rln.unlock.chainSync.indexerUrl") }
        : (() => {
            throw new ConfigError("rln.unlock.chainSync.mode must be BlockSync or TransactionSync");
          })();
  const announce = unlock.announceAddresses;
  if (announce !== undefined && (!Array.isArray(announce) || announce.some((a) => typeof a !== "string")))
    throw new ConfigError("rln.unlock.announceAddresses must be a string array");
  const fac = p.facilitator;
  let facilitator: BridgeInfra["facilitator"];
  if (fac === "self") facilitator = { kind: "self" };
  else facilitator = { kind: "url", url: str(fac, DEFAULT_FACILITATOR_URL, "facilitator") };

  return {
    codeVersion: str(p.codeVersion, "dev", "codeVersion"),
    publicUrl: p.publicUrl === undefined || p.publicUrl === "" ? undefined : str(p.publicUrl, undefined, "publicUrl").replace(/\/+$/, ""),
    rln: {
      unlock: {
        chainSync,
        indexerUrl: str(unlock.indexerUrl, undefined, "rln.unlock.indexerUrl"),
        announceAddresses: (announce as string[] | undefined) ?? [],
        announceAlias: unlock.announceAlias === undefined || unlock.announceAlias === "" ? undefined : str(unlock.announceAlias, undefined, "rln.unlock.announceAlias"),
      },
      proxyEndpoint: str(rln.proxyEndpoint, undefined, "rln.proxyEndpoint"),
      backupDirInRln: str(rln.backupDirInRln, "/backup", "rln.backupDirInRln"),
    },
    esploraUrl: p.esploraUrl === undefined || p.esploraUrl === "" ? undefined : str(p.esploraUrl, undefined, "esploraUrl").replace(/\/+$/, ""),
    facilitator,
    pollIntervalMs: int(p.pollIntervalMs, 5000, "pollIntervalMs", 100),
  };
}

/** JSON Schema of the covenant params (BridgeRules input). Bigints are decimal strings. */
export const bridgeParamsSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://rgb402/covenants/bridge/params.json",
  title: "rgb402 bridge covenant params",
  type: "object",
  additionalProperties: false,
  required: ["chain"],
  properties: {
    chain: {
      type: "object",
      additionalProperties: false,
      required: ["chainId", "factory"],
      properties: {
        chainId: { type: "integer", minimum: 1 },
        factory: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
        usdc: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
        confirmations: { type: "integer", minimum: 0 },
        factoryDeployBlock: { type: "string", pattern: "^\\d+$" },
        logChunk: { type: "string", pattern: "^\\d+$" },
      },
    },
    bitcoin: {
      type: "object",
      additionalProperties: false,
      properties: {
        minConfirmations: { type: "integer", minimum: 1 },
        feeRate: { type: "integer", minimum: 1 },
        witnessAmountSat: { type: "integer", minimum: 330 },
        rgbInvoiceWitness: { type: "boolean" },
        createUtxosNum: { type: "integer", minimum: 1 },
      },
    },
    deposits: { type: "object", additionalProperties: false, properties: { expirySec: { type: "integer", minimum: 60 } } },
    pricing: {
      type: "object",
      additionalProperties: false,
      properties: {
        inFeeUsdc: { type: "string", pattern: "^\\d+$" },
        rgbToUsdcFeeUsdc: { type: "string", pattern: "^\\d+$" },
        usdcToRgbFeeUsdc: { type: "string", pattern: "^\\d+$" },
        usdcToRgbFeeBps: { type: "string", pattern: "^\\d+$" },
        outFeeBps: { type: "string", pattern: "^\\d+$" },
        outFeeMin: { type: "string", pattern: "^\\d+$" },
        tokenFees: { type: "object", additionalProperties: { type: "string", pattern: "^\\d+$" } },
        tokenFeeDefault: { anyOf: [{ type: "string", pattern: "^\\d+$" }, { type: "null" }] },
      },
    },
    mirror: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 1, maxLength: 40 },
        ticker: { type: "string", pattern: "^[A-Z][A-Z0-9]{0,7}$" },
        inflationCap: { type: "string", pattern: "^\\d+$" },
      },
    },
    btcToken: { type: "object", additionalProperties: false, properties: { name: { type: "string" }, symbol: { type: "string" } } },
    lightning: {
      type: "object",
      additionalProperties: false,
      properties: {
        htlcMinMsat: { type: "string", pattern: "^\\d+$" },
        maxRgbPayoutMsat: { type: "string", pattern: "^\\d+$" },
        maxPaymentAttempts: { type: "integer", minimum: 1 },
      },
    },
    anchor: {
      type: "object",
      additionalProperties: false,
      properties: {
        leaseDurationSec: { type: "integer", minimum: 30 },
        leaseRenewSec: { type: "integer", minimum: 5 },
        leaseSafetySec: { type: "integer", minimum: 1 },
        checkpoints: { type: "boolean" },
      },
    },
    x402: {
      type: "object",
      additionalProperties: false,
      properties: { maxTimeoutSeconds: { type: "integer", minimum: 30 }, minValiditySec: { type: "integer", minimum: 5 } },
    },
    reconcileGraceSec: { type: "integer", minimum: 0 },
    backupDebounceMs: { type: "integer", minimum: 0 },
  },
} as const;

