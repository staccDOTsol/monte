//! Pack a strategy batch into one unsigned monolith payload.
//!
//! Each request becomes one instruction from [`crate::pack_monolith_ix`].
//! Buys use `kash_wrap` `WRAP_FROM_BUY`. Sells use `UNWRAP_AND_SELL`.
//! Cancels use `HARVEST_AND_BURN_FEES` only as a distinct tag so the batch
//! stays one payload; nothing is signed or sent.

use std::collections::VecDeque;

use monte_core::{InstrumentId, Side, VenueOrderId};
use monte_execution::{
    BatchSendError, CancelOrderRequest, ExecutionError, ExecutionVenue, OrderEvent, OrderRequest,
    ReplaceOrderRequest, SubmitOrderRequest,
};

use crate::{ix_tags, module_id, pack_monolith_ix};

/// Unsigned payload ceiling. Same 4,096 byte bound the incentive notes use
/// for a version-1 transaction.
pub const UNSIGNED_BUNDLE_LIMIT: usize = 4_096;
const VERSION_BYTE: u8 = 0x81;

pub struct KashBundleVenue {
    events: VecDeque<OrderEvent>,
    last_wire: Vec<u8>,
    next_batch_id: u64,
}

impl KashBundleVenue {
    pub fn new() -> Self {
        Self {
            events: VecDeque::new(),
            last_wire: Vec::new(),
            next_batch_id: 0,
        }
    }

    /// The last unsigned payload `send_batch` built. Empty before the first
    /// successful batch.
    pub fn last_unsigned_wire(&self) -> &[u8] {
        &self.last_wire
    }
}

impl Default for KashBundleVenue {
    fn default() -> Self {
        Self::new()
    }
}

fn leg_instruction(request: &OrderRequest) -> Result<Vec<u8>, ExecutionError> {
    let (side, quantity) = match request {
        OrderRequest::Submit(submit) => (submit.side, submit.quantity),
        OrderRequest::Replace(replace) => (replace.submit.side, replace.submit.quantity),
        OrderRequest::Cancel(cancel) => (cancel.side, 0.0),
    };
    if !quantity.is_finite() || quantity < 0.0 {
        return Err(ExecutionError::new(
            "Kash bundle order quantity must be finite and non-negative",
        ));
    }
    let tag = match request {
        OrderRequest::Cancel(_) => ix_tags::HARVEST_AND_BURN_FEES,
        OrderRequest::Submit(_) | OrderRequest::Replace(_) => match side {
            Side::Buy => ix_tags::WRAP_FROM_BUY,
            Side::Sell => ix_tags::UNWRAP_AND_SELL,
        },
    };
    let atoms = quantity.round() as u64;
    let mut payload = Vec::with_capacity(9);
    payload.push(u8::from(side == Side::Sell));
    payload.extend_from_slice(&atoms.to_le_bytes());
    Ok(pack_monolith_ix(module_id::KASH_WRAP, tag, &payload))
}

pub fn pack_unsigned_bundle(requests: &[OrderRequest]) -> Result<Vec<u8>, ExecutionError> {
    if requests.is_empty() {
        return Err(ExecutionError::new("bundle has no requests"));
    }
    let mut body = Vec::new();
    for request in requests {
        let instruction = leg_instruction(request)?;
        let next = 1 + 2 + body.len() + 2 + instruction.len();
        if next > UNSIGNED_BUNDLE_LIMIT {
            return Err(ExecutionError::new(
                "unsigned Kash bundle exceeds 4096 bytes",
            ));
        }
        let len = u16::try_from(instruction.len()).map_err(|_| {
            ExecutionError::new("Kash instruction does not fit in a u16 length")
        })?;
        body.extend_from_slice(&len.to_le_bytes());
        body.extend_from_slice(&instruction);
    }
    let mut wire = Vec::with_capacity(3 + body.len());
    wire.push(VERSION_BYTE);
    let count = u16::try_from(requests.len())
        .map_err(|_| ExecutionError::new("bundle has more than u16::MAX legs"))?;
    wire.extend_from_slice(&count.to_le_bytes());
    wire.extend(body);
    if wire.len() > UNSIGNED_BUNDLE_LIMIT {
        return Err(ExecutionError::new(
            "unsigned Kash bundle exceeds 4096 bytes",
        ));
    }
    Ok(wire)
}

