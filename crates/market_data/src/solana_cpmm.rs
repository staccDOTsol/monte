//! One-level book drawn from a Solana constant-product bonding curve.
//!
//! The quote is [`monte_venues::solana_cpmm`]. A strategy never sees the
//! account bytes: [`book_snapshot`] turns the one-atom bid and ask into a
//! [`BookSnapshot`] the market-data engine applies like any other book.
//! There is no recorder here. A live Solana feed needs a recording to measure
//! before it can join the venue list, and this batch did not include one.

use monte_engine::BookSnapshot;
use monte_feed::FeedBookLevel;
use monte_venues::solana_cpmm::{self, CurveState};

/// Bid and ask for one base atom, in quote atoms per base atom.
///
/// The bid is what selling one base atom returns. The ask is what buying one
/// base atom costs. The ask is strictly above the bid while the curve has
/// reserves on both sides, so the book does not cross.
pub fn one_atom_prices(state: &CurveState) -> Option<(f64, f64)> {
    let bid = solana_cpmm::cumulative_quote_out(state, 1)?;
    let ask = solana_cpmm::quote_in_for_base_out(state, 1)?;
    if ask < bid {
        return None;
    }
    Some((bid as f64, ask as f64))
}

/// The book a feed would publish for `instrument` at `timestamp_ns`.
pub fn book_snapshot(
    state: &CurveState,
    timestamp_ns: u64,
    instrument: &str,
) -> Option<BookSnapshot> {
    let (bid, ask) = one_atom_prices(state)?;
    Some(BookSnapshot::new(
        timestamp_ns,
        instrument,
        [FeedBookLevel::aggregate(bid, 1.0)],
        [FeedBookLevel::aggregate(ask, 1.0)],
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use monte_config::FeedConfig;
    use monte_core::InstrumentId;
    use monte_engine::MarketDataEngine;
    use monte_signals::SignalRegistry;
    use monte_venues::solana_cpmm::{self, CurveState, WSOL_MINT};
    use serde_json::json;

    fn pump() -> CurveState {
        CurveState {
            virtual_base: 1_073_000_000_000_000,
            virtual_quote: 30_000_000_000,
            real_base: 10_000_000,
            real_quote: 1_000_000,
            total_supply: 1_000_000_000_000_000,
            complete: false,
            quote_mint: WSOL_MINT,
        }
    }

    #[test]
    fn the_engine_reads_the_curve_as_a_book_that_does_not_cross() {
        let state = pump();
        let (bid, ask) = one_atom_prices(&state).unwrap();
        let snapshot = book_snapshot(&state, 1_700_000_000_000_000_000, "PUMP.MEMEWSOL").unwrap();
        assert_eq!(snapshot.bids[0].price, bid);
        assert_eq!(snapshot.asks[0].price, ask);
        assert!(bid < ask);

        let feeds: Vec<FeedConfig> =
            vec![serde_json::from_value(json!({"instrument": "PUMP.MEMEWSOL"})).unwrap()];
        let mut engine = MarketDataEngine::from_signal_configs_and_feeds(
            &[],
            &feeds,
            &SignalRegistry::with_builtins(),
        )
        .unwrap();
        engine.on_book_snapshot(snapshot);

        let books = engine.aggregate_books();
        let book = books.get(&InstrumentId::from("PUMP.MEMEWSOL")).unwrap();
        assert!(!book.is_crossed());
        assert_eq!(book.best_bid().unwrap().price, bid);
        assert_eq!(book.best_ask().unwrap().price, ask);
        assert_eq!(book.best_bid().unwrap().quantity, 1.0);

        let redeem = solana_cpmm::preview_redeem_quote(&state, 1_000_000, 1).unwrap();
        assert_eq!(
            redeem,
            solana_cpmm::cumulative_quote_out(&state, 1_000_000).unwrap()
                - solana_cpmm::cumulative_quote_out(&state, 999_999).unwrap()
        );
    }
}
