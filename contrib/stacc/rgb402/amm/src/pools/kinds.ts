// Pure per-kind pool logic: definition normalisation, deterministic pool ids,
// initial state, trade pricing and summaries. No I/O.
import { MathError, parseAmount } from "../util/bigint.js";
import { canonicalJson, sha256Hex } from "../util/canonical.js";
import {
  LOCK_LP_AMOUNT,
  cpmmSpotPrice,
  cpmmSwap,
  emptyCpmmState,
  reservesWithoutFee,
  validateCpmmParams,
  type CpmmParams,
  type CpmmState,
} from "../math/cpmm.js";
import { initLaunchState, launchTrade, validateLaunchParams, type LaunchParams, type LaunchState } from "../math/launch.js";
import { emptyNavState, nav, navBuy, navFees, navSell, type NavParams, type NavState } from "../math/nav.js";
import { checkedBuy, checkedSell, floorPrice, type CurveRegistry, type CurveState } from "../math/curve/types.js";
import type { ClmmEngine } from "../math/clmm/engine.js";
import {
  BTC,
  type AssetId,
  type ClmmPoolParams,
  type CurvePoolParams,
  type PoolKind,
  type PoolParams,
  type PoolRecord,
  type PoolState,
  type TokenSpec,
  type TradeQuote,
  type TradeRequest,
} from "./types.js";

export interface KindDeps {
  curves: CurveRegistry;
  /** CLMM math bases, keyed by ClmmEngine.id. Empty until the user picks a base. */
  clmm: Map<string, ClmmEngine>;
}

export class EngineError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
    public readonly status = 400,
  ) {
    super(message ?? code);
    this.name = "EngineError";
  }
}

const RGB_ID = /^rgb:[A-Za-z0-9~_\-.:]{8,128}$/;
export function validateAssetId(a: unknown, what = "asset"): AssetId {
  if (a === BTC) return BTC;
  if (typeof a === "string" && RGB_ID.test(a)) return a;
  throw new EngineError("BAD_ASSET", `${what} must be "btc" or an RGB contract id (rgb:...)`);
}

export interface PoolDefinition {
  kind: PoolKind;
  assetA: AssetId;
  /** null for kinds whose second asset the covenant issues */
  assetB: AssetId | null;
  params: PoolParams;
  /** CLMM only, not part of the pool key */
  initialSqrtPrice?: bigint;
}

function int(v: unknown, what: string): number {
  if (typeof v === "number" && Number.isInteger(v)) return v;
  if (typeof v === "string" && /^-?\d+$/.test(v)) return Number(v);
  throw new EngineError("INVALID_PARAMS", `${what} must be an integer`);
}

function tokenSpec(raw: unknown): TokenSpec {
  const t = (raw ?? {}) as Record<string, unknown>;
  const ticker = String(t.ticker ?? "");
  const name = String(t.name ?? "");
  const precision = int(t.precision ?? 0, "token.precision");
  if (!/^[A-Z][A-Z0-9]{0,7}$/.test(ticker)) throw new EngineError("INVALID_PARAMS", "token.ticker must be 1-8 chars A-Z0-9");
  if (name.length < 1 || name.length > 40) throw new EngineError("INVALID_PARAMS", "token.name must be 1-40 chars");
  if (precision < 0 || precision > 18) throw new EngineError("INVALID_PARAMS", "token.precision must be 0..=18");
  return { ticker, name, precision };
}

function cpmmParams(p: Record<string, unknown>): CpmmParams {
  const params: CpmmParams = {
    tradeFeeRate: parseAmount(p.tradeFeeRate ?? "2500", "tradeFeeRate"),
    protocolFeeRate: parseAmount(p.protocolFeeRate ?? "0", "protocolFeeRate"),
    fundFeeRate: parseAmount(p.fundFeeRate ?? "0", "fundFeeRate"),
    creatorFeeRate: parseAmount(p.creatorFeeRate ?? "0", "creatorFeeRate"),
    creatorFeeOn: (p.creatorFeeOn ?? "both") as CpmmParams["creatorFeeOn"],
  };
  wrap(() => validateCpmmParams(params));
  return params;
}

function wrap<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof MathError) throw new EngineError(e.code === "INVALID_PARAMS" ? "INVALID_PARAMS" : e.code, e.message, 422);
    throw e;
  }
}

