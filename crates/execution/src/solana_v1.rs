//! Solana Transaction v1 execution backend.
//!
//! [`ExecutionVenue::send_batch`](crate::ExecutionVenue::send_batch) is where a
//! venue combines one cycle's requests into a single on-chain transaction.
//! Solana venues do that by compiling instructions into an unsigned SIMD-0385
//! (`0x81`) payload and leaving signing to the key the venue already holds.
//! This module is that compiler. It does not sign, read a key, or broadcast.
//!
//! The wire format is implemented in `monte-solana-tx-v1`, ported from Jarett
//! Dunn's (`staccDOTsol`) `sdk/src/tx/v1.ts` in
//! `~/.gemini/antigravity/scratch/kash-longtail-stack` on his MacBook Pro
//! (not a git repository). The activated layout is
//! [SIMD-0385](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0385-transaction-v1.md).

use crate::{BatchSendError, CancelOrderRequest, ExecutionError, ExecutionVenue, OrderRequest};

pub use monte_solana_tx_v1::{
    AccountMeta, Address, Instruction, PackedTransactions, TransactionConfig, TxV1Error,
    UnsignedTransactionV1, VERSION_PREFIX,
};

/// Program id written into order-batch instructions. It is not a deployed
/// program. A venue that already has instructions (an Orca Whirlpool
/// instruction from `monte_venues::orca`) passes those to
/// [`pack_unsigned_batch`] instead of this marker.
pub const SOLANA_BATCH_PROGRAM: Address = [0x53; 32];

/// Freeze-cliff inputs for a single-outcome Kash flash open.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FlashGate {
    pub now_sec: i128,
    pub freeze_time_sec: i128,
    pub freeze_buffer_sec: i128,
    pub ramp_window_sec: i128,
    pub base_max_ltv_bps: u32,
}

/// Execution venue whose [`ExecutionVenue::send_batch`] compiles the cycle
/// into one unsigned Solana v1 transaction.
///
/// The order manager still emits [`OrderRequest`]s. This venue is what a
/// Solana adapter passes them to. When `flash_gate` is set, a single-outcome
/// open past the Kash freeze cliff is refused and nothing is packed.
#[derive(Clone, Debug)]
pub struct SolanaV1Venue {
    fee_payer: Address,
    recent_blockhash: Address,
    flash_gate: Option<FlashGate>,
    requests: Vec<OrderRequest>,
    last_tx: Option<UnsignedTransactionV1>,
}

impl SolanaV1Venue {
    pub fn new(fee_payer: Address, recent_blockhash: Address) -> Self {
        Self {
            fee_payer,
            recent_blockhash,
            flash_gate: None,
            requests: Vec::new(),
            last_tx: None,
        }
    }

    pub fn with_flash_gate(mut self, gate: FlashGate) -> Self {
        self.flash_gate = Some(gate);
        self
    }

    pub fn requests(&self) -> &[OrderRequest] {
        &self.requests
    }

    pub fn last_transaction(&self) -> Option<&UnsignedTransactionV1> {
        self.last_tx.as_ref()
    }
}

fn batch_error(message: &str) -> BatchSendError {
    BatchSendError {
        error: ExecutionError::new(message),
        sent_internal_order_ids: Vec::new(),
    }
}

fn instruction_for(request: &OrderRequest) -> Instruction {
    let (tag, id) = match request {
        OrderRequest::Submit(submit) => (0u8, submit.internal_order_id.as_str()),
        OrderRequest::Cancel(cancel) => (1, cancel.internal_order_id.as_str()),
        OrderRequest::Replace(replace) => (2, replace.submit.internal_order_id.as_str()),
    };
    let mut data = vec![tag];
    data.extend(id.as_bytes().iter().take(64).copied());
    Instruction {
        program_id: SOLANA_BATCH_PROGRAM,
        accounts: Vec::new(),
        data,
    }
}

impl ExecutionVenue for SolanaV1Venue {
    fn submit(&mut self, request: crate::SubmitOrderRequest) -> Result<(), ExecutionError> {
        self.send_batch(&[OrderRequest::Submit(request)])
            .map_err(|error| error.error)
    }

    fn cancel(&mut self, request: CancelOrderRequest) -> Result<(), ExecutionError> {
        self.send_batch(&[OrderRequest::Cancel(request)])
            .map_err(|error| error.error)
    }

    fn poll(&mut self) -> Vec<crate::OrderEvent> {
        Vec::new()
    }

