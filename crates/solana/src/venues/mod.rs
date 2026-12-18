//! Instruction bytes `SolanaFlashVenue` puts in the body of a flash transaction.
//!
//! Orca and Raydium decrease the caller's liquidity. Meteora removes a bin
//! range. The on-chain Pinocchio exit program is not included.

pub mod meteora;
pub mod orca;
pub mod raydium;
