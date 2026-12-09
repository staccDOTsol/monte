# Settlement gas

On-chain order entry prices a transaction with [`GasFees`](../../../crates/venues/src/evm/fees.rs) in `crates/venues/src/evm/fees.rs`: the fixed caps, or `eth_gasPrice` when a cap is unset. Monad charges the gas limit, not the gas used.

A settlement the operator pays gas for is offered only when the balance covers two of those transactions. The second one is headroom so a price move between the offer and the send does not turn the last affordable call into a revert. `settlement_gas_affordable` is that check. A failed balance read is not a balance; the caller withholds the row.

Crystal and Perpl still send through `evm/live.rs` and treat an RPC `insufficient funds` error as a refusal. This check is the offer gate on the same fee module. It does not guess a queue model and it is not a new venue.

The rule comes from the unpushed x402-tokens commit `b1689c0` (2026-09-22, mac2 `~/oz/x402-tokens`): do not offer a settlement the operator cannot pay gas for. The gate does not read a key. The balance and the gas price are arguments.
