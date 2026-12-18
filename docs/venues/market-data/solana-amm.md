# Solana AMM accounts

Orca Whirlpool, Raydium (AMM v4, CLMM, CP-AMM), and Meteora (DLMM, DAMM v2)
publish pool accounts whose two mints sit at fixed offsets. `crates/venues/src/solana`
reads those mints and names the pool `SOL.<label>.<mint A>.<mint B>`.

This is not a recording. Monte's on-chain recorder follows EVM logs. These
pools are Solana accounts, and there is no segment archive to replay. A
simulator queue model is not assigned: that model is measured from
recordings, and guessing it would make a fill count twice. Nothing here is
in `VenueConfig` or `BASE_UNIT_VENUES`, and nothing trades these pools.

What does run through Monte is [`ExecutionVenue::send_batch`](../../concepts/order-management.md).
`SolanaBatchVenue` packs one strategy cycle into one
[SIMD-0385](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0385-transaction-v1.md)
Transaction V1 packet. With a Marginfi account set, that packet is a
flash-loan bracket (`start`, `borrow`, one inner instruction per submit,
`repay`, `end`) whose `end_index` names the `end` instruction. The test
`send_batch_packs_one_signed_v1_transaction` drives the trait with a pool
instrument id taken from a Whirlpool account, then decodes and verifies the
packet.

## Provenance

- Pool offsets: untracked `jit-arb/crates/vixen-stream` under `jupjit/CLAUDE.only`
  on the MacBook Pro (mac1), remote <https://github.com/staccDOTsol/metis-binary>
  (the binary history there is upstream Metis; this tree was never committed).
- Transaction V1 codec: <https://github.com/staccDOTsol/holosol-iaas/commit/d40f8b5536f497cfd907f3c8d0a84715838fb0f5>
  (2026-12-08), file `crates/holo-common/src/solana_tx.rs`.
- Flash-loan layout: <https://github.com/mrgnlabs/marginfi-v2/blob/main/programs/marginfi/src/instructions/marginfi_account/flashloan.rs>
  and the untracked `mrgnloop` crate in the same `jit-arb` tree.
- SIMD-0385: <https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0385-transaction-v1.md>.
- Posts about the Holosol gateway that carried the decoder:
  <https://x.com/STACCoverflow/status/2130146016577917291>,
  <https://x.com/STACCoverflow/status/2130174696326881590>.
