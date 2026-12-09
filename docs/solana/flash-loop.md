# Flash loop

`SolanaFlashVenue` in `crates/execution` implements `ExecutionVenue`.
`OrderManager::apply_intents` builds `OrderRequest::Submit` values; the venue's
`send` queues them and `poll` compiles one unsigned transaction v1.

The message is a 0% Kamino borrow, one body instruction per `ORCA`, `RAYDIUM`,
or `METEORA` order, and the Kamino repay. `poll` reports `Accepted` with no
transaction hash. It does not report a fill, sign, or broadcast. A second
Kamino borrow is refused. `JUPITER` and `MARGINFI` are refused here because
their instruction bytes were not in the export; their
`venue_capabilities` entries still say they do not modify and do not report
fees, so a strategy will not assume a book adapter.

`KAMINO`, `ORCA`, `RAYDIUM`, `METEORA`, `JUPITER`, and `MARGINFI` are not
`SourceExchange` variants. There is no Solana recording in this tree, and a
queue model must not be guessed.

`compose_split_flash` puts caller-supplied instructions into one version-1
message in this order: setup, optional Kamino refresh, at most one Kamino
borrow, optional Jupiter Lend borrow, body, Jupiter repay, Kamino repay,
cleanup. A second Kamino borrow is `TwoKaminoBorrows`. A missing repay is
rejected. A `ComputeBudget` instruction is rejected because the budget belongs
in the v1 config, and the compute-unit limit must be from 1 through
1,400,000.

`klend_flash_fee(amount, fee_sf)` divides by 2^60 and rounds half up. A
nonzero rate that rounds to zero becomes 1 raw unit. `u64::MAX` means the
reserve's fee is disabled. `fee_sf == 0` is the 0% path: the amount due back
equals the principal. Kamino's repay argument stays the principal either way;
the fee is recorded on the plan as `kamino_repayment_due`.

`compose_isolated_flash` is the Marginfi shape from the same playbook:
initialize, start, one or more borrows, body, matching repays, end, close.
Borrow and repay amounts must be equal. The origination formula was in
`mfi-isolated.mjs`, which was not in the export, so a nonzero Marginfi fee is
not computed here.

Instruction bytes are the caller's. This crate does not embed a Kamino,
Jupiter, or Marginfi route, and the zero signature placeholder must be
replaced before any broadcast.

## Provenance

- Playbook: `~/perps/birth-image/playbooks/atomic-flashloans.md`, prepared 2026-10-30.
- Kamino SDK: <https://github.com/Kamino-Finance/klend-sdk>
- Jupiter Lend flash loan: <https://developers.jup.ag/docs/lend/flashloan/execute>
- Marginfi flash loans: <https://docs.marginfi.com/typescript-sdk/flash-loans>
- The `challenge-*` scripts that imported `flash.mjs` were not folded in. See [Held out](held-out.md).