    fn send_batch(&mut self, requests: &[OrderRequest]) -> Result<(), BatchSendError> {
        if let Some(gate) = self.flash_gate
            && !crate::kash_flash::single_leg_may_flash_open(
                gate.now_sec,
                gate.freeze_time_sec,
                gate.freeze_buffer_sec,
                gate.ramp_window_sec,
                gate.base_max_ltv_bps,
            )
        {
            return Err(batch_error(
                "single-leg flash open is past the Kash freeze cliff",
            ));
        }
        let instructions: Vec<Instruction> = requests.iter().map(instruction_for).collect();
        let packed = pack_unsigned_batch(
            self.fee_payer,
            self.recent_blockhash,
            &instructions,
            monte_solana_tx_v1::MAX_TX_BYTES,
        )
        .map_err(|error| batch_error(error.message))?;
        let mut transactions = packed.transactions;
        let Some(tx) = transactions.pop() else {
            return Err(batch_error("solana batch packed no transaction"));
        };
        if !transactions.is_empty() {
            return Err(batch_error(
                "order cycle does not fit in one Solana v1 transaction",
            ));
        }
        self.requests.extend(requests.iter().cloned());
        self.last_tx = Some(tx);
        Ok(())
    }
}

/// Pack `instructions` into the fewest unsigned v1 transactions that fit in
/// `max_bytes` (never above the 4,096-byte SIMD ceiling). Compute-budget
/// instructions are folded into the v1 header.
pub fn pack_unsigned_batch(
    fee_payer: Address,
    recent_blockhash: Address,
    instructions: &[Instruction],
    max_bytes: usize,
) -> Result<PackedTransactions, TxV1Error> {
    monte_solana_tx_v1::pack_instructions_v1(
        fee_payer,
        recent_blockhash,
        instructions,
        &TransactionConfig::default(),
        max_bytes,
    )
}

/// One unsigned transaction, with the same folding rules as [`pack_unsigned_batch`].
pub fn build_unsigned_transaction(
    fee_payer: Address,
    recent_blockhash: Address,
    instructions: &[Instruction],
) -> Result<UnsignedTransactionV1, TxV1Error> {
    monte_solana_tx_v1::build_unsigned_transaction_v1(monte_solana_tx_v1::EncodeParams {
        fee_payer,
        recent_blockhash,
        instructions,
        config: TransactionConfig::default(),
        absorb_compute_budget: true,
        enforce_limit: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::OrderManager;
    use monte_actors::OrderIntent;
    use monte_core::{ActorId, InstrumentId, Side};

    fn address(byte: u8) -> Address {
        let mut out = [0u8; 32];
        out[0] = byte;
        out
    }

    #[test]
    fn order_manager_batch_is_one_unsigned_v1_transaction() {
        let mut manager = OrderManager::new("Strategy:test");
        let requests = manager
            .apply_intents(
                [
                    OrderIntent::SubmitLimit {
                        actor_id: ActorId::from("Quoter:q1"),
                        instrument: InstrumentId::from("ORCA.SOLUSDC"),
                        side: Side::Buy,
                        price: 1.0,
                        quantity: 2.0,
                        post_only: true,
                    },
                    OrderIntent::SubmitLimit {
                        actor_id: ActorId::from("Quoter:q1"),
                        instrument: InstrumentId::from("ORCA.SOLUSDC"),
                        side: Side::Sell,
                        price: 1.1,
                        quantity: 2.0,
                        post_only: true,
                    },
                ],
                100,
            )
            .unwrap();
        let mut venue = SolanaV1Venue::new(address(1), [0u8; 32]);
        venue.send_batch(&requests).unwrap();
        let tx = venue.last_transaction().unwrap();
        assert_eq!(tx.unsigned_tx[0], VERSION_PREFIX);
        assert_eq!(tx.num_instructions, 2);
        assert_eq!(tx.ordered_addresses[0], address(1));
        assert!(tx.unsigned_tx.ends_with(&[0u8; 64]));
        assert_eq!(venue.requests().len(), 2);
        assert_eq!(tx.ordered_addresses[1], SOLANA_BATCH_PROGRAM);
    }

    #[test]
    fn flash_cliff_refuses_the_batch_before_packing() {
        let mut manager = OrderManager::new("Strategy:test");
        let requests = manager
            .apply_intents(
                [OrderIntent::SubmitLimit {
                    actor_id: ActorId::from("Quoter:q1"),
                    instrument: InstrumentId::from("ORCA.SOLUSDC"),
                    side: Side::Buy,
                    price: 1.0,
                    quantity: 1.0,
                    post_only: false,
                }],
                100,
            )
            .unwrap();
        let mut venue = SolanaV1Venue::new(address(1), [0u8; 32]).with_flash_gate(FlashGate {
            now_sec: 4_400,
            freeze_time_sec: 5_000,
            freeze_buffer_sec: 600,
            ramp_window_sec: 3_600,
            base_max_ltv_bps: 8_000,
        });
        let error = venue.send_batch(&requests).unwrap_err();
        assert!(error.error.to_string().contains("freeze cliff"));
        assert!(venue.last_transaction().is_none());
        assert!(venue.requests().is_empty());
    }
}
