//! Whether fill fees may be published.
//!
//! A fill's `transaction_hash` is the receipt that it settled. Fee totals
//! derived from fills that do not name one are estimates. Callers that
//! publish a number, including the fabric worker's snapshot gate, must use
//! [`verified_fee_quote`] and publish nothing when it is `None`.

use std::collections::HashMap;

use super::FillRecord;

/// How far a set of fills is toward a receipt-backed fee total.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReceiptStanding {
    /// No fills were supplied.
    Empty,
    /// At least one fill has no transaction hash, a non-finite fee, or
    /// shares its venue fill id with a fill that disagrees with it.
    Unreconciled,
    /// Every fill names the transaction it settled in.
    Verified,
}

/// `true` when `fill` carries a non-blank transaction hash.
pub fn fill_has_receipt(fill: &FillRecord) -> bool {
    fill.transaction_hash
        .as_ref()
        .is_some_and(|hash| !hash.trim().is_empty())
}

/// The fills of `fills` with each venue fill counted once, or `None` when a
/// fill is unreconciled (no receipt, non-finite fee) or two fills share an
/// id but disagree on the receipt or the fee.
fn unique_receipted_fills(fills: &[FillRecord]) -> Option<Vec<&FillRecord>> {
    let mut seen: HashMap<(&str, &str), &FillRecord> = HashMap::with_capacity(fills.len());
    let mut unique = Vec::with_capacity(fills.len());
    for fill in fills {
        if !fill_has_receipt(fill) || !fill.fee_quote.is_finite() {
            return None;
        }
        // `fill_id` is unique within a venue; the instrument names the venue.
        let key = (fill.instrument.as_str(), fill.fill_id.as_str());
        match seen.get(&key) {
            Some(prior) => {
                if prior.transaction_hash != fill.transaction_hash
                    || prior.fee_quote.to_bits() != fill.fee_quote.to_bits()
                {
                    return None;
                }
            }
            None => {
                seen.insert(key, fill);
                unique.push(fill);
            }
        }
    }
    Some(unique)
}

/// Standing of `fills` as a set. One fill without a receipt makes the set
/// unreconciled.
pub fn receipt_standing(fills: &[FillRecord]) -> ReceiptStanding {
    if fills.is_empty() {
        return ReceiptStanding::Empty;
    }
    if unique_receipted_fills(fills).is_some() {
        ReceiptStanding::Verified
    } else {
        ReceiptStanding::Unreconciled
    }
}

/// Sum of `fee_quote` when every fill has a receipt, each venue fill counted
/// once.
///
/// Returns `None` for an empty set and for any unreconciled set, so a caller
/// cannot publish a partial or double-counted fee as if it were reconciled.
pub fn verified_fee_quote(fills: &[FillRecord]) -> Option<f64> {
    if fills.is_empty() {
        return None;
    }
    let total: f64 = unique_receipted_fills(fills)?
        .into_iter()
        .map(|fill| fill.fee_quote)
        .sum();
    total.is_finite().then_some(total)
}

#[cfg(test)]
mod tests {
    use super::{ReceiptStanding, fill_has_receipt, receipt_standing, verified_fee_quote};
    use crate::{BboRecord, FillRecord};
    use monte_core::{
        ActorId, InstrumentId, InternalOrderId, ResponseLifecycleTimestamps, Side, SignalId,
        StrategyId,
    };
    use monte_execution::FillLiquidity;

    fn bbo() -> BboRecord {
        BboRecord {
            best_bid_price: None,
            best_bid_quantity: None,
            best_ask_price: None,
            best_ask_quantity: None,
        }
    }

    fn fill(fee_quote: f64, transaction_hash: Option<&str>) -> FillRecord {
        fill_with_id("fill-1", fee_quote, transaction_hash)
    }

    fn fill_with_id(fill_id: &str, fee_quote: f64, transaction_hash: Option<&str>) -> FillRecord {
        FillRecord {
            timestamp: 102,
            response_lifecycle_timestamps: ResponseLifecycleTimestamps::default(),
            strategy_id: StrategyId::from("Strategy:s"),
            prod_strategy_id: 0,
            actor_id: ActorId::from("Quoter:q"),
            actor_type: "Quoter".to_owned(),
            internal_order_id: InternalOrderId::from("order-1"),
            fill_id: fill_id.to_owned(),
            transaction_hash: transaction_hash.map(str::to_owned),
            liquidity: FillLiquidity::Passive,
            instrument: InstrumentId::from("KURU1.MONUSDC"),
            side: Side::Buy,
            price: 1.0,
            quantity: 1.0,
            remaining_quantity: 0.0,
            fee_quote,
            position_instr_after_fill: 1.0,
            fair_value_signal_id: SignalId::from("Midpoint:fair"),
            fair_value: 1.0,
            fair_value_is_valid: true,
            fill_edge_bps: None,
            bbo: bbo(),
            top_level_signals: Vec::new(),
        }
    }

    #[test]
    fn empty_set_publishes_nothing() {
        let fills: &[FillRecord] = &[];
        assert_eq!(receipt_standing(fills), ReceiptStanding::Empty);
        assert_eq!(verified_fee_quote(fills), None);
    }

    #[test]
    fn a_receipt_publishes_the_fee() {
        let fills = [fill(0.25, Some("tx-receipt"))];
        assert!(fill_has_receipt(&fills[0]));
        assert_eq!(receipt_standing(&fills), ReceiptStanding::Verified);
        assert_eq!(verified_fee_quote(&fills), Some(0.25));
    }

    #[test]
    fn missing_or_blank_hash_withholds_every_fee() {
        assert_eq!(verified_fee_quote(&[fill(1.5, None)]), None);
        assert_eq!(verified_fee_quote(&[fill(1.5, Some(""))]), None);
        assert_eq!(verified_fee_quote(&[fill(1.5, Some("  "))]), None);
        let mixed = [
            fill_with_id("fill-a", 1.0, Some("tx-a")),
            fill_with_id("fill-b", 2.0, None),
        ];
        assert_eq!(receipt_standing(&mixed), ReceiptStanding::Unreconciled);
        assert_eq!(verified_fee_quote(&mixed), None);
    }

    #[test]
    fn every_hash_sums_the_fees() {
        let fills = [
            fill_with_id("fill-a", 1.0, Some("tx-a")),
            fill_with_id("fill-b", 2.0, Some("tx-b")),
        ];
        assert_eq!(verified_fee_quote(&fills), Some(3.0));
    }

    #[test]
    fn a_redelivered_fill_counts_once() {
        let fills = [fill(1.0, Some("tx-a")), fill(1.0, Some("tx-a"))];
        assert_eq!(verified_fee_quote(&fills), Some(1.0));
    }

    #[test]
    fn conflicting_copies_of_a_fill_withhold_the_fee() {
        let fills = [fill(1.0, Some("tx-a")), fill(1.0, Some("tx-b"))];
        assert_eq!(receipt_standing(&fills), ReceiptStanding::Unreconciled);
        assert_eq!(verified_fee_quote(&fills), None);
        let fills = [fill(1.0, Some("tx-a")), fill(2.0, Some("tx-a"))];
        assert_eq!(verified_fee_quote(&fills), None);
    }

    #[test]
    fn non_finite_fee_withholds_the_fee() {
        assert_eq!(verified_fee_quote(&[fill(f64::NAN, Some("tx-a"))]), None);
        assert_eq!(verified_fee_quote(&[fill(f64::INFINITY, Some("tx-a"))]), None);
    }
}
