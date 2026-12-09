//! Solana transaction-v1 flash execution.
//!
//! Implements [`crate::ExecutionVenue`]. A strategy's submits become one
//! unsigned version-1 message: one 0% Kamino borrow, one body instruction per
//! Orca, Raydium, or Meteora order, then the Kamino repay. `poll` reports
//! `Accepted` and does not report a fill. Nothing is signed or broadcast.
//!
//! Jupiter and Marginfi are named in [`monte_core::venue_capabilities`] so a
//! strategy will not assume they modify or report fees. This venue rejects
//! them: their instruction bytes were not in the export.

use crate::{CancelOrderRequest, ExecutionError, ExecutionVenue, OrderEvent, SubmitOrderRequest};
use monte_core::VenueOrderId;
use monte_solana::address::decode_pubkey;
use monte_solana::flash_loop::{ProvidedIx, SplitPiece, compose_split_flash};
use monte_solana::tx_v1::{SolAccount, V1Config, decode_v1};
use monte_solana::venues::meteora;
use monte_solana::venues::orca;
use monte_solana::venues::raydium;
use std::collections::VecDeque;

const ORCA_PROGRAM: &str = orca::WHIRLPOOL_PROGRAM_ID;
const RAYDIUM_PROGRAM: &str = raydium::CLMM_PROGRAM_ID;
const METEORA_PROGRAM: &str = meteora::DLMM_PROGRAM_ID;

#[derive(Clone, Debug)]
pub struct SolanaFlashConfig {
    pub fee_payer: [u8; 32],
    /// Recent blockhash. The caller supplies it; this venue does not call an RPC.
    pub lifetime: [u8; 32],
    /// Kamino lending program. Not hardcoded: `flash.mjs` was not in the export.
    pub kamino_program: [u8; 32],
    pub compute_unit_limit: u32,
}

struct Queued {
    request: SubmitOrderRequest,
    kind: QueuedKind,
}

enum QueuedKind {
    Borrow { principal: u64 },
    Body,
}

/// Execution venue that packs queued submits into one 0% flash transaction.
pub struct SolanaFlashVenue {
    config: SolanaFlashConfig,
    queued: Vec<Queued>,
    events: VecDeque<OrderEvent>,
    wire: Option<Vec<u8>>,
    sealed: bool,
}

impl SolanaFlashVenue {
    pub fn new(config: SolanaFlashConfig) -> Self {
        Self {
            config,
            queued: Vec::new(),
            events: VecDeque::new(),
            wire: None,
            sealed: false,
        }
    }

    /// Unsigned transaction v1 produced by the first successful `poll`.
    pub fn wire(&self) -> Option<&[u8]> {
        self.wire.as_deref()
    }

    fn prefix(instrument: &str) -> Result<&str, ExecutionError> {
        let Some((prefix, rest)) = instrument.split_once('.') else {
            return Err(ExecutionError::new(format!(
                "instrument {instrument} has no venue prefix"
            )));
        };
        if rest.is_empty() {
            return Err(ExecutionError::new(format!(
                "instrument {instrument} has an empty symbol"
            )));
        }
        Ok(prefix)
    }

    fn raw_units(quantity: f64) -> Result<u64, ExecutionError> {
        if !quantity.is_finite()
            || quantity <= 0.0
            || quantity.fract() != 0.0
            || quantity > (1u64 << 53) as f64
        {
            return Err(ExecutionError::new(
                "quantity must be a positive whole number of raw token units",
            ));
        }
        Ok(quantity as u64)
    }
}

impl ExecutionVenue for SolanaFlashVenue {
    fn submit(&mut self, request: SubmitOrderRequest) -> Result<(), ExecutionError> {
        if self.sealed {
            return Err(ExecutionError::new(
                "the flash transaction is already compiled",
            ));
        }
        let prefix = Self::prefix(request.instrument.as_str())?;
        let principal = Self::raw_units(request.quantity)?;
        let kind = match prefix {
            "KAMINO" => {
                if self
                    .queued
                    .iter()
                    .any(|item| matches!(item.kind, QueuedKind::Borrow { .. }))
                {
                    return Err(ExecutionError::new(
                        "a flash transaction takes one Kamino borrow",
                    ));
                }
                QueuedKind::Borrow { principal }
            }
            "ORCA" | "RAYDIUM" | "METEORA" => QueuedKind::Body,
            "JUPITER" | "MARGINFI" => {
                return Err(ExecutionError::new(
                    "Jupiter and Marginfi instruction bytes were not in the export",
                ));
            }
            _ => {
                return Err(ExecutionError::new(format!(
                    "{prefix} is not a Solana flash venue"
                )));
            }
        };
        self.queued.push(Queued { request, kind });
        Ok(())
    }

