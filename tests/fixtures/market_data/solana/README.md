# Solana mainnet fixtures

Read-only captures of finalized mainnet transactions and accounts, recorded
from `getTransaction` (encoding `json`, `maxSupportedTransactionVersion: 1`)
and `getMultipleAccounts` (base64, finalized) on 2026-12-10. Every file is
public chain data; no RPC URL or key is stored in them.

| Directory | Venue program | What is captured |
| --- | --- | --- |
| `orca/` | Whirlpool `whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc` | SOL/USDC pool `83v8iPyZihDEjDdY8RdZddyZNyUtXngz69Lgo9Kt5d6d` (653 bytes), its tick arrays and positions, and six transactions |
| `raydium_clmm/` | Raydium CLMM `CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK` | SOL/USDC pools `3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv` and `8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj` (1544 bytes), tick arrays, and six transactions |
| `meteora_dlmm/` | DLMM `LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo` | SOL/USDC pair `HTvjzsfX3yU6BUodCjZ5vZkUrAxMDTrBs3CJaq43ashR` (904 bytes), bin arrays, and six transactions |
| `jupiter/` | Jupiter router `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4` | Three routed transactions, labeled as an aggregator source rather than a pool venue |
| `pumpswap/` | PumpSwap `pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA` | Three transactions and pool accounts: the unsupported-venue case |

`<venue>/txs/<signature>.json` is the whole `getTransaction` result;
`<venue>/accounts/<pubkey>.json` is `{pubkey, owner, lamports, data_base64}`.
