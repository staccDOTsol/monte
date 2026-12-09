import type { CpmmParams, CpmmState } from "../math/cpmm.js";
import type { CurveState } from "../math/curve/types.js";
import type { LaunchParams, LaunchState } from "../math/launch.js";
import type { NavParams, NavState } from "../math/nav.js";

/** "btc" (msat on Lightning) or an RGB contract id "rgb:..." (asset base units). */
export type AssetId = string;
export const BTC: AssetId = "btc";

export type PoolKind = "cpmm" | "launch" | "nav" | "curve" | "clmm";

export interface TokenSpec {
  ticker: string;
  name: string;
  precision: number;
}

export interface CurvePoolParams {
  curveId: string;
  curve: Record<string, unknown>;
  token: TokenSpec;
}

export interface ClmmPoolParams {
  engineId: string;
  math: Record<string, unknown>;
}

export type PoolParams =
  | ({ kind: "cpmm" } & CpmmParams)
  | ({ kind: "launch" } & LaunchParams & { token: TokenSpec })
  | ({ kind: "nav" } & NavParams & { token: TokenSpec })
  | ({ kind: "curve" } & CurvePoolParams)
  | ({ kind: "clmm" } & ClmmPoolParams);

export type PoolState = CpmmState | LaunchState | NavState | CurveState | Record<string, unknown>;

/**
 * Asset roles: `assetA`/`assetB` are the two assets users trade. For cpmm and
 * clmm both are external and sorted (assetA < assetB). For launch, nav and
 * curve pools `assetA` is the external quote/reserve asset and `assetB` is the
 * token this covenant issues (null until issued).
 */
export interface PoolRecord {
  id: string;
  kind: PoolKind;
  assetA: AssetId;
  assetB: AssetId | null;
  params: PoolParams;
  state: PoolState;
  /** increments on every committed state change */
  version: number;
  /** cpmm: IFA LP shares (treasury float); nav/curve: IFA coin (float); launch: NIA token; clmm: null */
  shareAssetId: string | null;
  status: "pending_issuance" | "active";
  createdAt: number;
}

export interface TradeRequest {
  poolId: string;
  assetIn: AssetId;
  assetOut: AssetId;
  exactIn: boolean;
  /** exactIn: amount in; exactOut: amount out */
  amount: bigint;
  /** exactIn: minimum out; exactOut: maximum in. Required (slippage bound). */
  limit: bigint;
}

export interface TradeQuote {
  poolId: string;
  assetIn: AssetId;
  assetOut: AssetId;
  exactIn: boolean;
  amountIn: bigint;
  amountOut: bigint;
  fee: bigint;
  feeAsset: AssetId;
  /** pool version + pending chain length the quote was priced against */
  basisVersion: number;
  basisPending: number;
  detail: Record<string, unknown>;
}

export type ReservationStatus =
  | "initializing" // persisted, makerinit not yet answered
  | "reserved" // swapstring issued, awaiting taker + execute
  | "executing" // makerexecute called, waiting for RLN terminal status
  | "settled" // committed into pool state
  | "released" // expired / failed / cancelled, nothing committed
  | "invalidated"; // priced on top of a reservation that was released

export interface Reservation {
  id: string;
  poolId: string;
  seq: number;
  status: ReservationStatus;
  request: TradeRequest;
  quote: TradeQuote;
  /** wall-clock second the quote was priced at (launch tax decay is time-dependent) */
  pricedAtSec: number;
  createdAt: number;
  expiresAt: number;
  rlnExpiresAt: number;
  paymentHash: string | null;
  swapstring: string | null;
  paymentSecret: string | null;
  takerPubkey: string | null;
  reason: string | null;
  updatedAt: number;
}

export type OpKind = "swap" | "cpmm_add" | "cpmm_remove" | "clmm_open" | "clmm_close";

export type OpStatus =
  | "awaiting_deposit"
  | "executed" // state committed, payouts queued
  | "refunding" // deposits being returned
  | "completed" // all payouts sent
  | "refunded" // all refunds sent
  | "expired"; // nothing arrived before expiry (late deposits are still refunded)

export interface DepositLeg {
  assetId: AssetId;
  /** expected amount (1 for a UDA) */
  expected: bigint;
  nonFungible: boolean;
  /** where this leg goes back to if the op does not execute */
  refundInvoice: string;
  invoice: string;
  recipientId: string;
  batchTransferIdx: number | null;
  received: bigint | null;
  settledAt: number | null;
  refunded: boolean;
}

export interface Op {
  id: string;
  kind: OpKind;
  poolId: string;
  status: OpStatus;
  /** kind-specific request (amount bounds, payout invoices, ticks...) */
  args: Record<string, unknown>;
  legs: DepositLeg[];
  result: Record<string, unknown> | null;
  claimHash: string;
  createdAt: number;
  expiresAt: number;
  updatedAt: number;
  reason: string | null;
}

export type PayoutStatus = "pending" | "sending" | "sent" | "failed";

export interface Payout {
  id: string;
  opId: string;
  purpose: string;
  assetId: AssetId;
  amount: bigint;
  /** RGB invoice the TEE pays to */
  invoice: string;
  recipientId: string | null;
  /** UDA: NonFungible assignment instead of Fungible */
  nonFungible: boolean;
  status: PayoutStatus;
  txid: string | null;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface PositionRecord {
  id: string;
  poolId: string;
  udaAssetId: string | null;
  tickLowerIndex: number;
  tickUpperIndex: number;
  liquidity: bigint;
  status: "issuing" | "open" | "closing" | "closed";
  openOpId: string;
  closeOpId: string | null;
  createdAt: number;
}

export interface EngineEvent {
  seq: number;
  ts: number;
  type: string;
  poolId: string | null;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