    fn cancel(&mut self, request: CancelOrderRequest) -> Result<(), ExecutionError> {
        if self.sealed {
            return Err(ExecutionError::new(
                "a compiled flash transaction cannot drop one leg",
            ));
        }
        let before = self.queued.len();
        self.queued
            .retain(|item| item.request.internal_order_id != request.internal_order_id);
        if self.queued.len() == before {
            return Err(ExecutionError::new("order is not queued"));
        }
        self.events.push_back(OrderEvent::CancelAccepted {
            timestamp: request.timestamp,
            internal_order_id: request.internal_order_id,
            transaction_hash: None,
        });
        Ok(())
    }

    fn poll(&mut self) -> Vec<OrderEvent> {
        if !self.sealed && !self.queued.is_empty() {
            match self.seal() {
                Ok(()) => {}
                Err(error) => {
                    for item in self.queued.drain(..) {
                        self.events.push_back(OrderEvent::Rejected {
                            timestamp: item.request.timestamp,
                            internal_order_id: item.request.internal_order_id,
                            reason: crate::RejectReason::InvalidOrder(error.to_string()),
                            transaction_hash: None,
                        });
                    }
                    self.sealed = true;
                }
            }
        }
        self.events.drain(..).collect()
    }
}

impl SolanaFlashVenue {
    fn seal(&mut self) -> Result<(), ExecutionError> {
        let borrows = self
            .queued
            .iter()
            .filter(|item| matches!(item.kind, QueuedKind::Borrow { .. }))
            .count();
        let bodies = self
            .queued
            .iter()
            .filter(|item| matches!(item.kind, QueuedKind::Body))
            .count();
        if borrows != 1 || bodies == 0 {
            return Err(ExecutionError::new(
                "a flash transaction needs one Kamino borrow and one Orca, Raydium, or Meteora body",
            ));
        }
        let mut pieces = Vec::new();
        let mut principal = 0u64;
        for item in &self.queued {
            if let QueuedKind::Borrow { principal: amount } = item.kind {
                principal = amount;
                pieces.push(SplitPiece::KaminoBorrow {
                    principal: amount,
                    fee_sf: 0,
                    ix: ProvidedIx {
                        program: self.config.kamino_program,
                        accounts: Vec::new(),
                        data: amount.to_le_bytes().to_vec(),
                    },
                });
            }
        }
        for item in &self.queued {
            if matches!(item.kind, QueuedKind::Body) {
                pieces.push(SplitPiece::Body(body_ix(&item.request)?));
            }
        }
        pieces.push(SplitPiece::KaminoRepay {
            principal,
            ix: ProvidedIx {
                program: self.config.kamino_program,
                accounts: Vec::new(),
                data: principal.to_le_bytes().to_vec(),
            },
        });
        let plan = compose_split_flash(
            self.config.fee_payer,
            &pieces,
            self.config.lifetime,
            V1Config {
                compute_unit_limit: Some(self.config.compute_unit_limit),
                ..V1Config::default()
            },
            true,
        )
        .map_err(|error| ExecutionError::new(format!("flash compose failed: {error:?}")))?;
        decode_v1(&plan.wire).map_err(|error| {
            ExecutionError::new(format!("compiled wire does not decode: {error:?}"))
        })?;
        self.wire = Some(plan.wire);
        for (index, item) in self.queued.iter().enumerate() {
            self.events.push_back(OrderEvent::Accepted {
                timestamp: item.request.timestamp,
                internal_order_id: item.request.internal_order_id.clone(),
                venue_order_id: VenueOrderId::from(format!("solana-v1:{index}")),
                transaction_hash: None,
            });
        }
        self.sealed = true;
        Ok(())
    }
}