/** Validate a raw definition (ruleset params) into canonical form. */
export function normalizeDefinition(raw: Record<string, unknown>, deps: KindDeps): PoolDefinition {
  const kind = raw.kind;
  const p = (raw.params ?? {}) as Record<string, unknown>;
  if (kind === "cpmm" || kind === "clmm") {
    let a = validateAssetId(raw.assetA, "assetA");
    let b = validateAssetId(raw.assetB, "assetB");
    if (a === b) throw new EngineError("INVALID_PARAMS", "assetA and assetB must differ");
    if (b < a) [a, b] = [b, a];
    if (kind === "cpmm") return { kind, assetA: a, assetB: b, params: { kind, ...cpmmParams(p) } };
    const engineId = String(p.engineId ?? "");
    const eng = deps.clmm.get(engineId);
    if (!eng) {
      throw new EngineError(
        "CLMM_BASE_PENDING",
        "no CLMM math base is installed: the base is pending the user's decision (Orca code is license-held)",
        501,
      );
    }
    const math = JSON.parse(canonicalJson(eng.parseParams((p.math ?? {}) as Record<string, unknown>))) as Record<string, unknown>;
    const params: ClmmPoolParams = { engineId, math };
    const sp = raw.initialSqrtPrice ?? p.initialSqrtPrice;
    if (sp === undefined) throw new EngineError("INVALID_PARAMS", "clmm pools need initialSqrtPrice");
    return { kind, assetA: a, assetB: b, params: { kind, ...params }, initialSqrtPrice: parseAmount(sp, "initialSqrtPrice") };
  }
  if (kind === "launch") {
    const quote = validateAssetId(raw.assetA ?? raw.quoteAsset, "quoteAsset");
    const params: LaunchParams = {
      virtualQuote: parseAmount(p.virtualQuote, "virtualQuote"),
      virtualBase: parseAmount(p.virtualBase, "virtualBase"),
      forSale: parseAmount(p.forSale, "forSale"),
      afterlife: parseAmount(p.afterlife, "afterlife"),
      taxStartRate: parseAmount(p.taxStartRate ?? "0", "taxStartRate"),
      taxEndRate: parseAmount(p.taxEndRate ?? "0", "taxEndRate"),
      taxDurationSec: parseAmount(p.taxDurationSec ?? "0", "taxDurationSec"),
      cpmm: cpmmParams((p.cpmm ?? {}) as Record<string, unknown>),
      baseIsToken0: true,
    };
    wrap(() => validateLaunchParams(params));
    if (params.taxStartRate > 999_999n || params.taxEndRate > 999_999n) throw new EngineError("INVALID_PARAMS", "tax rates must be <= 999999 ppm");
    return { kind, assetA: quote, assetB: null, params: { kind, ...params, token: tokenSpec(p.token) } };
  }
  if (kind === "nav") {
    const reserve = validateAssetId(raw.assetA ?? raw.reserveAsset, "reserveAsset");
    const fees: NavParams =
      p.capBps !== undefined
        ? { capBps: parseAmount(p.capBps, "capBps") }
        : { buyBps: parseAmount(p.buyBps, "buyBps"), sellBps: parseAmount(p.sellBps, "sellBps") };
    if (p.capBps !== undefined && (p.buyBps !== undefined || p.sellBps !== undefined)) {
      throw new EngineError("INVALID_PARAMS", "give capBps or buyBps/sellBps, not both");
    }
    wrap(() => navFees(fees));
    return { kind, assetA: reserve, assetB: null, params: { kind, ...fees, token: tokenSpec(p.token) } };
  }
  if (kind === "curve") {
    const reserve = validateAssetId(raw.assetA ?? raw.reserveAsset, "reserveAsset");
    const curveId = String(p.curveId ?? "");
    const curve = wrap(() => deps.curves.get(curveId));
    const parsed = curve.parseParams(p.curve ?? {});
    const params: CurvePoolParams = {
      curveId,
      curve: JSON.parse(canonicalJson(parsed)) as Record<string, unknown>,
      token: tokenSpec(p.token),
    };
    return { kind, assetA: reserve, assetB: null, params: { kind, ...params } };
  }
  throw new EngineError("INVALID_PARAMS", `unknown pool kind ${String(kind)}`);
}

/** pool id = first 128 bits of sha256(JCS({kind, assetA, assetB, params})) */
export function poolIdOf(def: PoolDefinition): string {
  return sha256Hex(canonicalJson({ kind: def.kind, assetA: def.assetA, assetB: def.assetB, params: def.params })).slice(0, 32);
}

