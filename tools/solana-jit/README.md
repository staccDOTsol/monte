# Solana JIT classifiers

Pure functions from `~/perps/jit-metrics`, kept off the network.

```sh
node --test tools/solana-jit/*.test.mjs
```

| File | Source |
| --- | --- |
| `jit-flow-classifier.mjs` | `jit-metrics/scripts/jit-flow-classifier.mjs` |
| `aggregator-safety.mjs` | `jit-metrics/scripts/aggregator-safety.mjs` |
| `orca-swap.mjs` | `classifyOrcaPoolSwap` from `discover-orca-jit-targets.mjs` |
| `block-burst.mjs` | `evaluateNextBlockHeuristics` and `matchParsedTransactions` from `analyze-ecosystem-block-bursts.mjs` |

The survey scripts that call RPC, and the live searcher address those scripts hardcoded, are not in this directory. See `docs/solana/held-out.md`.

`~/perps` remote in the 2026-12-09 export: <https://github.com/the-wintermute-playbook/the-wintermute-playbook.git>, branch `main`. The atomic-flash playbook names commit `d4ebc1bab33f85cc82a8d02678682a2e8754b56f` (2026-10-30) and says the working tree had further files.