impl ExecutionVenue for KashBundleVenue {
    fn submit(&mut self, request: SubmitOrderRequest) -> Result<(), ExecutionError> {
        self.send_batch(&[OrderRequest::Submit(request)])
            .map_err(|error| error.error)
    }

    fn cancel(&mut self, request: CancelOrderRequest) -> Result<(), ExecutionError> {
        self.send_batch(&[OrderRequest::Cancel(request)])
            .map_err(|error| error.error)
    }

    fn replace(&mut self, request: ReplaceOrderRequest) -> Result<(), ExecutionError> {
        self.send_batch(&[OrderRequest::Replace(request)])
            .map_err(|error| error.error)
    }

    fn send_batch(&mut self, requests: &[OrderRequest]) -> Result<(), BatchSendError> {
        let wire = pack_unsigned_bundle(requests).map_err(|error| BatchSendError {
            error,
            sent_internal_order_ids: Vec::new(),
        })?;
        self.last_wire = wire;
        let batch_id = self.next_batch_id;
        self.next_batch_id = self.next_batch_id.wrapping_add(1);
        for (index, request) in requests.iter().enumerate() {
            match request {
                OrderRequest::Submit(submit) => {
                    self.events.push_back(OrderEvent::Accepted {
                        timestamp: submit.timestamp,
                        internal_order_id: submit.internal_order_id.clone(),
                        venue_order_id: VenueOrderId::from(format!(
                            "kash-bundle-{batch_id}-{index}"
                        )),
                        transaction_hash: None,
                    });
                }
                OrderRequest::Cancel(cancel) => {
                    self.events.push_back(OrderEvent::CancelAccepted {
                        timestamp: cancel.timestamp,
                        internal_order_id: cancel.internal_order_id.clone(),
                        transaction_hash: None,
                    });
                }
                OrderRequest::Replace(replace) => {
                    self.events.push_back(OrderEvent::CancelAccepted {
                        timestamp: replace.cancel.timestamp,
                        internal_order_id: replace.cancel.internal_order_id.clone(),
                        transaction_hash: None,
                    });
                    self.events.push_back(OrderEvent::Accepted {
                        timestamp: replace.submit.timestamp,
                        internal_order_id: replace.submit.internal_order_id.clone(),
                        venue_order_id: VenueOrderId::from(format!(
                            "kash-bundle-{batch_id}-{index}"
                        )),
                        transaction_hash: None,
                    });
                }
            }
        }
        Ok(())
    }

    fn poll(&mut self) -> Vec<OrderEvent> {
        self.events.drain(..).collect()
    }
}

/// Instrument id the bundle backend expects. Not a recorded order-book venue.
pub fn bundle_instrument() -> InstrumentId {
    InstrumentId::from("KASH.BUNDLE")
}

#[cfg(test)]
mod tests {
    use super::*;
    use monte_core::{ActorId, InternalOrderId, OrderType, TimeInForce};
    use monte_execution::SubmitOrderRequest;

    fn submit(id: &str, side: Side, quantity: f64) -> OrderRequest {
        OrderRequest::Submit(SubmitOrderRequest {
            timestamp: 1_000,
            internal_order_id: InternalOrderId::from(id),
            actor_id: ActorId::from("Quoter:kash"),
            instrument: bundle_instrument(),
            side,
            order_type: OrderType::Limit,
            time_in_force: TimeInForce::Ioc,
            price: 1.0,
            quantity,
            post_only: false,
        })
    }

