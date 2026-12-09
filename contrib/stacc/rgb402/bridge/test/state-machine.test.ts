import { describe, expect, it } from "vitest";
import {
  canTransitionDeposit,
  canTransitionWithdrawal,
  DEPOSIT_STATES,
  DEPOSIT_TRANSITIONS,
  planTransition,
  TransitionError,
  WITHDRAWAL_STATES,
  WITHDRAWAL_TRANSITIONS,
} from "../src/core/db/machine.js";
import { Store, ZERO_ROOT, chainRoot, eventHash, type DepositRow, type WithdrawalRow } from "../src/core/db/store.js";

function deposit(id: string): Omit<DepositRow, "created_at" | "updated_at"> {
  return {
    id,
    flow: "in",
    asset: "btc",
    rail: "lightning",
    amount: "1000",
    recipient: "0x1111111111111111111111111111111111111111",
    state: "awaiting_payment",
    invoice: "lnbcrt...",
    recipient_id: null,
    payment_hash: `ph-${id}`,
    btc_address: null,
    expires_at: 2_000_000_000,
    fee_status: "pending",
    fee_payer: null,
    fee_asset: null,
    fee_amount: null,
    fee_nonce: null,
    fee_valid_before: null,
    fee_tx: null,
    received_amount: null,
    btc_txid: null,
    btc_vout: null,
    rgb_txid: null,
    rgb_transfer_idx: null,
    confirmations: null,
    token: null,
    mint_tx: null,
    error: null,
  };
}

function withdrawal(id: string, state: WithdrawalRow["state"] = "burned"): Omit<WithdrawalRow, "created_at" | "updated_at"> {
  return {
    id,
    source: "event",
    asset: "btc",
    token: "0x2222222222222222222222222222222222222222",
    amount: "5000",
    fee: "0",
    destination: "bcrt1qnc5y6j6dmejrkwy93farhvpezk0lf46gk7aecs",
    route: null,
    state,
    from_address: "0x3333333333333333333333333333333333333333",
    funding_status: "n/a",
    x402_nonce: null,
    x402_valid_before: null,
    funding_tx: null,
    burn_tx: "0xabc",
    burn_block: 1,
    burn_log_index: 0,
    pay_ref: null,
    pay_attempts: 0,
    pay_started_at: null,
    pay_snapshot: null,
    btc_txid: null,
    rgb_txid: null,
    payment_hash: null,
    payment_preimage: null,
    inflate_txid: null,
    error: null,
  };
}

describe("state machine tables", () => {
  it("deposit happy path is the only forward path; final states are terminal", () => {
    expect(canTransitionDeposit("awaiting_payment", "received")).toBe(true);
    expect(canTransitionDeposit("received", "minting")).toBe(true);
    expect(canTransitionDeposit("minting", "minted")).toBe(true);
    expect(canTransitionDeposit("awaiting_payment", "minted")).toBe(false);
    expect(canTransitionDeposit("received", "awaiting_payment")).toBe(false);
    expect(DEPOSIT_TRANSITIONS.minted).toEqual([]);
    expect(DEPOSIT_TRANSITIONS.failed).toEqual([]);
    for (const s of DEPOSIT_STATES) if (s !== "minted" && s !== "failed") expect(canTransitionDeposit(s, "failed")).toBe(true);
  });

  it("withdrawal happy path; paying may repeat for a new attempt; terminal states are final", () => {
    expect(canTransitionWithdrawal("requested", "burned")).toBe(true);
    expect(canTransitionWithdrawal("burned", "paying")).toBe(true);
    expect(canTransitionWithdrawal("paying", "paying")).toBe(true);
    expect(canTransitionWithdrawal("paying", "paid")).toBe(true);
    expect(canTransitionWithdrawal("requested", "paying")).toBe(false);
    expect(canTransitionWithdrawal("paid", "paying")).toBe(false);
    expect(WITHDRAWAL_TRANSITIONS.paid).toEqual([]);
    for (const s of WITHDRAWAL_STATES) if (s !== "paid" && s !== "failed") expect(canTransitionWithdrawal(s, "failed")).toBe(true);
  });

  it("replaying a transition into the current state is a no-op, illegal transitions throw", () => {
    expect(planTransition(DEPOSIT_TRANSITIONS, "deposit", "x", "minted", "minted")).toBe("noop");
    expect(planTransition(WITHDRAWAL_TRANSITIONS, "withdrawal", "x", "paying", "paying")).toBe("apply");
    expect(() => planTransition(DEPOSIT_TRANSITIONS, "deposit", "x", "minted", "failed")).toThrow(TransitionError);
    expect(() => planTransition(WITHDRAWAL_TRANSITIONS, "withdrawal", "x", "paid", "burned")).toThrow(TransitionError);
  });
});

