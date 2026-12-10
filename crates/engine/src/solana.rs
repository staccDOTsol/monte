//! Solana on-chain AMM source event types.
//!
//! Solana AMM events represent real confirmed/finalized on-chain swaps and
//! liquidity state transitions without fabricating order-book levels or queue
//! depth.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum SolanaSourceEventType {
    Swap,
    LiquidityAdd,
    LiquidityRemove,
    PoolStateSync,
}
