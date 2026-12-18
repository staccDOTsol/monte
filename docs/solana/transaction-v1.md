# Transaction v1

`monte_solana::tx_v1` encodes and decodes an activated SIMD-0385 transaction.

The first byte is 129. Then the three-byte legacy header, a `u32` config mask,
the 32-byte lifetime (the recent blockhash), instruction count, address count,
the addresses, one 4-byte config value per set mask bit, packed instruction
headers, payloads, and finally one 64-byte signature per required signer.
There is no signature-count prefix and no address lookup table.

Mask bits 0 and 1 together are the priority fee in lamports (`u64`). Bit 2 is
the compute-unit limit, bit 3 the loaded-accounts data size limit, and bit 4
the heap size. Heap must be a multiple of 1 KiB from 32 KiB through 256 KiB.
Setting only one of bits 0 and 1 is rejected. An unset compute limit stays
unset; the proposal treats that as zero at execution, so callers who need
compute must set it.

Limits checked here: 4096 bytes including signatures, 12 signatures, 64
accounts, 64 instructions. The fee payer is a writable signer.

`compile` appends caller-supplied signatures. It does not create a keypair.
`message_to_sign` is the prefix those signatures cover.

## Provenance

- Spec: <https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0385-transaction-v1.md> (SIMD-0385, status Activated).
- Local notes: `~/rent-float/docs/transaction-v1-alpenglow-ux.md` (research date 2026-10-14) and the 2026-10-30 playbook `~/perps/birth-image/playbooks/atomic-flashloans.md`.
- `~/perps` remote recorded in `meta.json`: <https://github.com/the-wintermute-playbook/the-wintermute-playbook.git>, branch `main`. The playbook names HEAD `d4ebc1bab33f85cc82a8d02678682a2e8754b56f` on 2026-10-30 and says the working tree had extra files, so that commit alone is not the playbook.
- Kit discussion of the same layout: <https://github.com/anza-xyz/kit/issues/1222>.
