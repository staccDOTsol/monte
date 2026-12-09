//! Orca Whirlpool adapter surface.
//!
//! Price math lives in [`monte_core::orca`] so a Signal and this venue crate
//! share one implementation. A Whirlpool is a Solana account, not an EVM log
//! stream, so it does not implement `OnchainVenue` and it is not in
//! `BASE_UNIT_VENUES`.

pub use monte_core::orca::{TickOutOfRange, tick_sqrt_q64};

/// Venue name for a future Solana recorder. Not registered as a base-unit
/// venue until a recorder writes segments.
pub const VENUE: &str = "ORCA";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_venue_crate_exposes_the_zero_tick_sqrt() {
        assert_eq!(tick_sqrt_q64(0).unwrap(), 1u128 << 64);
        assert_eq!(VENUE, "ORCA");
        assert!(tick_sqrt_q64(443_637) == Err(TickOutOfRange(443_637)));
    }
}
