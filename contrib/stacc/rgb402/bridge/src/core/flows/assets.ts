import { encodeFunctionData, getAbiItem, getAddress, isAddress, parseEventLogs, zeroAddress, type Address, type Hex } from "viem";
import { small } from "../amount.js";
import type { BridgeRules } from "../config.js";
import type { AssetRow, Store } from "../db/store.js";
import { BTC_ASSET_ID, factoryAbi, MAX_TOKEN_NAME_BYTES, tokenAbi } from "../evm/abi.js";
import type { EvmPort } from "../evm/port.js";
import { EvmRevertError, type TxSender } from "../evm/txSender.js";
import { errMsg, type Logger } from "../log.js";
import type { RlnApi } from "../rln/types.js";
import type { PayAsset } from "../x402/pricing.js";

export const MIRROR_PLACEHOLDER = "rgb402:usdc-mirror";
const META_MIRROR_ID = "mirror.asset_id";
const META_FACTORY_CURSOR = "cursor.factory";

export class AssetError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409 | 503 = 400,
  ) {
    super(message);
    this.name = "AssetError";
  }
}

export function isRgbAssetId(s: string): boolean {
  return /^rgb:[0-9A-Za-z~_\-$!]{20,100}$/.test(s);
}

/** Truncate a UTF-8 string to at most `max` bytes without splitting a code point. */
export function truncateUtf8(s: string, max: number): string {
  let out = "";
  for (const ch of s) {
    if (Buffer.byteLength(out + ch) > max) break;
    out += ch;
  }
  return out;
}

export function deriveSymbol(ticker: string | null | undefined, name: string): string {
  const t = (ticker ?? "").trim();
  if (t) return t;
  const fromName = name.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return fromName || "RGB";
}

/**
 * Wrapped token registry: which rgbAssetIds have an RGB402Token on Base, deploying on first use
 * with name/ticker/precision from RLN assetmetadata. Also tracks the USDC mirror IFA asset id.
 */
export class AssetRegistry {
  usdc: PayAsset | undefined;
  private onChange: (() => void) | undefined;

  constructor(
    private readonly store: Store,
    private readonly port: EvmPort,
    private readonly sender: TxSender,
    private readonly rln: RlnApi,
    private readonly rules: BridgeRules,
    private readonly log: Logger,
  ) {}

  onTokensChanged(fn: () => void): void {
    this.onChange = fn;
  }

  get factory(): Address {
    return this.rules.chain.factory;
  }

  mirrorAssetId(): string | undefined {
    return this.store.getMeta(META_MIRROR_ID);
  }

  setMirrorAssetId(id: string): void {
    this.store.tx(() => {
      this.store.setMeta(META_MIRROR_ID, id);
      this.store.appendJournal({ type: "mirror.asset", asset_id: id });
    });
  }

  /** Read USDC's EIP-712 domain and decimals from chain. */
  async loadUsdc(): Promise<PayAsset> {
    const pc = this.port.publicClient;
    const address = this.rules.chain.usdc;
    const [name, decimals] = await Promise.all([
      pc.readContract({ address, abi: tokenAbi, functionName: "name" }),
      pc.readContract({ address, abi: tokenAbi, functionName: "decimals" }),
    ]);
    const version = await pc.readContract({ address, abi: tokenAbi, functionName: "version" }).catch(() => "2");
    const symbol = await pc.readContract({ address, abi: tokenAbi, functionName: "symbol" }).catch(() => "USDC");
    this.usdc = { address, name, version, decimals, symbol };
    return this.usdc;
  }

  deployedTokens(): Array<AssetRow & { token: string }> {
    return this.store.listAssets().filter((a): a is AssetRow & { token: string } => !!a.token);
  }

  payAssets(): PayAsset[] {
    return this.deployedTokens().map((a) => ({ address: getAddress(a.token), name: a.name, version: "1", decimals: a.decimals, rgbAssetId: a.rgb_asset_id, symbol: a.symbol }));
  }

  /** EIP-3009 asset lookup for the self-facilitator. USDC is included only when `includeUsdc`. */
  resolvePayAsset(address: Address, includeUsdc: boolean): PayAsset | undefined {
    if (includeUsdc && this.usdc && this.usdc.address.toLowerCase() === address.toLowerCase()) return this.usdc;
    const row = this.store.getAssetByToken(address);
    if (!row?.token) return undefined;
    return { address: getAddress(row.token), name: row.name, version: "1", decimals: row.decimals, rgbAssetId: row.rgb_asset_id, symbol: row.symbol };
  }

  /** Accepts "btc", an rgbAssetId, or a wrapped token address; returns the asset row if deployed. */
  lookup(assetOrToken: string): AssetRow | undefined {
    if (isAddress(assetOrToken, { strict: false })) return this.store.getAssetByToken(assetOrToken);
    return this.store.getAsset(assetOrToken);
  }

