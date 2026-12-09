# Address lookup tables

`monte_solana::alt` writes the version-0 lookup tail: a compact count, then
each table key, its writable indexes, and its readonly indexes. Compact
lengths use Solana's 7-bit shortvec.

Transaction v1 does not have this section. The flash-loop composer emits
version byte 129 and will not append a lookup table. The playbook in
`~/perps/birth-image/playbooks/atomic-flashloans.md` says an older
`klend-mega-flash` runner built a v0 message with a lookup table and that
shape does not satisfy the one-transaction v1 loop.

`resolve_table` maps addresses onto indexes in a table the caller already
has. It does not fetch a table from the network.
