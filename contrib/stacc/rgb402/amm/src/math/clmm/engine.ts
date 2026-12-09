// CLMM math interface. The base implementation is PENDING THE USER'S DECISION:
// the Orca Whirlpools code (orca core and the hookedorca fork) is under the
// non-commercial Orca License, which excludes competing AMMs, so nothing
// Orca-derived is linked into the engine (see .wasm-target/license-hold/README.txt).
// The engine's CLMM pool kind, UDA position mapping and settlement run against
// this interface; a pool of kind "clmm" can only be created when an
// implementation is injected. Options the inventory lists: Raydium CLMM
// `libraries/*` (Apache-2.0), or an Orca commit from before 2025-02-27; either
// way the user's hookedorca fee router (src/math/fees/hooked.ts) layers on top.

export interface ClmmPositionView {
  tickLowerIndex: number;
  tickUpperIndex: number;
  liquidity: bigint;
}

export interface ClmmEngine<P = unknown, S = unknown> {
  /** identifies the math base, folded into the pool key */
  readonly id: string;
  parseParams(raw: Record<string, unknown>): P;
  init(params: P, initialSqrtPriceX64: bigint): S;
  swap(
    state: S,
    params: P,
    args: { aToB: boolean; exactIn: boolean; amount: bigint },
  ): { amountIn: bigint; amountOut: bigint; fee: bigint; next: S; detail?: Record<string, unknown> };
  /** largest liquidity whose token requirement (rounded up) fits in maxA/maxB at the current price */
  maxLiquidityForAmounts(state: S, params: P, tickLower: number, tickUpper: number, maxA: bigint, maxB: bigint): bigint;
  openPosition(
    state: S,
    params: P,
    positionId: string,
    tickLower: number,
    tickUpper: number,
    liquidity: bigint,
  ): { amountA: bigint; amountB: bigint; next: S };
  /** remove all liquidity and collect fees owed */
  closePosition(
    state: S,
    params: P,
    positionId: string,
  ): { principalA: bigint; principalB: bigint; feesA: bigint; feesB: bigint; next: S };
  position(state: S, positionId: string): ClmmPositionView | null;
  summary(state: S): Record<string, unknown>;
}