export function initialPoolState(def: PoolDefinition, deps: KindDeps, nowSec: number): PoolState {
  switch (def.kind) {
    case "cpmm":
      return emptyCpmmState();
    case "launch":
      return initLaunchState(BigInt(nowSec));
    case "nav":
      return emptyNavState();
    case "curve": {
      const p = def.params as CurvePoolParams;
      const c = deps.curves.get(p.curveId);
      return c.init(c.parseParams(p.curve));
    }
    case "clmm": {
      const p = def.params as ClmmPoolParams;
      const eng = deps.clmm.get(p.engineId)!;
      return eng.init(eng.parseParams(p.math), def.initialSqrtPrice!) as Record<string, unknown>;
    }
  }
}

export interface Issuance {
  schema: "ifa" | "nia";
  ticker: string;
  name: string;
  precision: number;
  /** initial amount to the TEE treasury */
  initial: bigint;
  /** "float": payouts draw from a TEE treasury float topped up by batched IFA inflation */
  float: boolean;
}

/** The token a pool needs the TEE to issue, if any. */
export function issuanceFor(pool: Pick<PoolRecord, "id" | "kind" | "params">): Issuance | null {
  const p = pool.params;
  switch (p.kind) {
    case "cpmm":
      // the LOCK_LP_AMOUNT that is never paid out is the initial treasury balance
      return { schema: "ifa", ticker: `LP${pool.id.slice(0, 6).toUpperCase()}`, name: `rgb402 LP ${pool.id.slice(0, 16)}`, precision: 0, initial: LOCK_LP_AMOUNT, float: true };
    case "nav":
    case "curve":
      return { schema: "ifa", ...p.token, initial: 1n, float: true };
    case "launch":
      return { schema: "nia", ...p.token, initial: p.forSale + p.afterlife, float: false };
    case "clmm":
      return null;
  }
}

export interface TradeOutcome {
  quote: Omit<TradeQuote, "basisVersion" | "basisPending">;
  next: PoolState;
  /** state-level side effects the engine records (e.g. launch graduation) */
  events: { type: string; payload: Record<string, unknown> }[];
}

/** Price `req` against `state` at time `nowSec` (pure). Enforces the request's slippage bound. */
export function priceTrade(pool: PoolRecord, state: PoolState, req: TradeRequest, deps: KindDeps, nowSec: number): TradeOutcome {
  if (req.amount <= 0n) throw new EngineError("BAD_AMOUNT", "amount must be > 0");
  if (pool.assetB === null) throw new EngineError("POOL_NOT_READY", "pool token not issued yet", 409);
  const pair = new Set([pool.assetA, pool.assetB]);
  if (!pair.has(req.assetIn) || !pair.has(req.assetOut) || req.assetIn === req.assetOut) {
    throw new EngineError("BAD_ASSET", "assetIn/assetOut must be the pool's two assets");
  }
  const out = wrap(() => priceTradeInner(pool, state, req, deps, nowSec));
  const q = out.quote;
  if (req.exactIn && q.amountOut < req.limit) {
    throw new EngineError("SLIPPAGE", `amountOut ${q.amountOut} < minAmountOut ${req.limit}`, 409);
  }
  if (!req.exactIn && q.amountIn > req.limit) {
    throw new EngineError("SLIPPAGE", `amountIn ${q.amountIn} > maxAmountIn ${req.limit}`, 409);
  }
  return out;
}

