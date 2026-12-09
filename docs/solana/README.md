# Solana flash execution

`SolanaFlashVenue` in `crates/execution` is the monte entry point. It
implements `ExecutionVenue`. The codecs it calls live in `crates/solana`.

- [Transaction v1](transaction-v1.md): the wire `poll` compiles.
- [Flash loop](flash-loop.md): borrow, AMM body, repay, and the order-manager test.
- [AMM body instructions](jit-exits.md): Orca, Raydium, and Meteora bytes in that body.
- [Dropped](held-out.md): export files that do not plug into a monte interface.

These prefixes are not rows in the venue table. There is no Solana recording
here, and a queue model must not be guessed.
