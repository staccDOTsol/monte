/**
 * Deposit and withdrawal state machines. Pure data: the store enforces these on every write, so a
 * transition that is not listed here cannot happen, and re-applying a transition is a no-op.
 *
 * Deposits (Bitcoin side -> Base): flows A (RGB/BTC -> wrapped token mint) and D (USDC mirror -> USDC payout).
 *   awaiting_payment -> received -> minting -> minted
 *   any non-final    -> failed
 *   For flow D the "mint" leg is a USDC transfer to the recipient; state names are shared.
 *
 * Withdrawals (Base -> Bitcoin side): flows B1 (BridgeOut event), B2 (x402 in the wrapped token),
 * and C (USDC -> USDC mirror on RGB).
 *   requested -> burned -> paying -> paid
 *   any non-final -> failed
 *   B1 rows are created directly in "burned" (the burn is the event). For C the Base leg is the
 *   settled USDC payment rather than a burn; "burned" means "value locked on Base".
 *   "paying" may repeat (paying -> paying) to record a new payment attempt; every attempt is
 *   persisted before the Bitcoin-side call is made.
 */

export const DEPOSIT_STATES = ["awaiting_payment", "received", "minting", "minted", "failed"] as const;
export type DepositState = (typeof DEPOSIT_STATES)[number];

export const WITHDRAWAL_STATES = ["requested", "burned", "paying", "paid", "failed"] as const;
export type WithdrawalState = (typeof WITHDRAWAL_STATES)[number];

export const DEPOSIT_TRANSITIONS: Record<DepositState, readonly DepositState[]> = {
  awaiting_payment: ["received", "failed"],
  received: ["minting", "failed"],
  minting: ["minted", "failed"],
  minted: [],
  failed: [],
};

export const WITHDRAWAL_TRANSITIONS: Record<WithdrawalState, readonly WithdrawalState[]> = {
  requested: ["burned", "failed"],
  burned: ["paying", "failed"],
  paying: ["paying", "paid", "failed"],
  paid: [],
  failed: [],
};

export const FINAL_DEPOSIT_STATES: readonly DepositState[] = ["minted", "failed"];
export const FINAL_WITHDRAWAL_STATES: readonly WithdrawalState[] = ["paid", "failed"];

export class TransitionError extends Error {
  constructor(
    readonly kind: "deposit" | "withdrawal",
    readonly id: string,
    readonly from: string,
    readonly to: string,
  ) {
    super(`illegal ${kind} transition ${from} -> ${to} for ${id}`);
    this.name = "TransitionError";
  }
}

export function canTransitionDeposit(from: DepositState, to: DepositState): boolean {
  return DEPOSIT_TRANSITIONS[from].includes(to);
}

export function canTransitionWithdrawal(from: WithdrawalState, to: WithdrawalState): boolean {
  return WITHDRAWAL_TRANSITIONS[from].includes(to);
}

/**
 * Decide what a requested transition means given the current state:
 *  - "apply": legal transition, write it
 *  - "noop": already in the target state (idempotent replay), write nothing
 *  - throws TransitionError otherwise
 * Self transitions are "apply" only when explicitly listed (paying -> paying).
 */
export function planTransition<S extends string>(
  table: Record<S, readonly S[]>,
  kind: "deposit" | "withdrawal",
  id: string,
  from: S,
  to: S,
): "apply" | "noop" {
  if (table[from].includes(to)) return "apply";
  if (from === to) return "noop";
  throw new TransitionError(kind, id, from, to);
}

