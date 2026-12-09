# Venue release

The fleet Mac had an untracked venue-release library next to the keeper.
The first export dropped it. This tree is that library: flagship math,
standby, journal, side custody, and the signers that load key files the
operator passes in. No key file and no seed is included. `repair_flagship_position.ts`
can call `Keypair.fromSecretKey` on a `mintKey` field in a journal the
operator supplies. That field is not in this commit.

`flagship_math.ts` is Orca tick math (signed Q64). Its bun test matches the
endpoint vectors and checks the restore budget across the band. It does not
need a Solana RPC.

`operations.ts` imports helpers from `src/60_orca_v22_buffer_borrow.ts`.
That file pulls SOL out of LP positions and is not in this tree, so the
pull path does not run from this checkout.

Provenance: untracked `src/lib/venue_release/` and the `venue_*` / `repair_flagship_*`
scripts under `~/qwencoin-antigravity/torosol` on Williams-MacBook-Pro-2,
exported 2026-12-09. The public pool id the standby file names is the flagship
pool already published in
[torosol `95f6d2b`](https://github.com/staccDOTsol/torosol/commit/95f6d2b18adbbef99f48392163d242fae2d43df6).