describe("Store: transitions are persisted atomically with a hash-chained journal", () => {
  it("applies legal transitions, rejects illegal ones, and is idempotent", () => {
    const s = new Store(":memory:");
    s.insertDeposit(deposit("0x01"));
    s.transitionDeposit("0x01", "received", { received_amount: "1000" });
    const again = s.transitionDeposit("0x01", "received", { received_amount: "999" });
    expect(again.received_amount).toBe("1000"); // no-op replay does not rewrite fields
    expect(() => s.transitionDeposit("0x01", "awaiting_payment")).toThrow(TransitionError);
    s.transitionDeposit("0x01", "minting", { token: "0x2222222222222222222222222222222222222222" });
    s.transitionDeposit("0x01", "minted", { mint_tx: "0xbeef" });
    expect(() => s.transitionDeposit("0x01", "failed")).toThrow(TransitionError);
    expect(s.getDeposit("0x01")!.state).toBe("minted");
    expect(s.getDeposit("0x01")!.mint_tx).toBe("0xbeef");
  });

  it("insertWithdrawal is idempotent by id (BridgeOut events seen twice)", () => {
    const s = new Store(":memory:");
    const [, created1] = s.insertWithdrawal(withdrawal("0xaa"));
    const [, created2] = s.insertWithdrawal(withdrawal("0xaa"));
    expect(created1).toBe(true);
    expect(created2).toBe(false);
  });

  it("every write appends to the journal and the chain verifies; tampering is detected", () => {
    const s = new Store(":memory:");
    expect(s.journalHead()).toEqual({ seq: 0, root: ZERO_ROOT });
    s.insertWithdrawal(withdrawal("0xbb"));
    s.transitionWithdrawal("0xbb", "paying", { pay_attempts: 1, pay_ref: "bcrt1q..." });
    s.transitionWithdrawal("0xbb", "paid", { btc_txid: "ff".repeat(32) });
    const head = s.journalHead();
    expect(head.seq).toBe(3);
    expect(s.verifyJournal()).toBeNull();

    const rows = s.db.prepare("SELECT * FROM journal ORDER BY seq").all() as Array<{ seq: number; event: string; prev_root: string; event_hash: string; root: string }>;
    let prev: string = ZERO_ROOT;
    for (const r of rows) {
      expect(r.event_hash).toBe(eventHash(JSON.parse(r.event)));
      expect(r.root).toBe(chainRoot(prev, r.event_hash));
      prev = r.root;
    }

    s.db.prepare("UPDATE journal SET event = ? WHERE seq = 2").run(rows[1]!.event.replace('"paying"', '"paid"'));
    expect(s.verifyJournal()).toBe(2);
  });

  it("a failed transition leaves no partial write and no journal entry", () => {
    const s = new Store(":memory:");
    s.insertWithdrawal(withdrawal("0xcc", "requested"));
    const before = s.journalHead();
    expect(() => s.transitionWithdrawal("0xcc", "paid")).toThrow();
    expect(s.journalHead()).toEqual(before);
    expect(s.getWithdrawal("0xcc")!.state).toBe("requested");
  });
});

