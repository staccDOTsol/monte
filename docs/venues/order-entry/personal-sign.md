# Personal sign

`personal_message_digest` in [`eip712.rs`](../../../crates/venues/src/evm/eip712.rs) is the EIP-191 digest an EVM wallet signs with `personal_sign`. The order-entry signer uses it for that digest.

An openzoo namespace claim signs the same digest over `openzoo-namespace:<namespace>:<timestamp>`. An ERC-1271 contract signer is asked `isValidSignature` on those bytes. The digest is the one this module already computes; the claim does not hash the message a second way.

The message format is the one in staccDOTsol/x402-tokens `src/nsauth.ts` on commit `392f75b` (the pushed main the unpushed ERC-1271 commits sit on). The unpushed commits are `b85dfba` and `d7c5f70` (2026-09-19, mac2 `~/oz/x402-tokens`). The vector for `openzoo-namespace:square:1` is covered by `an_openzoo_namespace_claim_uses_this_personal_sign_digest`.

Permit2 witness data is a nested struct. This module hashes static fields only, so that encoding stays beside the fee module rather than inside it.
