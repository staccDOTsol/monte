//! Whether fill fees may be published.
//!
//! A fill's `transaction_hash` is the receipt that it settled. Fee totals
//! derived from fills that do not name one are estimates. Callers that
//! publish a number, including the fabric worker's snapshot gate, must use
//! [`verified_fee_quote`] and publish nothing when it is `None`.

use super::FillRecord;

/// How far a set of fills is toward a receipt-backed fee total.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReceiptStanding {
    /// No fills were supplied.
    Empty,
    /// At least one fill has no transaction hash.
    Unreconciled,
    /// Every fill names the transaction it settled in.
    Verified,
}

/// `true` when `fill` carries a non-empty transaction hash.
pub fn fill_has_receipt(fill: &FillRecord) -> bool {
    fill.transaction_hash
        .as_ref()
        .is_some_and(|hash| !hash.is_empty())
}

/// Standing of `fills` as a set. One missing hash makes the set unreconciled.
pub fn receipt_standing(fills: &[FillRecord]) -> ReceiptStanding {
    if fills.is_empty() {
        return ReceiptStanding::Empty;
    }
    if fills.iter().all(fill_has_receipt) {
        ReceiptStanding::Verified
    } else {
        ReceiptStanding::Unreconciled
    }
}

/// Sum of `fee_quote` when every fill has a receipt.
///
/// Returns `None` for an empty set and for any set with a missing hash, so a
/// caller cannot publish a partial fee as if it were reconciled.
pub fn verified_fee_quote(fills: &[FillRecord]) -> Option<f64> {
    if receipt_standing(fills) != ReceiptStanding::Verified {
        return None;
    }
    Some(fills.iter().map(|fill| fill.fee_quote).sum())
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
        FillRecord {
            timestamp: 102,
            response_lifecycle_timestamps: ResponseLifecycleTimestamps::default(),
            strategy_id: StrategyId::from("Strategy:s"),
            prod_strategy_id: 0,
            actor_id: ActorId::from("Quoter:q"),
            actor_type: "Quoter".to_owned(),
            internal_order_id: InternalOrderId::from("order-1"),
            fill_id: "fill-1".to_owned(),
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
        let mixed = [fill(1.0, Some("tx-a")), fill(2.0, None)];
        assert_eq!(receipt_standing(&mixed), ReceiptStanding::Unreconciled);
        assert_eq!(verified_fee_quote(&mixed), None);
    }

    #[test]
    fn every_hash_sums_the_fees() {
        let fills = [fill(1.0, Some("tx-a")), fill(2.0, Some("tx-b"))];
        assert_eq!(verified_fee_quote(&fills), Some(3.0));
    }
}
