//! Receipt-based fee withholding gate for post-trade fill records.
//!
//! Spine types shared across `monte-post-trade`, `monte-strategy`,
//! `monte-runtime`, and `monte-live-viewer`. Pillar C hardens full validation,
//! stateful release transitions, and wiring across all post-trade sinks and
//! status streams.

use super::{BboRecord, FillRecord, PostTradeRecord, PostTradeSink};
use monte_core::{InstrumentId, InternalOrderId, ResponseLifecycleTimestamps};
use monte_execution::OrderEvent;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

/// How far a set of fills is toward a receipt-backed fee total.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReceiptStanding {
    Empty,
    Unreconciled,
    Verified,
}

/// On-chain finality classification carried by a [`FillReceipt`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReceiptFinality {
    Processed,
    Confirmed,
    Finalized,
    Failed,
}

/// A settlement receipt presented to release a withheld fill fee.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FillReceipt {
    pub fill_id: String,
    pub internal_order_id: InternalOrderId,
    pub instrument: InstrumentId,
    pub transaction_hash: String,
    pub fee_quote: f64,
    pub slot: Option<u64>,
    pub finality: ReceiptFinality,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub receipt_digest: Option<String>,
}

/// Why a presented [`FillReceipt`] was refused and left the fee withheld.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InvalidReceiptReason {
    UnknownFill,
    EmptyOrMalformedHash,
    TransactionHashMismatch,
    OrderIdMismatch,
    InstrumentMismatch,
    FeeMismatch,
    UnfinalizedOrFailed,
    InvalidDigest,
}

/// Rejection emitted when a receipt cannot release a withheld fee.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ReceiptReleaseError {
    MissingReceipt {
        fill_id: String,
    },
    InvalidReceipt {
        fill_id: String,
        reason: InvalidReceiptReason,
    },
    DuplicateReceipt {
        fill_id: String,
        transaction_hash: String,
    },
}

impl fmt::Display for ReceiptReleaseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MissingReceipt { fill_id } => {
                write!(f, "fill {fill_id} has no verified settlement receipt")
            }
            Self::InvalidReceipt { fill_id, reason } => {
                write!(f, "invalid settlement receipt for fill {fill_id}: {reason:?}")
            }
            Self::DuplicateReceipt {
                fill_id,
                transaction_hash,
            } => write!(
                f,
                "duplicate settlement receipt for fill {fill_id} ({transaction_hash}); double release blocked"
            ),
        }
    }
}

impl std::error::Error for ReceiptReleaseError {}

/// Verified receipt record persisted after releasing a withheld fill fee.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ReleasedFeeReceipt {
    pub fill_id: String,
    pub internal_order_id: InternalOrderId,
    pub instrument: InstrumentId,
    pub transaction_hash: String,
    pub fee_quote: f64,
    pub slot: Option<u64>,
    pub finality: ReceiptFinality,
}

/// Aggregate receipt-withholding standing exposed in post-trade summaries and
/// live viewer status frames.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FeeWithholdingSummary {
    pub standing: ReceiptStanding,
    pub total_fills: usize,
    pub withheld_fills: usize,
    pub released_fills: usize,
    pub withheld_fee_quote: f64,
    pub released_fee_quote: f64,
    pub verified_fee_quote: Option<f64>,
    pub duplicate_receipt_blocks: u64,
    pub invalid_receipt_blocks: u64,
}

impl Default for FeeWithholdingSummary {
    fn default() -> Self {
        Self {
            standing: ReceiptStanding::Empty,
            total_fills: 0,
            withheld_fills: 0,
            released_fills: 0,
            withheld_fee_quote: 0.0,
            released_fee_quote: 0.0,
            verified_fee_quote: None,
            duplicate_receipt_blocks: 0,
            invalid_receipt_blocks: 0,
        }
    }
}

#[derive(Clone, Debug)]
struct HeldFill {
    internal_order_id: InternalOrderId,
    instrument: InstrumentId,
    transaction_hash: Option<String>,
    fee_quote: f64,
}