  /** Sync the registry with TokenDeployed events (cursor persisted). */
  async scanFactory(): Promise<void> {
    const pc = this.port.publicClient;
    const head = await pc.getBlockNumber();
    let from = BigInt(this.store.getMeta(META_FACTORY_CURSOR) ?? this.rules.chain.factoryDeployBlock.toString());
    let changed = false;
    while (from <= head) {
      const to = from + this.rules.chain.logChunk - 1n < head ? from + this.rules.chain.logChunk - 1n : head;
      const logs = await pc.getLogs({ address: this.factory, event: getAbiItem({ abi: factoryAbi, name: "TokenDeployed" }), fromBlock: from, toBlock: to });
      for (const log of parseEventLogs({ abi: factoryAbi, eventName: "TokenDeployed", logs })) {
        const { rgbAssetId, token } = log.args;
        if (this.store.getAsset(rgbAssetId)?.token) continue;
        await this.adoptOnchainToken(rgbAssetId, token, log.transactionHash);
        changed = true;
      }
      this.store.setMeta(META_FACTORY_CURSOR, (to + 1n).toString());
      from = to + 1n;
    }
    if (changed) this.onChange?.();
  }

  private async adoptOnchainToken(rgbAssetId: string, token: Address, tx: Hex | null): Promise<AssetRow> {
    const pc = this.port.publicClient;
    const [name, symbol, decimals] = await Promise.all([
      pc.readContract({ address: token, abi: tokenAbi, functionName: "name" }),
      pc.readContract({ address: token, abi: tokenAbi, functionName: "symbol" }),
      pc.readContract({ address: token, abi: tokenAbi, functionName: "decimals" }),
    ]);
    const schema = rgbAssetId === BTC_ASSET_ID ? "btc" : (this.store.getAsset(rgbAssetId)?.schema ?? "unknown");
    this.log.info("wrapped token registered", { rgbAssetId, token });
    return this.store.upsertAsset({ rgb_asset_id: rgbAssetId, token: getAddress(token), name, symbol, decimals, schema, deploy_tx: tx });
  }

  /** Token metadata for an asset: BTC from the ruleset, RGB assets from RLN assetmetadata. */
  async metadataFor(rgbAssetId: string): Promise<{ name: string; symbol: string; decimals: number; schema: string }> {
    if (rgbAssetId === BTC_ASSET_ID) return { name: this.rules.btcToken.name, symbol: this.rules.btcToken.symbol, decimals: 8, schema: "btc" };
    const md = await this.rln.assetmetadata({ asset_id: rgbAssetId });
    if (md.asset_schema === "Uda") throw new AssetError("non-fungible (UDA) assets cannot be bridged");
    const precision = small(md.precision);
    if (precision > 18) throw new AssetError("asset precision above 18 is not supported");
    const name = truncateUtf8(md.name, MAX_TOKEN_NAME_BYTES) || "RGB asset";
    return { name, symbol: deriveSymbol(md.ticker, md.name), decimals: precision, schema: md.asset_schema };
  }

  /** Make sure the wrapped token exists on Base (deploying it on first use). */
  async ensureToken(rgbAssetId: string): Promise<Address> {
    const known = this.store.getAsset(rgbAssetId);
    if (known?.token) return getAddress(known.token);
    if (rgbAssetId === this.mirrorAssetId()) throw new AssetError("the USDC mirror is not wrapped on Base");
    const pc = this.port.publicClient;
    const existing = await pc.readContract({ address: this.factory, abi: factoryAbi, functionName: "tokenOf", args: [rgbAssetId] });
    if (existing !== zeroAddress) {
      await this.adoptOnchainToken(rgbAssetId, existing, null);
      this.onChange?.();
      return existing;
    }
    const md = await this.metadataFor(rgbAssetId);
    this.store.upsertAsset({ rgb_asset_id: rgbAssetId, token: null, name: md.name, symbol: md.symbol, decimals: md.decimals, schema: md.schema, deploy_tx: null });
    const data = encodeFunctionData({ abi: factoryAbi, functionName: "deployToken", args: [rgbAssetId, md.name, md.symbol, md.decimals] });
    let txHash: Hex | null = null;
    try {
      const res = await this.sender.send(`deploy:${rgbAssetId}`, { to: this.factory, data });
      if (res.status !== "success") throw new Error(`deployToken reverted (${res.hash})`);
      txHash = res.hash;
    } catch (e) {
      if (!(e instanceof EvmRevertError && e.errorName === "TokenAlreadyDeployed")) throw e;
    }
    const token = await pc.readContract({ address: this.factory, abi: factoryAbi, functionName: "tokenOf", args: [rgbAssetId] });
    if (token === zeroAddress) throw new Error(`deployToken for ${rgbAssetId} did not produce a token`);
    this.store.upsertAsset({ rgb_asset_id: rgbAssetId, token: getAddress(token), name: md.name, symbol: md.symbol, decimals: md.decimals, schema: md.schema, deploy_tx: txHash });
    this.log.info("wrapped token deployed", { rgbAssetId, token, tx: txHash });
    try {
      this.onChange?.();
    } catch (e) {
      this.log.warn("token change listener failed", { err: errMsg(e) });
    }
    return getAddress(token);
  }
}

