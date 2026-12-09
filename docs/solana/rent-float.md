# Rent float

`monte_solana::Quote` is the integer schedule from `~/rent-float/crates/core/src/lib.rs`.
A positive premium must be a multiple of 100. The source is owed principal
plus 99% of the premium. The developer is owed the remaining 1%. This is not
a zero-fee protocol flash loan.

`begin_lamports` debits a program-owned source and credits a receiver.
`settle_owned_receiver` pays the source and the developer. `finish` rejects a
zero source, an owner change, or a balance under the rent floor captured at
the start. Host tests do not roll back a failed finish; on chain the error
has to abort the transaction.

`encode_market_instruction` writes the outer market instruction from
`~/rent-float/docs/wire-v1.md`: version byte 1, principal, premium, maximum
principal, last slot, 32-byte nonce, then the provider payload. Trailing
bytes are rejected.

## Provenance

- Path: `/Users/stacc/rent-float` on the Mac exported 2026-12-09 (LocalHostName `Williams-MacBook-Pro-2`).
- Git remote: none (`meta.json` remote `"-"`). The tree was untracked. There is no commit to cite.
- The WSOL token-program CPI, Pinocchio, Quasar, and Anchor adapters were not ported. They need those runtimes. The shared quote is what those adapters call.