/// Stateful ledger withholding fill fees until each fill presents a valid,
/// finalized, non-duplicate [`FillReceipt`].
#[derive(Clone, Debug, Default)]
pub struct ReceiptFeeGate {
    held_fills: BTreeMap<String, HeldFill>,
    released_fills: BTreeMap<String, ReleasedFeeReceipt>,
    consumed_receipt_keys: BTreeSet<(String, String)>,
    withheld_fee_quote: f64,
    released_fee_quote: f64,
    duplicate_receipt_blocks: u64,
    invalid_receipt_blocks: u64,
}

impl ReceiptFeeGate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn record_fill(&mut self, fill: &FillRecord) -> bool {
        if self.held_fills.contains_key(&fill.fill_id)
            || self.released_fills.contains_key(&fill.fill_id)
        {
            return false;
        }
        if !fill.fee_quote.is_finite() {
            self.invalid_receipt_blocks += 1;
            return false;
        }
        self.withheld_fee_quote += fill.fee_quote;
        self.held_fills.insert(
            fill.fill_id.clone(),
            HeldFill {
                internal_order_id: fill.internal_order_id.clone(),
                instrument: fill.instrument.clone(),
                transaction_hash: fill.transaction_hash.clone(),
                fee_quote: fill.fee_quote,
            },
        );
        true
    }

    pub fn submit_receipt(
        &mut self,
        receipt: &FillReceipt,
    ) -> Result<ReleasedFeeReceipt, ReceiptReleaseError> {
        let key = (receipt.fill_id.clone(), receipt.transaction_hash.clone());
        if self.released_fills.contains_key(&receipt.fill_id)
            || self.consumed_receipt_keys.contains(&key)
        {
            self.duplicate_receipt_blocks += 1;
            return Err(ReceiptReleaseError::DuplicateReceipt {
                fill_id: receipt.fill_id.clone(),
                transaction_hash: receipt.transaction_hash.clone(),
            });
        }
        let Some(held) = self.held_fills.get(&receipt.fill_id) else {
            self.invalid_receipt_blocks += 1;
            return Err(ReceiptReleaseError::InvalidReceipt {
                fill_id: receipt.fill_id.clone(),
                reason: InvalidReceiptReason::UnknownFill,
            });
        };
        if !validate_tx_hash(&receipt.transaction_hash) {
            self.invalid_receipt_blocks += 1;
            return Err(ReceiptReleaseError::InvalidReceipt {
                fill_id: receipt.fill_id.clone(),
                reason: InvalidReceiptReason::EmptyOrMalformedHash,
            });
        }
        if let Some(expected_hash) = held.transaction_hash.as_deref()
            && !expected_hash.trim().is_empty()
            && expected_hash != receipt.transaction_hash
        {
            self.invalid_receipt_blocks += 1;
            return Err(ReceiptReleaseError::InvalidReceipt {
                fill_id: receipt.fill_id.clone(),
                reason: InvalidReceiptReason::TransactionHashMismatch,
            });
        }
        if held.internal_order_id != receipt.internal_order_id {
            self.invalid_receipt_blocks += 1;
            return Err(ReceiptReleaseError::InvalidReceipt {
                fill_id: receipt.fill_id.clone(),
                reason: InvalidReceiptReason::OrderIdMismatch,
            });
        }
        if held.instrument != receipt.instrument {
            self.invalid_receipt_blocks += 1;
            return Err(ReceiptReleaseError::InvalidReceipt {
                fill_id: receipt.fill_id.clone(),
                reason: InvalidReceiptReason::InstrumentMismatch,
            });
        }
        if !receipt.fee_quote.is_finite() || (receipt.fee_quote - held.fee_quote).abs() > 1e-12 {
            self.invalid_receipt_blocks += 1;
            return Err(ReceiptReleaseError::InvalidReceipt {
                fill_id: receipt.fill_id.clone(),
                reason: InvalidReceiptReason::FeeMismatch,
            });
        }
        if !matches!(
            receipt.finality,
            ReceiptFinality::Confirmed | ReceiptFinality::Finalized
        ) {
            self.invalid_receipt_blocks += 1;
            return Err(ReceiptReleaseError::InvalidReceipt {
                fill_id: receipt.fill_id.clone(),
                reason: InvalidReceiptReason::UnfinalizedOrFailed,
            });
        }
        if let Some(digest) = receipt.receipt_digest.as_deref()
            && (digest.trim().is_empty() || !digest.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            self.invalid_receipt_blocks += 1;
            return Err(ReceiptReleaseError::InvalidReceipt {
                fill_id: receipt.fill_id.clone(),
                reason: InvalidReceiptReason::InvalidDigest,
            });
        }

        let held = self
            .held_fills
            .remove(&receipt.fill_id)
            .expect("held fill verified present");
        self.withheld_fee_quote = if self.held_fills.is_empty() {
            0.0
        } else {
            (self.withheld_fee_quote - held.fee_quote).max(0.0)
        };
        self.released_fee_quote += held.fee_quote;
        self.consumed_receipt_keys.insert(key);
        let released = ReleasedFeeReceipt {
            fill_id: receipt.fill_id.clone(),
            internal_order_id: receipt.internal_order_id.clone(),
            instrument: receipt.instrument.clone(),
            transaction_hash: receipt.transaction_hash.clone(),
            fee_quote: held.fee_quote,
            slot: receipt.slot,
            finality: receipt.finality,
        };
        self.released_fills
            .insert(receipt.fill_id.clone(), released.clone());
        Ok(released)
    }

    pub fn require_receipt_for_fill(
        &self,
        fill_id: &str,
    ) -> Result<&ReleasedFeeReceipt, ReceiptReleaseError> {
        if let Some(released) = self.released_fills.get(fill_id) {
            return Ok(released);
        }
        if self.held_fills.contains_key(fill_id) {
            return Err(ReceiptReleaseError::MissingReceipt {
                fill_id: fill_id.to_owned(),
            });
        }
        Err(ReceiptReleaseError::InvalidReceipt {
            fill_id: fill_id.to_owned(),
            reason: InvalidReceiptReason::UnknownFill,
        })
    }

    pub fn standing(&self) -> ReceiptStanding {
        let total = self.held_fills.len() + self.released_fills.len();
        if total == 0 {
            ReceiptStanding::Empty
        } else if self.held_fills.is_empty() {
            ReceiptStanding::Verified
        } else {
            ReceiptStanding::Unreconciled
        }
    }

    pub fn verified_fee_quote(&self) -> Option<f64> {
        (self.standing() == ReceiptStanding::Verified).then_some(self.released_fee_quote)
    }

    pub fn summary(&self) -> FeeWithholdingSummary {
        let standing = self.standing();
        FeeWithholdingSummary {
            standing,
            total_fills: self.held_fills.len() + self.released_fills.len(),
            withheld_fills: self.held_fills.len(),
            released_fills: self.released_fills.len(),
            withheld_fee_quote: self.withheld_fee_quote,
            released_fee_quote: self.released_fee_quote,
            verified_fee_quote: self.verified_fee_quote(),
            duplicate_receipt_blocks: self.duplicate_receipt_blocks,
            invalid_receipt_blocks: self.invalid_receipt_blocks,
        }
    }
}

