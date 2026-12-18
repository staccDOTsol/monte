# Kash program red-team methodology

This note records how the Kash longtail programs were reviewed, and what the
review concluded. It does not include reproduction steps, exploit procedures,
or copy-paste harnesses. The program sources themselves are not in this
repository, so the test counts below are the auditor's reported results, not
a suite re-run here.

## Provenance

- Author: Jarett Dunn ([staccDOTsol](https://github.com/staccDOTsol), [@staccoverflow](https://x.com/staccoverflow)).
- Machine: MacBook Pro, user `stacc`, LocalHostName `Jaretts-MacBook-Pro` (inventory mac1, read-only sweep 2026-12-09).
- Original path: `~/.gemini/antigravity/scratch/kash-longtail-stack/audits/PROGRAM_REDTEAM.md`.
- Git: that tree was not a git repository (0 commits, no remote) at export time.
- Audit date in the source note: 2026-12-07.
- The stack had no remote to preserve; this file is a fresh methodology write-up of that note.

## What was reviewed

An independent pass over the Kash longtail Solana programs, the shared math
crate, a mainnet-fork probe, the off-chain agents, and the SDK/app build.
The method was:

1. Build each program from source and deny compiler warnings.
2. Run the program's own tests, including LiteSVM tests against a local clone
   of the already-deployed market program, with no mainnet writes.
3. Check account-layout and instruction assumptions against that fork probe
   (PDA signers, paused and frozen state, multi-winner settlement, dust).
4. Record each defect, fix it in the owning program, and re-run the tests.
5. Scan the tree for skipped tests, hardcoded keys, and broadcast paths.

## Reported scorecard

The source note's overall verdict was pass: no open critical, high, or
moderate findings after the fixes, 428/428 reported tests passing, no
compiler warnings, no non-entrypoint `unsafe` in the unified monolith, no
hardcoded keys, and no mainnet write broadcasts.

| Area | Reported tests | Open findings after fixes |
| --- | ---: | --- |
| Mainnet-fork probe | 121/121 parity | none |
| Math crate | 10/10 | none |
| Wrap program | 10/10 | none |
| Tranche program | 13/13 | none |
| Lending program | 27/27 | none |
| Perp program | 34/34 | none |
| Blender bridge | 18/18 | none |
| Longtail program | 54/54 | none |
| Unified monolith | 57/57 | none |
| Agents | 55/55 | none |
| SDK and app build | 29/29 plus a production build | none |

Across the rounds the note counts 132 defects that were fixed before the
final pass: 45 critical, 40 high, 47 moderate.

## Defect classes

Each class below was reported as fixed in the owning program. The class name
is the impact, not a procedure.

| Area | Classes that were closed |
| --- | --- |
| Wrap | Share-price inflation, fee-vault account squatting, dust that blocked settlement, fee shares that could not burn down |
| Tranche | Settlement when winning supply is already zero, fee-on-transfer accounting, mid-chunk floor failure, vault account squatting |
| Lending | Collateral priced off the wrong floor, post-settlement value collapsing to zero, partial-liquidation bonus, pool-init spoofing, same-slot price manipulation, interest-index desync, token-extension layout, oracle dust, parameter poisoning |
| Perp | Thin-seed acceptance, flash hedge that could rug LPs, settlement order, frozen-market front-running, oracle poisoning, funding-reserve accounting, cooldown bypass, dust-anchor funding |
| Longtail | Interest-cap and draw locks, keeper sandwich windows, multi-winner fail-open, dust that bypassed a debt budget, token-extension allowlist |
| Blender bridge | Venue-constant and offset mismatches, rebalance abort that could escape, deposits while a position was open, unverified venues, transfer-fee withholding |
| Monolith | Optional config that could hijack authority, error-code double offset, transfer-hook flag that bricked mints, renounce path that locked supply, spoofed program account on init |

## What this repository does not contain

- The Solana program sources, the LiteSVM harness, and the cloned market bytecode.
- Reproduction steps for any of the closed defects.
- Third-party drain scripts, pump.fun fee-floor material, or the unpublished
  disclosure notes called out in the machine inventory.
