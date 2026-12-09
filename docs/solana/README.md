# Solana execution notes

Offline builders in `crates/solana` and classifiers in `tools/solana-jit`.
They do not record a market, quote a queue, or submit a transaction, so they
are not rows in the venue table.

- [Rent float](rent-float.md): 99/1 quote, lamport borrow/repay, market instruction.
- [Transaction v1](transaction-v1.md): SIMD-0385 wire format.
- [Address lookup tables](address-lookup-tables.md): version 0 lookup tail.
- [Flash loop](flash-loop.md): one-transaction borrow and repay, including a 0% fee.
- [JIT exits](jit-exits.md): Orca, Meteora, and Raydium exit instruction bytes.
- [Held out](held-out.md): files from the export that were not folded in.

Provenance for the whole set: Jarett Dunn (`staccDOTsol`, [@STACCoverflow](https://x.com/STACCoverflow)).
The Mac export is dated 2026-12-09. A public post that names a transaction v1
account gate is <https://x.com/STACCoverflow/status/2125140758390837497>
(2026-11-24). A later post about Rust on Solana mainnet is
<https://x.com/STACCoverflow/status/2126907864308425175> (2026-11-29).