/// Wrapper sink enforcing [`ReceiptFeeGate`] on every [`FillRecord`] written
/// through a [`PostTradeSink`].
pub struct ReceiptGatedPostTradeSink<S> {
    inner: S,
    gate: ReceiptFeeGate,
}

impl<S> ReceiptGatedPostTradeSink<S> {
    pub fn new(inner: S) -> Self {
        Self {
            inner,
            gate: ReceiptFeeGate::new(),
        }
    }

    pub fn inner(&self) -> &S {
        &self.inner
    }

    pub fn into_inner(self) -> S {
        self.inner
    }

    pub fn receipt_gate(&self) -> &ReceiptFeeGate {
        &self.gate
    }

    pub fn apply_receipt(
        &mut self,
        receipt: &FillReceipt,
    ) -> Result<ReleasedFeeReceipt, ReceiptReleaseError> {
        self.gate.submit_receipt(receipt)
    }

    pub fn fee_summary(&self) -> FeeWithholdingSummary {
        self.gate.summary()
    }
}

impl<S: PostTradeSink> PostTradeSink for ReceiptGatedPostTradeSink<S> {
    type Error = S::Error;

    fn write_record(&mut self, record: PostTradeRecord) -> Result<(), Self::Error> {
        if let PostTradeRecord::Fill(ref fill) = record {
            self.gate.record_fill(fill);
        }
        self.inner.write_record(record)
    }

