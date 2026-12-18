# Kash Lean proofs

Three Lean 4 libraries for the Kash Pythagorean L2 curve:

- `KashCore` defines the curve and proves the integer invariants.
- `KashLongtail` extends it (complete-set leverage, freeze-cliff lending, tranches, perp shield, cascade band).
- `KashArbEq` proves the dual-EV, flash/beacon, and N×N induction statements. It imports the other two, so the three libraries are one Lake project.

## Provenance

- Author: Jarett Dunn (https://github.com/staccDOTsol, https://x.com/staccoverflow).
- Machine: MacBook Pro, user `stacc`, LocalHostName `Jaretts-MacBook-Pro` (inventory mac1, 2026-12-09).
- Original path: `~/.gemini/antigravity/scratch/kash-longtail-stack/formal/`.
- Git: that tree was not a git repository (0 commits, no remote).
- Toolchain pin: `leanprover/lean4:v4.36.0`, Mathlib `v4.36.0` (`lakefile.toml`).

## Check

```sh
cd formal/kash
lake exe cache get   # optional, downloads Mathlib oleans
lake build
```

UAT on 2026-12-09: `lake build` with Lean 4.36.0 exited 0 (`Build completed successfully (6418 jobs)`). Lake prints Mathlib module-system warnings; they are not errors. `.lake/` is gitignored.
