//! Solana account identity and transaction batching.
//!
//! Pool accounts from Orca Whirlpool, Raydium, and Meteora are named here.
//! [`batch::SolanaBatchVenue`] implements [`monte_execution::ExecutionVenue`]
//! and packs one strategy cycle into one SIMD-0385 transaction.
//!
//! This is not a recorder and not a live trading venue. Monte's on-chain
//! recorder follows EVM logs (`OnchainVenue`). These pools are Solana
//! accounts. There is no recording to measure a simulator queue against, and
//! a queue model must not be guessed, so nothing here is registered in
//! `VenueConfig`, `BASE_UNIT_VENUES`, or the simulator.

mod amm;
mod batch;
mod flash;
mod tx;

pub use amm::{AMMS, PoolTouch, SolanaAmm, extract_pool, instrument_id};
pub use batch::SolanaBatchVenue;
pub use flash::{FlashLoanAccounts, FlashLoanLeg, anchor_discriminator, flashloan_instructions};
pub use tx::{DecodedSolanaTx, V1Instruction, encode_v1};