    fn write_order_response(
        &mut self,
        event: &OrderEvent,
        fill_record: Option<&FillRecord>,
        prod_strategy_id: u64,
    ) -> Result<(), Self::Error> {
        self.inner
            .write_order_response(event, fill_record, prod_strategy_id)
    }

    fn write_order_response_with_bbo(
        &mut self,
        event: &OrderEvent,
        fill_record: Option<&FillRecord>,
        prod_strategy_id: u64,
        bbo: Option<BboRecord>,
    ) -> Result<(), Self::Error> {
        self.inner
            .write_order_response_with_bbo(event, fill_record, prod_strategy_id, bbo)
    }

    fn write_order_response_with_timing(
        &mut self,
        event: &OrderEvent,
        fill_record: Option<&FillRecord>,
        prod_strategy_id: u64,
        bbo: Option<BboRecord>,
        timing: ResponseLifecycleTimestamps,
    ) -> Result<(), Self::Error> {
        self.inner
            .write_order_response_with_timing(event, fill_record, prod_strategy_id, bbo, timing)
    }

    fn submit_fill_receipt(
        &mut self,
        receipt: &FillReceipt,
    ) -> Result<Option<ReleasedFeeReceipt>, ReceiptReleaseError> {
        self.gate.submit_receipt(receipt).map(Some)
    }

    fn fee_withholding_summary(&self) -> Option<FeeWithholdingSummary> {
        Some(self.gate.summary())
    }
}

/// Validates EVM `0x` + 64 hex chars OR Solana base58 64-byte signature.
pub fn validate_tx_hash(hash: &str) -> bool {
    if hash.is_empty() || hash.trim() != hash {
        return false;
    }
    if let Some(hex_body) = hash.strip_prefix("0x") {
        return hex_body.len() == 64 && hex_body.bytes().all(|b| b.is_ascii_hexdigit());
    }
    decode_base58_len(hash) == Some(64)
}

fn decode_base58_len(input: &str) -> Option<usize> {
    if input.len() < 80 || input.len() > 96 {
        return None;
    }
    let mut digits = vec![0u8];
    for byte in input.bytes() {
        let value = match byte {
            b'1'..=b'9' => byte - b'1',
            b'A'..=b'H' => byte - b'A' + 9,
            b'J'..=b'N' => byte - b'J' + 17,
            b'P'..=b'Z' => byte - b'P' + 22,
            b'a'..=b'k' => byte - b'a' + 33,
            b'm'..=b'z' => byte - b'm' + 44,
            _ => return None,
        };
        let mut carry = u32::from(value);
        for d in &mut digits {
            let acc = u32::from(*d) * 58 + carry;
            *d = (acc & 0xff) as u8;
            carry = acc >> 8;
        }
        while carry > 0 {
            digits.push((carry & 0xff) as u8);
            carry >>= 8;
        }
    }
    let leading_zeros = input.bytes().take_while(|&b| b == b'1').count();
    let significant = digits.iter().rposition(|&b| b != 0).map_or(0, |i| i + 1);
    Some(leading_zeros + significant)
}

/// `true` when `fill` carries a non-blank transaction hash.
pub fn fill_has_receipt(fill: &FillRecord) -> bool {
    fill.transaction_hash
        .as_ref()
        .is_some_and(|hash| !hash.trim().is_empty())
}

/// Standing of `fills` as a set. One missing or blank hash makes the set
/// unreconciled.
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

/// Sum of `fee_quote` when every fill has a receipt and every fee is finite.
pub fn verified_fee_quote(fills: &[FillRecord]) -> Option<f64> {
    if receipt_standing(fills) != ReceiptStanding::Verified {
        return None;
    }
    if !fills.iter().all(|fill| fill.fee_quote.is_finite()) {
        return None;
    }
    Some(fills.iter().map(|fill| fill.fee_quote).sum())
}
