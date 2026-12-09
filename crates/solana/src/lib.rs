//! Offline Solana builders folded from Jarett Dunn's rent-float and perps trees.
//!
//! Nothing in this crate opens a socket, reads a key file, or submits a
//! transaction. Callers supply instruction bytes and signature bytes.

pub mod address;
pub mod alt;
pub mod flash_loop;
pub mod lamport_loop;
pub mod market_wire;
pub mod rent_float;
pub mod token_amount;
pub mod tx_v1;
pub mod venues;

pub use lamport_loop::{LamportAccount, LamportLoop, begin_lamports};
pub use market_wire::{MarketInstruction, decode_market_instruction, encode_market_instruction};
pub use rent_float::{
    Error as RentError, Quote, SourceSnapshot, check_developer, require_distinct,
};
pub use tx_v1::{SolAccount, SolInstruction, V1Config, V1Message, V1Transaction};