    #[test]
    fn send_batch_packs_one_unsigned_wire_and_acks_every_leg() {
        let mut venue = KashBundleVenue::new();
        let batch = vec![submit("buy-1", Side::Buy, 20.0), submit("sell-1", Side::Sell, 5.0)];
        ExecutionVenue::send_batch(&mut venue, &batch).unwrap();
        let wire = venue.last_unsigned_wire();
        assert_eq!(wire[0], VERSION_BYTE);
        assert!(wire.len() <= UNSIGNED_BUNDLE_LIMIT);
        let buy = pack_monolith_ix(module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY, &[0, 20, 0, 0, 0, 0, 0, 0, 0]);
        assert!(wire.windows(buy.len()).any(|window| window == buy.as_slice()));
        let events = venue.poll();
        assert_eq!(events.len(), 2);
        assert!(venue.poll().is_empty());
    }

    #[test]
    fn an_oversized_batch_is_refused_and_leaves_no_events() {
        let mut venue = KashBundleVenue::new();
        let batch: Vec<_> = (0..5_000)
            .map(|index| submit(&format!("id-{index}"), Side::Buy, 1.0))
            .collect();
        let error = ExecutionVenue::send_batch(&mut venue, &batch).unwrap_err();
        assert!(error.error.to_string().contains("4096"));
        assert!(venue.poll().is_empty());
        assert!(venue.last_unsigned_wire().is_empty());
    }

    #[test]
    fn cancel_replace_and_multi_batch_emit_distinct_lifecycle_events() {
        let mut venue = KashBundleVenue::new();
        let batch_1 = vec![submit("o1", Side::Buy, 10.0)];
        ExecutionVenue::send_batch(&mut venue, &batch_1).unwrap();
        let events_1 = venue.poll();
        let OrderEvent::Accepted {
            venue_order_id: id_1,
            ..
        } = &events_1[0]
        else {
            panic!("expected Accepted");
        };

        let cancel_req = CancelOrderRequest {
            timestamp: 1_001,
            internal_order_id: InternalOrderId::from("o1"),
            venue_order_id: Some(id_1.clone()),
            actor_id: ActorId::from("Quoter:kash"),
            instrument: bundle_instrument(),
            side: Side::Buy,
        };
        let replace_req = ReplaceOrderRequest {
            cancel: CancelOrderRequest {
                timestamp: 1_002,
                internal_order_id: InternalOrderId::from("o2"),
                venue_order_id: Some(VenueOrderId::from("prev")),
                actor_id: ActorId::from("Quoter:kash"),
                instrument: bundle_instrument(),
                side: Side::Sell,
            },
            submit: SubmitOrderRequest {
                timestamp: 1_002,
                internal_order_id: InternalOrderId::from("o3"),
                actor_id: ActorId::from("Quoter:kash"),
                instrument: bundle_instrument(),
                side: Side::Sell,
                order_type: OrderType::Limit,
                time_in_force: TimeInForce::Ioc,
                price: 1.0,
                quantity: 7.0,
                post_only: false,
            },
        };
        let batch_2 = vec![
            OrderRequest::Cancel(cancel_req),
            OrderRequest::Replace(replace_req),
        ];
        ExecutionVenue::send_batch(&mut venue, &batch_2).unwrap();
        let events_2 = venue.poll();
        assert_eq!(events_2.len(), 3);
        assert!(matches!(
            &events_2[0],
            OrderEvent::CancelAccepted { internal_order_id, .. } if internal_order_id.as_str() == "o1"
        ));
        assert!(matches!(
            &events_2[1],
            OrderEvent::CancelAccepted { internal_order_id, .. } if internal_order_id.as_str() == "o2"
        ));
        match &events_2[2] {
            OrderEvent::Accepted {
                internal_order_id,
                venue_order_id,
                ..
            } => {
                assert_eq!(internal_order_id.as_str(), "o3");
                assert_ne!(venue_order_id, id_1);
            }
            other => panic!("expected Accepted, got {other:?}"),
        }
    }

    #[test]
    fn non_finite_or_negative_quantity_is_refused() {
        for bad in [f64::NAN, f64::INFINITY, -1.0] {
            let err = pack_unsigned_bundle(&[submit("bad", Side::Buy, bad)]).unwrap_err();
            assert!(err.to_string().contains("finite and non-negative"), "{err}");
        }
    }
}
