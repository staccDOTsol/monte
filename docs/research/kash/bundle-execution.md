# Kash bundle execution

`KashBundleVenue` implements monte's [`ExecutionVenue`](../../../crates/execution/src/venue.rs)
in [crates/kash_quote](../../../crates/kash_quote/src/venue.rs). `send_batch`
turns one strategy cycle into a single unsigned payload:

- the first byte is `0x81`
- each leg is one monolith instruction from `pack_monolith_ix` (`kash_wrap`
  buy, sell, or the harvest tag for a cancel)
- the payload is refused when it would pass 4,096 bytes
- nothing is signed and nothing is broadcast

The integration tests in that module call `ExecutionVenue::send_batch` and
`poll`. A two-leg batch comes back as two `Accepted` events and one wire.
An oversized batch returns `BatchSendError` and leaves the event queue empty.

This is not a registered trading venue. monte's venue checklist records a
book and measures a queue model before simulation or live order entry, and
this batch has no Solana book recordings. Orders are packed only.