fn body_ix(request: &SubmitOrderRequest) -> Result<ProvidedIx, ExecutionError> {
    let quantity = SolanaFlashVenue::raw_units(request.quantity)?;
    let (program, data) = match SolanaFlashVenue::prefix(request.instrument.as_str())? {
        "ORCA" => (
            decode_pubkey(ORCA_PROGRAM).expect("orca program id"),
            orca::decrease_liquidity_v2(u128::from(quantity), 0, 0),
        ),
        "RAYDIUM" => (
            decode_pubkey(RAYDIUM_PROGRAM).expect("raydium program id"),
            raydium::decrease_liquidity_v2(u128::from(quantity)),
        ),
        "METEORA" => (
            decode_pubkey(METEORA_PROGRAM).expect("meteora program id"),
            meteora::remove_liquidity_by_range2(0, 69),
        ),
        other => {
            return Err(ExecutionError::new(format!("{other} is not a flash body")));
        }
    };
    Ok(ProvidedIx {
        program,
        accounts: Vec::<SolAccount>::new(),
        data,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{OrderManager, OrderRequest, OrderStatus};
    use monte_actors::OrderIntent;
    use monte_core::{ActorId, InstrumentId, Side};
    use monte_solana::tx_v1::decode_v1;

    fn venue() -> SolanaFlashVenue {
        SolanaFlashVenue::new(SolanaFlashConfig {
            fee_payer: [3u8; 32],
            lifetime: [4u8; 32],
            kamino_program: [5u8; 32],
            compute_unit_limit: 1_400_000,
        })
    }

    #[test]
    fn order_manager_submits_compile_to_one_zero_fee_transaction() {
        let mut manager = OrderManager::new("Strategy:flash");
        let requests = manager
            .apply_intents(
                [
                    OrderIntent::SubmitLimit {
                        actor_id: ActorId::from("Quoter:q1"),
                        instrument: InstrumentId::from("KAMINO.WSOL"),
                        side: Side::Buy,
                        price: 1.0,
                        quantity: 5_000.0,
                        post_only: false,
                    },
                    OrderIntent::SubmitLimit {
                        actor_id: ActorId::from("Quoter:q1"),
                        instrument: InstrumentId::from("ORCA.SOL-USDC"),
                        side: Side::Sell,
                        price: 1.0,
                        quantity: 100.0,
                        post_only: false,
                    },
                    OrderIntent::SubmitLimit {
                        actor_id: ActorId::from("Quoter:q1"),
                        instrument: InstrumentId::from("RAYDIUM.SOL-USDC"),
                        side: Side::Sell,
                        price: 1.0,
                        quantity: 40.0,
                        post_only: false,
                    },
                ],
                100,
            )
            .unwrap();
        assert!(
            requests
                .iter()
                .all(|request| matches!(request, OrderRequest::Submit(_)))
        );
        let mut venue = venue();
        for request in requests {
            venue.send(request).unwrap();
        }
        let events = venue.poll();
        assert_eq!(events.len(), 3);
        for event in events {
            let id = event.internal_order_id().clone();
            manager.apply_order_event(event).unwrap();
            assert_eq!(
                manager.live_order(&id).unwrap().status,
                OrderStatus::Resting
            );
        }
        let wire = venue.wire().unwrap();
        assert_eq!(wire[0], 129);
        let decoded = decode_v1(wire).unwrap();
        assert_eq!(decoded.message.instructions.len(), 4);
        assert_eq!(decoded.message.config.compute_unit_limit, Some(1_400_000));
        assert!(decoded.signatures.iter().all(|sig| sig == &[0u8; 64]));
        let orca_program = decode_pubkey(ORCA_PROGRAM).unwrap();
        assert!(decoded.message.addresses.contains(&orca_program));
        assert!(!monte_core::venue_capabilities::venue_capabilities("ORCA").fills_report_fees);
        assert!(!monte_core::venue_capabilities::venue_capabilities("KAMINO").allows_modify(true));
    }

    #[test]
    fn jupiter_and_a_second_borrow_are_refused() {
        let mut venue = venue();
        let mut manager = OrderManager::new("Strategy:flash");
        let jupiter = manager
            .apply_intents(
                [OrderIntent::SubmitLimit {
                    actor_id: ActorId::from("Quoter:q1"),
                    instrument: InstrumentId::from("JUPITER.SOL-USDC"),
                    side: Side::Buy,
                    price: 1.0,
                    quantity: 1.0,
                    post_only: false,
                }],
                1,
            )
            .unwrap();
        assert!(venue.send(jupiter.into_iter().next().unwrap()).is_err());
        let first = manager
            .apply_intents(
                [OrderIntent::SubmitLimit {
                    actor_id: ActorId::from("Quoter:q1"),
                    instrument: InstrumentId::from("KAMINO.WSOL"),
                    side: Side::Buy,
                    price: 1.0,
                    quantity: 10.0,
                    post_only: false,
                }],
                2,
            )
            .unwrap();
        venue.send(first.into_iter().next().unwrap()).unwrap();
        let second = manager
            .apply_intents(
                [OrderIntent::SubmitLimit {
                    actor_id: ActorId::from("Quoter:q1"),
                    instrument: InstrumentId::from("KAMINO.USDC"),
                    side: Side::Buy,
                    price: 1.0,
                    quantity: 10.0,
                    post_only: false,
                }],
                3,
            )
            .unwrap();
        assert!(venue.send(second.into_iter().next().unwrap()).is_err());
    }
}
