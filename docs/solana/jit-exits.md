# AMM body instructions

`SolanaFlashVenue` turns each `ORCA`, `RAYDIUM`, or `METEORA` submit into one
instruction in the flash transaction.

- Orca: `DecreaseLiquidityV2` with the order quantity as liquidity, then two
  zero minimums and a trailing zero (`Option::None` for remaining accounts).
  Program `whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc`.
- Raydium CLMM: the same liquidity and two zero minimums, with no option byte.
  Program `CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK`.
- Meteora DLMM: `remove_liquidity_by_range2` for bins 0 through 69, including
  the 10,000 bps cap the exit guard wrote. Program
  `LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo`.

The bytes match `~/perps/jit-metrics/programs/jit-exit-guard/src/{orca,raydium,meteora}.rs`.
The same-slot Pinocchio dispatcher is not called from `ExecutionVenue`, so it
is not in this crate.

## Provenance

- `~/perps` remote in the 2026-12-09 export: <https://github.com/the-wintermute-playbook/the-wintermute-playbook.git>
- Orca program: <https://github.com/orca-so/whirlpools>
