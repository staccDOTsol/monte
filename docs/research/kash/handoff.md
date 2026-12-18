# Kash stack handoff

A map of the Kash longtail work that landed in this repository, and of the
pieces that were deliberately left out. This is not the original operator
handoff. That file is a live telemetry snapshot (balances, key-file paths,
launchd arguments, and host credit). It was not committed.

## Provenance

- Author: Jarett Dunn ([staccDOTsol](https://github.com/staccDOTsol), [@staccoverflow](https://x.com/staccoverflow)).
- Machine: MacBook Pro, user `stacc`, LocalHostName `Jaretts-MacBook-Pro` (inventory mac1). A second Mac, LocalHostName `Williams-MacBook-Pro-2`, is described in the same note as the other host. The Windows inventory does not contain this stack.
- Original path: `~/.gemini/antigravity/scratch/kash-longtail-stack/HANDOFF.md`.
- Git: the stack was not a git repository (0 commits, no remote) on 2026-12-09. Snapshot time written in the source note: 2026-12-08T15:41Z.
- Public sites checked on 2026-12-09: [staccgoldmine.fun](https://staccgoldmine.fun), [github.com/staccDOTsol](https://github.com/staccDOTsol), [x.com/staccoverflow](https://x.com/staccoverflow).
- The source note cites the Kingmakers gist [d188f1d24a0265c2ed533347cbcae47a](https://gist.github.com/staccDOTsol/d188f1d24a0265c2ed533347cbcae47a) (files `Kingmakers.md`, `cover-letter.md`, created 2026-10-11, updated 2026-10-14). That article is not copied here.
- Upstream this work is aimed at is [monad-xyz/monte](https://github.com/monad-xyz/monte).

## What the stack is

The non-git tree was a Solana research and product workspace: Lean proofs of
a Pythagorean L2 curve and its longtail and arbitrage extensions, Python
simulations of those fee surfaces, a router-adapter quote engine, audit
notes, and a Vite/Cloudflare app at staccgoldmine.fun. The original handoff
also described live hosts, operator wallets, and scheduled jobs. Those
operational details are out of scope for this repository.

## What landed

| Piece | Where | Why it is here |
| --- | --- | --- |
| Lean libraries `KashCore`, `KashLongtail`, `KashArbEq` | `formal/kash/` | Machine-checked curve, longtail, and dual-EV statements. `lake build` completed on Lean 4.36.0. |
| Formal-audit write-up | `docs/research/kash/formal-audit.md` | Math and parity methodology. Local machine paths were rewritten. |
| Program red-team methodology | `docs/research/kash/program-redteam-methodology.md` | Finding classes and the reported scorecard, without reproduction steps. |
| Arb-incentive blueprint and N×N matrix | `docs/research/kash/` | The research notes. Raw mainnet audit JSON was not committed. |
| Dual-EV and N×N simulations | `research/kash/arb-incentives/sim/` | The sims run offline. The missing curve module is the `KashCore.Defs` integer mirror. |
| Jupiter/OKX quote adapter | `research/kash/arb-incentives/adapters/` | Unsigned quote and instruction builders. `rustc --test` passed 10/10. |

## Held out

- The original `HANDOFF.md` body: live balances, key-file paths, session
  tokens, host credit, and scheduled-job arguments.
- `CREATOR_40_AUDIT.json` and any other live reserve or telemetry dump.
- The searcher beacon (`arb_beacon_and_bot.ts`). The export had redacted
  program-id fields, and the tool builds unsigned transaction payloads from
  the live audit snapshot that was not committed.
- The staccgoldmine.fun app. It imports `@staccdot/kash-longtail-sdk`
  (`file:../sdk`) and `sdk/dist/math`, and its mesh-manifest generator was
  not in the export. The app cannot build from this batch alone. Its registry
  also carries live pool labels and an operator pubkey, which would need a
  separate scrub even after the SDK exists.
- Program sources, LiteSVM harnesses, and cloned bytecode. The red-team note
  describes them; the code is not in this export.
- Third-party drain scripts and pump.fun fee-floor material. The machine
  inventory flags those as a separate unpublished disclosure. They are not
  part of this batch and are not added here.