function priceTradeInner(pool: PoolRecord, state: PoolState, req: TradeRequest, deps: KindDeps, nowSec: number): TradeOutcome {
  const base = { poolId: pool.id, assetIn: req.assetIn, assetOut: req.assetOut, exactIn: req.exactIn };
  const aIn = req.assetIn === pool.assetA;
  const p = pool.params;
  switch (p.kind) {
    case "cpmm": {
      const r = cpmmSwap(state as CpmmState, p, { zeroForOne: aIn, exactIn: req.exactIn, amount: req.amount });
      return {
        quote: {
          ...base,
          amountIn: r.inputAmount,
          amountOut: r.outputAmount,
          fee: r.tradeFee,
          feeAsset: req.assetIn,
          detail: { protocolFee: r.protocolFee, fundFee: r.fundFee, creatorFee: r.creatorFee },
        },
        next: r.next,
        events: [],
      };
    }
    case "launch": {
      const r = launchTrade(state as LaunchState, p, { buy: aIn, exactIn: req.exactIn, amount: req.amount }, BigInt(nowSec));
      return {
        quote: {
          ...base,
          amountIn: r.amountIn,
          amountOut: r.amountOut,
          fee: r.fee,
          feeAsset: req.assetIn,
          detail: { phase: (state as LaunchState).phase, feeRatePpm: r.feeRate, graduates: r.graduated },
        },
        next: r.next,
        events: r.graduated ? [{ type: "launch.graduated", payload: { quote: r.next.amm.vault1, base: r.next.amm.vault0 } }] : [],
      };
    }
    case "nav": {
      if (!req.exactIn) throw new MathError("UNSUPPORTED", "nav coins trade exact-in only");
      const s = state as NavState;
      const r = aIn ? navBuy(s, p, req.amount) : navSell(s, p, req.amount);
      return {
        quote: {
          ...base,
          amountIn: req.amount,
          amountOut: r.out,
          fee: r.fee,
          feeAsset: pool.assetB!,
          detail: { side: aIn ? "buy" : "sell", burned: r.burned, navAfter: nav(r.next) },
        },
        next: r.next,
        events: [],
      };
    }
    case "curve": {
      if (!req.exactIn) throw new MathError("UNSUPPORTED", "curve pools trade exact-in only");
      const c = deps.curves.get(p.curveId);
      const cp = c.parseParams(p.curve);
      const s = state as CurveState;
      const t = aIn ? checkedBuy(c, s, cp, req.amount) : checkedSell(c, s, cp, req.amount);
      return {
        quote: {
          ...base,
          amountIn: req.amount,
          amountOut: aIn ? t.tokenDelta : t.reserveDelta,
          fee: t.fee,
          feeAsset: pool.assetA,
          detail: { side: aIn ? "buy" : "sell", floorAfter: floorPrice(t.next) },
        },
        next: t.next,
        events: [],
      };
    }
    case "clmm": {
      const eng = deps.clmm.get(p.engineId);
      if (!eng) throw new EngineError("CLMM_BASE_PENDING", "CLMM math base not installed", 501);
      const r = eng.swap(state, eng.parseParams(p.math), { aToB: aIn, exactIn: req.exactIn, amount: req.amount });
      return {
        quote: { ...base, amountIn: r.amountIn, amountOut: r.amountOut, fee: r.fee, feeAsset: req.assetIn, detail: r.detail ?? {} },
        next: r.next as PoolState,
        events: [],
      };
    }
  }
}

export function poolSummary(pool: PoolRecord, deps: KindDeps): Record<string, unknown> {
  const base = {
    id: pool.id,
    kind: pool.kind,
    assetA: pool.assetA,
    assetB: pool.assetB,
    params: pool.params,
    version: pool.version,
    status: pool.status,
    shareAssetId: pool.shareAssetId,
  };
  const p = pool.params;
  switch (p.kind) {
    case "cpmm": {
      const s = pool.state as CpmmState;
      const [r0, r1] = reservesWithoutFee(s);
      return {
        ...base,
        reserveA: r0,
        reserveB: r1,
        lpSupply: s.lpSupply,
        lpOutstanding: s.lpSupply > 0n ? s.lpSupply - LOCK_LP_AMOUNT : 0n,
        accruedFees: {
          protocol: [s.protocolFees0, s.protocolFees1],
          fund: [s.fundFees0, s.fundFees1],
          creator: [s.creatorFees0, s.creatorFees1],
        },
        price: s.lpSupply > 0n ? cpmmSpotPrice(s) : null,
      };
    }
    case "launch": {
      const s = pool.state as LaunchState;
      return { ...base, phase: s.phase, quoteRaised: s.quoteRaised, baseSold: s.baseSold, forSale: p.forSale, curveFees: { quote: s.curveFeesQuote, base: s.curveFeesBase }, amm: s.phase === "amm" ? s.amm : null };
    }
    case "nav": {
      const s = pool.state as NavState;
      return { ...base, reserve: s.reserve, supply: s.supply, pendingEmissions: s.pendingEmissions, totalBurned: s.totalBurned, nav: nav(s), fees: navFees(p) };
    }
    case "curve": {
      const s = pool.state as CurveState;
      const c = deps.curves.get(p.curveId);
      return { ...base, reserve: s.reserve, supply: s.supply, floor: floorPrice(s), spot: c.spotPrice(s, c.parseParams(p.curve)) };
    }
    case "clmm": {
      const eng = deps.clmm.get(p.engineId);
      return { ...base, ...(eng ? eng.summary(pool.state) : { error: "CLMM base not installed" }) };
    }
  }
}

